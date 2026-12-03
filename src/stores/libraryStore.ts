import { create } from 'zustand'
import { db } from '../db/database'
import { loadLibrary, removeAbandonedInstructions, type LibrarySnapshot } from '../db/repository'

type LibraryState = {
  status: 'loading' | 'ready' | 'error'
  snapshot: LibrarySnapshot | null
  error: string | null
  /** Первая загрузка: заодно убирает брошенные пустые черновики. */
  init: () => Promise<void>
  /** Перечитывает данные из IndexedDB после изменения. */
  refresh: () => Promise<void>
}

export const useLibrary = create<LibraryState>((set, get) => ({
  status: 'loading',
  snapshot: null,
  error: null,
  init: async () => {
    try {
      await removeAbandonedInstructions(db)
    } catch {
      // Очистка не обязательна для работы — ошибку покажет следующая загрузка.
    }
    await get().refresh()
  },
  refresh: async () => {
    try {
      const snapshot = await loadLibrary(db)
      set({ status: 'ready', snapshot, error: null })
    } catch (error) {
      set({
        status: 'error',
        error: error instanceof Error ? error.message : 'Неизвестная ошибка',
      })
    }
  },
}))

/** Выполняет изменение данных и обновляет библиотеку; ошибки показывает пользователю. */
export async function mutate<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action()
  } finally {
    await useLibrary.getState().refresh()
  }
}
