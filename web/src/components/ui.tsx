import { Link } from '@tanstack/react-router'
import type { LucideIcon } from 'lucide-react'
import { ChevronRight } from 'lucide-react'

export const GROUPS: { title: string; tables: string[] }[] = [
  { title: '組織', tables: ['tenants', 'sites'] },
  { title: '機器', tables: ['device_types', 'devices', 'disks', 'interfaces', 'links'] },
  { title: '仮想化', tables: ['vms', 'apps', 'app_deps', 'containers'] },
  { title: 'IPAM', tables: ['prefixes', 'ip_addresses', 'dns_zones', 'dns_records'] },
]

// 状態値 → 色。未知の値は灰色
const TONE: Record<string, string> = {
  active: 'emerald', running: 'emerald', planned: 'sky', reserved: 'violet', dhcp: 'cyan',
  offline: 'amber', exited: 'amber', paused: 'amber', restarting: 'amber', created: 'sky',
  deprecated: 'rose', absent: 'rose', dead: 'rose', decommissioned: 'slate',
}
// Tailwind はクラス名を静的に拾うので色ごとに書き下す
const TONE_CLASS: Record<string, [string, string]> = {
  emerald: ['bg-emerald-500/10 text-emerald-700 ring-emerald-600/20 dark:text-emerald-300', 'bg-emerald-500'],
  sky: ['bg-sky-500/10 text-sky-700 ring-sky-600/20 dark:text-sky-300', 'bg-sky-500'],
  violet: ['bg-violet-500/10 text-violet-700 ring-violet-600/20 dark:text-violet-300', 'bg-violet-500'],
  cyan: ['bg-cyan-500/10 text-cyan-700 ring-cyan-600/20 dark:text-cyan-300', 'bg-cyan-500'],
  amber: ['bg-amber-500/10 text-amber-700 ring-amber-600/25 dark:text-amber-300', 'bg-amber-500'],
  rose: ['bg-rose-500/10 text-rose-700 ring-rose-600/20 dark:text-rose-300', 'bg-rose-500'],
  slate: ['bg-slate-500/10 text-slate-600 ring-slate-500/20 dark:text-slate-300', 'bg-slate-400'],
}
// disks.health 用。absent の意味がコンテナ(赤)と違い「報告から消えた」なので黄
const HEALTH_TONE: Record<string, string> = { passed: 'emerald', failed: 'rose', absent: 'amber' }
export const toneName = (v?: string | null) => TONE[v ?? ''] ?? 'slate'
export const toneDot = (v?: string | null) => TONE_CLASS[toneName(v)][1]

export function Badge({ value, health, tone }: { value?: string | null; health?: boolean; tone?: string }) {
  if (!value) return null
  const [cls, dot] = TONE_CLASS[tone ?? (health ? HEALTH_TONE : TONE)[value] ?? 'slate']
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset ${cls}`}>
      <span className={`size-1.5 rounded-full ${dot}`} />{value}
    </span>
  )
}

export function PageHeader({ crumbs = [], title, sub, icon, actions }: {
  crumbs?: { label: string; table?: string }[]; title: React.ReactNode; sub?: React.ReactNode; icon?: React.ReactNode; actions?: React.ReactNode
}) {
  return (
    <header className="mb-6">
      {crumbs.length > 0 && (
        <nav className="mb-2 flex items-center gap-1 text-xs text-faint">
          {crumbs.map((c, i) => (
            <span key={i} className="flex items-center gap-1">
              {i > 0 && <ChevronRight className="size-3" />}
              {c.table ? <Link to="/r/$table" params={{ table: c.table }} className="hover:text-ink">{c.label}</Link> : <Link to="/" className="hover:text-ink">{c.label}</Link>}
            </span>
          ))}
        </nav>
      )}
      <div className="flex flex-wrap items-center gap-4">
        {icon}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-2xl font-semibold tracking-tight text-ink">{title}</h1>
          {sub && <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">{sub}</div>}
        </div>
        {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  )
}

export function EmptyState({ icon: I, title, children }: { icon: LucideIcon; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      <span className="mb-3 grid size-12 place-items-center rounded-2xl bg-subtle text-faint ring-1 ring-line"><I className="size-6" strokeWidth={1.5} /></span>
      <p className="font-medium text-ink">{title}</p>
      {children && <div className="mt-1 text-sm text-muted">{children}</div>}
    </div>
  )
}

export const Count = ({ n }: { n: number }) => <span className="rounded-full bg-subtle px-2 py-0.5 text-xs font-medium tabular-nums text-muted ring-1 ring-line">{n}</span>
