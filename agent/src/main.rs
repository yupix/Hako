use bollard::{Docker, query_parameters::ListContainersOptions};
use serde_json::{Value, json};
use std::{collections::BTreeMap, process::Command, time::Duration};

fn smartctl(args: &[&str]) -> Option<Value> {
    // 終了コードは警告ビットも含むので見ない。JSON が読めれば使う
    serde_json::from_slice(&Command::new("smartctl").args(args).arg("--json").output().ok()?.stdout).ok()
}

/// smartctl -a --json の出力を報告用の 1 台分にする。開けなかったデバイスは None。
fn disk(name: &str, j: &Value) -> Option<Value> {
    if j.pointer("/smartctl/exit_status").and_then(Value::as_u64).unwrap_or(0) & 3 != 0 {
        return None;
    }
    let u = |p: &str| j.pointer(p).and_then(Value::as_u64);
    let serial = j["serial_number"].as_str().filter(|s| !s.is_empty()).unwrap_or(name);
    let kind = if j.pointer("/device/protocol").and_then(Value::as_str) == Some("NVMe") {
        "nvme"
    } else {
        match u("/rotation_rate") {
            Some(0) => "ssd",
            Some(_) => "hdd",
            None => "unknown",
        }
    };
    let health = match j.pointer("/smart_status/passed").and_then(Value::as_bool) {
        Some(true) => "passed",
        Some(false) => "failed",
        None => "unknown",
    };
    let mut smart = serde_json::Map::new();
    for a in j.pointer("/ata_smart_attributes/table").and_then(Value::as_array).into_iter().flatten() {
        let key = match a["id"].as_u64() {
            Some(5) => "reallocated_sectors",
            Some(197) => "pending_sectors",
            Some(198) => "uncorrectable_sectors",
            Some(199) => "crc_errors",
            _ => continue,
        };
        if let Some(v) = a.pointer("/raw/value") {
            smart.insert(key.into(), v.clone());
        }
    }
    let nvme = &j["nvme_smart_health_information_log"];
    for key in ["percentage_used", "media_errors", "available_spare"] {
        if let Some(v) = nvme.get(key) {
            smart.insert(key.into(), v.clone());
        }
    }
    if let Some(w) = nvme["data_units_written"].as_f64() {
        smart.insert("data_written_tb".into(), json!((w * 512000.0 / 1e11).round() / 10.0));
    }
    Some(json!({
        "name": name,
        "serial": serial,
        "model": j["model_name"].as_str().unwrap_or_default(),
        "size_gb": u("/user_capacity/bytes").map(|b| b / 1_000_000_000),
        "kind": kind,
        "health": health,
        "temperature_c": u("/temperature/current"),
        "power_on_hours": u("/power_on_time/hours"),
        "smart": smart,
    }))
}

/// smartctl が無い・全台失敗なら None(disks キーを省略して既存の disk を absent にしない)。
fn disks() -> Option<Vec<Value>> {
    let scan = smartctl(&["--scan-open"])?;
    let devs = scan["devices"].as_array()?;
    let out: Vec<Value> = devs
        .iter()
        .filter_map(|d| {
            let name = d["name"].as_str()?;
            let typ = d["type"].as_str().unwrap_or("auto");
            disk(name, &smartctl(&["-a", name, "-d", typ])?)
        })
        .collect();
    (devs.is_empty() || !out.is_empty()).then_some(out)
}

// アプリとして報告しないシステム系・コンテナ基盤のプロセス
const SKIP: &[&str] = &["sshd", "systemd", "systemd-resolve", "rpcbind", "dockerd", "docker-proxy", "containerd", "kubelet"];

/// `ss -Hltnp` の出力 → (プロセス名, pid, ポート)。ループバックだけで待ち受けるものは外部から使えないので除く。
fn listeners(ss: &str) -> Vec<(String, u32, u16)> {
    ss.lines()
        .filter_map(|l| {
            // State Recv-Q Send-Q Local:Port Peer:Port users:(("name",pid=1,fd=3))
            let local = l.split_whitespace().nth(3)?;
            let (addr, port) = local.rsplit_once(':')?;
            let addr = addr.trim_matches(|c| c == '[' || c == ']').split('%').next()?;
            if addr.starts_with("127.") || addr == "::1" {
                return None;
            }
            let users = l.split_once("users:((\"")?.1;
            let (name, rest) = users.split_once('"')?;
            let pid = rest.split_once("pid=")?.1.split(|c: char| !c.is_ascii_digit()).next()?.parse().ok()?;
            Some((name.to_string(), pid, port.parse().ok()?))
        })
        .collect()
}

/// コンテナ外で TCP を待ち受けるプロセスを、プロセス名ごとにまとめる。ss が無ければ None(services キーを省略)。
fn services() -> Option<Vec<Value>> {
    let out = Command::new("ss").arg("-Hltnp").output().ok().filter(|o| o.status.success())?;
    let mut by_name: BTreeMap<String, Vec<u16>> = BTreeMap::new();
    for (name, pid, port) in listeners(&String::from_utf8_lossy(&out.stdout)) {
        // Docker / Kubernetes のコンテナ内のプロセスはコンテナとして報告済み
        let cgroup = std::fs::read_to_string(format!("/proc/{pid}/cgroup")).unwrap_or_default();
        if SKIP.contains(&name.as_str()) || ["docker", "containerd", "kubepods"].iter().any(|c| cgroup.contains(c)) {
            continue;
        }
        by_name.entry(name).or_default().push(port);
    }
    Some(
        by_name
            .into_iter()
            .map(|(name, mut ports)| {
                ports.sort();
                ports.dedup(); // IPv4/IPv6 の同じポート
                json!({ "process": name, "ports": ports.iter().map(|p| json!({ "port": p, "proto": "tcp" })).collect::<Vec<_>>() })
            })
            .collect(),
    )
}

async fn collect(docker: &Docker) -> Result<Value, bollard::errors::Error> {
    let list = docker.list_containers(Some(ListContainersOptions { all: true, ..Default::default() })).await?;
    let containers: Vec<Value> = list
        .into_iter()
        .map(|c| {
            let labels = c.labels.unwrap_or_default();
            let label = |k: &str| labels.get(k).cloned().unwrap_or_default();
            let name = c.names.unwrap_or_default().first().map(|n| n.trim_start_matches('/').to_string());
            let mut ports: Vec<Value> = c
                .ports
                .unwrap_or_default()
                .iter()
                .map(|p| {
                    json!({
                        "host": p.public_port,
                        "container": p.private_port,
                        "proto": p.typ.map(|t| t.to_string()).unwrap_or_default(),
                    })
                })
                .collect();
            ports.dedup(); // Docker は IPv4/IPv6 の同じ割り当てを別々に返す
            json!({
                "name": name.unwrap_or_default(),
                "image": c.image.unwrap_or_default(),
                "state": c.state.map(|s| s.to_string()).unwrap_or_default(),
                "ports": ports,
                "compose_project": label("com.docker.compose.project"),
                "compose_service": label("com.docker.compose.service"),
            })
        })
        .collect();
    Ok(json!({ "containers": containers }))
}

#[tokio::main]
async fn main() {
    let url = format!("{}/api/agent/report", std::env::var("HAKO_URL").expect("HAKO_URL"));
    let token = std::env::var("HAKO_TOKEN").expect("HAKO_TOKEN");
    let secs = std::env::var("INTERVAL_SECS").ok().and_then(|s| s.parse().ok()).unwrap_or(30);
    let docker = Docker::connect_with_defaults().expect("docker");
    let http = reqwest::Client::new();
    let mut tick = tokio::time::interval(Duration::from_secs(secs));
    let mut warned = false;
    let mut warned_docker = false;
    loop {
        tick.tick().await;
        // Docker が無いホストでも services と disks は報告する(containers キーを省略すればコンテナは触られない)
        let mut body = match collect(&docker).await {
            Ok(b) => b,
            Err(e) => {
                if !warned_docker {
                    eprintln!("docker: {e}, containers not reported");
                    warned_docker = true;
                }
                json!({})
            }
        };
        if let Some(s) = services() {
            body["services"] = s.into();
        }
        // shortcut: smartctl は同期実行でランタイムのスレッドを塞ぐ。台数が多く遅いなら spawn_blocking に移す
        match disks() {
            Some(d) => body["disks"] = d.into(),
            None if !warned => {
                eprintln!("smartctl: unavailable or failed, disks not reported");
                warned = true;
            }
            None => {}
        }
        match http.post(&url).bearer_auth(&token).json(&body).send().await {
            Ok(r) if r.status().is_success() => println!("reported: {}", r.text().await.unwrap_or_default()),
            Ok(r) => eprintln!("report: {} {}", r.status(), r.text().await.unwrap_or_default()),
            Err(e) => eprintln!("report: {e}"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_listeners() {
        let ss = r#"LISTEN 0      244          0.0.0.0:5432       0.0.0.0:*    users:(("postgres",pid=812,fd=6))
LISTEN 0      244             [::]:5432          [::]:*    users:(("postgres",pid=812,fd=7))
LISTEN 0      4096   127.0.0.53%lo:53         0.0.0.0:*    users:(("systemd-resolve",pid=500,fd=14))
LISTEN 0      511            [::1]:6379          [::]:*    users:(("redis-server",pid=900,fd=7))
LISTEN 0      128   192.168.1.5%eth0:8080     0.0.0.0:*    users:(("my-app",pid=1234,fd=3),("my-app",pid=1235,fd=3))
LISTEN 0      128          0.0.0.0:9100       0.0.0.0:*
"#;
        assert_eq!(
            listeners(ss),
            [("postgres".into(), 812, 5432), ("postgres".into(), 812, 5432), ("my-app".into(), 1234, 8080)]
        );
    }

    #[test]
    fn parse_disks() {
        let ata = json!({
            "smartctl": {"exit_status": 0}, "model_name": "WDC WD40EFRX", "serial_number": "WD-1",
            "user_capacity": {"bytes": 4000787030016u64}, "rotation_rate": 5400,
            "smart_status": {"passed": true}, "temperature": {"current": 34}, "power_on_time": {"hours": 12345},
            "ata_smart_attributes": {"table": [{"id": 5, "raw": {"value": 0}}, {"id": 9, "raw": {"value": 1}}, {"id": 199, "raw": {"value": 2}}]}
        });
        assert_eq!(disk("/dev/sda", &ata).unwrap(), json!({
            "name": "/dev/sda", "serial": "WD-1", "model": "WDC WD40EFRX", "size_gb": 4000, "kind": "hdd",
            "health": "passed", "temperature_c": 34, "power_on_hours": 12345,
            "smart": {"reallocated_sectors": 0, "crc_errors": 2}
        }));
        let nvme = json!({
            "smartctl": {"exit_status": 4}, "device": {"protocol": "NVMe"}, "smart_status": {"passed": false},
            "nvme_smart_health_information_log": {"percentage_used": 3, "media_errors": 0, "available_spare": 100, "data_units_written": 1000000}
        });
        let d = disk("/dev/nvme0", &nvme).unwrap();
        assert_eq!((&d["serial"], &d["kind"], &d["health"], &d["size_gb"]), (&json!("/dev/nvme0"), &json!("nvme"), &json!("failed"), &Value::Null));
        assert_eq!(d["smart"], json!({"percentage_used": 3, "media_errors": 0, "available_spare": 100, "data_written_tb": 0.5}));
        assert_eq!(disk("/dev/sdb", &json!({"smartctl": {"exit_status": 2}})), None);
        assert_eq!(disk("/dev/sdb", &json!({})).unwrap()["kind"], json!("unknown"));
    }
}
