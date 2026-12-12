-- Proxmox などの LXC(システムコンテナ)は VM と同じく OS・IP・アプリを持つので vms に入れ、種類で見分ける
alter table vms add column kind text not null default 'vm' check (kind in ('vm', 'lxc'));
