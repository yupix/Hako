use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode, header::AUTHORIZATION},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use ipnet::IpNet;
use serde_json::{Map, Value, json};
use sqlx::PgPool;
use std::{
    collections::{HashMap, HashSet},
    net::IpAddr,
    sync::Arc,
};

const TABLES: &[&str] = &[
    "tenants", "sites", "device_types", "devices", "vms", "apps", "containers", "interfaces", "links",
    "prefixes", "ip_addresses", "disks", "app_deps", "dns_zones", "dns_records",
];

#[derive(Clone)]
struct App {
    db: PgPool,
    cols: Arc<HashMap<String, Vec<String>>>,
}

struct ApiError(StatusCode, String);

type Res<T> = Result<T, ApiError>;

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({ "error": self.1 }))).into_response()
    }
}

impl From<sqlx::Error> for ApiError {
    fn from(e: sqlx::Error) -> Self {
        match &e {
            sqlx::Error::RowNotFound => ApiError(StatusCode::NOT_FOUND, "not found".into()),
            sqlx::Error::Database(d) => {
                let code = d.code().unwrap_or_default();
                let status = match &*code {
                    "23505" | "23503" => StatusCode::CONFLICT,
                    "23502" | "23514" => StatusCode::BAD_REQUEST,
                    c if c.starts_with("22") => StatusCode::BAD_REQUEST,
                    _ => StatusCode::INTERNAL_SERVER_ERROR,
                };
                ApiError(status, d.message().to_string())
            }
            _ => ApiError(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
        }
    }
}

fn bad(msg: String) -> ApiError {
    ApiError(StatusCode::BAD_REQUEST, msg)
}

impl App {
    fn cols(&self, table: &str) -> Res<&Vec<String>> {
        self.cols.get(table).ok_or_else(|| bad(format!("unknown table: {table}")))
    }

    /// body のキーをホワイトリストで検証し、引用済みの列名一覧にする。id / created_at は無視。
    fn body_cols(&self, table: &str, body: &Map<String, Value>) -> Res<String> {
        let cols = self.cols(table)?;
        let mut out = vec![];
        for k in body.keys().filter(|k| *k != "id" && *k != "created_at") {
            if !cols.contains(k) {
                return Err(bad(format!("unknown column: {k}")));
            }
            out.push(format!("\"{k}\""));
        }
        if out.is_empty() {
            return Err(bad("no columns".into()));
        }
        Ok(out.join(","))
    }
}

async fn list(
    State(app): State<App>,
    Path(table): Path<String>,
    Query(params): Query<Vec<(String, String)>>,
) -> Res<Json<Vec<Value>>> {
    let cols = app.cols(&table)?;
    let mut sql = format!("select to_jsonb(t) from \"{table}\" t where true");
    let mut binds = vec![];
    for (k, v) in params {
        if k == "q" {
            binds.push(format!("%{v}%"));
            sql += &format!(" and t::text ilike ${}", binds.len());
        } else if cols.contains(&k) {
            binds.push(v);
            sql += &format!(" and t.\"{k}\"::text = ${}", binds.len());
        } else {
            return Err(bad(format!("unknown column: {k}")));
        }
    }
    let order = ["name", "prefix", "address", "created_at"]
        .into_iter()
        .find(|c| cols.iter().any(|x| x == c))
        .unwrap();
    sql += &format!(" order by t.\"{order}\"");
    let mut q = sqlx::query_scalar(&sql);
    for b in binds {
        q = q.bind(b);
    }
    Ok(Json(q.fetch_all(&app.db).await?))
}

async fn get_one(State(app): State<App>, Path((table, id)): Path<(String, String)>) -> Res<Json<Value>> {
    app.cols(&table)?;
    let sql = format!("select to_jsonb(t) from \"{table}\" t where t.id = $1::uuid");
    Ok(Json(sqlx::query_scalar(&sql).bind(id).fetch_one(&app.db).await?))
}

async fn create(
    State(app): State<App>,
    Path(table): Path<String>,
    Json(body): Json<Map<String, Value>>,
) -> Res<(StatusCode, Json<Value>)> {
    let c = app.body_cols(&table, &body)?;
    let sql = format!(
        "insert into \"{table}\" as t ({c}) select {c} from jsonb_populate_record(null::\"{table}\", $1) returning to_jsonb(t)"
    );
    let row = sqlx::query_scalar(&sql).bind(Value::Object(body)).fetch_one(&app.db).await?;
    Ok((StatusCode::CREATED, Json(row)))
}

async fn update(
    State(app): State<App>,
    Path((table, id)): Path<(String, String)>,
    Json(body): Json<Map<String, Value>>,
) -> Res<Json<Value>> {
    let c = app.body_cols(&table, &body)?;
    let sql = format!(
        "update \"{table}\" t set ({c}) = (select {c} from jsonb_populate_record(null::\"{table}\", $1)) where t.id = $2::uuid returning to_jsonb(t)"
    );
    Ok(Json(sqlx::query_scalar(&sql).bind(Value::Object(body)).bind(id).fetch_one(&app.db).await?))
}

async fn delete(State(app): State<App>, Path((table, id)): Path<(String, String)>) -> Res<StatusCode> {
    app.cols(&table)?;
    let sql = format!("delete from \"{table}\" where id = $1::uuid");
    match sqlx::query(&sql).bind(id).execute(&app.db).await?.rows_affected() {
        0 => Err(sqlx::Error::RowNotFound.into()),
        _ => Ok(StatusCode::NO_CONTENT),
    }
}

/// ホストアドレス数。IPv4 /31,/32 と IPv6 はアドレス総数、それ以外の IPv4 は network/broadcast を除く。
fn size(net: IpNet) -> u64 {
    let bits = (net.max_prefix_len() - net.prefix_len()) as u32;
    // shortcut: IPv6 で 2^64 以上は u64::MAX に丸める。正確な値が要るなら文字列で返す
    let n = 1u64.checked_shl(bits).unwrap_or(u64::MAX);
    if matches!(net, IpNet::V4(_)) && bits >= 2 { n - 2 } else { n }
}

/// 未使用の先頭 10 アドレスを prefix 長付きで返す。
fn available(net: IpNet, used: &HashSet<IpAddr>) -> Vec<String> {
    net.hosts()
        .filter(|a| !used.contains(a))
        .take(10)
        .map(|a| format!("{a}/{}", net.prefix_len()))
        .collect()
}

async fn prefix_ips(State(app): State<App>, Path(id): Path<String>) -> Res<Json<Value>> {
    let prefix: Value = sqlx::query_scalar("select to_jsonb(t) from prefixes t where t.id = $1::uuid")
        .bind(&id)
        .fetch_one(&app.db)
        .await?;
    let children: Vec<Value> = sqlx::query_scalar(
        "select to_jsonb(c) from prefixes c, prefixes p where p.id = $1::uuid and c.prefix << p.prefix order by c.prefix",
    )
    .bind(&id)
    .fetch_all(&app.db)
    .await?;
    // `<<` は prefix 長が同じ 10.0.0.5/24 を含まないため `<<=` を使う
    let ips: Vec<Value> = sqlx::query_scalar(
        "select to_jsonb(i) from ip_addresses i, prefixes p where p.id = $1::uuid and i.address <<= p.prefix order by i.address",
    )
    .bind(&id)
    .fetch_all(&app.db)
    .await?;
    let net: IpNet = prefix["prefix"].as_str().unwrap_or_default().parse().map_err(|e| bad(format!("{e}")))?;
    let used: HashSet<IpAddr> = ips
        .iter()
        .filter_map(|r| r["address"].as_str()?.parse::<IpNet>().ok().map(|n| n.addr()))
        .collect();
    Ok(Json(json!({
        "prefix": prefix,
        "size": size(net),
        "used": ips.len(),
        "children": children,
        "available": available(net, &used),
        "ips": ips,
    })))
}

async fn report(State(app): State<App>, headers: HeaderMap, Json(body): Json<Value>) -> Res<Json<Value>> {
    let unauthorized = || ApiError(StatusCode::UNAUTHORIZED, "invalid token".into());
    let token = headers
        .get(AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .ok_or_else(unauthorized)?;
    let mut host = None;
    for (table, col) in [("vms", "vm_id"), ("devices", "device_id")] {
        let sql = format!("select id::text from {table} where agent_token = $1");
        if let Some(id) = sqlx::query_scalar::<_, String>(&sql).bind(token).fetch_optional(&app.db).await? {
            host = Some((table, col, id));
            break;
        }
    }
    let (table, col, id) = host.ok_or_else(unauthorized)?;

    let mut tx = app.db.begin().await?;
    // containers キーが無い(Docker の無いホスト)ならコンテナは触らない
    let mut updated = 0;
    if let Some(containers) = body.get("containers") {
        updated = sqlx::query(&format!(
            "insert into containers ({col}, name, image, state, ports, compose_project, compose_service, last_seen)
         select $1::uuid, name, coalesce(image, ''), coalesce(state, 'unknown'), coalesce(ports, '[]'),
                coalesce(compose_project, ''), coalesce(compose_service, ''), now()
             from jsonb_to_recordset($2) as x(name text, image text, state text, ports jsonb, compose_project text, compose_service text)
             on conflict ({col}, name) where {col} is not null do update set
               image = excluded.image, state = excluded.state, ports = excluded.ports,
               compose_project = excluded.compose_project, compose_service = excluded.compose_service, last_seen = now()"
        ))
        .bind(&id)
        .bind(containers)
        .execute(&mut *tx)
        .await?
        .rows_affected();
        sqlx::query(&format!(
            "update containers set state = 'absent' where {col} = $1::uuid
             and name not in (select name from jsonb_to_recordset($2) as x(name text))"
        ))
        .bind(&id)
        .bind(containers)
        .execute(&mut *tx)
        .await?;
    }
    // services: コンテナ外で動くプロセス。同じホスト・同じ process のアプリを更新し、無ければ「process (ホスト名)」で作る。
    // 報告から消えたものは last_seen が古くなるだけで残す
    let mut services = 0;
    if let Some(list) = body.get("services") {
        services = sqlx::query(&format!(
            "update apps a set ports = coalesce(x.ports, '[]'), last_seen = now()
             from jsonb_to_recordset($2) as x(process text, ports jsonb)
             where a.{col} = $1::uuid and a.process = x.process"
        ))
        .bind(&id)
        .bind(list)
        .execute(&mut *tx)
        .await?
        .rows_affected();
        // 名前の重複などで作れないものは飛ばす(コンテナ報告を巻き添えにしない)
        services += sqlx::query(&format!(
            "insert into apps ({col}, name, process, ports, last_seen)
             select $1::uuid, x.process || ' (' || h.name || ')', x.process, coalesce(x.ports, '[]'), now()
             from jsonb_to_recordset($2) as x(process text, ports jsonb), {table} h
             where h.id = $1::uuid and not exists (select 1 from apps a where a.{col} = $1::uuid and a.process = x.process)
             on conflict do nothing"
        ))
        .bind(&id)
        .bind(list)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    }
    // disks キーが無ければディスクは触らない
    let mut disks = 0;
    if let Some(list) = body.get("disks") {
        disks = sqlx::query(&format!(
            "insert into disks ({col}, serial, name, model, size_gb, kind, health, temperature_c, power_on_hours, smart, last_seen)
             select distinct on (serial) $1::uuid, serial, name, coalesce(model, ''), size_gb, coalesce(kind, 'unknown'),
                    coalesce(health, 'unknown'), temperature_c, power_on_hours, coalesce(smart, '{{}}'), now()
             from (select coalesce(serial, '') as serial, name, model, size_gb, kind, health, temperature_c, power_on_hours, smart
                   from jsonb_to_recordset($2) as x(serial text, name text, model text, size_gb int, kind text, health text,
                                                    temperature_c int, power_on_hours int, smart jsonb)) x
             on conflict ({col}, serial) where {col} is not null do update set
               name = excluded.name, model = excluded.model, size_gb = excluded.size_gb, kind = excluded.kind,
               health = excluded.health, temperature_c = excluded.temperature_c,
               power_on_hours = excluded.power_on_hours, smart = excluded.smart, last_seen = now()"
        ))
        .bind(&id)
        .bind(list)
        .execute(&mut *tx)
        .await?
        .rows_affected();
        sqlx::query(&format!(
            "update disks set health = 'absent' where {col} = $1::uuid
             and serial not in (select coalesce(serial, '') from jsonb_to_recordset($2) as x(serial text))"
        ))
        .bind(&id)
        .bind(list)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    Ok(Json(json!({ "updated": updated, "disks": disks, "services": services })))
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt::init();
    let db = PgPool::connect(&std::env::var("DATABASE_URL").expect("DATABASE_URL")).await.unwrap();
    sqlx::migrate!().run(&db).await.unwrap();

    let rows: Vec<(String, String)> = sqlx::query_as(
        "select table_name::text, column_name::text from information_schema.columns
         where table_schema = 'public' and table_name = any($1) order by ordinal_position",
    )
    .bind(TABLES)
    .fetch_all(&db)
    .await
    .unwrap();
    let mut cols: HashMap<String, Vec<String>> = HashMap::new();
    for (t, c) in rows {
        cols.entry(t).or_default().push(c);
    }

    let app = Router::new()
        .route("/api/agent/report", post(report))
        .route("/api/prefixes/{id}/ips", get(prefix_ips))
        .route("/api/{table}", get(list).post(create))
        .route("/api/{table}/{id}", get(get_one).patch(update).delete(delete))
        .layer(tower_http::trace::TraceLayer::new_for_http())
        .with_state(App { db, cols: Arc::new(cols) });

    let port = std::env::var("PORT").unwrap_or_else(|_| "8080".into());
    let listener = tokio::net::TcpListener::bind(format!("0.0.0.0:{port}")).await.unwrap();
    axum::serve(listener, app).await.unwrap();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn available_hosts() {
        let net: IpNet = "10.0.0.0/24".parse().unwrap();
        let used: HashSet<IpAddr> = ["10.0.0.1", "10.0.0.2", "10.0.0.4"].iter().map(|a| a.parse().unwrap()).collect();
        let av = available(net, &used);
        assert_eq!(av.len(), 10);
        assert_eq!(&av[..3], ["10.0.0.3/24", "10.0.0.5/24", "10.0.0.6/24"]);
        assert_eq!(av[9], "10.0.0.13/24");
        assert_eq!(size(net), 254);

        let net: IpNet = "10.0.0.0/31".parse().unwrap();
        let used = HashSet::from(["10.0.0.0".parse().unwrap()]);
        assert_eq!(available(net, &used), ["10.0.0.1/31"]);
        assert_eq!(size(net), 2);

        let net: IpNet = "10.0.0.7/32".parse().unwrap();
        assert_eq!(available(net, &HashSet::new()), ["10.0.0.7/32"]);
        assert_eq!(available(net, &HashSet::from(["10.0.0.7".parse().unwrap()])), Vec::<String>::new());
        assert_eq!(size(net), 1);
    }
}
