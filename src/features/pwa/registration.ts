import { useSyncExternalStore } from 'react'
import { requestLeave } from '../../app/leaveGuard'

/**
 * Регистрация сервис-воркера и безопасное обновление.
 *
 * Новая версия приложения скачивается в фоне и ждёт. Страница не перезагружается сама:
 * пользователь видит «Доступна новая версия» и нажимает «Обновить». Перед перезагрузкой
 * охранник ухода сохраняет несохранённое (черновик) или спрашивает, что делать.
 */
export type OfflineState = {
  /** 'dev' — режим разработки, воркер не используется. */
  support: 'yes' | 'no' | 'dev'
  /** Воркер управляет страницей: приложение откроется без сети. */
  ready: boolean
  /** Скачана новая версия, ждёт «Обновить». */
  updateWaiting: boolean
  updating: boolean
  online: boolean
}

let state: OfflineState = {
  support: 'no',
  ready: false,
  updateWaiting: false,
  updating: false,
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
}
let waiting: ServiceWorker | null = null
const listeners = new Set<() => void>()

function set(patch: Partial<OfflineState>) {
  state = { ...state, ...patch }
  for (const listener of listeners) listener()
}

function trackWaiting(registration: ServiceWorkerRegistration) {
  const check = () => {
    // Ожидающий воркер при уже работающем — это обновление; при первой установке ждать нечего.
    if (registration.waiting && navigator.serviceWorker.controller) {
      waiting = registration.waiting
      set({ updateWaiting: true })
    }
  }
  check()
  registration.addEventListener('updatefound', () => {
    const installing = registration.installing
    installing?.addEventListener('statechange', () => {
      if (installing.state === 'installed') check()
    })
  })
}

export function registerServiceWorker() {
  if (typeof window === 'undefined') return
  window.addEventListener('online', () => set({ online: true }))
  window.addEventListener('offline', () => set({ online: false }))
  if (!('serviceWorker' in navigator)) return
  if (!import.meta.env.PROD) {
    set({ support: 'dev' })
    return
  }
  set({ support: 'yes', ready: Boolean(navigator.serviceWorker.controller) })
  navigator.serviceWorker.addEventListener('controllerchange', () => set({ ready: true }))
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js')
      .then((registration) => {
        trackWaiting(registration)
        void navigator.serviceWorker.ready.then(() => set({ ready: Boolean(navigator.serviceWorker.controller) || state.ready }))
      })
      .catch(() => set({ support: 'no' }))
  })
}

/** Проверить, нет ли новой версии (без перезагрузки). */
export async function checkForUpdate(): Promise<void> {
  const registration = await navigator.serviceWorker?.getRegistration()
  await registration?.update()
}

/**
 * Применяет скачанную версию. Сначала — охранник ухода: несохранённое сохраняется, а если не
 * получилось, пользователь сам выбирает. Отказ — обновление откладывается, ничего не теряется.
 */
export async function applyUpdate(): Promise<boolean> {
  if (!waiting || state.updating) return false
  const allowed = await requestLeave()
  if (!allowed) return false
  set({ updating: true })
  const worker = waiting
  navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), { once: true })
  worker.postMessage('SKIP_WAITING')
  return true
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useOfflineState(): OfflineState {
  return useSyncExternalStore(subscribe, () => state)
}
