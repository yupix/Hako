-- DNS の台帳。実際の DNS サーバーには反映しない
create table dns_zones (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  description text not null default '',
  name text not null unique,                     -- example.jp(末尾のドットなし)
  tenant_id uuid references tenants(id) on delete set null
);
create table dns_records (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  description text not null default '',
  zone_id uuid not null references dns_zones(id) on delete cascade,
  name text not null default '@',                -- ゾーン内の相対名。@ はゾーン頂点
  type text not null default 'A' check (type in ('A','AAAA','CNAME','MX','TXT','PTR','SRV','NS')),
  value text not null default '',                -- レコードの値。A/AAAA で IP アドレスを紐付けたら空でよい
  ip_address_id uuid references ip_addresses(id) on delete set null,
  app_id uuid references apps(id) on delete set null,  -- この名前で提供しているアプリ
  priority int,                                  -- MX / SRV
  ttl int,                                       -- null ならゾーンの既定
  check (value <> '' or (type in ('A','AAAA') and ip_address_id is not null))
);
