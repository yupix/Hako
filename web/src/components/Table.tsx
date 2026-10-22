import { Link } from '@tanstack/react-router'
import { ExternalLink } from 'lucide-react'
import type { Field, Resource } from '../resources'
import { resources } from '../resources'
import { rowIcon } from '../icons'
import { Logo } from './Icon'
import { Badge } from './ui'

// {host:8080, container:80, proto:'tcp'} → 8080→80/tcp、アプリの {port:5432, proto:'tcp'} → 5432/tcp
const port = (p: any) => (p && typeof p === 'object' && 'port' in p ? `${p.port}${p.proto ? `/${p.proto}` : ''}` : p && typeof p === 'object' && 'container' in p ? `${p.host ? `${p.host}→` : ''}${p.container}${p.proto ? `/${p.proto}` : ''}` : typeof p === 'string' ? p : JSON.stringify(p))
export const Ports = ({ items }: { items: any[] }) => <span className="flex flex-wrap gap-1">{items.map((p, i) => <code key={i} className="rounded bg-subtle px-1.5 py-0.5 font-mono text-xs text-muted ring-1 ring-line">{port(p)}</code>)}</span>
// アプリ自身のポート(コンテナ外のプロセス)と、紐付くコンテナのポートを重複なく集める
export const appPorts = (id: string, all: Record<string, any[]>) => {
  const own = all.apps?.find((a) => a.id === id)?.ports ?? []
  const ps = [...new Set([...own, ...(all.containers ?? []).filter((c) => c.app_id === id).flatMap((c) => c.ports ?? [])].map(port))]
  return ps.length ? ps : null
}
const PORTS: Field = { key: 'ports', label: 'ポート', type: 'json' }
// IP アドレスの DNS 名 = この IP を指す A / AAAA レコード(DNS 名は dns_records が唯一の正)
export const ipNames = (id: string, all: Record<string, any[]>) => (all.dns_records ?? []).filter((r) => r.ip_address_id === id && (r.type === 'A' || r.type === 'AAAA'))
export const DnsNames = ({ id, all }: { id: string; all: Record<string, any[]> }) => {
  const rs = ipNames(id, all)
  if (!rs.length) return <span className="text-faint">—</span>
  return <span className="flex flex-col">{rs.map((r) => <Link key={r.id} to="/r/$table/$id" params={{ table: 'dns_records', id: r.id }} className="link font-mono text-xs font-normal">{resources.dns_records.label(r, all)}</Link>)}</span>
}
const MONO = new Set(['mac', 'image', 'address', 'prefix', 'serial', 'value'])
// disks の数値列の表示形式
export const UNIT: Record<string, (v: number) => string> = {
  size_gb: (v) => (v >= 1000 ? `${(v / 1000).toFixed(1)} TB` : `${v} GB`),
  temperature_c: (v) => `${v} ℃`,
  power_on_hours: (v) => `${v.toLocaleString('ja-JP')} h`,
}
// 'YYYY-MM-DD' をローカル日付として読む(new Date('YYYY-MM-DD') は UTC 扱いでずれる)
const day = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d) }
// installed_at から今日まで → '3 年 4 か月' / '7 か月'
export function age(installed_at?: string | null, today = new Date()) {
  if (!installed_at) return null
  const s = day(installed_at)
  const months = Math.max(0, (today.getFullYear() - s.getFullYear()) * 12 + today.getMonth() - s.getMonth() - (today.getDate() < s.getDate() ? 1 : 0))
  const y = Math.floor(months / 12)
  return y ? `${y} 年 ${months % 12} か月` : `${months} か月`
}
// 期限切れ → 赤、90 日以内 → 黄、それ以外 null
export function warranty(until?: string | null, today = new Date()) {
  if (!until) return null
  const days = Math.round((day(until).getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86400000)
  return days < 0 ? { label: '保証切れ', tone: 'rose' } : days <= 90 ? { label: `保証残り ${days} 日`, tone: 'amber' } : null
}

// DNS レコードの値が空で IP アドレスを紐付けていれば、その IP を値として見せる
const cellValue = (res: Resource, f: Field, row: any, all: Record<string, any[]>) =>
  res.table === 'dns_records' && f.key === 'value' && !row.value ? all.ip_addresses?.find((i) => i.id === row.ip_address_id)?.address?.split('/')[0] : row[f.key]

function Cell({ f, v, all }: { f: Field; v: any; all: Record<string, any[]> }) {
  if (v == null || v === '') return <span className="text-faint">—</span>
  if (f.type === 'ref') {
    const r = all[f.ref!]?.find((x) => x.id === v)
    return r ? <Link to="/r/$table/$id" params={{ table: f.ref!, id: r.id }} className="link font-normal">{resources[f.ref!].label(r, all)}</Link> : <span className="text-faint">—</span>
  }
  if (f.key === 'status' || f.key === 'state') return <Badge value={v} />
  if (f.key === 'health') return <Badge value={v} health />
  if (f.type === 'json') {
    return <Ports items={Array.isArray(v) ? v : [v]} />
  }
  if (f.key === 'url') return <a href={v} target="_blank" rel="noreferrer" className="link inline-flex items-center gap-1 font-normal">{v.replace(/^https?:\/\//, '')}<ExternalLink className="size-3" /></a>
  if (f.key === 'last_seen') return <span className="whitespace-nowrap text-muted tabular-nums">{new Date(v).toLocaleString('ja-JP')}</span>
  if (f.key === 'installed_at') return <span className="whitespace-nowrap tabular-nums">{age(v)}</span>
  if (f.key === 'warranty_until') { const w = warranty(v); if (w) return <Badge value={w.label} tone={w.tone} /> }
  if (f.type === 'date') return <span className="whitespace-nowrap tabular-nums">{v.replaceAll('-', '/')}</span>
  if (f.type === 'number') return <span className="whitespace-nowrap tabular-nums">{UNIT[f.key]?.(v) ?? v}</span>
  return <span className={MONO.has(f.key) ? 'font-mono text-xs' : ''}>{v}</span>
}

export function Table({ res, rows, all, empty }: { res: Resource; rows: any[]; all: Record<string, any[]>; empty?: React.ReactNode }) {
  const cols = res.fields.filter((f) => f.list)
  if (!rows.length) return <>{empty ?? <p className="px-4 py-6 text-center text-sm text-faint">まだありません</p>}</>
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm [&_td]:whitespace-nowrap [&_td]:px-4 [&_td]:py-2.5 [&_th]:px-4 [&_th]:py-2.5">
        <thead className="border-b border-line bg-subtle/60 text-xs font-medium whitespace-nowrap text-muted">
          <tr>
            <th>{res.title}</th>
            {cols.map((f) => <th key={f.key}>{f.key === 'installed_at' ? '使用年数' : f.label}</th>)}
            {res.table === 'apps' && <th>{PORTS.label}</th>}
            {res.table === 'ip_addresses' && <th>DNS 名</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((row) => (
            <tr key={row.id} className="transition-colors hover:bg-accent/[0.04]">
              <td>
                <Link to="/r/$table/$id" params={{ table: res.table, id: row.id }} className="group flex items-center gap-2.5 font-medium text-ink">
                  <Logo src={rowIcon(res.table, row)} table={res.table} size="sm" />
                  <span className={`group-hover:text-accent-ink group-hover:underline ${MONO.has(res.fields[0].key) ? 'font-mono text-[13px]' : ''}`}>{res.label(row, all)}</span>
                </Link>
              </td>
              {cols.map((f) => <td key={f.key}><Cell f={f} v={cellValue(res, f, row, all)} all={all} /></td>)}
              {res.table === 'apps' && <td><Cell f={PORTS} v={appPorts(row.id, all)} all={all} /></td>}
              {res.table === 'ip_addresses' && <td><DnsNames id={row.id} all={all} /></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
