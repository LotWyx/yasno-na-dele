import Dexie from 'dexie'
import { create } from 'zustand'
import { db } from '../db/database'
import { loadLibrary, type LibrarySnapshot } from '../db/repository'

type LibraryState = {
  /**
   * Только первичная загрузка. После неё статус остаётся `ready`: ошибка фонового обновления
   * не должна размонтировать открытый экран (редактор, испытание) с несохранёнными данными.
   */
  status: 'loading' | 'ready' | 'error'
  snapshot: LibrarySnapshot | null
  /** Ошибка первичной загрузки — без неё приложение показать нечего. */
  error: string | null
  /** Ошибка последнего фонового обновления. Экран и последний прочитанный снимок остаются. */
  refreshError: string | null
  /**
   * Первая загрузка. Фоновой уборки нет: запуск никогда ничего не удаляет —
   * ни по возрасту записи, ни по сведениям об открытых вкладках.
   */
  init: () => Promise<void>
  /** Перечитывает данные из IndexedDB после изменения. */
  refresh: () => Promise<void>
}

const message = (error: unknown) => (error instanceof Error ? error.message : 'Неизвестная ошибка')

export const useLibrary = create<LibraryState>((set, get) => ({
  status: 'loading',
  snapshot: null,
  error: null,
  refreshError: null,
  init: async () => {
    watchOtherTabs()
    await get().refresh()
  },
  refresh: async () => {
    try {
      const snapshot = await loadLibrary(db)
      set({ status: 'ready', snapshot, error: null, refreshError: null })
    } catch (error) {
      if (get().snapshot) set({ refreshError: message(error) })
      else set({ status: 'error', error: message(error) })
    }
  },
}))

/**
 * Изменения из других вкладок (Dexie передаёт их через BroadcastChannel)
 * перечитываются с короткой задержкой, чтобы библиотека не показывала устаревшее.
 */
let watching = false
function watchOtherTabs() {
  if (watching) return
  watching = true
  let timer: ReturnType<typeof setTimeout> | undefined
  Dexie.on('storagemutated', () => {
    clearTimeout(timer)
    timer = setTimeout(() => void useLibrary.getState().refresh(), 150)
  })
}

/** Выполняет изменение данных и обновляет библиотеку; ошибки показывает пользователю. */
export async function mutate<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action()
  } finally {
    await useLibrary.getState().refresh()
  }
}
