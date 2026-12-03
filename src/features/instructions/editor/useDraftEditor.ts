import { useCallback, useEffect, useRef, useState } from 'react'
import { db } from '../../../db/database'
import { NotFoundError, openDraft, saveDraft } from '../../../db/repository'
import type { Draft } from '../../../domain/types'
import { useLibrary } from '../../../stores/libraryStore'

export type SaveState =
  | { status: 'saved'; at: string | null }
  | { status: 'pending' }
  | { status: 'error'; message: string }

const TYPING_DELAY_MS = 600

/**
 * Черновик в редакторе: локальное состояние + автосохранение в IndexedDB.
 * Структурные изменения (добавить, удалить, переставить) пишутся сразу,
 * набор текста — с короткой задержкой. Несохранённое дописывается при уходе со страницы.
 */
export function useDraftEditor(instructionId: string) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const [loadError, setLoadError] = useState<'missing' | 'failed' | null>(null)
  const [saveState, setSaveState] = useState<SaveState>({ status: 'saved', at: null })

  const latest = useRef<Draft | null>(null)
  const dirty = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  const chain = useRef<Promise<void>>(Promise.resolve())

  useEffect(() => {
    let cancelled = false
    openDraft(db, instructionId)
      .then(async (loaded) => {
        if (cancelled) return
        latest.current = loaded
        setDraft(loaded)
        setSaveState({ status: 'saved', at: loaded.updatedAt })
        await useLibrary.getState().refresh()
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(error instanceof NotFoundError ? 'missing' : 'failed')
      })
    return () => {
      cancelled = true
    }
  }, [instructionId])

  /** Записывает текущее состояние. Сохранения выполняются строго по очереди. */
  const flush = useCallback((): Promise<void> => {
    window.clearTimeout(timer.current)
    chain.current = chain.current.then(async () => {
      const current = latest.current
      if (!current || !dirty.current) return
      dirty.current = false
      try {
        const stored = await saveDraft(db, current)
        // Пока шло сохранение, могли появиться новые правки — тогда статус остаётся «не сохранено».
        if (!dirty.current) setSaveState({ status: 'saved', at: stored.updatedAt })
        await useLibrary.getState().refresh()
      } catch (error) {
        dirty.current = true
        setSaveState({
          status: 'error',
          message:
            error instanceof Error && error.name === 'ZodError'
              ? 'Черновик слишком большой для сохранения. Сократите текст.'
              : 'Не удалось сохранить в браузере. Не закрывайте страницу и попробуйте ещё раз.',
        })
      }
    })
    return chain.current
  }, [])

  const update = useCallback(
    (change: (draft: Draft) => Draft, options: { immediate?: boolean } = {}) => {
      const current = latest.current
      if (!current) return
      const next = change(current)
      if (next === current) return
      latest.current = next
      dirty.current = true
      setDraft(next)
      setSaveState({ status: 'pending' })
      window.clearTimeout(timer.current)
      if (options.immediate) void flush()
      else timer.current = window.setTimeout(() => void flush(), TYPING_DELAY_MS)
    },
    [flush],
  )

  // Дописываем несохранённое при скрытии вкладки и при уходе из редактора.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') void flush()
    }
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (dirty.current) {
        void flush()
        event.preventDefault()
      }
    }
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('beforeunload', onBeforeUnload)
      void flush()
    }
  }, [flush])

  /** Забыть несохранённые правки — после удаления или публикации черновика. */
  const abandon = useCallback(() => {
    window.clearTimeout(timer.current)
    dirty.current = false
  }, [])

  return { draft, loadError, saveState, update, flush, abandon }
}
