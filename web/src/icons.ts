import slugs from './icons.json'

export { slugs }
const ALIAS: Record<string, string> = { traefik: 'traefikproxy', postgres: 'postgresql', mongo: 'mongodb', node: 'nodedotjs', httpd: 'apache', mosquitto: 'eclipsemosquitto', 'pi-hole': 'pihole' }
// icon 未設定時に推定に使う列
const HINT: Record<string, string> = { apps: 'name', containers: 'image', device_types: 'manufacturer', devices: 'os', vms: 'os' }

// value は同梱スラッグか画像 URL。空なら hint から推定する
export function iconUrl(value?: string | null, hint?: string | null): string | undefined {
  if (value) return /^(http|\/)/.test(value) ? value : `/icons/${value}.svg`
  // ghcr.io/x/traefik:v3 → traefik、"Ubuntu 24.04" → ubuntu
  const h = (hint ?? '').toLowerCase().split('@')[0].split('/').pop()!.split(':')[0].trim().split(/\s+/)[0]
  const s = ALIAS[h] ?? h
  return slugs.includes(s) ? `/icons/${s}.svg` : undefined
}

export const rowIcon = (table: string, row: any) => (HINT[table] && row ? iconUrl(row.icon, row[HINT[table]]) : undefined)
