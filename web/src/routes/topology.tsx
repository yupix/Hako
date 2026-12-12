import { createFileRoute } from '@tanstack/react-router'
import { loadAll } from '../api'
import { Graph } from '../components/Graph'
import { rowIcon } from '../icons'
import { resources } from '../resources'
import { PageHeader } from '../components/ui'

export const Route = createFileRoute('/topology')({ loader: loadAll, component: Topology })

function Topology() {
  const all = Route.useLoaderData()
  const ifs = new Map(all.interfaces.map((i) => [i.id, i]))
  const nodes = [
    ...all.devices.map((d) => {
      const type = all.device_types.find((t) => t.id === d.device_type_id)
      return { id: d.id, label: d.name, table: 'devices', status: d.status, sub: type ? resources.device_types.label(type, all) : d.os, icon: rowIcon('devices', d) ?? rowIcon('device_types', type) }
    }),
    ...all.vms.map((v) => ({ id: v.id, label: v.name, table: 'vms', kind: v.kind.toUpperCase(), status: v.status, sub: v.os, icon: rowIcon('vms', v), parentId: all.devices.some((d) => d.id === v.device_id) ? v.device_id : undefined })),
  ]
  const edges = all.links.map((l) => {
    const a = ifs.get(l.a_interface_id)
    const b = ifs.get(l.b_interface_id)
    return { id: l.id, source: a?.device_id ?? a?.vm_id, target: b?.device_id ?? b?.vm_id, label: `${a?.name} ⇄ ${b?.name}` }
  })
  return (
    <>
      <PageHeader title="トポロジー図" sub="デバイスと VM、リンクで結ばれたインターフェース。ノードをクリックで詳細へ" />
      <Graph nodes={nodes} edges={edges} />
    </>
  )
}
