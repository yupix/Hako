import { HeadContent, Link, Scripts, createRootRoute, useRouter } from '@tanstack/react-router'
import type { LucideIcon } from 'lucide-react'
import { Box, FileQuestionMark, GitFork, LayoutDashboard, RefreshCw, TriangleAlert, Waypoints } from 'lucide-react'
import { resources } from '../resources'
import { RES_ICON } from '../components/Icon'
import { EmptyState, GROUPS } from '../components/ui'

import appCss from '../styles.css?url'

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'Hako' },
    ],
    links: [{ rel: 'stylesheet', href: appCss }],
  }),
  shellComponent: RootDocument,
  errorComponent: ({ error }) => <ErrorPage error={error as Error} />,
  notFoundComponent: () => (
    <div className="card mx-auto mt-16 max-w-md">
      <EmptyState icon={FileQuestionMark} title="ページが見つかりません">
        <p>URL が正しいか確認してください。</p>
        <Link to="/" className="btn mt-4">ダッシュボードへ戻る</Link>
      </EmptyState>
    </div>
  ),
})

function ErrorPage({ error }: { error: Error }) {
  const router = useRouter()
  return (
    <div className="card mx-auto mt-16 max-w-lg border-rose-500/30">
      <EmptyState icon={TriangleAlert} title="読み込みに失敗しました">
        <p className="font-mono text-xs break-all text-rose-600 dark:text-rose-400">{error.message}</p>
        <p className="mt-2">時間をおいて再試行するか、API サーバーの状態を確認してください。</p>
        <button className="btn mt-4" onClick={() => router.invalidate()}><RefreshCw className="size-4" />再試行</button>
      </EmptyState>
    </div>
  )
}

// md 未満はアイコンだけの細いレールにする
const NAV = 'group flex items-center gap-3 rounded-lg px-2.5 py-1.5 text-slate-400 transition hover:bg-white/5 hover:text-white max-md:justify-center'
const ACTIVE = { className: 'bg-white/10 text-white shadow-[inset_2px_0_0_var(--color-indigo-400)]' }
const NavItem = ({ icon: I, label, to, table, exact }: { icon: LucideIcon; label: string; to: '/' | '/r/$table' | '/topology' | '/hierarchy'; table?: string; exact?: boolean }) => (
  <Link to={to} params={table ? { table } : {}} activeOptions={{ exact }} className={NAV} activeProps={ACTIVE} title={label}>
    <I className="size-4 flex-none" strokeWidth={1.75} /><span className="truncate max-md:hidden">{label}</span>
  </Link>
)
const GroupTitle = ({ children }: { children: string }) => <div className="mt-4 mb-1 px-2.5 text-[11px] font-semibold tracking-wider text-slate-500 uppercase max-md:hidden">{children}</div>

function RootDocument({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja">
      <head>
        <HeadContent />
      </head>
      <body className="flex min-h-screen bg-canvas font-sans text-ink antialiased">
        <nav className="sticky top-0 flex h-screen w-16 flex-none flex-col overflow-y-auto bg-side px-2.5 py-4 text-sm md:w-60 md:px-3">
          <Link to="/" className="mb-4 flex items-center gap-2.5 px-1.5 max-md:justify-center">
            <span className="grid size-8 place-items-center rounded-lg bg-gradient-to-br from-indigo-400 to-violet-600 text-white shadow-lg shadow-indigo-500/30"><Box className="size-4.5" strokeWidth={2.25} /></span>
            <span className="max-md:hidden">
              <span className="block text-base leading-tight font-semibold text-white">Hako</span>
              <span className="block text-[11px] text-slate-500">IT 資産管理</span>
            </span>
          </Link>
          <NavItem to="/" icon={LayoutDashboard} label="ダッシュボード" exact />
          {GROUPS.map((g) => (
            <div key={g.title}>
              <GroupTitle>{g.title}</GroupTitle>
              {g.tables.map((t) => <NavItem key={t} to="/r/$table" table={t} icon={RES_ICON[t]} label={resources[t].title} />)}
            </div>
          ))}
          <GroupTitle>可視化</GroupTitle>
          <NavItem to="/topology" icon={Waypoints} label="トポロジー図" />
          <NavItem to="/hierarchy" icon={GitFork} label="階層図" />
        </nav>
        <main className="min-w-0 flex-1 px-5 py-6 md:px-10 md:py-8"><div className="mx-auto max-w-7xl">{children}</div></main>
        <Scripts />
      </body>
    </html>
  )
}
