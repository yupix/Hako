import { useState } from 'react'
import { useNavigate, useRouter } from '@tanstack/react-router'
import { Check, CircleAlert, KeyRound, Save } from 'lucide-react'
import { api } from '../api'
import type { Resource } from '../resources'
import { resources } from '../resources'
import { iconUrl, rowIcon, slugs } from '../icons'
import { Logo } from './Icon'
import { Combobox } from './Combobox'

// row があれば編集(PATCH)、なければ init を初期値に作成(POST)。初期値から変わった列だけ送る
export function Form({ res, row, init, all }: { res: Resource; row?: any; init?: Record<string, unknown>; all: Record<string, any[]> }) {
  const [vals, setVals] = // 新規時は select(not null の列挙)を先頭の選択肢で初期化し、表示と保存を一致させる
  useState<Record<string, any>>(row ?? { ...Object.fromEntries(res.fields.filter((f) => f.type === 'select').map((f) => [f.key, f.options![0]])), ...init })
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)
  const router = useRouter()
  const navigate = useNavigate()
  const set = (k: string, v: unknown) => (setVals((s) => ({ ...s, [k]: v })), setSaved(false))

  async function submit(e: React.FormEvent) {
    e.preventDefault()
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
        const created = await api({ data: { method: 'POST', path: `/api/${res.table}`, body } })
        await navigate({ to: '/r/$table/$id', params: { table: res.table, id: created.id } })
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
              : [['', '未設定'], ...(all[f.ref!] ?? []).map((r): [string, string] => [r.id, resources[f.ref!].label(r, all)])]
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
          return (
            <label key={f.key} className={`block ${wide ? 'col-span-full' : ''}`}>
              <span id={`f-${f.key}`} className="mb-1.5 block text-[13px] font-medium text-muted">{f.label}{f.required && <span className="ml-0.5 text-rose-500">*</span>}</span>
              {input}
            </label>
          )
        })}
      </div>
      <div className="flex items-center justify-end gap-3 rounded-b-xl border-t border-line bg-subtle/50 px-5 py-3 md:px-6">
        {saved && <span className="flex items-center gap-1 text-sm text-emerald-600 dark:text-emerald-400"><Check className="size-4" />保存しました</span>}
        <button type="submit" className="btn btn-primary" disabled={busy}><Save className="size-4" />{row ? '保存' : '作成'}</button>
      </div>
    </form>
  )
}
