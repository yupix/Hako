import { createServerFn } from '@tanstack/react-start'
import { resources } from './resources'

export const api = createServerFn({ method: 'POST' })
  .validator((d: { method: 'GET' | 'POST' | 'PATCH' | 'DELETE'; path: string; body?: unknown }) => d)
  .handler(async ({ data }): Promise<any> => {
    const res = await fetch(`${process.env.API_URL ?? 'http://localhost:8080'}${data.path}`, {
      method: data.method,
      headers: data.body === undefined ? undefined : { 'content-type': 'application/json' },
      body: data.body === undefined ? undefined : JSON.stringify(data.body),
    })
    const text = await res.text()
    const json = text ? JSON.parse(text) : null
    if (!res.ok) throw new Error(json?.error ?? res.statusText)
    return json
  })

export const get = (path: string) => api({ data: { method: 'GET', path } })

// shortcut: 全テーブルを全件取得している。行数が増えたら必要な参照先だけ・件数を絞って取得する
export const loadAll = async (): Promise<Record<string, any[]>> =>
  Object.fromEntries(
    await Promise.all(Object.keys(resources).map(async (t) => [t, await get(`/api/${t}`)] as const)),
  )
