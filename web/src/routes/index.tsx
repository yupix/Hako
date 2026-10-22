import { Link, createFileRoute } from '@tanstack/react-router'
import { ArrowRight, CircleCheck, GitFork, TriangleAlert, Waypoints } from 'lucide-react'
import { loadAll } from '../api'
import { resources } from '../resources'
import { warranty } from '../components/Table'
import { rowIcon } from '../icons'
import { Logo, RES_ICON } from '../components/Icon'
import { Badge, GROUPS, PageHeader, toneDot } from '../components/ui'

export const Route = createFileRoute('/')({ loader: loadAll, component: Home })

// 件数が 0 なら緑、1 以上なら赤の警告カード
function WarnCard({ table, filter, label, n, total }: { table: string; filter: Record<string, string>; label: string; n: number; total: number }) {
  return (
    <Link
      to="/r/$table" params={{ table }} search={filter}
      className={`card flex items-center gap-4 p-5 transition hover:shadow-md ${n ? 'border-rose-500/40 bg-rose-500/[0.06]' : ''}`}
    >
      <span className={`grid size-11 flex-none place-items-center rounded-xl ${n ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400' : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'}`}>
        {n ? <TriangleAlert className="size-5" /> : <CircleCheck className="size-5" />}
      </span>
      <div className="min-w-0">
        <div className="text-sm text-muted">{label}</div>
        <div className="text-2xl font-semibold tabular-nums">{n}<span className="ml-1 text-sm font-normal text-faint">/ {total}</span></div>
      </div>
      <ArrowRight className="ml-auto size-4 text-faint" />
    </Link>
  )
}

// 状態の内訳を 1 本の積み上げバーで見せる
function StatusBar({ table, all }: { table: string; all: Record<string, any[]> }) {
  const rows = all[table]
  const counts = Object.entries(rows.reduce((m: Record<string, number>, r) => ((m[r.status ?? '—'] = (m[r.status ?? '—'] ?? 0) + 1), m), {}))
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between text-sm">
        <Link to="/r/$table" params={{ table }} className="font-medium text-ink hover:text-accent-ink">{resources[table].title}</Link>
        <span className="text-faint tabular-nums">{rows.length} 件</span>
      </div>
      <div className="flex h-2 overflow-hidden rounded-full bg-subtle">
        {counts.map(([s, n]) => <div key={s} className={toneDot(s)} style={{ width: `${(n / rows.length) * 100}%` }} title={`${s}: ${n}`} />)}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
        {counts.map(([s, n]) => <span key={s} className="flex items-center gap-1.5"><span className={`size-2 rounded-full ${toneDot(s)}`} />{s}<span className="tabular-nums text-faint">{n}</span></span>)}
      </div>
    </div>
  )
}

function Home() {
  const all = Route.useLoaderData()
  const absent = all.containers.filter((c) => c.state === 'absent').length
  const failed = all.disks.filter((d) => d.health === 'failed').length
  const lifecycle = [...all.devices, ...all.disks]
  const expiring = lifecycle.filter((r) => warranty(r.warranty_until)).length
  const recent = ['devices', 'vms', 'apps', 'containers', 'prefixes']
    .flatMap((t) => all[t].map((row) => ({ t, row })))
    .sort((a, b) => String(b.row.created_at).localeCompare(String(a.row.created_at)))
    .slice(0, 6)
  return (
    <>
      <PageHeader title="ダッシュボード" sub="インフラ資産の全体像" />

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="grid gap-4">
          <WarnCard table="containers" filter={{ state: 'absent' }} label="agent 未受信のコンテナ" n={absent} total={all.containers.length} />
          <WarnCard table="disks" filter={{ health: 'failed' }} label="故障ディスク" n={failed} total={all.disks.length} />
          <WarnCard table="devices" filter={{}} label="保証切れ・期限間近" n={expiring} total={lifecycle.length} />
        </div>
        <div className="card grid gap-5 p-5 sm:grid-cols-2 lg:col-span-2">
          <StatusBar table="devices" all={all} />
          <StatusBar table="vms" all={all} />
        </div>
      </div>

      <div className="mt-8 space-y-6">
        {GROUPS.map((g) => (
          <section key={g.title}>
            <h2 className="mb-3 text-xs font-semibold tracking-wider text-faint uppercase">{g.title}</h2>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-3">
              {g.tables.map((t) => {
                const I = RES_ICON[t]
                return (
                  <Link key={t} to="/r/$table" params={{ table: t }} className="card group flex items-center gap-3.5 p-4 transition hover:-translate-y-0.5 hover:border-accent/40 hover:shadow-md">
                    <span className="grid size-10 flex-none place-items-center rounded-xl bg-accent/10 text-accent transition group-hover:bg-accent group-hover:text-white dark:group-hover:text-slate-950"><I className="size-5" strokeWidth={1.75} /></span>
                    <div className="min-w-0">
                      <div className="truncate text-sm text-muted">{resources[t].title}</div>
                      <div className="text-2xl leading-tight font-semibold tabular-nums">{all[t].length}</div>
                    </div>
                  </Link>
                )
              })}
            </div>
          </section>
        ))}
      </div>

      <div className="mt-8 grid gap-4 lg:grid-cols-3">
        <section className="card lg:col-span-2">
          <h2 className="border-b border-line px-5 py-3 text-sm font-semibold">最近追加されたもの</h2>
          <ul className="divide-y divide-line">
            {recent.map(({ t, row }) => (
              <li key={row.id}>
                <Link to="/r/$table/$id" params={{ table: t, id: row.id }} className="flex items-center gap-3 px-5 py-2.5 text-sm transition hover:bg-subtle/60">
                  <Logo src={rowIcon(t, row)} table={t} size="sm" />
                  <span className="truncate font-medium">{resources[t].label(row, all)}</span>
                  <span className="text-xs text-faint">{resources[t].title}</span>
                  <span className="ml-auto flex items-center gap-3">
                    <Badge value={row.status ?? row.state} />
                    <span className="hidden text-xs text-faint tabular-nums sm:inline">{row.created_at && new Date(row.created_at).toLocaleDateString('ja-JP')}</span>
                  </span>
                </Link>
              </li>
            ))}
            {!recent.length && <li className="px-5 py-6 text-center text-sm text-faint">まだ何も登録されていません</li>}
          </ul>
        </section>
        <section className="grid gap-4">
          {([['/topology', Waypoints, 'トポロジー図', 'デバイスとリンクのつながり'], ['/hierarchy', GitFork, '階層図', 'サイト → デバイス → VM → コンテナ']] as const).map(([to, I, title, sub]) => (
            <Link key={to} to={to} className="card group relative overflow-hidden p-5 transition hover:border-accent/40 hover:shadow-md">
              <div className="absolute inset-0 bg-[radial-gradient(var(--line)_1px,transparent_1px)] [background-size:14px_14px] opacity-70" />
              <div className="relative flex items-center gap-3">
                <span className="grid size-10 place-items-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-md shadow-indigo-500/25"><I className="size-5" /></span>
                <div>
                  <div className="font-semibold">{title}</div>
                  <div className="text-xs text-muted">{sub}</div>
                </div>
                <ArrowRight className="ml-auto size-4 text-faint transition group-hover:translate-x-0.5 group-hover:text-accent" />
              </div>
            </Link>
          ))}
        </section>
      </div>
    </>
  )
}
