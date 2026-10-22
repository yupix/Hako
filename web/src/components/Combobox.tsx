import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'

// 入力で絞り込める選択欄(WAI-ARIA の combobox)。opts は [値, 表示名]。値 '' は「未設定」
// labelledBy: 項目名の要素 id。外側の <label> だと候補の文字まで名前に含まれてしまうので明示する
// 見える項目名が無い所では label(読み上げ名)を渡す
export function Combobox({ value, opts, onChange, labelledBy, label: name, placeholder = '入力して検索…' }: { value: string; opts: [string, string][]; onChange: (v: string) => void; labelledBy?: string; label?: string; placeholder?: string }) {
  const id = useId()
  const list = useRef<HTMLUListElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [pos, setPos] = useState<React.CSSProperties>({})
  const [q, setQ] = useState<string>() // undefined = 入力していない(選択中の表示名を出す)
  const [open, setOpen] = useState(false)
  const [act, setAct] = useState(0)
  const label = opts.find(([v]) => v === value)?.[1] ?? ''
  // 全角/半角・大文字小文字を区別せず、空白区切りの語をすべて含むものに絞る
  const norm = (s: string) => s.normalize('NFKC').toLowerCase()
  const words = norm(q ?? '').split(/\s+/).filter(Boolean)
  const hits = words.length ? opts.filter(([, l]) => words.every((w) => norm(l).includes(w))) : opts
  const shown = hits.slice(0, 200) // shortcut: 候補は先頭 200 件まで描く。行が数千になったら仮想スクロールにする
  const close = () => (setOpen(false), setQ(undefined))
  const pick = (v: string) => (onChange(v), close())
  const move = (i: number) => {
    setAct(i)
    list.current?.children[i]?.scrollIntoView({ block: 'nearest' })
  }
  // 候補は画面に固定して出す(overflow-hidden の枠や横スクロールの表の中でも切れないように)。下に余白が無ければ上に開く
  useEffect(() => {
    if (!open) return
    const place = () => {
      const r = input.current!.getBoundingClientRect()
      const below = innerHeight - r.bottom - 8
      const up = below < 200 && r.top > below
      const room = (up ? r.top : below) - 4
      setPos({ left: r.left, width: r.width, maxHeight: Math.min(256, room), ...(up ? { bottom: innerHeight - r.top + 4 } : { top: r.bottom + 4 }) })
    }
    place()
    addEventListener('scroll', place, true)
    addEventListener('resize', place)
    return () => (removeEventListener('scroll', place, true), removeEventListener('resize', place))
  }, [open])
  const onKeyDown = (e: React.KeyboardEvent) => {
    const n = shown.length
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!open) {
        setOpen(true)
        move(Math.max(0, shown.findIndex(([v]) => v === value)))
      } else if (n) move((act + (e.key === 'ArrowDown' ? 1 : n - 1)) % n)
    } else if (e.key === 'Enter' && open) {
      if (shown[act]) pick(shown[act][0])
    } else if (e.key === 'Escape' && open) close()
    else return
    e.preventDefault()
  }
  return (
    <div className="relative">
      <input
        ref={input}
        role="combobox"
        aria-labelledby={labelledBy}
        aria-label={name}
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={open && shown[act] ? `${id}-${act}` : undefined}
        className="input pr-8"
        value={q ?? label}
        placeholder={placeholder}
        onChange={(e) => (setQ(e.target.value), setOpen(true), setAct(0))}
        onFocus={(e) => e.currentTarget.select()}
        onClick={() => setOpen(true)}
        onBlur={close}
        onKeyDown={onKeyDown}
      />
      <ChevronDown className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-faint" />
      {open && (
        <ul ref={list} id={`${id}-list`} role="listbox" style={pos} className="fixed z-50 overflow-y-auto rounded-lg border border-line bg-surface py-1 text-sm shadow-lg">
          {shown.map(([v, l], i) => (
            <li
              key={v}
              id={`${id}-${i}`}
              role="option"
              aria-selected={v === value}
              // mousedown で選ぶ(click だと先に input の blur で閉じてしまう)
              onMouseDown={(e) => (e.preventDefault(), pick(v))}
              onMouseMove={() => act !== i && setAct(i)}
              className={`cursor-pointer truncate px-3 py-1.5 ${i === act ? 'bg-accent/10 text-accent-ink' : ''} ${v === value ? 'font-medium' : ''} ${v === '' ? 'text-faint' : ''}`}
            >
              {l}
            </li>
          ))}
          {!shown.length && <li className="px-3 py-1.5 text-faint">一致するものがありません</li>}
          {hits.length > shown.length && <li className="px-3 py-1.5 text-xs text-faint">他 {hits.length - shown.length} 件。語を足して絞り込んでください</li>}
        </ul>
      )}
    </div>
  )
}
