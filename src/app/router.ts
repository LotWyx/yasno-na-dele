import { useSyncExternalStore } from 'react'

/**
 * Маршрутизация по hash: работает на статическом хостинге без настройки сервера.
 * В адресе только идентификаторы инструкций — данные испытаний в URL не попадают.
 */
export type Route =
  | { name: 'library' }
  | { name: 'about' }
  | { name: 'instruction'; id: string; version?: number }
  | { name: 'editor'; id: string }
  | { name: 'not-found' }

export const paths = {
  library: () => '#/',
  about: () => '#/about',
  instruction: (id: string, version?: number) =>
    `#/instructions/${id}${version !== undefined ? `/v/${version}` : ''}`,
  editor: (id: string) => `#/instructions/${id}/edit`,
}

export function parseRoute(hash: string): Route {
  const path = hash.replace(/^#/, '') || '/'
  if (path === '/' || path === '') return { name: 'library' }
  if (path === '/about') return { name: 'about' }
  const instruction = path.match(/^\/instructions\/([0-9a-f-]{36})(?:\/(edit|v\/(\d{1,4})))?\/?$/i)
  if (instruction?.[1]) {
    const id = instruction[1]
    if (instruction[2] === 'edit') return { name: 'editor', id }
    if (instruction[3]) return { name: 'instruction', id, version: Number(instruction[3]) }
    return { name: 'instruction', id }
  }
  return { name: 'not-found' }
}

function subscribe(onChange: () => void) {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash)
  return parseRoute(hash)
}

export function navigate(href: string, options: { replace?: boolean } = {}) {
  if (options.replace) {
    window.history.replaceState(null, '', href)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  } else {
    window.location.hash = href.replace(/^#/, '')
  }
}
