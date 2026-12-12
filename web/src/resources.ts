export type Field = {
  key: string
  label: string
  type: 'text' | 'textarea' | 'number' | 'select' | 'ref' | 'json' | 'icon' | 'date'
  options?: string[]
  ref?: string
  required?: boolean
  list?: boolean
  readonly?: boolean
  // ref の候補を他の入力で絞る: by が入っていれば get(候補)(既定は候補[by])が一致するものだけ出す。候補を選ぶと空の by を埋める
  scope?: { by: string; get?: (row: any, refs: Record<string, any[]>) => unknown }[]
  // 選んだら外す相方(vm_id と device_id はどちらか一方だけ)
  excl?: string
}
export type Resource = {
  table: string
  title: string
  fields: Field[]
  label: (row: any, refs: Record<string, any[]>) => string
  related?: { table: string; fk: string; title: string }[]
}

const status = ['active', 'planned', 'offline', 'decommissioned']
const ipStatus = ['active', 'reserved', 'deprecated']
const desc: Field = { key: 'description', label: '説明', type: 'textarea' }
const name: Field = { key: 'name', label: '名前', type: 'text', required: true }
const ref = (key: string, label: string, table: string, required?: boolean): Field => ({ key, label, type: 'ref', ref: table, required, list: true })
const find = (refs: Record<string, any[]>, table: string, id: string | null) => refs[table]?.find((r) => r.id === id)
const byName = (row: any) => row.name
const tenant = [{ by: 'tenant_id' }]
const vm = (scope?: Field['scope']): Field => ({ ...ref('vm_id', 'VM', 'vms'), excl: 'device_id', scope })
const dev = (scope?: Field['scope']): Field => ({ ...ref('device_id', 'デバイス', 'devices'), excl: 'vm_id', scope })
const icon: Field = { key: 'icon', label: 'アイコン', type: 'icon', list: false }
// 一覧では installed_at は使用年数、warranty_until は保証バッジで表示(Table.tsx)
const lifecycle: Field[] = [
  { key: 'installed_at', label: '使用開始日', type: 'date', list: true },
  { key: 'warranty_until', label: '保証期限', type: 'date', list: true },
]

export const resources: Record<string, Resource> = {
  tenants: {
    table: 'tenants', title: 'テナント', label: byName,
    fields: [name, desc],
    related: [
      { table: 'sites', fk: 'tenant_id', title: 'サイト' },
      { table: 'devices', fk: 'tenant_id', title: 'デバイス' },
      { table: 'vms', fk: 'tenant_id', title: 'VM / LXC' },
      { table: 'prefixes', fk: 'tenant_id', title: 'プレフィックス' },
      { table: 'ip_addresses', fk: 'tenant_id', title: 'IP アドレス' },
      { table: 'dns_zones', fk: 'tenant_id', title: 'DNS ゾーン' },
    ],
  },
  sites: {
    table: 'sites', title: 'サイト', label: byName,
    fields: [name, ref('tenant_id', 'テナント', 'tenants'), { key: 'address', label: '住所', type: 'text', list: true }, desc],
    related: [
      { table: 'devices', fk: 'site_id', title: 'デバイス' },
      { table: 'prefixes', fk: 'site_id', title: 'プレフィックス' },
    ],
  },
  device_types: {
    table: 'device_types', title: 'デバイス種別', label: (r) => `${r.manufacturer} ${r.model}`,
    fields: [
      { key: 'manufacturer', label: 'メーカー', type: 'text', required: true },
      { key: 'model', label: 'モデル', type: 'text', required: true },
      { key: 'u_height', label: '高さ (U)', type: 'number', list: true },
      { key: 'cpu', label: 'CPU', type: 'text', list: true },
      { key: 'memory_gb', label: 'メモリ (GB)', type: 'number', list: true },
      { key: 'storage_gb', label: 'ストレージ (GB)', type: 'number', list: true },
      icon,
      desc,
    ],
    related: [{ table: 'devices', fk: 'device_type_id', title: 'デバイス' }],
  },
  devices: {
    table: 'devices', title: 'デバイス', label: byName,
    fields: [
      name,
      { ...ref('site_id', 'サイト', 'sites', true), scope: tenant },
      ref('tenant_id', 'テナント', 'tenants'),
      ref('device_type_id', '種別', 'device_types'),
      { key: 'serial', label: 'シリアル', type: 'text' },
      { key: 'os', label: 'ホスト OS', type: 'text', list: true },
      { key: 'status', label: '状態', type: 'select', options: status, list: true },
      { key: 'rack_position', label: 'ラック位置', type: 'number' },
      { key: 'cpu', label: 'CPU (上書き)', type: 'text' },
      { key: 'memory_gb', label: 'メモリ GB (上書き)', type: 'number' },
      { key: 'storage_gb', label: 'ストレージ GB (上書き)', type: 'number' },
      { key: 'agent_token', label: 'エージェントトークン', type: 'text' },
      ...lifecycle,
      icon,
      desc,
    ],
    related: [
      { table: 'vms', fk: 'device_id', title: 'VM / LXC' },
      { table: 'interfaces', fk: 'device_id', title: 'インターフェース' },
      { table: 'containers', fk: 'device_id', title: 'コンテナ' },
      { table: 'apps', fk: 'device_id', title: 'アプリ' },
      { table: 'disks', fk: 'device_id', title: '記憶媒体' },
    ],
  },
  vms: {
    table: 'vms', title: 'VM / LXC', label: byName,
    fields: [
      name,
      { key: 'kind', label: '種類', type: 'select', options: ['vm', 'lxc'], list: true },
      ref('device_id', 'デバイス', 'devices'),
      ref('tenant_id', 'テナント', 'tenants'),
      { key: 'status', label: '状態', type: 'select', options: status, list: true },
      { key: 'vcpus', label: 'vCPU', type: 'number', list: true },
      { key: 'memory_mb', label: 'メモリ (MB)', type: 'number', list: true },
      { key: 'disk_gb', label: 'ディスク (GB)', type: 'number' },
      { key: 'os', label: 'OS', type: 'text', list: true },
      { key: 'agent_token', label: 'エージェントトークン', type: 'text' },
      icon,
      desc,
    ],
    related: [
      { table: 'interfaces', fk: 'vm_id', title: 'インターフェース' },
      { table: 'containers', fk: 'vm_id', title: 'コンテナ' },
      { table: 'apps', fk: 'vm_id', title: 'アプリ' },
      { table: 'disks', fk: 'vm_id', title: '記憶媒体' },
    ],
  },
  apps: {
    table: 'apps', title: 'アプリ', label: byName,
    fields: [
      name,
      ref('tenant_id', 'テナント', 'tenants'),
      vm(tenant),
      dev(tenant),
      { key: 'url', label: 'URL', type: 'text', list: true },
      // agent はこのプロセス名でコンテナ外のプロセスを照合する
      { key: 'process', label: 'プロセス', type: 'text', list: true },
      { key: 'ports', label: 'ポート', type: 'json' },
      { key: 'last_seen', label: '最終受信', type: 'text', list: true, readonly: true },
      icon,
      desc,
    ],
    related: [
      { table: 'containers', fk: 'app_id', title: 'コンテナ' },
      { table: 'app_deps', fk: 'depends_on_id', title: '依存元' },
      { table: 'dns_records', fk: 'app_id', title: 'DNS レコード' },
    ],
  },
  app_deps: {
    table: 'app_deps', title: 'アプリ依存',
    label: (r, refs) => `${find(refs, 'apps', r.app_id)?.name ?? '?'} → ${find(refs, 'apps', r.depends_on_id)?.name ?? '?'}`,
    fields: [
      ref('app_id', '依存元', 'apps', true),
      ref('depends_on_id', '依存先', 'apps', true),
      { key: 'kind', label: '種類', type: 'select', options: ['db', 'backend', 'auth', 'cache', 'queue', 'other'], list: true },
      desc,
    ],
  },
  containers: {
    table: 'containers', title: 'コンテナ', label: byName,
    fields: [
      name,
      vm(),
      dev(),
      { ...ref('app_id', 'アプリ', 'apps'), scope: [{ by: 'vm_id' }, { by: 'device_id' }] },
      { key: 'image', label: 'イメージ', type: 'text', list: true },
      { key: 'state', label: '状態', type: 'text', list: true },
      { key: 'ports', label: 'ポート', type: 'json', list: true },
      { key: 'compose_project', label: 'Compose プロジェクト', type: 'text', list: true },
      { key: 'compose_service', label: 'Compose サービス', type: 'text' },
      { key: 'last_seen', label: '最終受信', type: 'text', list: true },
      icon,
      desc,
    ],
  },
  disks: {
    table: 'disks', title: '記憶媒体', label: byName,
    fields: [
      name,
      dev(),
      vm(),
      { key: 'serial', label: 'シリアル', type: 'text' },
      { key: 'model', label: 'モデル', type: 'text', list: true },
      { key: 'size_gb', label: '容量 (GB)', type: 'number', list: true },
      { key: 'kind', label: '種類', type: 'select', options: ['hdd', 'ssd', 'nvme', 'virtual', 'unknown'], list: true },
      { key: 'health', label: '健全性', type: 'select', options: ['passed', 'failed', 'unknown', 'absent'], list: true },
      { key: 'temperature_c', label: '温度 (℃)', type: 'number', list: true },
      { key: 'power_on_hours', label: '通電時間 (h)', type: 'number' },
      { key: 'smart', label: 'S.M.A.R.T.', type: 'json' },
      { key: 'last_seen', label: '最終受信', type: 'text', list: true, readonly: true },
      ...lifecycle,
      desc,
    ],
  },
  interfaces: {
    table: 'interfaces', title: 'インターフェース',
    label: (r, refs) => `${(find(refs, 'devices', r.device_id) ?? find(refs, 'vms', r.vm_id))?.name ?? '?'}/${r.name}`,
    fields: [
      name,
      dev(),
      vm(),
      { key: 'mac', label: 'MAC', type: 'text', list: true },
      { key: 'kind', label: '種類', type: 'text', list: true },
      desc,
    ],
    related: [
      { table: 'ip_addresses', fk: 'interface_id', title: 'IP アドレス' },
      { table: 'links', fk: 'a_interface_id', title: 'リンク (A 側)' },
      { table: 'links', fk: 'b_interface_id', title: 'リンク (B 側)' },
    ],
  },
  links: {
    table: 'links', title: 'リンク',
    label: (r, refs) =>
      [r.a_interface_id, r.b_interface_id]
        .map((id) => { const i = find(refs, 'interfaces', id); return i ? resources.interfaces.label(i, refs) : '?' })
        .join(' ⇄ '),
    fields: [
      ref('a_interface_id', 'A 側', 'interfaces', true),
      ref('b_interface_id', 'B 側', 'interfaces', true),
      { key: 'kind', label: '種類', type: 'text', list: true },
      desc,
    ],
  },
  prefixes: {
    table: 'prefixes', title: 'プレフィックス', label: (r) => r.prefix,
    fields: [
      { key: 'prefix', label: 'プレフィックス', type: 'text', required: true },
      { ...ref('site_id', 'サイト', 'sites'), scope: tenant },
      ref('tenant_id', 'テナント', 'tenants'),
      { key: 'status', label: '状態', type: 'select', options: ipStatus, list: true },
      desc,
    ],
  },
  ip_addresses: {
    table: 'ip_addresses', title: 'IP アドレス', label: (r) => r.address,
    fields: [
      { key: 'address', label: 'アドレス', type: 'text', required: true },
      ref('tenant_id', 'テナント', 'tenants'),
      {
        ...ref('interface_id', 'インターフェース', 'interfaces'),
        scope: [{ by: 'tenant_id', get: (i, refs) => (find(refs, 'devices', i.device_id) ?? find(refs, 'vms', i.vm_id))?.tenant_id }],
      },
      { key: 'status', label: '状態', type: 'select', options: [...ipStatus, 'dhcp'], list: true },
      desc,
    ],
    related: [{ table: 'dns_records', fk: 'ip_address_id', title: 'DNS レコード' }],
  },
  dns_zones: {
    table: 'dns_zones', title: 'DNS ゾーン', label: byName,
    fields: [{ key: 'name', label: 'ゾーン名', type: 'text', required: true }, ref('tenant_id', 'テナント', 'tenants'), desc],
    related: [{ table: 'dns_records', fk: 'zone_id', title: 'レコード' }],
  },
  dns_records: {
    table: 'dns_records', title: 'DNS レコード',
    // ゾーン内の相対名 + ゾーン名 → FQDN(@ はゾーン頂点)
    label: (r, refs) => { const z = find(refs, 'dns_zones', r.zone_id)?.name ?? '?'; return r.name === '@' || !r.name ? z : `${r.name}.${z}` },
    fields: [
      ref('zone_id', 'ゾーン', 'dns_zones', true),
      { key: 'name', label: '名前 (@ = ゾーン頂点)', type: 'text', required: true },
      { key: 'type', label: '種類', type: 'select', options: ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'PTR', 'SRV', 'NS'], list: true },
      // A / AAAA は IP アドレスを紐付ければ空でよい(一覧ではその IP を出す)
      { key: 'value', label: '値', type: 'text', list: true },
      ref('ip_address_id', 'IP アドレス', 'ip_addresses'),
      ref('app_id', 'アプリ', 'apps'),
      { key: 'priority', label: '優先度 (MX/SRV)', type: 'number' },
      { key: 'ttl', label: 'TTL (秒)', type: 'number', list: true },
      desc,
    ],
  },
}
