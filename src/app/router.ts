import { useSyncExternalStore } from 'react'
import { isLeaveBlocked, requestLeave } from './leaveGuard'

/**
 * Маршрутизация по hash: работает на статическом хостинге без настройки сервера.
 * В адресе только идентификаторы инструкций и испытаний — отметки и заметки в URL не попадают.
 */
export type Route =
  | { name: 'library' }
  | { name: 'about' }
  | { name: 'instruction'; id: string; version?: number }
  | { name: 'editor'; id: string; stepId?: string }
  | { name: 'issues'; id: string }
  | { name: 'trials'; id: string }
  | { name: 'compare'; id: string; from?: number; to?: number }
  | { name: 'export'; id: string }
  | { name: 'print'; id: string; version: number }
  | { name: 'report'; id: string; from?: number; to?: number }
  | { name: 'data' }
  | { name: 'import' }
  | { name: 'trial'; id: string }
  | { name: 'not-found' }

export const paths = {
  library: () => '#/',
  about: () => '#/about',
  instruction: (id: string, version?: number) =>
    `#/instructions/${id}${version !== undefined ? `/v/${version}` : ''}`,
  editor: (id: string, stepId?: string) => `#/instructions/${id}/edit${stepId ? `/${stepId}` : ''}`,
  issues: (id: string) => `#/instructions/${id}/issues`,
  trials: (id: string) => `#/instructions/${id}/trials`,
  compare: (id: string, from?: number, to?: number) =>
    `#/instructions/${id}/compare${from !== undefined && to !== undefined ? `/${from}/${to}` : ''}`,
  exportData: (id: string) => `#/instructions/${id}/export`,
  print: (id: string, version: number) => `#/instructions/${id}/v/${version}/print`,
  report: (id: string, from?: number, to?: number) =>
    `#/instructions/${id}/report${from !== undefined && to !== undefined ? `/${from}/${to}` : ''}`,
  data: () => '#/data',
  importData: () => '#/import',
  trial: (id: string) => `#/trials/${id}`,
}

export function parseRoute(hash: string): Route {
  const path = hash.replace(/^#/, '') || '/'
  if (path === '/' || path === '') return { name: 'library' }
  if (path === '/about') return { name: 'about' }
  if (path === '/import') return { name: 'import' }
  if (path === '/data') return { name: 'data' }
  const uuid = '([0-9a-f-]{36})'
  const editor = path.match(new RegExp(`^/instructions/${uuid}/edit(?:/${uuid})?/?$`, 'i'))
  if (editor?.[1]) return editor[2] ? { name: 'editor', id: editor[1], stepId: editor[2] } : { name: 'editor', id: editor[1] }
  const section = path.match(new RegExp(`^/instructions/${uuid}/(issues|export|trials)/?$`, 'i'))
  if (section?.[1]) {
    const name = section[2]!.toLowerCase() as 'issues' | 'export' | 'trials'
    return { name, id: section[1] }
  }
  const compare = path.match(new RegExp(`^/instructions/${uuid}/compare(?:/(\\d{1,4})/(\\d{1,4}))?/?$`, 'i'))
  if (compare?.[1]) {
    return compare[2] && compare[3]
      ? { name: 'compare', id: compare[1], from: Number(compare[2]), to: Number(compare[3]) }
      : { name: 'compare', id: compare[1] }
  }
  const print = path.match(new RegExp(`^/instructions/${uuid}/v/(\\d{1,4})/print/?$`, 'i'))
  if (print?.[1] && print[2]) return { name: 'print', id: print[1], version: Number(print[2]) }
  const report = path.match(new RegExp(`^/instructions/${uuid}/report(?:/(\\d{1,4})/(\\d{1,4}))?/?$`, 'i'))
  if (report?.[1]) {
    return report[2] && report[3]
      ? { name: 'report', id: report[1], from: Number(report[2]), to: Number(report[3]) }
      : { name: 'report', id: report[1] }
  }
  const instruction = path.match(new RegExp(`^/instructions/${uuid}(?:/v/(\\d{1,4}))?/?$`, 'i'))
  if (instruction?.[1]) {
    const id = instruction[1]
    if (instruction[2]) return { name: 'instruction', id, version: Number(instruction[2]) }
    return { name: 'instruction', id }
  }
  const trial = path.match(/^\/trials\/([0-9a-f-]{36})\/?$/i)
  if (trial?.[1]) return { name: 'trial', id: trial[1] }
  return { name: 'not-found' }
}

/**
 * Текущий маршрут — это «подтверждённый» hash. Смена адреса (ссылка, кнопка, «Назад»/«Вперёд»,
 * ручной ввод) сначала проходит через охранника ухода: если на экране несохранённые данные,
 * адрес возвращается назад, а экран остаётся смонтированным, пока пользователь не решит.
 */
let committed = typeof window === 'undefined' ? '' : window.location.hash
let waiting: { hash: string; replace: boolean } | null = null
const listeners = new Set<() => void>()

function commit(hash: string) {
  committed = hash
  for (const listener of listeners) listener()
}

function urlWithHash(hash: string): string {
  const url = new URL(window.location.href)
  url.hash = hash
  return url.toString()
}

function onLocationChange(replace: boolean) {
  const target = window.location.hash
  if (target === committed) return
  if (!isLeaveBlocked()) return commit(target)

  // Возвращаем прежний адрес, пока пользователь не разрешит уход.
  window.history.replaceState(window.history.state, '', urlWithHash(committed))
  const first = waiting === null
  waiting = { hash: target, replace }
  if (!first) return
  void requestLeave().then((allowed) => {
    const next = waiting
    waiting = null
    if (!allowed || !next || next.hash === committed) return
    if (next.replace) window.history.replaceState(null, '', urlWithHash(next.hash))
    else window.history.pushState(null, '', urlWithHash(next.hash))
    commit(next.hash)
  })
}

if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', () => onLocationChange(false))
}

function subscribe(onChange: () => void) {
  listeners.add(onChange)
  return () => listeners.delete(onChange)
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => committed)
  return parseRoute(hash)
}

/** Подтверждённый адрес экрана (тот, что сейчас показан), без «#»; пустой — главная. */
export function useCommittedPath(): string {
  return normalizeHash(useSyncExternalStore(subscribe, () => committed))
}

/** Один и тот же экран: «#/», «/» и пустой адрес — главная. */
export function normalizeHash(hash: string): string {
  return hash.replace(/^#/, '') || '/'
}

export function navigate(href: string, options: { replace?: boolean } = {}) {
  if (options.replace) {
    window.history.replaceState(null, '', urlWithHash(href))
    onLocationChange(true)
  } else {
    window.location.hash = href.replace(/^#/, '')
  }
}

/** Только для тестов: текущий подтверждённый hash. */
export function committedHash(): string {
  return committed
}
