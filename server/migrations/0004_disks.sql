create table disks (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  description text not null default '',
  -- /dev/sda, nvme0n1 など(手入力なら任意)
  name text not null,
  device_id uuid references devices(id) on delete cascade,
  vm_id uuid references vms(id) on delete cascade,
  serial text not null default '',
  model text not null default '',
  size_gb int,
  kind text not null default 'unknown' check (kind in ('hdd','ssd','nvme','virtual','unknown')),
  health text not null default 'unknown' check (health in ('passed','failed','unknown','absent')),
  temperature_c int,
  power_on_hours int,
  smart jsonb not null default '{}',
  last_seen timestamptz,
  check ((vm_id is null) <> (device_id is null))
);
create unique index on disks (device_id, serial) where device_id is not null;
create unique index on disks (vm_id, serial) where vm_id is not null;
