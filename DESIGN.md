# Hako 設計書

NetBox 風の IT 資産管理。NetBox より少ない画面で、デバイス・VM・コンテナ・リンク・IP を一つに管理し、図で見る。

## 構成

```
server/   Rust (axum + sqlx/PostgreSQL)  REST API  :8080
agent/    Rust (bollard)  VM/デバイス上で Docker を読み取り server へ定期送信
web/      TanStack Start (React)  UI  :3000  API へは server function 経由でアクセス
docker-compose.yml  db(postgres:17) + server + web
```

原則: 最小実装。抽象化・ラッパー・設定項目・将来用コードは足さない。リソースごとの個別コードは書かず、汎用 CRUD + 設定テーブルで済ませる。

## DB スキーマ(`server/migrations/0001_init.sql`、これが唯一の正)

全テーブル共通: `id uuid primary key default gen_random_uuid()`, `created_at timestamptz not null default now()`, `description text not null default ''`。
下記では共通列を省略する。`→ X` は `uuid references X(id)`。

```sql
tenants      (name text not null unique)
sites        (name text not null unique, tenant_id → tenants on delete set null, address text not null default '')
device_types (manufacturer text not null, model text not null, u_height int not null default 1,
              cpu text not null default '', memory_gb int, storage_gb int, unique(manufacturer, model))
devices      (name text not null unique, site_id → sites on delete restrict not null,
              tenant_id → tenants on delete set null, device_type_id → device_types on delete restrict,
              serial text not null default '', status text not null default 'active'
                check (status in ('active','planned','offline','decommissioned')),
              rack_position int, cpu text, memory_gb int, storage_gb int,   -- device_types の上書き。null なら型番の値
              agent_token text unique)
vms          (name text not null unique, device_id → devices on delete set null, tenant_id → tenants on delete set null,
              status text not null default 'active' check (同上), vcpus int, memory_mb int, disk_gb int,
              os text not null default '', agent_token text unique)
apps         (name text not null unique, tenant_id → tenants on delete set null, vm_id → vms on delete set null,
              url text not null default '')
containers   (name text not null, vm_id → vms on delete cascade, device_id → devices on delete cascade,
              app_id → apps on delete set null, image text not null default '', state text not null default 'unknown',
              ports jsonb not null default '[]', compose_project text not null default '',
              compose_service text not null default '', last_seen timestamptz,
              check ((vm_id is null) <> (device_id is null)))
  unique index (vm_id, name) where vm_id is not null / (device_id, name) where device_id is not null
interfaces   (name text not null, device_id → devices on delete cascade, vm_id → vms on delete cascade,
              mac text not null default '', kind text not null default 'ethernet',
              check ((vm_id is null) <> (device_id is null)))
  unique index (device_id, name) where device_id is not null / (vm_id, name) where vm_id is not null
links        (a_interface_id → interfaces on delete cascade not null unique,
              b_interface_id → interfaces on delete cascade not null unique,
              kind text not null default 'ethernet', check (a_interface_id <> b_interface_id))
prefixes     (prefix cidr not null unique, site_id → sites on delete set null, tenant_id → tenants on delete set null,
              status text not null default 'active' check (status in ('active','reserved','deprecated')))
ip_addresses (address inet not null unique, tenant_id → tenants on delete set null,
              interface_id → interfaces on delete set null,   -- dns_name は 0009 で削除(DNS 名は dns_records)
              status text not null default 'active' check (status in ('active','reserved','deprecated','dhcp')))
```

`ports` の形: `[{"host": 8080, "container": 80, "proto": "tcp"}]`

## API(server)

### 汎用 CRUD

対象テーブル(固定リスト): tenants, sites, device_types, devices, vms, apps, containers, interfaces, links, prefixes, ip_addresses

| Method | Path | 説明 |
|---|---|---|
| GET | `/api/{table}` | 一覧。配列を返す。クエリ: `?{col}={value}` は `{col}::text = value` の等価フィルタ(複数可、AND)、`?q=` は行全体 `t::text ILIKE '%q%'`。並び: name > prefix > address > created_at のうち最初に存在する列 |
| GET | `/api/{table}/{id}` | 1件 |
| POST | `/api/{table}` | 作成。body は列名→値の JSON。201 で作成行を返す |
| PATCH | `/api/{table}/{id}` | 部分更新。body に含まれる列だけ更新。更新後の行を返す |
| DELETE | `/api/{table}/{id}` | 204 |

実装方針(リソース別コードを書かない):

- 起動時に `information_schema.columns` から各テーブルの列名を読み、列ホワイトリストにする。未知のテーブル・列は 400。識別子は `"..."` で引用。
- 行の読み出しは `select to_jsonb(t) from {table} t ...` で JSON のまま返す(inet/cidr/uuid/timestamptz は文字列になる)。
- 作成: `insert into t (c1,c2) select c1,c2 from jsonb_populate_record(null::t, $1) returning to_jsonb(t)`。列は body のキーのうちホワイトリストにあるものだけ。`id`, `created_at` は無視。
- 更新: `update t set (c1,c2) = (select c1,c2 from jsonb_populate_record(null::t, $1)) where id = $2 returning to_jsonb(t)`。
- エラーは `{"error": "<PG のメッセージ>"}`。PG SQLSTATE → HTTP: 23505(unique)/23503(fk) → 409、23502/23514/22xxx(not null/check/型) → 400、該当なし → 404、その他 → 500。
- 認証なし(LAN 内利用前提)。CORS は不要(web は server function 経由で叩く)。

### IPAM

`GET /api/prefixes/{id}/ips` →

```json
{
  "prefix": {…prefixes の行…},
  "size": 254,              // ホストアドレス数(IPv4 /31,/32 と IPv6 はアドレス総数。ネットワーク/ブロードキャストを除く通常 IPv4 は -2)
  "used": 12,               // address <<= prefix の ip_addresses 件数
  "children": [ …prefixes の行(prefix << 親 prefix)… ],
  "ips": [ …ip_addresses の行(address <<= prefix、address 順)… ],
  "available": ["10.0.0.3/24", "10.0.0.5/24", …]   // 未使用の先頭 10 個。prefix 長付き
}
```

`available` の計算は Rust 側(`ipnet`)で行い、純関数にして単体テストを 1 つ書く(IPv4 /24、/31、使用済み飛び飛びのケース)。

### エージェント受信

`POST /api/agent/report`、ヘッダ `Authorization: Bearer <token>`。
token を `vms.agent_token`、次に `devices.agent_token` で検索し、見つからなければ 401。

```json
{ "containers": [
  { "name": "nginx", "image": "nginx:1.27", "state": "running",
    "ports": [{"host": 8080, "container": 80, "proto": "tcp"}],
    "compose_project": "web", "compose_service": "nginx" }
] }
```

処理: 1 トランザクションで
1. 各コンテナを `insert … on conflict (vm_id, name) where vm_id is not null do update set image, state, ports, compose_project, compose_service, last_seen = now()`(device の場合は device_id 側のインデックス)。`app_id` は触らない。
2. 報告に無い同ホストのコンテナは `state = 'absent'`。
3. `{"updated": n}` を返す。

### 起動

`DATABASE_URL`、`PORT`(既定 8080)。起動時に `sqlx::migrate!` を実行。sqlx はマクロでなく `sqlx::query` を使う(ビルド時に DB 不要にする)。

## agent

env: `HAKO_URL`(例 `http://hako:8080`)、`HAKO_TOKEN`、`INTERVAL_SECS`(既定 30)、`DOCKER_HOST`(bollard 既定)。
`INTERVAL_SECS` ごとに `list_containers(all=true)` を取り、上記 JSON にして POST。失敗はログに出して次回へ。
name は先頭の `/` を除いたもの。compose_project/service はラベル `com.docker.compose.project` / `com.docker.compose.service`。
ports は `Port { public_port, private_port, typ }` から、`public_port` が無いものも `host: null` で含める。

## web

### API アクセス

`src/api.ts` に server function を 1 つ:

```ts
export const api = createServerFn({ method: 'POST' })
  .validator((d: { method: 'GET'|'POST'|'PATCH'|'DELETE'; path: string; body?: unknown }) => d)
  .handler(async ({ data }) => fetch(`${process.env.API_URL ?? 'http://localhost:8080'}${data.path}`, …))
```

ステータスが 2xx 以外なら `{error}` の `error` を throw。UI はエラー文字列をフォーム上部に赤字で出す。

### リソース定義 `src/resources.ts`

全画面はこの定義から生成する。リソースごとの画面コードを書かない。

```ts
type Field = {
  key: string; label: string;
  type: 'text' | 'textarea' | 'number' | 'select' | 'ref' | 'json';
  options?: string[];      // select
  ref?: string;            // ref: 参照先 table
  required?: boolean;
  list?: boolean;          // 一覧に出す
};
type Resource = {
  table: string; title: string; fields: Field[];
  label: (row: any, refs: Record<string, any[]>) => string;   // 表示名。例 interfaces → "{device or vm name}/{name}"
  related?: { table: string; fk: string; title: string }[];   // 詳細画面の子一覧
};
```

定義する内容(列は上のスキーマどおり。`description` は全部 textarea、各 `*_id` は ref、status は select):

| table | label | related |
|---|---|---|
| tenants | name | sites, devices, vms, prefixes, ip_addresses |
| sites | name | devices, prefixes |
| device_types | `${manufacturer} ${model}` | devices |
| devices | name | vms(device_id), interfaces(device_id), containers(device_id) |
| vms | name | interfaces(vm_id), containers(vm_id), apps(vm_id) |
| apps | name | containers(app_id) |
| containers | name | なし |
| interfaces | `${owner}/${name}` | ip_addresses(interface_id), links は a/b 両方 |
| links | `${a label} ⇄ ${b label}` | なし |
| prefixes | prefix | (専用パネル、下記) |
| ip_addresses | address | なし |

### ルート

| Path | 内容 |
|---|---|
| `/` | 各リソースの件数とリンク。agent 未受信(`containers.state='absent'`)の数も出す |
| `/r/$table` | 一覧。`list: true` の列、検索ボックス(`q`)、URL の search params をそのままフィルタとして API に渡す(例 `/r/vms?device_id=…`)。「新規」ボタン。ref 列は参照先の label で表示。参照先一覧は loader でまとめて取得(規模が小さい前提、全件取得でよい) |
| `/r/$table/new` | 作成フォーム。search params を初期値にする(子一覧の「追加」から親 id を渡す)。`back=/r/{table}/{id}#{見出し}` があれば作成後と「戻る」でそこへ戻る(子一覧の「追加」と空き IP が付ける。この形以外は無視)。「続けて追加」にチェックすると、作成後も参照・選択肢を残して名前などを空にし、先頭の項目へフォーカスする |
| `/r/$table/$id` | 詳細 + 編集フォーム(同一画面、保存ボタン)+ 削除(confirm)。`related` の子一覧(各行は詳細へのリンク、「追加」リンクは `/r/{child}/new?{fk}={id}`)。devices/vms では `agent_token` の横に「生成」ボタン(`crypto.randomUUID()` をセット)。containers は compose_project ごとにグループ表示。prefixes では `/api/prefixes/{id}/ips` の結果で 使用率バー(used/size)・子プレフィックス・IP 一覧・空き IP(クリックで `/r/ip_addresses/new?address=…`) |
| `/topology` | 物理トポロジー図。ノード = devices と vms(vm は親 device のグループノード内、`parentId`)。エッジ = links(interface の所有者ノード同士、ラベル `ifA ⇄ ifB`)。クリックで詳細へ |
| `/hierarchy` | 階層図。Site → Device → VM → Container(App 名を container ラベルに付記)。コンテナを持たない App(バイナリ等で直接動くもの)は VM の下に App ノードとして出す。TB レイアウト |

図は `@dagrejs/dagre` で配置し、`src/components/Graph.tsx` が 1 枚の canvas に描く(数百ノードを DOM で描くとメモリを食うため)。画面外は描かず、倍率 0.35 未満では文字・アイコンを省く。ドラッグで移動、ホイールでズーム、クリックで詳細、矢印キーでノード移動(読み上げ用の aria-live あり)、ミニマップ。`Graph` 1 つに nodes/edges を渡す。両図ともデータは汎用 GET で取ってクライアントで組み立てる(専用 API は作らない)。

フォーム部品: `ref` は参照先一覧を検索付きコンボボックス(空 = null)。`scope` を持つ `ref` は他の入力(例: テナント)が入っていれば一致する候補だけ出し、候補を選ぶと空の親を埋め、親を変えて合わなくなった値は外す(apps の VM/デバイス・devices と prefixes のサイトはテナント、IP のインターフェースは持ち主のテナント、containers のアプリはホスト)。`excl` を持つ vm_id / device_id は片方を選ぶともう片方を外す。`json` は textarea に JSON 文字列、`number` は空なら null。送信前に `required` を確認。

スタイル: `src/styles.css` に最小限(テーブル、フォーム、ナビ、赤字エラー)。CSS フレームワークは入れない。左ナビに全リソースと 2 つの図へのリンク。

## 起動方法(README に書く)

```
docker compose up -d db
cd server && DATABASE_URL=postgres://hako:hako@localhost:5432/hako cargo run
cd web && pnpm install && pnpm dev          # API_URL 既定 http://localhost:8080
cd agent && HAKO_URL=http://localhost:8080 HAKO_TOKEN=<vm の agent_token> cargo run
```

本番は `docker compose up -d --build`(db, server, web。agent は各 VM で動かす)。

## スコープ外(今回は作らない)

認証・権限、ラック図、ケーブル長などの物理詳細、監査ログ、VRF、手動配置の保存、ページネーション。

## ロゴ(icon)

- `server/migrations/0002_icon.sql`: `apps`, `containers`, `device_types`, `devices`(`os` 列も追加), `vms` に `icon text not null default ''` を追加。値は同梱アイコンのスラッグ(例 `nginx`)か、`http` / `/` で始まる画像 URL。
- 同梱アイコン: `web/public/icons/{slug}.svg`。`web/scripts/icons.mjs` が devDependency の `simple-icons`(CC0)から、スクリプト内の厳選リストを `fill="#<brand hex>"` を付けてコピーし、スラッグ一覧を `web/src/icons.json` に書く。生成物はコミットする(オフライン・LAN 利用のため CDN は使わない)。
  - 初期リスト: proxmox docker nginx cloudflare kubernetes postgresql mysql mariadb redis mongodb traefikproxy caddy apache grafana prometheus gitea gitlab github portainer homeassistant jellyfin plex nextcloud vaultwarden bitwarden pihole adguard wireguard tailscale ubuntu debian archlinux alpinelinux fedora rockylinux almalinux opensuse centos linux apple raspberrypi truenas synology ubiquiti mikrotik cisco fortinet opnsense pfsense openwrt dell hp lenovo supermicro intel amd nvidia vmware minio elasticsearch kibana influxdb rabbitmq mqtt eclipsemosquitto zigbee2mqtt homebridge uptimekuma n8n ollama authentik keycloak immich sonarr radarr qbittorrent transmission mastodon misskey pleroma lemmy matrix element discord wordpress ghost jenkins drone argo ansible terraform vault consul nomad etcd nodedotjs python rust
- Field type `icon`: フォームは text input + `<datalist>`(スラッグ一覧)+ 24px プレビュー。
- 表示: `web/src/icons.ts` の `iconUrl(value, hint?)`。`value` が空なら `hint` から推定し、一覧にあればそれを使う。推定は `hint` の小文字化 → `containers.image` の場合はレジストリ/名前空間/タグを除いた basename(`ghcr.io/x/traefik:v3` → `traefik`)→ 別名表(`traefik→traefikproxy`, `postgres→postgresql`, `mongo→mongodb`, `node→nodedotjs`, `httpd→apache`, `mosquitto→eclipsemosquitto`, `pi-hole→pihole`)。`device_types` の hint は `manufacturer`、`devices` と `vms` は `os`、`apps` は `name`。
- 出す場所: 一覧のリンク列、詳細の h1、VM/デバイス詳細のコンテナグループ、階層図のノード(app/container/vm)、トポロジー図のデバイスノード(device_type の icon)。画像は 20px 程度、読み込み失敗時は非表示(`onError`)。

## 記憶媒体(disks)と S.M.A.R.T.

### スキーマ `server/migrations/0004_disks.sql`

```sql
disks (name text not null,                       -- /dev/sda, nvme0n1 など(手入力なら任意)
       device_id → devices on delete cascade, vm_id → vms on delete cascade, check ((vm_id is null) <> (device_id is null)),
       serial text not null default '', model text not null default '', size_gb int,
       kind text not null default 'unknown' check (kind in ('hdd','ssd','nvme','virtual','unknown')),
       health text not null default 'unknown' check (health in ('passed','failed','unknown','absent')),
       temperature_c int, power_on_hours int,
       smart jsonb not null default '{}', last_seen timestamptz)
  unique index (device_id, serial) where device_id is not null / (vm_id, serial) where vm_id is not null
```
共通列(id, created_at, description)あり。`smart` は主要属性だけの平坦な JSON:
`{"reallocated_sectors", "pending_sectors", "uncorrectable_sectors", "crc_errors", "percentage_used", "media_errors", "available_spare", "data_written_tb"}`(取れたキーのみ)。
汎用 CRUD の対象テーブルに `disks` を追加する。

### エージェント

報告 JSON に `disks` を追加(任意)。`containers` と同じ POST で送る。

```json
{ "containers": [...],
  "disks": [ { "name": "/dev/sda", "serial": "WD-XXXX", "model": "WDC WD40EFRX", "size_gb": 4000, "kind": "hdd",
               "health": "passed", "temperature_c": 34, "power_on_hours": 12345,
               "smart": { "reallocated_sectors": 0, "pending_sectors": 0 } } ] }
```

取得: `smartctl --scan-open --json` でデバイス一覧 → 各デバイスに `smartctl -a --json <name> -d <type>`。
- `smartctl` が無い/失敗 → `disks` キーを省略(コンテナ報告は続ける)。起動時に 1 回だけ警告ログ。
- 対応: model_name, serial_number(空なら name), user_capacity.bytes → size_gb, device.protocol が NVMe → nvme、rotation_rate 0 → ssd、>0 → hdd、不明 → unknown。smart_status.passed → passed/failed、無ければ unknown。temperature.current、power_on_time.hours。
- ATA: `ata_smart_attributes.table` から id 5→reallocated_sectors, 197→pending_sectors, 198→uncorrectable_sectors, 199→crc_errors(raw.value)。
- NVMe: `nvme_smart_health_information_log` から percentage_used, media_errors, available_spare, data_units_written×512000/1e12 → data_written_tb(小数 1 桁)。
- `sudo` は使わない(root で動かす前提。README に記載)。

### サーバー

`/api/agent/report` で `disks` があれば、ホストの (device_id|vm_id, serial) で upsert(name, model, size_gb, kind, health, temperature_c, power_on_hours, smart, last_seen=now())。`description` は触らない。報告に無い同ホストの disk は `health='absent'`。`disks` キー自体が無ければディスクは一切触らない。レスポンスは `{"updated": n, "disks": m}`。

### web

- リソース `disks`(タイトル「記憶媒体」)。一覧列: name, ホスト(device/vm), model, size_gb, kind, health(バッジ: passed 緑 / failed 赤 / unknown グレー / absent 黄), temperature_c。`smart` は type `json`(詳細ではキー/値の表で表示、フォームでは textarea)。
- devices / vms の related に `disks` を追加。
- ダッシュボード: `health='failed'` の件数を警告カード(agent 未受信コンテナと同列)。0 なら緑。
- 詳細の見出しに health バッジ。温度は `34 ℃`、通電時間は `12,345 h`、容量は `4.0 TB`/`500 GB` 表記。

## 使用年数・保証(devices / disks)

- `server/migrations/0005_lifecycle.sql`: `devices` と `disks` に `installed_at date`(使用開始日)、`warranty_until date`(保証期限)を追加。どちらも null 可。server の Rust コードは変更不要。
- Field type `date`: フォームは `<input type="date">`(空 = null)。一覧・詳細は `2023/04/01` 表記。
- 使用年数は保存せず画面で計算: `installed_at` から今日までを「3 年 4 か月」(1 年未満は「7 か月」、1 か月未満は「0 か月」)。一覧列「使用年数」、詳細見出しに `· 使用 3 年 4 か月`。
- 保証: `warranty_until` が過去なら赤バッジ「保証切れ」、90 日以内なら黄バッジ「保証残り 42 日」、それ以外は表示なし。一覧・詳細見出しに出す。
- ダッシュボード: 「保証切れ・期限間近」の警告カード(devices + disks の合計、0 なら緑)。クリック先は `/r/devices`(フィルタは無し、一覧のバッジで見分ける)。
- disks はエージェント upsert で `installed_at` / `warranty_until` を触らない(手入力値を保持)。

## コンテナ外で動くアプリ(バイナリ・サービス)

- `server/migrations/0007_app_host.sql`: `apps` に `device_id → devices on delete set null`(vm_id と排他)、`process text not null default ''`(agent が照合するプロセス名)、`ports jsonb not null default '[]'`(`[{"port": 5432, "proto": "tcp"}]`)、`last_seen timestamptz` を追加。unique index (vm_id, process) / (device_id, process)(process が空でないもの)。
- agent: `ss -Hltnp` で TCP の待ち受けを読み、ループバックのみ・コンテナ内(`/proc/<pid>/cgroup` に docker / containerd / kubepods)・システム系(sshd, systemd, systemd-resolve, rpcbind, dockerd, docker-proxy, containerd, kubelet)を除いて、プロセス名ごとに `services: [{"process": "postgres", "ports": [{"port": 5432, "proto": "tcp"}]}]` を報告。`ss` が無ければ省略。Docker に繋がらなければ `containers` を省略して報告を続ける。
- server: `containers` キーが無ければコンテナは触らない。`services` があれば、同じホスト・同じ process のアプリの ports / last_seen を更新し、無ければ `process (ホスト名)` で作る(名前が重複したら作らない)。報告から消えたアプリは残す(last_seen で古さが分かる)。
- web: apps のフォームに デバイス / プロセス / ポート / 最終受信。一覧・詳細のポートはアプリ自身の ports と紐付くコンテナの ports を合わせて出す。devices の related に apps。階層図ではコンテナを持たないアプリを VM またはデバイスの下に出す。

## DNS(台帳)

- `server/migrations/0008_dns.sql`: `dns_zones (name text not null unique, tenant_id → tenants)`、`dns_records (zone_id → dns_zones on delete cascade not null, name text not null default '@'(ゾーン内の相対名), type text check in (A, AAAA, CNAME, MX, TXT, PTR, SRV, NS), value text, ip_address_id → ip_addresses on delete set null, app_id → apps on delete set null, priority int, ttl int)`。check: value が空なら A/AAAA で IP アドレスを紐付けていること。汎用 CRUD の対象。実際の DNS サーバーには反映しない。
- web: IPAM グループに「DNS ゾーン」「DNS レコード」。レコードの表示名は FQDN(`name.zone`、@ はゾーン名)。一覧の「値」は空なら紐付けた IP を出す。ゾーン・IP アドレス・アプリ・テナントの詳細から関連レコードを辿れる。
- IP アドレスの DNS 名は、その IP を指す A / AAAA レコードが唯一の正。`server/migrations/0009_drop_ip_dns_name.sql` で `ip_addresses.dns_name` をレコードへ移して(足りないゾーンも作る。ドットの無い名前はそれ自体をゾーンにして @)列を削除。IP の一覧・詳細には紐付いたレコードの FQDN を出し、IP 詳細の「DNS レコード」から追加する。
- seed は IP 作成時だけ一時列 `dns_name` を使い、最後にレコードへ移して列を消す。アプリの URL のホスト名からは CNAME を作る。
- `server/build.rs`: migrations/ の追加・変更で server を再ビルドさせる(`sqlx::migrate!` が埋め込むため)。

## アプリ依存(app_deps)

- `server/migrations/0006_app_deps.sql`: `app_deps (app_id → apps not null, depends_on_id → apps not null, kind text not null default 'db' check (kind in ('db','backend','auth','cache','queue','other')), unique(app_id, depends_on_id), check (app_id <> depends_on_id))`。apps 削除で cascade。汎用 CRUD の対象テーブルに追加。
- web: リソース `app_deps`(タイトル「アプリ依存」、表示名 `依存元 → 依存先`)。apps の related に「依存先」(fk app_id)と「依存元」(fk depends_on_id)。
- 階層図: 依存元・依存先アプリの入口(ポートを公開しているコンテナ → 先頭コンテナ → App ノード)同士を破線で結び、kind をラベルにする。破線はノード右側の接続点から出入りし、レイアウト(dagre)には使わない。普段は隠し、アプリのノード(コンテナ・アプリ)にホバー/フォーカスしたときだけそのアプリの破線を出す。凡例の「アプリ依存」ボタンで全表示に切り替え、全表示では線ごとに右へ出る幅をずらして重ならないようにする。

## VM と LXC の区別

- `server/migrations/0010_vm_kind.sql`: `vms.kind text not null default 'vm' check (kind in ('vm','lxc'))`。LXC(システムコンテナ)は OS・IP・アプリを持つので VM と同じ表に入れる。Docker コンテナは従来どおり containers。
- web: vms のタイトルを「VM / LXC」にし、フォームと一覧に「種類」。一覧は `/r/vms?kind=lxc` で絞り込める。階層図・トポロジー図のノード 2 行目に `VM` / `LXC`(GNode の `kind`)を出す。
