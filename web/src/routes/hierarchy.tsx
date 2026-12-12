import { createFileRoute } from '@tanstack/react-router'
import { loadAll } from '../api'
import { Graph } from '../components/Graph'
import { rowIcon } from '../icons'
import { PageHeader } from '../components/ui'

export const Route = createFileRoute('/hierarchy')({ loader: loadAll, component: Hierarchy })

function Hierarchy() {
  const all = Route.useLoaderData()
  const app = (id: string | null) => all.apps.find((a) => a.id === id)
  // コンテナを持たないアプリ(バイナリやサービスとして直接動くもの)は VM / デバイスの下にアプリとして出す
  const bare = all.apps.filter((a) => (a.vm_id || a.device_id) && !all.containers.some((c) => c.app_id === a.id))
  const nodes = [
    ...all.sites.map((s) => ({ id: s.id, label: s.name, table: 'sites', sub: s.address })),
    ...all.devices.map((d) => ({ id: d.id, label: d.name, table: 'devices', status: d.status, sub: d.os, icon: rowIcon('devices', d) })),
    ...all.vms.map((v) => ({ id: v.id, label: v.name, table: 'vms', kind: v.kind.toUpperCase(), status: v.status, sub: v.os, icon: rowIcon('vms', v) })),
    ...all.containers.map((c) => ({ id: c.id, label: app(c.app_id) ? `${c.name} (${app(c.app_id).name})` : c.name, table: 'containers', status: c.state, sub: c.image, icon: rowIcon('containers', c) ?? rowIcon('apps', app(c.app_id)) })),
    ...bare.map((a) => ({ id: a.id, label: a.name, table: 'apps', sub: a.url || a.process, icon: rowIcon('apps', a) })),
  ]
  const edges = [
    ...all.devices.map((d) => [d.site_id, d.id]),
    ...all.vms.map((v) => [v.device_id, v.id]),
    ...all.containers.map((c) => [c.vm_id ?? c.device_id, c.id]),
    ...bare.map((a) => [a.vm_id ?? a.device_id, a.id]),
  ]
    .filter(([s]) => s)
    .map(([source, target]) => ({ id: `${source}-${target}`, source, target }))
  // アプリ依存は両アプリの入口(ポートを公開しているコンテナ → 先頭コンテナ → アプリのノード)同士を破線で結ぶ
  const anchor = (id: string) => {
    const cs = all.containers.filter((c) => c.app_id === id)
    return (cs.find((c) => c.ports?.length) ?? cs[0])?.id ?? (bare.some((a) => a.id === id) ? id : undefined)
  }
  // どのコンテナ(またはアプリのノード)に乗せても、そのアプリの依存線が出るようにする
  const members = (id: string) => [id, ...all.containers.filter((c) => c.app_id === id).map((c) => c.id)]
  const deps = all.app_deps
    .map((d) => ({ id: d.id, source: anchor(d.app_id), target: anchor(d.depends_on_id), label: d.kind, dashed: true, members: [...members(d.app_id), ...members(d.depends_on_id)] }))
    .filter((e) => e.source && e.target)
  return (
    <>
      <PageHeader title="階層図" sub="サイト → デバイス → VM / LXC → コンテナ / アプリ(コンテナ以外で動くもの)。ノードをクリックで詳細へ" />
      <Graph nodes={nodes} edges={[...edges, ...deps]} align="UL" />
    </>
  )
}
