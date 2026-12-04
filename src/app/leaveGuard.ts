import { useSyncExternalStore } from 'react'

/**
 * Защита от ухода со страницы с несохранёнными данными внутри приложения.
 *
 * Экран с изменяемыми данными (редактор черновика, а позже — незавершённое испытание)
 * регистрирует охранника. Перед сменой маршрута роутер спрашивает разрешение:
 * сначала охранник пытается сохранить данные сам, и только если это не удалось,
 * пользователь видит выбор — остаться, повторить сохранение или уйти без сохранения.
 * Пока выбор не сделан, экран не размонтируется и данные остаются в памяти.
 */
export type LeaveGuard = {
  /** Есть данные, которые пропадут при уходе. */
  isBlocking: () => boolean
  /** Попробовать сохранить. `true` — всё записано, уходить безопасно. */
  trySave: () => Promise<boolean>
  /** Имеет ли смысл предлагать «Повторить сохранение» (при конфликте вкладок — нет). */
  canRetry: () => boolean
  /** Пользователь явно решил уйти без сохранения. */
  discard: () => void
  /** Что именно пропадёт — для текста предупреждения. */
  describe: () => string
}

export type LeaveState =
  | { status: 'idle' }
  /** Охранник сохраняет данные; если получится, переход продолжится сам. */
  | { status: 'saving' }
  /** Сохранить не удалось: нужен выбор пользователя. */
  | { status: 'blocked'; description: string; canRetry: boolean; retryFailed: boolean }

let guard: LeaveGuard | null = null
let state: LeaveState = { status: 'idle' }
let pending: Promise<boolean> | null = null
let resolvePending: ((allowed: boolean) => void) | null = null
const listeners = new Set<() => void>()

function setState(next: LeaveState) {
  state = next
  for (const listener of listeners) listener()
}

/** Регистрирует охранника. Возвращает функцию снятия. Одновременно действует один охранник. */
export function setLeaveGuard(next: LeaveGuard): () => void {
  guard = next
  return () => {
    if (guard !== next) return
    guard = null
    // Экран ушёл сам (например, после публикации) — ожидающий переход разрешён.
    finish(true)
  }
}

/** Есть ли сейчас что терять при уходе. */
export function isLeaveBlocked(): boolean {
  return guard?.isBlocking() ?? false
}

function finish(allowed: boolean) {
  const resolve = resolvePending
  resolvePending = null
  pending = null
  setState({ status: 'idle' })
  resolve?.(allowed)
}

function block(retryFailed: boolean) {
  if (!guard) return finish(true)
  setState({ status: 'blocked', description: guard.describe(), canRetry: guard.canRetry(), retryFailed })
}

/**
 * Можно ли уйти с текущего экрана. Если данные удаётся сохранить — `true` без вопросов.
 * Повторные вызовы во время ожидания возвращают тот же ответ.
 */
export function requestLeave(): Promise<boolean> {
  if (!isLeaveBlocked()) return Promise.resolve(true)
  if (pending) return pending
  pending = new Promise<boolean>((resolve) => {
    resolvePending = resolve
  })
  const current = guard
  setState({ status: 'saving' })
  void (current?.trySave() ?? Promise.resolve(true))
    .catch(() => false)
    .then((saved) => {
      if (saved && !isLeaveBlocked()) finish(true)
      else block(false)
    })
  return pending
}

// Действия диалога

export function stayOnPage() {
  finish(false)
}

export async function retrySaveAndLeave() {
  const current = guard
  if (!current) return finish(true)
  setState({ status: 'saving' })
  const saved = await current.trySave().catch(() => false)
  if (saved && !isLeaveBlocked()) finish(true)
  else block(true)
}

export function leaveWithoutSaving() {
  guard?.discard()
  finish(true)
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useLeaveState(): LeaveState {
  return useSyncExternalStore(subscribe, () => state)
}
