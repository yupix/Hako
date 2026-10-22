-- アプリをデバイス上にも置けるようにし、agent が検出したプロセス(バイナリ・サービス)を記録する
alter table apps
  add column device_id uuid references devices(id) on delete set null,
  add column process text not null default '',   -- agent が照合するプロセス名。空なら手動登録のみ
  add column ports jsonb not null default '[]',  -- [{"port": 5432, "proto": "tcp"}]
  add column last_seen timestamptz,
  add check (vm_id is null or device_id is null);
create unique index on apps (vm_id, process) where vm_id is not null and process <> '';
create unique index on apps (device_id, process) where device_id is not null and process <> '';
