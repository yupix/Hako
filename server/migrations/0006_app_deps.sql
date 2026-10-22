-- アプリ間の依存。app_id が depends_on_id を使う(例: Web → PostgreSQL)
create table app_deps (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  description text not null default '',
  app_id uuid not null references apps(id) on delete cascade,
  depends_on_id uuid not null references apps(id) on delete cascade,
  kind text not null default 'db' check (kind in ('db','backend','auth','cache','queue','other')),
  unique (app_id, depends_on_id),
  check (app_id <> depends_on_id)
);
