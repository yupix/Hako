import { useState } from 'react'
import { Link, createFileRoute, notFound, useRouter } from '@tanstack/react-router'
import { CircleAlert, Plus, Trash } from 'lucide-react'
import { api, get, loadAll } from '../../../api'
import { Form } from '../../../components/Form'
import { Combobox } from '../../../components/Combobox'
import { DnsNames, Ports, Table, UNIT, age, appPorts, ipNames, warranty } from '../../../components/Table'
import { resources } from '../../../resources'
import { Logo, RES_ICON } from '../../../components/Icon'
import { rowIcon } from '../../../icons'
import { Badge, Count, PageHeader } from '../../../components/ui'

export const Route = createFileRoute('/r/$table/$id')({
  loader: async ({ params: { table, id } }) => {
    if (!resources[table]) throw notFound()
    const [row, all, ipam] = await Promise.all([
      get(`/api/${table}/${id}`),
      loadAll(),
      table === 'prefixes' ? get(`/api/prefixes/${id}/ips`) : null,
    ])
    return { row, all, ipam }
  },
  component: Detail,
})

const H2 = 'flex items-center gap-2.5 text-sm font-semibold text-ink'

function Section({ id, title, icon, actions, children }: { id?: string; title: React.ReactNode; icon?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section id={id} className="card scroll-mt-4 overflow-hidden">
      <div className="flex items-center gap-3 border-b border-line px-5 py-3">
        <h2 className={H2}>{icon}{title}</h2>
        {actions && <div className="ml-auto">{actions}</div>}
      </div>
      {children}
    </section>
  )
}

function Ipam({ ipam, all }: { ipam: any; all: Record<string, any[]> }) {
  const { id } = Route.useParams()
  const pct = ipam.size ? (ipam.used / ipam.size) * 100 : 0
  const bar = pct >= 90 ? 'from-rose-500 to-rose-400' : pct >= 70 ? 'from-amber-500 to-amber-400' : 'from-indigo-500 to-violet-500'
  const Stat = ({ label, value }: { label: string; value: React.ReactNode }) => (
    <div><div className="text-xs text-muted">{label}</div><div className="text-xl font-semibold tabular-nums">{value}</div></div>
  )
  return (
    <Section title="IPAM" icon={<RES_ICON.prefixes className="size-4 text-accent" />}>
      <div className="grid gap-6 p-5 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div>
          <div className="mb-2 flex items-baseline gap-2">
            <span className="text-3xl font-semibold tabular-nums">{pct.toFixed(pct && pct < 1 ? 2 : 0)}%</span>
            <span className="text-sm text-muted">使用中</span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-subtle ring-1 ring-line ring-inset" role="progressbar" aria-valuenow={ipam.used} aria-valuemax={ipam.size}>
            <div className={`h-full rounded-full bg-gradient-to-r ${bar}`} style={{ width: `${Math.max(pct, ipam.used ? 1 : 0)}%` }} />
          </div>
          <div className="mt-1.5 text-xs text-faint tabular-nums">{ipam.used.toLocaleString()} / {ipam.size.toLocaleString()} アドレス</div>
        </div>
        <div className="grid grid-cols-3 gap-4">
          <Stat label="子プレフィックス" value={ipam.children.length} />
          <Stat label="IP アドレス" value={ipam.ips.length} />
          <Stat label="空き(表示分)" value={ipam.available.length} />
        </div>
      </div>
      <div className="border-t border-line">
        <h3 className="px-5 pt-4 pb-1 text-xs font-semibold tracking-wider text-faint uppercase">子プレフィックス</h3>
        <Table res={resources.prefixes} rows={ipam.children} all={all} />
      </div>
      <div className="border-t border-line">
        <h3 className="px-5 pt-4 pb-1 text-xs font-semibold tracking-wider text-faint uppercase">IP アドレス</h3>
        <Table res={resources.ip_addresses} rows={ipam.ips} all={all} />
      </div>
      <div id="free-ips" className="scroll-mt-4 border-t border-line px-5 py-4">
        <h3 className="mb-2.5 text-xs font-semibold tracking-wider text-faint uppercase">空き IP — クリックで割り当て</h3>
        <div className="flex flex-wrap gap-1.5">
          {ipam.available.map((a: string) => (
            <Link key={a} to="/r/$table/new" params={{ table: 'ip_addresses' }} search={{ address: a, back: `/r/prefixes/${id}#free-ips` }} className="group inline-flex items-center gap-1 rounded-md border border-dashed border-line bg-subtle/50 px-2 py-1 font-mono text-xs text-muted transition hover:border-solid hover:border-accent hover:bg-accent/10 hover:text-accent-ink">
              <Plus className="size-3 opacity-40 group-hover:opacity-100" />{a}
            </Link>
          ))}
          {!ipam.available.length && <span className="text-sm text-faint">空きはありません</span>}
        </div>
      </div>
    </Section>
  )
}

const KINDS: [string, string][] = ['db', 'backend', 'auth', 'cache', 'queue', 'other'].map((k) => [k, k])

// アプリの依存先をその場で追加・変更・削除する(依存は app_deps の行。変更はすぐ保存)
function AppDeps({ id, all }: { id: string; all: Record<string, any[]> }) {
  const router = useRouter()
  const [target, setTarget] = useState('')
  const [kind, setKind] = useState('db')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const deps = all.app_deps.filter((d) => d.app_id === id)
  const app = (a: string) => all.apps.find((x) => x.id === a)
  const choices: [string, string][] = all.apps.filter((a) => a.id !== id && !deps.some((d) => d.depends_on_id === a.id)).map((a) => [a.id, a.name])
  const run = async (req: Parameters<typeof api>[0]['data']) => {
    setBusy(true)
    setError('')
    try {
      await api({ data: req })
      await router.invalidate()
      return true
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const add = async () => {
    if (await run({ method: 'POST', path: '/api/app_deps', body: { app_id: id, depends_on_id: target, kind } })) setTarget('')
  }
  return (
    <Section title={<>依存先<Count n={deps.length} /></>} icon={<RES_ICON.app_deps className="size-4 text-accent" />}>
      {error && <p role="alert" className="mx-5 mt-4 flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-700 dark:text-rose-300"><CircleAlert className="size-4" />{error}</p>}
      <ul className="divide-y divide-line">
        {deps.map((d) => {
          const a = app(d.depends_on_id)
          return (
            <li key={d.id} className="flex items-center gap-3 px-5 py-2.5 text-sm">
              <Logo src={rowIcon('apps', a)} table="apps" size="sm" />
              {a ? <Link to="/r/$table/$id" params={{ table: 'apps', id: a.id }} className="link min-w-0 flex-1 truncate font-normal">{a.name}</Link> : <span className="flex-1 text-faint">?</span>}
              <div className="w-36"><Combobox value={d.kind} opts={KINDS} onChange={(k) => k && k !== d.kind && run({ method: 'PATCH', path: `/api/app_deps/${d.id}`, body: { kind: k } })} label={`${a?.name ?? ''} の種類`} /></div>
              <button type="button" className="btn btn-sm btn-danger" disabled={busy} aria-label={`${a?.name ?? ''} への依存を削除`} onClick={() => run({ method: 'DELETE', path: `/api/app_deps/${d.id}` })}><Trash className="size-3.5" /></button>
            </li>
          )
        })}
        {!deps.length && <li className="px-5 py-4 text-center text-sm text-faint">依存先はまだありません。DB やバックエンドなど、このアプリが使うアプリを追加してください</li>}
      </ul>
      <div className="flex flex-wrap items-center gap-2 border-t border-line bg-subtle/50 px-5 py-3">
        <div className="min-w-56 flex-1"><Combobox value={target} opts={choices} onChange={setTarget} label="依存先のアプリ" placeholder="依存先のアプリを検索…" /></div>
        <div className="w-36"><Combobox value={kind} opts={KINDS} onChange={(k) => k && setKind(k)} label="依存の種類" /></div>
        <button type="button" className="btn btn-primary" disabled={!target || busy} onClick={add}><Plus className="size-4" />追加</button>
      </div>
    </Section>
  )
}

function Detail() {
  const { table, id } = Route.useParams()
  const { row, all, ipam } = Route.useLoaderData()
  const navigate = Route.useNavigate()
  const [error, setError] = useState('')
  const res = resources[table]
  const ports = table === 'apps' ? appPorts(id, all) : null

  async function remove() {
    if (!confirm(`${res.label(row, all)} を削除しますか?`)) return
    try {
      await api({ data: { method: 'DELETE', path: `/api/${table}/${id}` } })
      await navigate({ to: '/r/$table', params: { table } })
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'ホーム' }, { label: res.title, table }]}
        icon={<Logo src={rowIcon(table, row)} table={table} size="lg" />}
        title={<span className={table === 'prefixes' || table === 'ip_addresses' ? 'font-mono' : ''}>{res.label(row, all)}</span>}
        sub={<>{res.title}<Badge value={row.status ?? row.state} /><Badge value={row.health} health /><Badge value={warranty(row.warranty_until)?.label} tone={warranty(row.warranty_until)?.tone} />
          {row.installed_at && <span className="tabular-nums">· 使用 {age(row.installed_at)}</span>}
          {Object.keys(UNIT).map((k) => row[k] != null && <span key={k} className="tabular-nums">· {UNIT[k](row[k])}</span>)}
          {ports && <span className="flex items-center gap-2">· <Ports items={ports} /></span>}
          {table === 'ip_addresses' && ipNames(id, all).length > 0 && <span className="flex items-center gap-2">· <DnsNames id={id} all={all} /></span>}
          {row.created_at && <span className="text-faint">· 作成 {new Date(row.created_at).toLocaleDateString('ja-JP')}</span>}</>}
        actions={<button className="btn btn-danger" onClick={remove}><Trash className="size-4" />削除</button>}
      />
      {error && <p role="alert" className="mb-4 flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-700 dark:text-rose-300"><CircleAlert className="size-4" />{error}</p>}

      <div className="space-y-6">
        {ipam && <Ipam ipam={ipam} all={all} />}
        {table === 'disks' && Object.keys(row.smart ?? {}).length > 0 && (
          <Section title="S.M.A.R.T." icon={<RES_ICON.disks className="size-4 text-accent" />}>
            <table className="w-full text-sm [&_td]:px-5 [&_td]:py-2">
              <tbody className="divide-y divide-line">
                {Object.entries(row.smart).map(([k, v]) => (
                  <tr key={k}><td className="w-1/3 font-mono text-xs text-muted">{k}</td><td className="tabular-nums">{typeof v === 'object' ? JSON.stringify(v) : String(v)}</td></tr>
                ))}
              </tbody>
            </table>
          </Section>
        )}
        <Form key={id} res={res} row={row} all={all} />
        {table === 'apps' && <AppDeps id={id} all={all} />}

        {res.related?.map((rel) => {
          const rows = all[rel.table].filter((r: any) => r[rel.fk] === id)
          // containers は compose_project ごとに分けて表示
          const groups = rel.table === 'containers'
            ? Object.entries(rows.reduce((m: Record<string, any[]>, r: any) => ((m[r.compose_project ?? ''] ??= []).push(r), m), {}))
            : [['', rows] as const]
          const I = RES_ICON[rel.table]
          const anchor = `rel-${rel.table}-${rel.fk}`
          return (
            <Section
              key={anchor}
              id={anchor}
              icon={<I className="size-4 text-accent" />}
              title={<>{rel.title}<Count n={rows.length} /></>}
              actions={<Link to="/r/$table/new" params={{ table: rel.table }} search={{ [rel.fk]: id, back: `/r/${table}/${id}#${anchor}` }} className="btn btn-sm"><Plus className="size-3.5" />追加</Link>}
            >
              {!rows.length && <p className="px-5 py-6 text-center text-sm text-faint">まだありません</p>}
              {groups.map(([p, rs]) => (rs as any[]).length > 0 && (
                <div key={p} className="border-line not-first:border-t">
                  {rel.table === 'containers' && (
                    <h3 className="flex items-center gap-2 bg-subtle/50 px-5 py-2 text-xs font-semibold text-muted">
                      <Logo src={rowIcon('containers', (rs as any[])[0])} table="containers" size="sm" />
                      {p || '(compose なし)'}<span className="font-normal text-faint">{(rs as any[]).length} 個</span>
                    </h3>
                  )}
                  <Table res={resources[rel.table]} rows={rs as any[]} all={all} />
                </div>
              ))}
            </Section>
          )
        })}
      </div>
    </>
  )
}
