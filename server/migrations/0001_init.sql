create table tenants (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  description text not null default '',
  name text not null unique
);

create table sites (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  description text not null default '',
  name text not null unique,
  tenant_id uuid references tenants(id) on delete set null,
  address text not null default ''
);

create table device_types (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  description text not null default '',
  manufacturer text not null,
  model text not null,
  u_height int not null default 1,
  cpu text not null default '',
  memory_gb int,
  storage_gb int,
  unique (manufacturer, model)
);

create table devices (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  description text not null default '',
  name text not null unique,
  site_id uuid not null references sites(id) on delete restrict,
  tenant_id uuid references tenants(id) on delete set null,
  device_type_id uuid references device_types(id) on delete restrict,
  serial text not null default '',
  status text not null default 'active' check (status in ('active','planned','offline','decommissioned')),
  rack_position int,
  -- device_types の上書き。null なら型番の値
  cpu text,
  memory_gb int,
  storage_gb int,
  agent_token text unique
);

create table vms (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  description text not null default '',
  name text not null unique,
  device_id uuid references devices(id) on delete set null,
  tenant_id uuid references tenants(id) on delete set null,
  status text not null default 'active' check (status in ('active','planned','offline','decommissioned')),
  vcpus int,
  memory_mb int,
  disk_gb int,
  os text not null default '',
  agent_token text unique
);

create table apps (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  description text not null default '',
  name text not null unique,
  tenant_id uuid references tenants(id) on delete set null,
  vm_id uuid references vms(id) on delete set null,
  url text not null default ''
);

create table containers (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  description text not null default '',
  name text not null,
  vm_id uuid references vms(id) on delete cascade,
  device_id uuid references devices(id) on delete cascade,
  app_id uuid references apps(id) on delete set null,
  image text not null default '',
  state text not null default 'unknown',
  ports jsonb not null default '[]',
  compose_project text not null default '',
  compose_service text not null default '',
  last_seen timestamptz,
  check ((vm_id is null) <> (device_id is null))
);
create unique index on containers (vm_id, name) where vm_id is not null;
create unique index on containers (device_id, name) where device_id is not null;

create table interfaces (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  description text not null default '',
  name text not null,
  device_id uuid references devices(id) on delete cascade,
  vm_id uuid references vms(id) on delete cascade,
  mac text not null default '',
  kind text not null default 'ethernet',
  check ((vm_id is null) <> (device_id is null))
);
create unique index on interfaces (device_id, name) where device_id is not null;
create unique index on interfaces (vm_id, name) where vm_id is not null;

create table links (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  description text not null default '',
  a_interface_id uuid not null unique references interfaces(id) on delete cascade,
  b_interface_id uuid not null unique references interfaces(id) on delete cascade,
  kind text not null default 'ethernet',
  check (a_interface_id <> b_interface_id)
);

create table prefixes (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  description text not null default '',
  prefix cidr not null unique,
  site_id uuid references sites(id) on delete set null,
  tenant_id uuid references tenants(id) on delete set null,
  status text not null default 'active' check (status in ('active','reserved','deprecated'))
);

create table ip_addresses (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  description text not null default '',
  address inet not null unique,
  tenant_id uuid references tenants(id) on delete set null,
  interface_id uuid references interfaces(id) on delete set null,
  dns_name text not null default '',
  status text not null default 'active' check (status in ('active','reserved','deprecated','dhcp'))
);
