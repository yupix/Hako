import { Link, createFileRoute, notFound } from '@tanstack/react-router'
import { Plus, Search, SearchX, X } from 'lucide-react'
import { get, loadAll } from '../../../api'
import { Table } from '../../../components/Table'
import { resources } from '../../../resources'
import { RES_ICON } from '../../../components/Icon'
import { Count, EmptyState, PageHeader } from '../../../components/ui'

export const Route = createFileRoute('/r/$table/')({
  validateSearch: (s: Record<string, unknown>) => s,
  loaderDeps: ({ search }) => search,
  loader: async ({ params, deps }) => {
    if (!resources[params.table]) throw notFound()
    const qs = new URLSearchParams(Object.entries(deps).map(([k, v]) => [k, String(v)]))
    const [rows, all] = await Promise.all([get(`/api/${params.table}?${qs}`), loadAll()])
    return { rows: rows as any[], all }
  },
  component: List,
})

function List() {
  const { table } = Route.useParams()
  const search = Route.useSearch()
  const { rows, all } = Route.useLoaderData()
  const navigate = Route.useNavigate()
  const res = resources[table]
  const { q, ...filters } = search
  const I = RES_ICON[table]
  // フィルタを「列名: 値の表示名」のチップで見せる
  const chip = (k: string, v: unknown) => {
    const f = res.fields.find((f) => f.key === k)
    const r = f?.ref && all[f.ref]?.find((x) => x.id === v)
    return `${f?.label ?? k}: ${r ? resources[f!.ref!].label(r, all) : String(v)}`
  }
  const narrowed = q != null || Object.keys(filters).length > 0
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'ホーム' }]}
        icon={<span className="grid size-11 place-items-center rounded-xl bg-accent/10 text-accent"><I className="size-5.5" strokeWidth={1.75} /></span>}
        title={<span className="flex items-center gap-2.5">{res.title}<Count n={rows.length} /></span>}
        actions={<Link to="/r/$table/new" params={{ table }} search={filters} className="btn btn-primary"><Plus className="size-4" />新規作成</Link>}
      />
      <div className="card">
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <form
            className="relative w-full max-w-sm"
            onSubmit={(e) => {
              e.preventDefault()
              navigate({ search: { ...filters, q: new FormData(e.currentTarget).get('q') || undefined } })
            }}
          >
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" />
            <input key={String(q ?? '')} name="q" type="search" defaultValue={q == null ? '' : String(q)} placeholder={`${res.title}を検索…(Enter)`} className="input pl-9" />
          </form>
          {Object.entries(search).filter(([k]) => k !== 'q').map(([k, v]) => (
            <span key={k} className="inline-flex items-center gap-1 rounded-full bg-accent/10 py-1 pr-1 pl-3 text-xs font-medium text-accent-ink">
              {chip(k, v)}
              <button type="button" aria-label="フィルタを外す" className="grid size-5 place-items-center rounded-full hover:bg-accent/15" onClick={() => navigate({ search: Object.fromEntries(Object.entries(search).filter(([x]) => x !== k)) })}><X className="size-3" /></button>
            </span>
          ))}
        </div>
        <Table
          res={res} rows={rows} all={all}
          empty={narrowed
            ? <EmptyState icon={SearchX} title="一致するものがありません"><button className="btn mt-3" onClick={() => navigate({ search: {} })}>条件をクリア</button></EmptyState>
            : <EmptyState icon={I} title={`${res.title}はまだありません`}><Link to="/r/$table/new" params={{ table }} className="btn btn-primary mt-3"><Plus className="size-4" />最初の{res.title}を作成</Link></EmptyState>}
        />
      </div>
    </>
  )
}
