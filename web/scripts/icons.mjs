// simple-icons(CC0)から厳選したアイコンをブランド色付きで public/icons にコピーし、スラッグ一覧を src/icons.json に書く
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { getIconSlug } from 'simple-icons/sdk'

const LIST = `proxmox docker nginx cloudflare kubernetes postgresql mysql mariadb redis mongodb traefikproxy caddy apache grafana prometheus gitea gitlab github portainer homeassistant jellyfin plex nextcloud vaultwarden bitwarden pihole adguard wireguard tailscale ubuntu debian archlinux alpinelinux fedora rockylinux almalinux opensuse centos linux apple raspberrypi truenas synology ubiquiti mikrotik cisco fortinet opnsense pfsense openwrt dell hp lenovo supermicro intel amd nvidia vmware minio elasticsearch kibana influxdb rabbitmq mqtt eclipsemosquitto zigbee2mqtt homebridge uptimekuma n8n ollama authentik keycloak immich sonarr radarr qbittorrent transmission mastodon misskey pleroma lemmy matrix element discord wordpress ghost jenkins drone argo ansible terraform vault consul nomad etcd nodedotjs python rust`.split(' ')

const require = createRequire(import.meta.url)
const hex = new Map(require('simple-icons/icons.json').map((i) => [getIconSlug(i), i.hex]))
const out = new URL('../public/icons/', import.meta.url)
mkdirSync(out, { recursive: true })
const ok = []
for (const slug of LIST) {
  if (!hex.has(slug)) { console.warn(`skip: ${slug} は simple-icons にない`); continue }
  const svg = readFileSync(require.resolve(`simple-icons/icons/${slug}.svg`), 'utf8')
  writeFileSync(new URL(`${slug}.svg`, out), svg.replace('<svg', `<svg fill="#${hex.get(slug)}"`))
  ok.push(slug)
}
writeFileSync(new URL('../src/icons.json', import.meta.url), JSON.stringify(ok) + '\n')
console.log(`${ok.length} icons`)
