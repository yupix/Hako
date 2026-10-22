import type { LucideIcon } from 'lucide-react'
import { AppWindow, Building, Cable, Container, Cpu, EthernetPort, Globe, HardDrive, Layers, Link2, MapPin, Network, ScrollText, Server, Signpost } from 'lucide-react'

export function Icon({ src, className = 'size-5' }: { src?: string; className?: string }) {
  return src ? <img src={src} alt="" className={`inline-block flex-none object-contain align-text-bottom ${className}`} onError={(e) => (e.currentTarget.style.display = 'none')} /> : null
}

export const RES_ICON: Record<string, LucideIcon> = {
  tenants: Building, sites: MapPin, device_types: Cpu, devices: Server, disks: HardDrive, vms: Layers, apps: AppWindow,
  app_deps: Link2, containers: Container, interfaces: EthernetPort, links: Cable, prefixes: Network, ip_addresses: Globe, dns_zones: Signpost, dns_records: ScrollText,
}

// ロゴがあれば白いタイルに載せ(ダークモードでも黒いロゴが見えるように)、なければリソースの記号を出す
export function Logo({ src, table, size = 'md' }: { src?: string; table: string; size?: 'sm' | 'md' | 'lg' }) {
  const box = { sm: 'size-6 rounded-md', md: 'size-8', lg: 'size-12 rounded-xl' }[size]
  const img = { sm: 'size-4', md: 'size-5', lg: 'size-7' }[size]
  if (src) return <span className={`tile ${box}`}><Icon src={src} className={img} /></span>
  const R = RES_ICON[table] ?? Server
  return <span className={`tile ${box} bg-accent/10 text-accent ring-accent/15 dark:bg-accent/15`}><R className={img} strokeWidth={1.75} /></span>
}
