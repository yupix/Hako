import { Graph as Dagre, layout } from '@dagrejs/dagre'
import { useNavigate } from '@tanstack/react-router'
import { Maximize, Minus, Plus, Server } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { resources } from '../resources'
import { RES_ICON } from './Icon'
import { toneName } from './ui'

// kind: 2 行目に出す種別(既定はリソース名。VM / LXC を見分けるのに使う)
export type GNode = { id: string; label: string; table: string; kind?: string; parentId?: string; icon?: string; status?: string; sub?: string }
// dashed: 依存などの補助線。破線で描き、レイアウトには使わない。普段は隠し、両端か members のノードにホバー/フォーカスしたときだけ出す
export type GEdge = { id: string; source: string; target: string; label?: string; dashed?: boolean; members?: string[] }

// 数百ノードを DOM で描くとメモリを食うので、1 枚の canvas に描く。座標はワールド座標(dagre の配置)で持ち、view で画面へ写す
type Box = GNode & { x: number; y: number; w: number; h: number; group: boolean }
type Route = { e: GEdge; pts: [number, number][]; mid: [number, number]; bb: [number, number, number, number]; slot: number }

const W = 210
const H = 58
const HEAD = 62 // グループノードの見出しの高さ
const PAD = 12
const COLS = 3 // 子ノードは 3 列で折り返す
const MW = 150 // ミニマップ
const MH = 96
const DETAIL = 0.35 // これ未満の倍率では文字・アイコンを省いて箱だけ描く
const MIN_Z = 0.01 // 縦に数万 px ある階層図も全体表示で収まるように
const MINI: Record<string, string> = { sites: '#0ea5e9', devices: '#6366f1', vms: '#8b5cf6', containers: '#10b981', apps: '#f59e0b' }
// ui.tsx の TONE 名 → Tailwind の 500 番(slate は 400)
const TONE_HEX: Record<string, string> = { emerald: '#10b981', sky: '#0ea5e9', violet: '#8b5cf6', cyan: '#06b6d4', amber: '#f59e0b', rose: '#f43f5e', slate: '#94a3b8' }
// 依存線の色。線ごとに固定で割り当て、重なっても見分けられるようにする(色覚多様性を考慮した 8 色。Hako の背景でライト/ダークとも検証済み)。
// ライトでは背景とのコントラストが 3:1 未満の色があるので、線には必ず種類のラベルを添える
const DEP_LIGHT = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948']
const DEP_DARK = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300', '#9085e9', '#e66767']
const DIR: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

// 画像はページ全体で共有。SVG は幅・高さが無いと描けないブラウザがあるので付けてから読む
const IMG = new Map<string, HTMLImageElement>()
function image(src: string, onload: () => void) {
  let im = IMG.get(src)
  if (!im) {
    const el = new Image()
    im = el
    IMG.set(src, el)
    el.onload = onload
    if (/\.svg($|\?)/.test(src))
      fetch(src)
        .then((r) => r.text())
        .then((t) => (el.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(/<svg[^>]*\swidth=/.test(t) ? t : t.replace('<svg', '<svg width="24" height="24"'))}`))
        .catch(() => {})
    else el.src = src
  }
  return im.complete && im.naturalWidth ? im : undefined
}

// align: 'UL' は親を子の列の上端に寄せる(木構造向け。リンク図ではエッジがグループを横切る)
export function Graph({ nodes, edges, align }: { nodes: GNode[]; edges: GEdge[]; align?: 'UL' }) {
  const navigate = useNavigate()
  const open = (b: Box) => navigate({ to: '/r/$table/$id', params: { table: b.table, id: b.id } })
  const wrap = useRef<HTMLDivElement>(null)
  const cv = useRef<HTMLCanvasElement>(null)
  const mini = useRef<HTMLCanvasElement>(null)
  const icons = useRef<HTMLDivElement>(null)
  const view = useRef({ x: 0, y: 0, z: 1 }) // 画面座標 = ワールド座標 * z + (x, y)
  const size = useRef({ w: 0, h: 0 })
  const mm = useRef({ s: 1, ox: 0, oy: 0 }) // ミニマップの写像
  const hover = useRef<string | undefined>(undefined)
  const focus = useRef<string | undefined>(undefined)
  const kb = useRef(false) // canvas にキーボードフォーカスがある
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | undefined>(undefined)
  const raf = useRef(0)
  const draw = useRef(() => {})
  const [allDeps, setAllDeps] = useState(false)
  const [said, setSaid] = useState('') // スクリーンリーダー向けに、フォーカス中のノードを読み上げる

  // 子ノード(parentId)は 1 階層だけ。dagre は親だけを配置し、子は親の中に並べる
  const boxes = useMemo(() => {
    const kids = (id: string) => nodes.filter((n) => n.parentId === id)
    const top = (id: string) => nodes.find((n) => n.id === id)?.parentId ?? id
    const size = (id: string) => {
      const k = kids(id).length
      return k ? { width: Math.min(k, COLS) * (W + PAD) + PAD, height: HEAD + Math.ceil(k / COLS) * (H + PAD) } : { width: W, height: H }
    }
    const g = new Dagre()
    g.setGraph({ rankdir: 'LR', nodesep: 24, ranksep: 90, align })
    g.setDefaultEdgeLabel(() => ({}))
    for (const n of nodes) if (!n.parentId) g.setNode(n.id, size(n.id))
    for (const e of edges) if (!e.dashed && top(e.source) !== top(e.target)) g.setEdge(top(e.source), top(e.target))
    layout(g)
    const out: Box[] = []
    for (const n of nodes.filter((n) => !n.parentId)) {
      const p = g.node(n.id)
      const s = size(n.id)
      const ks = kids(n.id)
      const x = p.x - s.width / 2
      const y = p.y - s.height / 2
      out.push({ ...n, x, y, w: s.width, h: s.height, group: ks.length > 0 })
      ks.forEach((c, i) => out.push({ ...c, x: x + PAD + (i % COLS) * (W + PAD), y: y + HEAD + Math.floor(i / COLS) * (H + PAD), w: W, h: H, group: false }))
    }
    return out
  }, [nodes, edges, align])
  const byId = useMemo(() => new Map(boxes.map((b) => [b.id, b])), [boxes])
  const bounds = useMemo(() => {
    const r = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
    for (const b of boxes) Object.assign(r, { x0: Math.min(r.x0, b.x), y0: Math.min(r.y0, b.y), x1: Math.max(r.x1, b.x + b.w), y1: Math.max(r.y1, b.y + b.h) })
    return r
  }, [boxes])
  const texts = useMemo(() => new Map<string, [string, string]>(), [boxes]) // 省略済みの表示文字列

  // 辺は角を丸めた直交線。左右に離れていれば右端→左端、横に重なれば上下でつなぐ。破線は右側を回り、線ごとに出る幅をずらす
  const routes = useMemo(() => {
    let dep = 0 // 破線の通し番号(色の割り当て用)
    return edges.flatMap((e, i): Route[] => {
      const s = byId.get(e.source)
      const t = byId.get(e.target)
      if (!s || !t) return []
      const sy = s.y + s.h / 2
      const ty = t.y + t.h / 2
      let pts: [number, number][]
      if (e.dashed) {
        const lane = Math.max(s.x + s.w, t.x + t.w) + 16 + (i % 12) * 9
        pts = [[s.x + s.w, sy], [lane, sy], [lane, ty], [t.x + t.w, ty]]
      } else if (t.x >= s.x + s.w) {
        const mx = (s.x + s.w + t.x) / 2
        pts = [[s.x + s.w, sy], [mx, sy], [mx, ty], [t.x, ty]]
      } else if (t.x + t.w <= s.x) {
        const mx = (t.x + t.w + s.x) / 2
        pts = [[s.x, sy], [mx, sy], [mx, ty], [t.x + t.w, ty]]
      } else {
        const down = t.y > s.y
        const y0 = down ? s.y + s.h : s.y
        const y1 = down ? t.y : t.y + t.h
        const my = (y0 + y1) / 2
        pts = [[s.x + s.w / 2, y0], [s.x + s.w / 2, my], [t.x + t.w / 2, my], [t.x + t.w / 2, y1]]
      }
      const xs = pts.map((p) => p[0])
      const ys = pts.map((p) => p[1])
      return [{ e, pts, mid: [(pts[1][0] + pts[2][0]) / 2, (pts[1][1] + pts[2][1]) / 2], bb: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], slot: e.dashed ? dep++ % DEP_LIGHT.length : 0 }]
    })
  }, [edges, byId])

  const schedule = () => {
    if (!raf.current) raf.current = requestAnimationFrame(() => ((raf.current = 0), draw.current()))
  }
  const zoomAt = (px: number, py: number, f: number) => {
    const v = view.current
    const z = Math.min(2, Math.max(MIN_Z, v.z * f))
    view.current = { x: px - (px - v.x) * (z / v.z), y: py - (py - v.y) * (z / v.z), z }
    schedule()
  }
  // top: 最小倍率でも収まらない図は中央でなく先頭(左上、凡例の下)から見せる
  const fitTo = (min: number, max: number, top: boolean) => {
    const { w, h } = size.current
    const { x0, y0, x1, y1 } = bounds
    if (!boxes.length || !w) return
    const z = Math.min(max, Math.max(min, Math.min((w * 0.85) / (x1 - x0), (h * 0.85) / (y1 - y0))))
    let x = (w - (x1 - x0) * z) / 2 - x0 * z
    let y = (h - (y1 - y0) * z) / 2 - y0 * z
    if (top && z === min) {
      x = Math.max(x, 24 - x0 * z)
      y = Math.max(y, 56 - y0 * z)
    }
    view.current = { x, y, z }
    schedule()
  }
  const hit = (cx: number, cy: number) => {
    const r = cv.current!.getBoundingClientRect()
    const { x, y, z } = view.current
    const wx = (cx - r.left - x) / z
    const wy = (cy - r.top - y) / z
    for (let k = boxes.length - 1; k >= 0; k--) {
      const b = boxes[k]
      if (wx >= b.x && wx <= b.x + b.w && wy >= b.y && wy <= b.y + b.h) return b
    }
  }
  const setFocus = (b: Box) => {
    focus.current = b.id
    setSaid(`${b.label}、${b.kind ?? resources[b.table]?.title ?? ''}${b.sub ? `、${b.sub}` : ''}`)
    const { x, y, z } = view.current
    const { w, h } = size.current
    const sx = b.x * z + x
    const sy = b.y * z + y
    if (sx < 0 || sy < 0 || sx + b.w * z > w || sy + b.h * z > h) view.current = { z, x: w / 2 - (b.x + b.w / 2) * z, y: h / 2 - (b.y + b.h / 2) * z }
    schedule()
  }

  // 矢印でノード間を移動(向きに沿って近く、横ずれが小さいもの)、Enter で詳細、Shift+矢印で画面移動、+/- でズーム、0 で全体表示
  const onKeyDown = (e: React.KeyboardEvent) => {
    const dir = DIR[e.key]
    const cur = focus.current ? byId.get(focus.current) : undefined
    const { w, h } = size.current
    if (dir && !e.shiftKey) {
      const c = (b: Box) => [b.x + b.w / 2, b.y + b.h / 2]
      let best: Box | undefined
      if (cur) {
        let bd = Infinity
        const [fx, fy] = c(cur)
        for (const b of boxes) {
          if (b === cur) continue
          const [bx, by] = c(b)
          const along = (bx - fx) * dir[0] + (by - fy) * dir[1]
          const d = along + Math.abs((bx - fx) * dir[1] + (by - fy) * dir[0]) * 2
          if (along > 0 && d < bd) [best, bd] = [b, d]
        }
      } else {
        // 最初は画面に見えている中で左上のノード
        const { x, y, z } = view.current
        best = boxes.find((b) => b.x * z + x >= 0 && b.y * z + y >= 0) ?? boxes[0]
      }
      if (best) setFocus(best)
    } else if (dir) {
      view.current = { ...view.current, x: view.current.x - dir[0] * 120, y: view.current.y - dir[1] * 120 }
      schedule()
    } else if (e.key === 'Enter' && cur) open(cur)
    else if (e.key === '+' || e.key === '=') zoomAt(w / 2, h / 2, 1.2)
    else if (e.key === '-') zoomAt(w / 2, h / 2, 1 / 1.2)
    else if (e.key === '0') fitTo(MIN_Z, 2, false)
    else if (e.key === 'Escape') {
      focus.current = undefined
      setSaid('')
      schedule()
    } else return
    e.preventDefault()
  }

  // 描画は毎フレームではなく、変化があったときに requestAnimationFrame で 1 回だけ行う
  draw.current = () => {
    const c = cv.current
    if (!c) return
    const ctx = c.getContext('2d')!
    const css = getComputedStyle(document.documentElement)
    const v = (n: string) => css.getPropertyValue(n).trim()
    const col = { canvas: v('--canvas'), surface: v('--surface'), line: v('--line'), ink: v('--ink'), muted: v('--muted'), faint: v('--faint'), accent: v('--accent') }
    const sans = getComputedStyle(document.body).fontFamily
    const mono = v('--font-mono') || 'ui-monospace, Menlo, monospace'
    const pal = matchMedia('(prefers-color-scheme: dark)').matches ? DEP_DARK : DEP_LIGHT
    const dpr = devicePixelRatio
    const { w, h } = size.current
    const { x, y, z } = view.current
    const act = hover.current ?? (kb.current ? focus.current : undefined)
    const showDep = (e: GEdge) => allDeps || (!!act && [e.source, e.target, ...(e.members ?? [])].includes(act))
    const [vx0, vy0, vx1, vy1] = [-x / z, -y / z, (w - x) / z, (h - y) / z]
    const out = (bx0: number, by0: number, bx1: number, by1: number) => bx0 > vx1 || by0 > vy1 || bx1 < vx0 || by1 < vy0
    const rect = (rx: number, ry: number, rw: number, rh: number, r: number | number[]) => {
      ctx.beginPath()
      ctx.roundRect(rx, ry, rw, rh, r)
    }

    // 背景のドット(画面座標)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = col.canvas
    ctx.fillRect(0, 0, w, h)
    const gap = 18 * z
    if (gap >= 6) {
      ctx.fillStyle = col.line
      const d = Math.max(1, 1.2 * z)
      for (let gx = ((x % gap) + gap) % gap; gx < w; gx += gap) for (let gy = ((y % gap) + gap) % gap; gy < h; gy += gap) ctx.fillRect(gx, gy, d, d)
    }

    ctx.setTransform(dpr * z, 0, 0, dpr * z, dpr * x, dpr * y)
    // 辺
    for (const r of routes) {
      if ((r.e.dashed && !showDep(r.e)) || out(...r.bb)) continue
      ctx.lineWidth = r.e.dashed ? 2 : 1.5
      ctx.strokeStyle = r.e.dashed ? pal[r.slot] : col.faint
      ctx.setLineDash(r.e.dashed ? [6, 4] : [])
      ctx.beginPath()
      ctx.moveTo(...r.pts[0])
      for (let k = 1; k < r.pts.length - 1; k++) {
        const [p, q, n] = [r.pts[k - 1], r.pts[k], r.pts[k + 1]]
        ctx.arcTo(q[0], q[1], n[0], n[1], Math.min(6, Math.hypot(q[0] - p[0], q[1] - p[1]) / 2, Math.hypot(n[0] - q[0], n[1] - q[1]) / 2))
      }
      ctx.lineTo(...r.pts[r.pts.length - 1])
      ctx.stroke()
      if (r.e.dashed) {
        // 依存先(右から入る)に矢印
        const [tx, ty] = r.pts[r.pts.length - 1]
        ctx.fillStyle = pal[r.slot]
        ctx.beginPath()
        ctx.moveTo(tx, ty)
        ctx.lineTo(tx + 7, ty - 4)
        ctx.lineTo(tx + 7, ty + 4)
        ctx.fill()
      }
    }
    ctx.setLineDash([])
    if (z >= 0.45) {
      ctx.font = `11px ${mono}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      for (const r of routes) {
        if (!r.e.label || (r.e.dashed && !showDep(r.e)) || out(...r.bb)) continue
        const lw = ctx.measureText(r.e.label).width + 12
        rect(r.mid[0] - lw / 2, r.mid[1] - 9, lw, 18, 6)
        ctx.fillStyle = col.surface
        ctx.fill()
        if (r.e.dashed) {
          // 文字は本文色のまま、枠を線の色にしてどの線のラベルか分かるようにする
          ctx.lineWidth = 1.5
          ctx.strokeStyle = pal[r.slot]
          ctx.stroke()
        }
        ctx.fillStyle = col.muted
        ctx.fillText(r.e.label, r.mid[0], r.mid[1] + 0.5)
      }
      ctx.textAlign = 'start'
      ctx.textBaseline = 'alphabetic'
    }

    // ノード
    const F1 = `600 13px ${sans}`
    const F2 = `11px ${sans}`
    const fit = (s: string, max: number, font: string) => {
      ctx.font = font
      if (ctx.measureText(s).width <= max) return s
      let n = s.length
      while (n > 0 && ctx.measureText(`${s.slice(0, n)}…`).width > max) n--
      return `${s.slice(0, n)}…`
    }
    const resIcon = (table: string) => {
      const svg = icons.current?.querySelector(`[data-t="${table}"]`)?.outerHTML.replaceAll('currentColor', col.accent)
      return svg ? image(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, schedule) : undefined
    }
    const body = (b: Box, by: number) => {
      // ロゴがあれば白いタイル、なければリソースの記号(Icon.tsx の Logo と同じ見た目)
      const [lx, ly] = [b.x + 12, by + 13]
      rect(lx, ly, 32, 32, 8)
      if (b.icon) {
        ctx.fillStyle = '#fff'
        ctx.fill()
        ctx.strokeStyle = 'rgb(15 23 42 / 0.08)'
        ctx.stroke()
        const im = image(b.icon, schedule)
        if (im) ctx.drawImage(im, lx + 6, ly + 6, 20, 20)
      } else {
        ctx.globalAlpha = 0.1
        ctx.fillStyle = col.accent
        ctx.fill()
        ctx.globalAlpha = 1
        const im = resIcon(b.table)
        if (im) ctx.drawImage(im, lx + 6, ly + 6, 20, 20)
      }
      let t = texts.get(b.id)
      if (!t) {
        const max = b.w - 24 - 42 - (b.status ? 18 : 0)
        t = [fit(b.label, max, F1), fit(`${b.kind ?? resources[b.table]?.title ?? ''}${b.sub ? ` · ${b.sub}` : ''}`, max, F2)]
        texts.set(b.id, t)
      }
      ctx.font = F1
      ctx.fillStyle = col.ink
      ctx.fillText(t[0], lx + 42, by + 26)
      ctx.font = F2
      ctx.fillStyle = col.muted
      ctx.fillText(t[1], lx + 42, by + 41)
      if (b.status) {
        const [cx, cy] = [b.x + b.w - 17, by + 29]
        ctx.fillStyle = col.surface
        ctx.beginPath()
        ctx.arc(cx, cy, 7, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = TONE_HEX[toneName(b.status)]
        ctx.beginPath()
        ctx.arc(cx, cy, 5, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    ctx.lineWidth = 1
    for (const b of boxes) {
      if (out(b.x, b.y, b.x + b.w, b.y + b.h)) continue
      const on = b.id === hover.current || (kb.current && b.id === focus.current)
      rect(b.x, b.y, b.w, b.h, b.group ? 16 : 12)
      if (b.group) {
        ctx.globalAlpha = 0.04
        ctx.fillStyle = col.accent
        ctx.fill()
        ctx.globalAlpha = on ? 1 : 0.25
        ctx.strokeStyle = col.accent
        ctx.stroke()
        ctx.globalAlpha = 1
        if (z < DETAIL) continue
        rect(b.x + 1, b.y + 1, b.w - 2, HEAD - 1, [15, 15, 0, 0])
        ctx.globalAlpha = 0.8
        ctx.fillStyle = col.surface
        ctx.fill()
        ctx.globalAlpha = 1
        body(b, b.y + 2)
        continue
      }
      ctx.fillStyle = col.surface
      ctx.fill()
      ctx.strokeStyle = on ? col.accent : col.line
      ctx.stroke()
      if (kb.current && b.id === focus.current) {
        // フォーカスリング
        ctx.globalAlpha = 0.2
        ctx.lineWidth = 6
        rect(b.x - 3, b.y - 3, b.w + 6, b.h + 6, 15)
        ctx.stroke()
        ctx.globalAlpha = 1
        ctx.lineWidth = 1
      }
      if (z >= DETAIL) body(b, b.y)
    }

    // ミニマップ
    const m = mini.current?.getContext('2d')
    if (m && boxes.length) {
      const { x0, y0, x1, y1 } = bounds
      const s = Math.min((MW - 8) / (x1 - x0), (MH - 8) / (y1 - y0))
      const ox = (MW - (x1 - x0) * s) / 2 - x0 * s
      const oy = (MH - (y1 - y0) * s) / 2 - y0 * s
      mm.current = { s, ox, oy }
      m.setTransform(dpr, 0, 0, dpr, 0, 0)
      m.fillStyle = col.surface
      m.fillRect(0, 0, MW, MH)
      for (const b of boxes) {
        m.globalAlpha = b.group ? 0.25 : 1
        m.fillStyle = MINI[b.table] ?? TONE_HEX.slate
        m.fillRect(ox + b.x * s, oy + b.y * s, Math.max(1, b.w * s), Math.max(1, b.h * s))
      }
      m.globalAlpha = 1
      m.strokeStyle = col.accent
      m.lineWidth = 1.5
      m.strokeRect(ox + vx0 * s, oy + vy0 * s, (vx1 - vx0) * s, (vy1 - vy0) * s)
    }
  }

  useEffect(() => {
    const el = wrap.current!
    const c = cv.current!
    const m = mini.current!
    let first = true
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect()
      const dpr = devicePixelRatio
      size.current = { w: r.width, h: r.height }
      c.width = r.width * dpr
      c.height = r.height * dpr
      m.width = MW * dpr
      m.height = MH * dpr
      if (first) fitTo(0.5, 1.2, true)
      first = false
      schedule()
    })
    ro.observe(el)
    // React の onWheel は passive なので preventDefault できない
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = c.getBoundingClientRect()
      zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)))
    }
    c.addEventListener('wheel', wheel, { passive: false })
    const mq = matchMedia('(prefers-color-scheme: dark)')
    mq.addEventListener('change', schedule)
    return () => {
      ro.disconnect()
      c.removeEventListener('wheel', wheel)
      mq.removeEventListener('change', schedule)
      cancelAnimationFrame(raf.current)
      raf.current = 0
    }
  }, [boxes])
  useEffect(schedule)

  // ミニマップのクリック・ドラッグでその位置を中央に
  const onMini = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!e.buttons) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const r = e.currentTarget.getBoundingClientRect()
    const { s, ox, oy } = mm.current
    const { w, h } = size.current
    const z = view.current.z
    view.current = { z, x: w / 2 - ((e.clientX - r.left - ox) / s) * z, y: h / 2 - ((e.clientY - r.top - oy) / s) * z }
    schedule()
  }

  const tables = [...new Set(nodes.map((n) => n.table))]
  const deps = edges.filter((e) => e.dashed).length
  const chip = 'flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs shadow-xs backdrop-blur'
  const ctl = 'grid size-8 place-items-center text-muted transition hover:bg-subtle hover:text-ink'
  return (
    <div ref={wrap} className="card relative h-[calc(100vh-12rem)] min-h-96 overflow-hidden">
      <canvas
        ref={cv}
        tabIndex={0}
        role="application"
        aria-label={`${tables.map((t) => resources[t]?.title).join('・')}の図。矢印キーでノードを移動、Enter で詳細を開く`}
        className="absolute inset-0 size-full cursor-grab touch-none outline-none focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-inset"
        onKeyDown={onKeyDown}
        onFocus={() => ((kb.current = true), schedule())}
        onBlur={() => ((kb.current = false), schedule())}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { x: e.clientX, y: e.clientY, vx: view.current.x, vy: view.current.y, moved: false }
        }}
        onPointerMove={(e) => {
          const d = drag.current
          // ボタンを離したイベントを取りこぼしていたら(ウィンドウ外で離した等)ドラッグを終える
          if (d && !e.buttons) drag.current = undefined
          else if (d) {
            const [dx, dy] = [e.clientX - d.x, e.clientY - d.y]
            if (!d.moved && Math.hypot(dx, dy) < 4) return
            d.moved = true
            e.currentTarget.style.cursor = 'grabbing'
            view.current = { ...view.current, x: d.vx + dx, y: d.vy + dy }
            schedule()
            return
          }
          const b = hit(e.clientX, e.clientY)
          if (b?.id !== hover.current) {
            hover.current = b?.id
            e.currentTarget.style.cursor = b ? 'pointer' : ''
            schedule()
          }
        }}
        onPointerUp={(e) => {
          const d = drag.current
          drag.current = undefined
          e.currentTarget.style.cursor = ''
          const b = d && !d.moved && hit(e.clientX, e.clientY)
          if (b) open(b)
        }}
        onPointerCancel={() => (drag.current = undefined)}
        onPointerLeave={() => {
          if (!hover.current) return
          hover.current = undefined
          schedule()
        }}
      />
      <p aria-live="polite" className="sr-only">{said}</p>
      {/* canvas に描くリソースの記号。lucide の SVG をここから読み取って画像にする */}
      <div ref={icons} hidden>
        {tables.map((t) => {
          const I = RES_ICON[t] ?? Server
          return <I key={t} data-t={t} strokeWidth={1.75} />
        })}
      </div>

      <div className="pointer-events-none absolute top-3 left-3 flex flex-wrap gap-1.5">
        {tables.map((t) => {
          const I = RES_ICON[t] ?? Server
          return <span key={t} className={`${chip} border-line bg-surface/90 text-muted`}><I className="size-3.5" />{resources[t]?.title}<span className="tabular-nums text-faint">{nodes.filter((n) => n.table === t).length}</span></span>
        })}
        {deps > 0 && (
          <button type="button" aria-pressed={allDeps} onClick={() => setAllDeps((v) => !v)} title="クリックで全ての依存線を表示/非表示"
            className={`${chip} pointer-events-auto transition ${allDeps ? 'border-accent/40 bg-accent/10 text-accent-ink' : 'border-line bg-surface/90 text-muted hover:border-accent/40'}`}>
            <span className="w-4 border-t-2 border-dashed border-accent" />アプリ依存<span className="tabular-nums text-faint">{deps}</span>
            <span className="text-faint">· {allDeps ? '全表示中' : 'ノードに乗せると表示'}</span>
          </button>
        )}
      </div>
      <div className="absolute bottom-3 left-3 flex flex-col divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface shadow-sm">
        <button type="button" aria-label="拡大" className={ctl} onClick={() => zoomAt(size.current.w / 2, size.current.h / 2, 1.2)}><Plus className="size-4" /></button>
        <button type="button" aria-label="縮小" className={ctl} onClick={() => zoomAt(size.current.w / 2, size.current.h / 2, 1 / 1.2)}><Minus className="size-4" /></button>
        <button type="button" aria-label="全体表示" className={ctl} onClick={() => fitTo(MIN_Z, 2, false)}><Maximize className="size-3.5" /></button>
      </div>
      <canvas ref={mini} aria-hidden className="absolute right-3 bottom-3 cursor-pointer touch-none rounded-lg border border-line shadow-sm" style={{ width: MW, height: MH }} onPointerDown={onMini} onPointerMove={onMini} />
      <p className="pointer-events-none absolute bottom-3 left-1/2 hidden -translate-x-1/2 rounded-full bg-surface/90 px-3 py-1 text-[11px] whitespace-nowrap text-faint shadow-xs backdrop-blur md:block">ドラッグ: 移動 · ホイール: ズーム · 矢印: ノード移動 · Enter: 詳細 · Shift+矢印: 画面移動 · + − 0: ズーム</p>
    </div>
  )
}
