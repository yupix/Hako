-- 大規模サンプルデータ。既存データを全消去して投入する(開発用)。
-- 実行: docker compose exec -T db psql -U hako -v ON_ERROR_STOP=1 < server/seed.sql
begin;
truncate tenants, sites, device_types, devices, vms, apps, containers, interfaces, links, prefixes, ip_addresses, disks, app_deps, dns_zones, dns_records cascade;
-- IP を作るときに DNS 名を書ける一時列。最後に DNS レコードへ移して消す(本来の DNS 名は dns_records が持つ)
alter table ip_addresses add column dns_name text not null default '';

-- 決定的な疑似乱数 0..n-1(同じ key なら毎回同じ値)
create function pg_temp.r(key text, n int) returns int language sql immutable as $$ select abs(hashtext(key)) % n $$;
create function pg_temp.mac(key text) returns text language sql immutable as $$
  select '52:54:00:' || substr(md5(key), 1, 2) || ':' || substr(md5(key), 3, 2) || ':' || substr(md5(key), 5, 2) $$;

insert into tenants (name, description) values
  ('社内IT', '全社共通の基盤。ネットワーク・仮想化・監視'),
  ('開発部', 'CI/CD・ステージング環境'),
  ('研究室', 'GPU 計算・実験用'),
  ('顧客A', 'ホスティング契約。専用ラック');

insert into sites (name, tenant_id, address, description)
select v.name, t.id, v.address, v.description from (values
  ('東京本社', '社内IT', '東京都千代田区丸の内 1-1-1', 'メインデータセンター。ラック 4 本'),
  ('大阪支社', '社内IT', '大阪府大阪市北区梅田 2-2-2', 'DR サイト'),
  ('北海道DC', '社内IT', '北海道石狩市新港中央 3-3-3', 'コロケーション。寒冷地で冷却コスト低'),
  ('自宅ラボ', '研究室', '神奈川県川崎市', '検証用ホームラボ'),
  ('顧客A拠点', '顧客A', '愛知県名古屋市中村区名駅 4-4-4', '顧客専用ラック')
) v(name, tenant, address, description) join tenants t on t.name = v.tenant;

insert into device_types (manufacturer, model, u_height, cpu, memory_gb, storage_gb, description) values
  ('Dell', 'PowerEdge R750', 2, '2x Xeon Gold 6338 (32C)', 512, 7680, '主力ハイパーバイザー'),
  ('Dell', 'PowerEdge R640', 1, '2x Xeon Silver 4214 (12C)', 256, 3840, ''),
  ('Supermicro', 'SYS-420GP-TNR', 4, '2x Xeon Platinum 8358 (32C)', 1024, 15360, 'GPU サーバー (A100 x4)'),
  ('HP', 'ProLiant DL380 Gen10', 2, '2x Xeon Gold 5218 (16C)', 384, 7680, ''),
  ('Lenovo', 'ThinkSystem SR650 V2', 2, '2x Xeon Gold 6326 (16C)', 256, 3840, ''),
  ('Intel', 'NUC 13 Pro', 1, 'Core i7-1360P (12C)', 64, 2000, '小型。ラボ用'),
  ('Raspberry Pi', 'Raspberry Pi 5', 1, 'BCM2712 (4C)', 8, 256, ''),
  ('Synology', 'RS3621xs+', 2, 'Xeon D-1541', 64, 196000, '12 ベイ NAS'),
  ('Synology', 'DS923+', 1, 'Ryzen R1600', 32, 32000, '4 ベイ NAS'),
  ('Cisco', 'Catalyst 9300-48P', 1, '', null, null, 'コアスイッチ'),
  ('Ubiquiti', 'USW-Pro-48-PoE', 1, '', null, null, 'アクセススイッチ'),
  ('MikroTik', 'CRS326-24G-2S+', 1, '', null, null, 'ラボ用スイッチ'),
  ('Fortinet', 'FortiGate 200F', 1, '', null, null, 'FW'),
  ('Fortinet', 'FortiGate 60F', 1, '', null, null, '小規模拠点 FW');

-- 全社共通のプレフィックス
insert into prefixes (prefix, description, tenant_id, status) values
  ('10.0.0.0/8', '社内全体。拠点ごとに /16', (select id from tenants where name = '社内IT'), 'active'),
  ('192.168.100.0/24', 'WireGuard VPN', (select id from tenants where name = '社内IT'), 'active'),
  ('172.17.0.0/16', '旧 Docker bridge。廃止予定', null, 'deprecated'),
  ('203.0.113.0/24', '公開アドレス。拠点ごとに /29', null, 'active');

create function pg_temp.mkdev(name text, site uuid, tenant uuid, model text, os text, status text, pos int, descr text, token text default null) returns uuid language plpgsql as $$
declare did uuid; inst date := date '2019-06-01' + pg_temp.r(name || 'inst', 2600);
begin
  insert into devices (name, site_id, tenant_id, device_type_id, os, status, rack_position, description, serial, agent_token, installed_at, warranty_until)
  values (name, site, tenant, (select t.id from device_types t where t.model = mkdev.model), os, status, pos, descr,
          upper(substr(md5(name || 'sn'), 1, 7)), token, inst, inst + (case pg_temp.r(name || 'w', 3) when 0 then interval '3 years' else interval '5 years' end))
  returning devices.id into did;
  return did;
end $$;

create function pg_temp.mkif(dev uuid, vm uuid, name text, kind text default 'ethernet') returns uuid language sql as $$
  insert into interfaces (device_id, vm_id, name, mac, kind) values (dev, vm, name, pg_temp.mac(coalesce(dev, vm)::text || name), kind) returning id $$;

create function pg_temp.mkip(ifid uuid, addr inet, dns text, tenant uuid, status text default 'active') returns void language sql as $$
  insert into ip_addresses (interface_id, address, dns_name, tenant_id, status) values (ifid, addr, dns, tenant, status) $$;

create function pg_temp.mklink(a uuid, b uuid, kind text default 'ethernet') returns void language sql as $$
  insert into links (a_interface_id, b_interface_id, kind) values (a, b, kind) $$;

-- S.M.A.R.T. 付きディスク。health はシリアルから決定的に決まる(約 4% 故障、約 3% 未取得)
create function pg_temp.mkdisk(dev uuid, vm uuid, name text, kind text, size int, model text, inst date) returns void language plpgsql as $$
declare serial text := upper(substr(md5(coalesce(dev, vm)::text || name), 1, 12));
        hours int := greatest(0, (current_date - inst)) * 24 * (90 + pg_temp.r(serial || 'h', 10)) / 100;
        health text := case when kind = 'virtual' then 'unknown' when pg_temp.r(serial, 25) = 0 then 'failed' when pg_temp.r(serial, 33) = 0 then 'unknown' else 'passed' end;
        smart jsonb := '{}';
begin
  if health in ('passed', 'failed') then
    smart := case kind
      when 'nvme' then jsonb_build_object('percentage_used', least(100, hours / 500), 'media_errors', case health when 'failed' then 12 + pg_temp.r(serial, 90) else 0 end, 'available_spare', 100 - hours / 2000, 'data_written_tb', round((hours * 0.03)::numeric, 1))
      else jsonb_build_object('reallocated_sectors', case health when 'failed' then 40 + pg_temp.r(serial, 2000) else 0 end, 'pending_sectors', case health when 'failed' then pg_temp.r(serial || 'p', 30) else 0 end, 'uncorrectable_sectors', 0, 'crc_errors', pg_temp.r(serial || 'c', 3)) end;
  end if;
  insert into disks (device_id, vm_id, name, serial, model, size_gb, kind, health, temperature_c, power_on_hours, smart, last_seen, installed_at, warranty_until)
  values (dev, vm, name, serial, model, size, kind, health,
          case when health = 'unknown' then null else (case kind when 'hdd' then 30 when 'nvme' then 38 else 27 end) + pg_temp.r(serial || 't', 16) end,
          case when health = 'unknown' then null else hours end, smart,
          case when health = 'unknown' then null else now() - (pg_temp.r(serial || 's', 30) || ' seconds')::interval end,
          inst, case when kind = 'virtual' then null else inst + interval '5 years' end);
end $$;

do $$
declare
  s record; sid uuid; tid uuid; dev_tenant uuid;
  fw uuid; core uuid; nas uuid; hv uuid; vm uuid; app uuid; pi uuid;
  fw_lan uuid; core_up uuid; acc_up uuid; a uuid; b uuid;
  acc uuid[]; acc_if uuid[]; acc_port int[];
  i int; j int; k int; n int; host int; vhost int; vmn int := 0; cport int;
  hvname text; vmname text; role text; proj text; vos text; hvinst date; token text;
  roles text[] := array['docker', 'docker', 'k8s', 'docker', 'db', 'dev', 'docker', 'win', 'docker', 'docker'];
  oss text[] := array['Ubuntu 24.04', 'Debian 12', 'Rocky Linux 9', 'AlmaLinux 9', 'Ubuntu 22.04', 'Alpine Linux 3.20'];
  projects text[] := array['web', 'monitoring', 'git', 'media', 'home', 'auth', 'cloud', 'net', 'ci', 'chat', 'ai', 'registry'];
  svc record;
begin
  for s in select * from (values
    ('東京本社', 'tyo', 1, 6, 3, 'PowerEdge R750', 'Catalyst 9300-48P', 'USW-Pro-48-PoE', 'FortiGate 200F', 'RS3621xs+'),
    ('大阪支社', 'osa', 2, 3, 2, 'PowerEdge R640', 'Catalyst 9300-48P', 'USW-Pro-48-PoE', 'FortiGate 200F', 'DS923+'),
    ('北海道DC', 'hok', 3, 4, 2, 'ProLiant DL380 Gen10', 'Catalyst 9300-48P', 'USW-Pro-48-PoE', 'FortiGate 200F', 'RS3621xs+'),
    ('自宅ラボ', 'lab', 4, 2, 1, 'NUC 13 Pro', 'CRS326-24G-2S+', 'CRS326-24G-2S+', 'FortiGate 60F', 'DS923+'),
    ('顧客A拠点', 'ca', 5, 2, 1, 'ThinkSystem SR650 V2', 'Catalyst 9300-48P', 'USW-Pro-48-PoE', 'FortiGate 60F', 'DS923+')
  ) v(name, slug, idx, hvs, accs, hv_type, core_type, acc_type, fw_type, nas_type) order by idx loop
    select id, tenant_id into sid, tid from sites where name = s.name;
    host := 10; vhost := 10;

    -- プレフィックス(拠点 /16 とその下の /24)
    insert into prefixes (prefix, description, site_id, tenant_id, status) values
      (format('10.%s.0.0/16', s.idx)::cidr, s.name || ' 全体', sid, tid, 'active'),
      (format('10.%s.0.0/24', s.idx)::cidr, '管理 (mgmt)', sid, tid, 'active'),
      (format('10.%s.10.0/24', s.idx)::cidr, '物理サーバー', sid, tid, 'active'),
      (format('10.%s.20.0/24', s.idx)::cidr, 'VM', sid, tid, 'active'),
      (format('10.%s.99.0/24', s.idx)::cidr, '将来拡張用', sid, tid, 'reserved'),
      (format('203.0.113.%s/29', s.idx * 8)::cidr, s.name || ' 公開 IP', sid, tid, 'active');
    if s.slug = 'lab' then
      insert into prefixes (prefix, description, site_id, tenant_id) values (format('10.%s.30.0/24', s.idx)::cidr, 'IoT (Zigbee GW, センサー)', sid, tid);
    end if;

    -- FW とコアスイッチ
    fw := pg_temp.mkdev(s.slug || '-fw1', sid, tid, s.fw_type, 'FortiOS 7.4', 'active', 42, 'インターネット境界');
    a := pg_temp.mkif(fw, null, 'wan1');
    perform pg_temp.mkip(a, format('203.0.113.%s/29', s.idx * 8 + 1)::inet, format('gw.%s.example.jp', s.slug), tid);
    fw_lan := pg_temp.mkif(fw, null, 'lan1');
    perform pg_temp.mkip(fw_lan, format('10.%s.0.1/24', s.idx)::inet, format('gw.%s.hako.local', s.slug), tid);
    core := pg_temp.mkdev(s.slug || '-core1', sid, tid, s.core_type, case when s.core_type like 'Catalyst%' then 'IOS-XE 17.9' else 'RouterOS 7.16' end, 'active', 41, 'コアスイッチ');
    a := pg_temp.mkif(core, null, 'mgmt0');
    perform pg_temp.mkip(a, format('10.%s.0.2/24', s.idx)::inet, format('core1.%s.hako.local', s.slug), tid);
    core_up := pg_temp.mkif(core, null, 'Gi1/0/1');
    perform pg_temp.mklink(core_up, fw_lan);
    if s.slug = 'tyo' then
      a := pg_temp.mkif(core, null, 'Te1/1/1', 'fiber');
    end if;
    if s.slug = 'hok' then
      b := pg_temp.mkif(core, null, 'Te1/1/1', 'fiber');
      -- 東京-北海道 の専用線
      perform pg_temp.mklink((select i.id from interfaces i join devices d on d.id = i.device_id where d.name = 'tyo-core1' and i.name = 'Te1/1/1'), b, 'fiber');
    end if;

    -- アクセススイッチ。各 1 本のアップリンクをコアへ
    acc := '{}'; acc_if := '{}'; acc_port := '{}';
    for i in 1..s.accs loop
      a := pg_temp.mkdev(format('%s-sw%s', s.slug, i), sid, tid, s.acc_type, case when s.acc_type like 'USW%' then 'UniFi OS 4.0' else 'RouterOS 7.16' end, 'active', 40 - i, format('ラック %s アクセススイッチ', i));
      acc := acc || a;
      b := pg_temp.mkif(a, null, 'mgmt');
      perform pg_temp.mkip(b, format('10.%s.0.%s/24', s.idx, 2 + i)::inet, format('sw%s.%s.hako.local', i, s.slug), tid);
      perform pg_temp.mklink(pg_temp.mkif(a, null, 'Port 48'), pg_temp.mkif(core, null, format('Gi1/0/%s', 1 + i)));
      acc_port := acc_port || 0;
    end loop;

    -- NAS
    nas := pg_temp.mkdev(s.slug || '-nas1', sid, tid, s.nas_type, 'DSM 7.2', 'active', 30, 'バックアップ・NFS');
    a := pg_temp.mkif(nas, null, 'eth0');
    perform pg_temp.mkip(a, format('10.%s.10.5/24', s.idx)::inet, format('nas1.%s.hako.local', s.slug), tid);
    acc_port[1] := acc_port[1] + 1;
    perform pg_temp.mklink(a, pg_temp.mkif(acc[1], null, 'Port ' || acc_port[1]));
    for i in 1..(case s.nas_type when 'RS3621xs+' then 12 else 4 end) loop
      perform pg_temp.mkdisk(nas, null, '/dev/sd' || chr(96 + i), 'hdd', case s.nas_type when 'RS3621xs+' then 18000 else 8000 end,
        case s.nas_type when 'RS3621xs+' then 'WD Ultrastar DC HC550 18TB' else 'Seagate IronWolf 8TB' end,
        ((select installed_at from devices where id = nas) + (pg_temp.r(nas::text || i, 4) * interval '1 year'))::date);
    end loop;

    -- ハイパーバイザーと VM
    for i in 1..s.hvs loop
      hvname := format('%s-pve%s', s.slug, i);
      token := case when pg_temp.r(hvname || 'tok', 3) = 0 then 'tok-' || substr(md5(hvname), 1, 16) end;
      hv := pg_temp.mkdev(hvname, sid, tid, s.hv_type, 'Proxmox VE 8.2', case when s.slug = 'osa' and i = s.hvs then 'offline' else 'active' end,
        20 - i * 2, 'Proxmox クラスタ ' || s.slug, token);
      select installed_at into hvinst from devices where id = hv;
      a := pg_temp.mkif(hv, null, 'eno1');
      perform pg_temp.mkip(a, format('10.%s.10.%s/24', s.idx, host)::inet, format('%s.hako.local', hvname), tid);
      host := host + 1;
      k := 1 + (i - 1) % s.accs;
      acc_port[k] := acc_port[k] + 1;
      perform pg_temp.mklink(a, pg_temp.mkif(acc[k], null, 'Port ' || acc_port[k]));
      a := pg_temp.mkif(hv, null, 'eno2');  -- 予備(未接続)
      -- ブート NVMe ミラー + データ用
      perform pg_temp.mkdisk(hv, null, '/dev/nvme0n1', 'nvme', 960, 'Samsung PM9A3 960GB', hvinst);
      if s.hv_type <> 'NUC 13 Pro' then
        perform pg_temp.mkdisk(hv, null, '/dev/nvme1n1', 'nvme', 960, 'Samsung PM9A3 960GB', hvinst);
        for j in 1..(2 + pg_temp.r(hvname || 'd', 3)) loop
          perform pg_temp.mkdisk(hv, null, '/dev/sd' || chr(96 + j), 'ssd', 3840, 'Micron 5400 PRO 3.84TB', (hvinst + (pg_temp.r(hvname || j, 3) * interval '1 year'))::date);
        end loop;
      else
        perform pg_temp.mkdisk(hv, null, '/dev/sda', 'ssd', 2000, 'Crucial MX500 2TB', hvinst);
      end if;

      -- VM: 3〜6 台。role で OS とアプリ構成が決まる
      for j in 1..(3 + pg_temp.r(hvname || 'vm', 4)) loop
        vmn := vmn + 1;
        role := roles[1 + pg_temp.r(hvname || j, array_length(roles, 1))];
        vmname := format('%s-%s%s', s.slug, role, lpad(vmn::text, 2, '0'));
        vos := case role when 'win' then 'Windows Server 2022' when 'k8s' then 'Ubuntu 24.04' when 'db' then 'Rocky Linux 9' else oss[1 + pg_temp.r(vmname, array_length(oss, 1))] end;
        dev_tenant := case when role in ('dev', 'k8s') then (select id from tenants where name = '開発部') else tid end;
        token := case when role in ('docker', 'dev') then 'tok-' || substr(md5(vmname), 1, 16) end;
        insert into vms (name, device_id, tenant_id, status, vcpus, memory_mb, disk_gb, os, agent_token, description)
        values (vmname, hv, dev_tenant, case when pg_temp.r(vmname || 's', 15) = 0 then 'offline' when pg_temp.r(vmname || 's', 15) = 1 then 'planned' else 'active' end,
          2 * (1 + pg_temp.r(vmname || 'c', 4)), 2048 * (1 + pg_temp.r(vmname || 'm', 8)), 32 * (1 + pg_temp.r(vmname || 'd', 8)), vos, token,
          case role when 'k8s' then 'Kubernetes ノード' when 'db' then 'PostgreSQL 専用' when 'win' then 'AD / ファイルサーバー' when 'dev' then '開発者用' else 'Docker ホスト' end)
        returning id into vm;
        a := pg_temp.mkif(null, vm, 'eth0');
        perform pg_temp.mkip(a, format('10.%s.20.%s/24', s.idx, vhost)::inet,
          format('%s.hako.local', vmname), dev_tenant, case role when 'dev' then 'dhcp' else 'active' end);
        vhost := vhost + 1;
        perform pg_temp.mkdisk(null, vm, 'scsi0', 'virtual', (select disk_gb from vms where id = vm), 'QEMU HARDDISK', hvinst);

        if role = 'db' then
          insert into apps (name, vm_id, tenant_id, url, icon, description, process, ports, last_seen) values ('PostgreSQL (' || vmname || ')', vm, dev_tenant, 'postgres://' || vmname || ':5432', 'postgresql', '共有 DB クラスタ', 'postgres', '[{"port":5432,"proto":"tcp"}]', now());
        elsif role = 'win' then
          insert into apps (name, vm_id, tenant_id, url, description) values ('Active Directory (' || s.slug || ')', vm, dev_tenant, 'ldaps://' || vmname, 'ドメインコントローラー') on conflict (name) do nothing;
        elsif role = 'k8s' then
          insert into apps (name, vm_id, tenant_id, url, icon, description) values ('Kubernetes (' || vmname || ')', vm, dev_tenant, 'https://' || vmname || ':6443', 'kubernetes', 'k3s') ;
        elsif role in ('docker', 'dev') then
          -- compose プロジェクトを 1〜3 個。各プロジェクトを 1 アプリとして登録し、コンテナを紐づける
          for k in 0..pg_temp.r(vmname || 'p', 3) loop
            proj := projects[1 + (pg_temp.r(vmname || 'proj', 12) + k) % 12];
            insert into apps (name, vm_id, tenant_id, url, icon, description) values (format('%s (%s)', initcap(proj), vmname), vm, dev_tenant, format('https://%s.%s.hako.local', proj, s.slug),
              case proj when 'monitoring' then 'grafana' when 'git' then 'gitea' when 'media' then 'jellyfin' when 'home' then 'homeassistant' when 'auth' then 'authentik' when 'cloud' then 'nextcloud' when 'net' then 'traefikproxy' when 'ci' then 'gitlab' when 'chat' then 'matrix' when 'ai' then 'ollama' when 'registry' then 'vaultwarden' else 'nginx' end,
              'docker compose: ' || proj) returning id into app;
            for svc in select * from (values
              ('web', 'nginx', 'nginx:1.27', 80, ''), ('web', 'wordpress', 'wordpress:6.6-php8.3', 0, ''), ('web', 'db', 'mariadb:11', 0, ''),
              ('monitoring', 'grafana', 'grafana/grafana:11.2.0', 3000, ''), ('monitoring', 'prometheus', 'prom/prometheus:v2.54.1', 9090, ''), ('monitoring', 'alertmanager', 'prom/alertmanager:v0.27.0', 9093, 'prometheus'), ('monitoring', 'node-exporter', 'prom/node-exporter:v1.8.2', 9100, 'prometheus'),
              ('git', 'gitea', 'gitea/gitea:1.22', 3000, ''), ('git', 'db', 'postgres:16', 0, ''), ('git', 'runner', 'gitea/act_runner:0.2.11', 0, 'gitea'),
              ('media', 'jellyfin', 'jellyfin/jellyfin:10.9.11', 8096, ''), ('media', 'sonarr', 'lscr.io/linuxserver/sonarr:4.0.9', 8989, ''), ('media', 'radarr', 'lscr.io/linuxserver/radarr:5.11.0', 7878, ''), ('media', 'qbittorrent', 'lscr.io/linuxserver/qbittorrent:4.6.7', 8080, ''),
              ('home', 'homeassistant', 'ghcr.io/home-assistant/home-assistant:2024.10', 8123, 'homeassistant'), ('home', 'mosquitto', 'eclipse-mosquitto:2.0', 1883, 'eclipsemosquitto'), ('home', 'zigbee2mqtt', 'koenkk/zigbee2mqtt:1.40.2', 8080, ''), ('home', 'influxdb', 'influxdb:2.7', 8086, ''),
              ('auth', 'server', 'ghcr.io/goauthentik/server:2024.8.3', 9000, 'authentik'), ('auth', 'worker', 'ghcr.io/goauthentik/server:2024.8.3', 0, 'authentik'), ('auth', 'redis', 'redis:7-alpine', 0, ''), ('auth', 'db', 'postgres:16-alpine', 0, ''),
              ('cloud', 'nextcloud', 'nextcloud:30', 8080, ''), ('cloud', 'db', 'postgres:16', 0, ''), ('cloud', 'redis', 'redis:7', 0, ''), ('cloud', 'immich', 'ghcr.io/immich-app/immich-server:v1.117.0', 2283, 'immich'),
              ('net', 'pihole', 'pihole/pihole:2024.07.0', 53, ''), ('net', 'traefik', 'traefik:v3.1', 443, ''), ('net', 'uptime-kuma', 'louislam/uptime-kuma:1.23.15', 3001, 'uptimekuma'), ('net', 'wireguard', 'lscr.io/linuxserver/wireguard:1.0.20210914', 51820, ''),
              ('ci', 'gitlab', 'gitlab/gitlab-ce:17.4.1-ce.0', 443, ''), ('ci', 'runner', 'gitlab/gitlab-runner:v17.4.0', 0, 'gitlab'), ('ci', 'minio', 'minio/minio:RELEASE.2024-09-22T00-33-43Z', 9001, ''), ('ci', 'jenkins', 'jenkins/jenkins:2.479-lts', 8080, ''),
              ('chat', 'synapse', 'matrixdotorg/synapse:v1.116.0', 8008, 'matrix'), ('chat', 'element', 'vectorim/element-web:v1.11.80', 80, 'element'), ('chat', 'db', 'postgres:16', 0, ''), ('chat', 'misskey', 'misskey/misskey:2024.9.0', 3000, ''),
              ('ai', 'ollama', 'ollama/ollama:0.3.12', 11434, ''), ('ai', 'open-webui', 'ghcr.io/open-webui/open-webui:v0.3.32', 8080, ''), ('ai', 'n8n', 'n8nio/n8n:1.62.1', 5678, ''),
              ('registry', 'harbor-core', 'goharbor/harbor-core:v2.11.1', 0, ''), ('registry', 'harbor-db', 'goharbor/harbor-db:v2.11.1', 0, 'postgresql'), ('registry', 'vaultwarden', 'vaultwarden/server:1.32.1', 80, 'vaultwarden'), ('registry', 'portainer', 'portainer/portainer-ce:2.21.3', 9443, '')
            ) c(project, service, image, port, icon) where c.project = proj loop
              cport := pg_temp.r(vmname || svc.service, 100);
              insert into containers (name, vm_id, app_id, image, state, ports, compose_project, compose_service, icon, last_seen)
              values (format('%s-%s-1', proj, svc.service), vm, app, svc.image,
                case when (select status from vms where id = vm) <> 'active' then 'absent' when cport < 6 then 'exited' when cport < 9 then 'restarting' else 'running' end,
                case when svc.port = 0 then '[]'::jsonb else jsonb_build_array(jsonb_build_object('host', svc.port, 'container', svc.port, 'proto', case svc.port when 51820 then 'udp' else 'tcp' end)) end,
                proj, svc.service, svc.icon,
                case when (select status from vms where id = vm) <> 'active' then now() - interval '3 days' else now() - (cport || ' seconds')::interval end);
            end loop;
          end loop;
        end if;
      end loop;
    end loop;

    -- ラボには Raspberry Pi と GPU サーバーも
    if s.slug = 'lab' then
      for i in 1..3 loop
        pi := pg_temp.mkdev(format('lab-pi%s', i), sid, tid, 'Raspberry Pi 5', 'Raspberry Pi OS 12', case i when 3 then 'planned' else 'active' end, null,
          case i when 1 then 'Pi-hole / DNS' when 2 then 'Zigbee ゲートウェイ' else '予備' end, 'tok-pi' || i);
        a := pg_temp.mkif(pi, null, 'eth0');
        perform pg_temp.mkip(a, format('10.%s.30.%s/24', s.idx, 10 + i)::inet, format('pi%s.lab.hako.local', i), tid);
        acc_port[1] := acc_port[1] + 1;
        perform pg_temp.mklink(a, pg_temp.mkif(acc[1], null, 'Port ' || acc_port[1]));
        perform pg_temp.mkdisk(pi, null, '/dev/mmcblk0', 'ssd', 256, 'SanDisk Extreme microSDXC 256GB', (select installed_at from devices where id = pi));
        if i = 1 then
          insert into apps (name, tenant_id, url, icon, description) values ('Pi-hole (lab)', tid, 'http://pi1.lab.hako.local/admin', 'pihole', 'ラボの DNS');
          insert into containers (name, device_id, app_id, image, state, ports, compose_project, compose_service, last_seen)
          values ('pihole-1', pi, (select id from apps where name = 'Pi-hole (lab)'), 'pihole/pihole:2024.07.0', 'running', '[{"host":53,"container":53,"proto":"udp"},{"host":80,"container":80,"proto":"tcp"}]', 'pihole', 'pihole', now());
        elsif i = 2 then
          insert into containers (name, device_id, image, state, ports, compose_project, compose_service, icon, last_seen) values
            ('home-zigbee2mqtt-1', pi, 'koenkk/zigbee2mqtt:1.40.2', 'running', '[{"host":8080,"container":8080,"proto":"tcp"}]', 'home', 'zigbee2mqtt', '', now()),
            ('home-mosquitto-1', pi, 'eclipse-mosquitto:2.0', 'running', '[{"host":1883,"container":1883,"proto":"tcp"}]', 'home', 'mosquitto', 'eclipsemosquitto', now());
        end if;
      end loop;
      hv := pg_temp.mkdev('lab-gpu1', sid, tid, 'SYS-420GP-TNR', 'Ubuntu 22.04', 'active', 10, 'A100 x4。学習ジョブ用', 'tok-gpu1');
      a := pg_temp.mkif(hv, null, 'enp1s0f0');
      perform pg_temp.mkip(a, format('10.%s.10.50/24', s.idx)::inet, 'gpu1.lab.hako.local', tid);
      acc_port[1] := acc_port[1] + 1;
      perform pg_temp.mklink(a, pg_temp.mkif(acc[1], null, 'Port ' || acc_port[1]));
      for j in 1..4 loop
        perform pg_temp.mkdisk(hv, null, '/dev/nvme' || (j - 1) || 'n1', 'nvme', 3840, 'Kioxia CM6-R 3.84TB', (select installed_at from devices where id = hv));
      end loop;
      insert into apps (name, tenant_id, url, icon, description) values ('Ollama (gpu1)', tid, 'http://gpu1.lab.hako.local:11434', 'ollama', 'LLM 推論');
      insert into containers (name, device_id, app_id, image, state, ports, compose_project, compose_service, last_seen) values
        ('ai-ollama-1', hv, (select id from apps where name = 'Ollama (gpu1)'), 'ollama/ollama:0.3.12', 'running', '[{"host":11434,"container":11434,"proto":"tcp"}]', 'ai', 'ollama', now()),
        ('ai-open-webui-1', hv, (select id from apps where name = 'Ollama (gpu1)'), 'ghcr.io/open-webui/open-webui:v0.3.32', 'running', '[{"host":3000,"container":8080,"proto":"tcp"}]', 'ai', 'open-webui', now()),
        ('jupyter-1', hv, null, 'quay.io/jupyter/pytorch-notebook:cuda12-python-3.11', 'exited', '[{"host":8888,"container":8888,"proto":"tcp"}]', '', '', now() - interval '2 hours');
    end if;

    -- 大阪には退役済みの旧サーバーを 1 台残す
    if s.slug = 'osa' then
      hv := pg_temp.mkdev('osa-old1', sid, tid, 'PowerEdge R640', 'VMware ESXi 6.7', 'decommissioned', 2, '2018 年導入。撤去待ち');
      update devices set installed_at = '2018-04-01', warranty_until = '2021-03-31' where id = hv;
      perform pg_temp.mkdisk(hv, null, '/dev/sda', 'hdd', 1200, 'Seagate Savvio 1.2TB', '2018-04-01');
    end if;
  end loop;

  -- 予約・未割当の IP をいくつか
  insert into ip_addresses (address, dns_name, status, description, tenant_id) values
    ('10.1.20.200/24', 'vip-k8s.tyo.hako.local', 'reserved', 'k8s API VIP', (select id from tenants where name = '開発部')),
    ('10.1.20.201/24', 'vip-db.tyo.hako.local', 'reserved', 'PostgreSQL VIP', (select id from tenants where name = '社内IT')),
    ('192.168.100.1/24', 'vpn.hako.local', 'active', 'WireGuard サーバー', (select id from tenants where name = '社内IT')),
    ('203.0.113.10/29', 'www.example.jp', 'active', '公開 Web (NAT → tyo traefik)', (select id from tenants where name = '社内IT'));
end $$;

-- DNS: IP 作成時に一時列 dns_name に入れた名前からゾーンと A レコードを作り、アプリの URL のホスト名を CNAME にする(同じ名前は 1 つだけ)
insert into dns_zones (name, description)
select distinct regexp_replace(dns_name, '^[^.]+\.', ''), '' from ip_addresses where dns_name like '%.%';
insert into dns_records (zone_id, name, type, ip_address_id)
select z.id, left(i.dns_name, length(i.dns_name) - length(z.name) - 1), case family(i.address) when 4 then 'A' else 'AAAA' end, i.id
from ip_addresses i join dns_zones z on i.dns_name like '%.' || z.name and position('.' in left(i.dns_name, length(i.dns_name) - length(z.name) - 1)) = 0;
insert into dns_records (zone_id, name, type, value, app_id)
select distinct on (z.id, h.label) z.id, h.label, 'CNAME', v.name || '.hako.local', a.id
from apps a join vms v on v.id = a.vm_id
cross join lateral (select split_part(substring(a.url from '^https?://([^/:]+)'), '.', 1) label, substring(substring(a.url from '^https?://([^/:]+)') from '^[^.]+\.(.*)$') zone) h
join dns_zones z on z.name = h.zone
order by z.id, h.label, a.name;
update dns_zones z set tenant_id = (select tenant_id from ip_addresses i join dns_records r on r.ip_address_id = i.id where r.zone_id = z.id and i.tenant_id is not null group by 1 order by count(*) desc limit 1);
alter table ip_addresses drop column dns_name;

-- コンテナを使わずデバイス上で直接動くアプリの例(agent の services 報告で作られるのと同じ形)
insert into apps (name, device_id, tenant_id, process, ports, last_seen, description)
select 'unbound (' || d.name || ')', d.id, d.tenant_id, 'unbound', '[{"port":53,"proto":"tcp"}]', now(), 'キャッシュ DNS(apt でインストール)'
from devices d where d.name = 'lab-pi2';

-- アプリ依存: 同じサイト内で CI → 共有 PostgreSQL、traefik(Net) → 各 Web アプリ、各 Web アプリ → Auth(SSO)。依存先は種類ごとに 1 つ
with s as (select a.id, split_part(a.name, ' (', 1) n, d.site_id from apps a join vms v on v.id = a.vm_id join devices d on d.id = v.device_id)
insert into app_deps (app_id, depends_on_id, kind)
select distinct on (x.id, y.n) x.id, y.id, r.kind
from (values ('Ci', 'PostgreSQL', 'db'), ('Net', 'Web', 'backend'), ('Net', 'Git', 'backend'), ('Net', 'Cloud', 'backend'), ('Net', 'Chat', 'backend'),
             ('Git', 'Auth', 'auth'), ('Cloud', 'Auth', 'auth'), ('Chat', 'Auth', 'auth')) r(src, dst, kind)
join s x on x.n = r.src
join s y on y.n = r.dst and y.site_id = x.site_id
order by x.id, y.n, y.id;

commit;

select 'tenants' t, count(*) from tenants union all select 'sites', count(*) from sites union all select 'device_types', count(*) from device_types
union all select 'devices', count(*) from devices union all select 'vms', count(*) from vms union all select 'apps', count(*) from apps
union all select 'containers', count(*) from containers union all select 'interfaces', count(*) from interfaces union all select 'links', count(*) from links
union all select 'prefixes', count(*) from prefixes union all select 'ip_addresses', count(*) from ip_addresses union all select 'disks', count(*) from disks
union all select 'app_deps', count(*) from app_deps union all select 'dns_zones', count(*) from dns_zones union all select 'dns_records', count(*) from dns_records;
