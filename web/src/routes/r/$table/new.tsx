import { createFileRoute, notFound } from '@tanstack/react-router'
import { loadAll } from '../../../api'
import { Form } from '../../../components/Form'
import { resources } from '../../../resources'
import { RES_ICON } from '../../../components/Icon'
import { PageHeader } from '../../../components/ui'

export const Route = createFileRoute('/r/$table/new')({
  validateSearch: (s: Record<string, unknown>) => s,
  loader: ({ params }) => {
    if (!resources[params.table]) throw notFound()
    return loadAll()
  },
  component: New,
})

function New() {
  const { table } = Route.useParams()
  const res = resources[table]
  const I = RES_ICON[table]
  const { back, ...init } = Route.useSearch()
  // back は追加元の詳細 /r/{table}/{id}#{見出し}。この形以外(外部 URL など)は無視する
  const m = typeof back === 'string' ? /^\/r\/(\w+)\/([\w-]+)(?:#([\w-]+))?$/.exec(back) : null
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'ホーム' }, { label: res.title, table }]}
        icon={<span className="grid size-11 place-items-center rounded-xl bg-accent/10 text-accent"><I className="size-5.5" strokeWidth={1.75} /></span>}
        title={`${res.title}を作成`}
        sub={<>必須項目には <span className="text-rose-500">*</span> が付いています</>}
      />
      <Form key={table} res={res} init={init} back={m ? { table: m[1], id: m[2], hash: m[3] ?? '' } : undefined} all={Route.useLoaderData()} />
    </>
  )
}
