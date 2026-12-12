import { useState } from 'react'
import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import { Check, CircleAlert, KeyRound, Save } from 'lucide-react'
import { api } from '../api'
import type { Field, Resource } from '../resources'
import { resources } from '../resources'
import { iconUrl, rowIcon, slugs } from '../icons'
import { Logo } from './Icon'
import { Combobox } from './Combobox'

type Vals = Record<string, any>
type Scope = NonNullable<Field['scope']>[number]
const scopeKey = (s: Scope, r: any, all: Record<string, any[]>) => (s.get ? s.get(r, all) : r[s.by]) ?? null
export const fits = (f: Field, r: any, v: Vals, all: Record<string, any[]>) => !f.scope?.some((s) => v[s.by] && scopeKey(s, r, all) !== v[s.by])

// k を x にした入力値。相方を外し、選んだ候補から空の親を埋め、絞り込みに合わなくなった ref を外す
export function apply(fields: Field[], all: Record<string, any[]>, v: Vals, k: string, x: unknown): Vals {
  const n = { ...v, [k]: x }
  const f = fields.find((g) => g.key === k)
  if (x && f?.excl) n[f.excl] = null
  const r = x && f?.ref ? all[f.ref]?.find((c) => c.id === x) : undefined
  for (const s of (r && f!.scope) || []) {
    const p = scopeKey(s, r, all)
    if (!n[s.by] && p != null) n[s.by] = p
  }
  for (const g of fields) {
    const c = g.scope && n[g.key] ? all[g.ref!]?.find((c) => c.id === n[g.key]) : undefined
    if (c && !fits(g, c, n, all)) n[g.key] = null
  }
  return n
}

// row があれば編集(PATCH)、なければ init を初期値に作成(POST)。初期値から変わった列だけ送る。作成後は back(追加元)か作成した行へ移る
export function Form({ res, row, init, back, all }: { res: Resource; row?: any; init?: Record<string, unknown>; back?: { table: string; id: string; hash: string }; all: Record<string, any[]> }) {
  const [vals, setVals] = useState<Vals>(() =>
    row ??
    // 新規時は select(not null の列挙)を先頭の選択肢で初期化し、表示と保存を一致させる。init(関連の「追加」など)からも親を埋める
    Object.entries(init ?? {}).reduce((v, [k, x]) => apply(res.fields, all, v, k, x), Object.fromEntries(res.fields.filter((f) => f.type === 'select').map((f) => [f.key, f.options![0]]))),
  )
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [again, setAgain] = useState(false)
  const [created, setCreated] = useState<{ id: string; label: string } | null>(null)
  const router = useRouter()
  const navigate = useNavigate()
  const set = (k: string, v: unknown) => (setVals((s) => apply(res.fields, all, s, k, v)), setSaved(false))

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const form = e.currentTarget
    setError('')
    const missing = res.fields.find((f) => f.required && (vals[f.key] == null || vals[f.key] === ''))
    if (missing) return setError(`${missing.label} は必須です`)
    setBusy(true)
    try {
      const body: Record<string, unknown> = {}
      for (const f of res.fields) {
        const v = vals[f.key]
        if (v === (row ?? {})[f.key]) continue
        if (f.type === 'json' && v === '') continue
        body[f.key] = f.type === 'json' && typeof v === 'string' ? JSON.parse(v) : v
      }
      if (row) {
        await api({ data: { method: 'PATCH', path: `/api/${res.table}/${row.id}`, body } })
        await router.invalidate()
        setSaved(true)
      } else {
        const made = await api({ data: { method: 'POST', path: `/api/${res.table}`, body } })
        const dest = back ?? { table: res.table, id: made.id, hash: '' }
        if (!again) return void (await navigate({ to: '/r/$table/$id', params: { table: dest.table, id: dest.id }, hash: dest.hash || undefined }))
        // 続けて追加: 参照と選択肢は引き継ぎ、名前などは空にして先頭の項目から打ち直せるようにする
        setVals(Object.fromEntries(res.fields.filter((f) => f.type === 'ref' || f.type === 'select').map((f) => [f.key, vals[f.key]])))
        setCreated({ id: made.id, label: res.label(made, all) })
        await router.invalidate()
        form.querySelector<HTMLElement>('input:not(:disabled), textarea')?.focus()
      }
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="card">
      <div className="grid gap-x-6 gap-y-5 p-5 md:grid-cols-2 md:p-6 xl:grid-cols-3">
        {error && (
          <p role="alert" className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-700 col-span-full dark:text-rose-300">
            <CircleAlert className="mt-0.5 size-4 flex-none" />{error}
          </p>
        )}
        {res.fields.map((f) => {
          const v = vals[f.key]
          const wide = f.type === 'textarea' || f.type === 'json'
          let input
          if (f.readonly) {
            input = <input className="input" disabled value={v ? new Date(v).toLocaleString('ja-JP') : ''} />
          } else if (wide) {
            input = <textarea className={`input min-h-20 ${f.type === 'json' ? 'font-mono text-xs' : ''}`} value={typeof v === 'string' ? v : v == null ? '' : JSON.stringify(v)} onChange={(e) => set(f.key, e.target.value)} />
          } else if (f.type === 'select' || f.type === 'ref') {
            const opts: [string, string][] = f.type === 'select'
              ? f.options!.map((o) => [o, o])
              : [['', '未設定'], ...(all[f.ref!] ?? []).filter((r) => r.id === v || fits(f, r, vals, all)).map((r): [string, string] => [r.id, resources[f.ref!].label(r, all)])]
            input = <Combobox value={v ?? ''} opts={opts} onChange={(x) => set(f.key, x || null)} labelledBy={`f-${f.key}`} />
          } else if (f.type === 'number') {
            input = <input className="input tabular-nums" type="number" value={v ?? ''} onChange={(e) => set(f.key, e.target.value === '' ? null : Number(e.target.value))} />
          } else if (f.type === 'date') {
            input = <input className="input tabular-nums" type="date" value={v ?? ''} onChange={(e) => set(f.key, e.target.value || null)} />
          } else if (f.type === 'icon') {
            input = (
              <span className="flex gap-2">
                <Logo key={v} src={rowIcon(res.table, vals) ?? iconUrl(v)} table={res.table} size="md" />
                <input className="input" list="icon-slugs" value={v ?? ''} placeholder="空なら自動推定" onChange={(e) => set(f.key, e.target.value)} />
                <datalist id="icon-slugs">{slugs.map((s) => <option key={s} value={s} />)}</datalist>
              </span>
            )
          } else if (f.key === 'agent_token') {
            input = (
              <span className="flex gap-2">
                <input className="input font-mono text-xs" value={v ?? ''} onChange={(e) => set(f.key, e.target.value)} />
                <button type="button" className="btn" onClick={() => set(f.key, crypto.randomUUID())}><KeyRound className="size-4" />生成</button>
              </span>
            )
          } else {
            input = <input className="input" value={v ?? ''} onChange={(e) => set(f.key, e.target.value)} />
          }
          const by = f.scope?.filter((s) => vals[s.by]).map((s) => res.fields.find((g) => g.key === s.by)?.label).join('・')
          return (
            <label key={f.key} className={`block ${wide ? 'col-span-full' : ''}`}>
              <span id={`f-${f.key}`} className="mb-1.5 block text-[13px] font-medium text-muted">
                {f.label}{f.required && <span className="ml-0.5 text-rose-500">*</span>}
                {by && <span className="ml-1.5 text-xs font-normal text-faint">{by}で絞り込み</span>}
              </span>
              {input}
            </label>
          )
        })}
      </div>
      <div className="flex items-center justify-end gap-3 rounded-b-xl border-t border-line bg-subtle/50 px-5 py-3 md:px-6">
        <span role="status" className="mr-auto flex items-center gap-1 text-sm text-emerald-600 empty:hidden dark:text-emerald-400">
          {saved && <><Check className="size-4" />保存しました</>}
          {created && <><Check className="size-4" />「<Link to="/r/$table/$id" params={{ table: res.table, id: created.id }} className="underline">{created.label}</Link>」を作成しました</>}
        </span>
        {back && <Link to="/r/$table/$id" params={{ table: back.table, id: back.id }} hash={back.hash || undefined} className="btn">戻る</Link>}
        {!row && (
          <label className="flex items-center gap-1.5 text-sm text-muted">
            <input type="checkbox" className="size-4 accent-accent" checked={again} onChange={(e) => setAgain(e.target.checked)} />続けて追加
          </label>
        )}
        <button type="submit" className="btn btn-primary" disabled={busy}><Save className="size-4" />{row ? '保存' : back && !again ? '作成して戻る' : '作成'}</button>
      </div>
    </form>
  )
}
