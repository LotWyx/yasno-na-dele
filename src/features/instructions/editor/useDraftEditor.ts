import Dexie from 'dexie'
import { useCallback, useEffect, useRef, useState } from 'react'
import { db } from '../../../db/database'
import { markEditorOpen, openEditors } from '../../../db/presence'
import {
  discardDraft,
  DraftConflictError,
  DraftNotSavedError,
  NotFoundError,
  openDraft,
  publishDraft,
  recreateInstruction,
  removeBlankInstruction,
  reopenDraftWith,
  saveDraft,
} from '../../../db/repository'
import { isDraftBlank, sameDraftContent } from '../../../domain/draft'
import { draftSchema, type Draft, type InstructionVersion, type Origin } from '../../../domain/types'
import { useLibrary } from '../../../stores/libraryStore'
import { toast } from '../../../stores/toastStore'
import { guardLeave, LocalChanges, type SaveState } from '../../persistence/localChanges'

export type { SaveState } from '../../persistence/localChanges'

/** Черновик изменили в другой вкладке так, что молча сохранить правки этой вкладки нельзя. */
export type DraftConflict =
  | { reason: 'changed'; theirs: Draft }
  | { reason: 'draft-gone' }
  | { reason: 'instruction-gone' }

/** Последние правки не записаны в базу. Текст остаётся в редакторе. */
export class SaveFailedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SaveFailedError'
  }
}

const TYPING_DELAY_MS = 600
const WATCH_DELAY_MS = 120

const SAVE_FAILED = 'Не удалось сохранить в браузере. Правки остались на экране — нажмите «Повторить».'
const TOO_BIG = 'Черновик слишком большой для сохранения. Сократите текст.'

const ignore = () => {}

type StoredState =
  | { kind: 'ok'; stored: Draft }
  | { kind: 'draft-gone' }
  | { kind: 'instruction-gone' }
  | { kind: 'invalid' }

/**
 * Черновик в редакторе: локальное состояние + автосохранение в IndexedDB.
 *
 * - Структурные изменения (добавить, удалить, переставить) пишутся сразу, набор текста — с задержкой.
 * - Сохранения идут строго по очереди (общий контракт LocalChanges). Пока запись не подтверждена
 *   транзакцией, правки считаются несохранёнными: уйти без решения пользователя нельзя.
 *   Ошибка записи не теряет правки: они остаются на экране и записываются при повторе.
 * - Каждая запись сверяет ревизию черновика с базой. Изменения из другой вкладки
 *   либо подхватываются (если здесь нет несохранённых правок), либо дают конфликт,
 *   который пользователь разрешает сам.
 */
export function useDraftEditor(instructionId: string) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const [loadError, setLoadError] = useState<'missing' | 'failed' | null>(null)
  const [saveState, setSaveState] = useState<SaveState>({ status: 'saved', at: null })
  const [conflict, setConflictState] = useState<DraftConflict | null>(null)

  /** Последнее локальное состояние; `revision` — ревизия, от которой сделаны правки. */
  const latest = useRef<Draft | null>(null)
  /** Правки, которых ещё нет в базе, и выполняющиеся записи. */
  const [changes] = useState(() => new LocalChanges())
  const conflictRef = useRef<DraftConflict | null>(null)
  /** Черновик публикуется или удаляется этой вкладкой — его исчезновение ожидаемо. */
  const closing = useRef(false)
  const timer = useRef<number | undefined>(undefined)

  const setConflict = useCallback((next: DraftConflict | null) => {
    conflictRef.current = next
    setConflictState(next)
    if (next) setSaveState({ status: 'conflict' })
  }, [])

  const adopt = useCallback(
    (stored: Draft) => {
      latest.current = stored
      changes.markClean()
      setDraft(stored)
      setSaveState({ status: 'saved', at: stored.updatedAt })
    },
    [changes],
  )

  const enqueue = useCallback(<T,>(task: () => Promise<T>): Promise<T> => changes.enqueue(task), [changes])

  const toConflict = useCallback(
    (error: DraftConflictError) => {
      if (error.reason === 'changed' && error.stored) setConflict({ reason: 'changed', theirs: error.stored })
      else if (error.reason === 'draft-gone') setConflict({ reason: 'draft-gone' })
      else setConflict({ reason: 'instruction-gone' })
    },
    [setConflict],
  )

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

  /**
   * Записывает несохранённые правки. Промис отклоняется, если записать не удалось
   * (SaveFailedError) или есть конфликт (DraftConflictError) — так вызывающий код,
   * например публикация, не продолжит работу с устаревшими данными.
   */
  const flush = useCallback((): Promise<void> => {
    window.clearTimeout(timer.current)
    return enqueue(async () => {
      const current = latest.current
      if (!current || !changes.dirty) return
      const pending = conflictRef.current
      if (pending) throw new DraftConflictError(pending.reason, pending.reason === 'changed' ? pending.theirs : null)
      try {
        setSaveState({ status: 'pending', phase: 'writing' })
        const stored = await changes.write(() => saveDraft(db, current))
        // Пока шла запись, могли появиться новые правки — они продолжают ревизию, которую мы только что записали.
        const now = latest.current ?? stored
        latest.current = { ...now, revision: stored.revision, updatedAt: stored.updatedAt }
        // «Сохранено» — только когда транзакция подтверждена и новых правок нет.
        if (!changes.unconfirmed) setSaveState({ status: 'saved', at: stored.updatedAt })
        void useLibrary.getState().refresh()
      } catch (error) {
        if (error instanceof DraftConflictError) {
          toConflict(error)
          throw error
        }
        const message = error instanceof Error && error.name === 'ZodError' ? TOO_BIG : SAVE_FAILED
        setSaveState({ status: 'error', message })
        throw new SaveFailedError(message)
      }
    })
  }, [changes, enqueue, toConflict])

  const update = useCallback(
    (change: (draft: Draft) => Draft, options: { immediate?: boolean } = {}) => {
      const current = latest.current
      if (!current) return
      const next = change(current)
      if (next === current) return
      latest.current = next
      changes.markChanged()
      setDraft(next)
      if (!conflictRef.current) setSaveState({ status: 'pending', phase: 'local' })
      window.clearTimeout(timer.current)
      if (conflictRef.current) return
      if (options.immediate) flush().catch(ignore)
      else timer.current = window.setTimeout(() => flush().catch(ignore), TYPING_DELAY_MS)
    },
    [changes, flush],
  )

  /** Актуальное состояние черновика в IndexedDB. */
  const readStored = useCallback(async (): Promise<StoredState> => {
    const [instruction, raw] = await Promise.all([db.instructions.get(instructionId), db.drafts.get(instructionId)])
    if (!instruction) return { kind: 'instruction-gone' }
    if (!raw) return { kind: 'draft-gone' }
    const parsed = draftSchema.safeParse(raw)
    return parsed.success ? { kind: 'ok', stored: parsed.data } : { kind: 'invalid' }
  }, [instructionId])

  /**
   * Сверяет черновик с базой после изменений из другой вкладки.
   * Работает и при открытом конфликте: если данные снова изменились, конфликт
   * обновляется — пользователь всегда выбирает между своим текстом и актуальным.
   */
  const check = useCallback(
    () =>
      enqueue(async () => {
        const current = latest.current
        if (!current || closing.current) return
        const found = await readStored()
        if (closing.current) return
        const open = conflictRef.current

        if (found.kind === 'instruction-gone') {
          if (open?.reason !== 'instruction-gone') setConflict({ reason: 'instruction-gone' })
          return
        }
        if (found.kind === 'draft-gone') {
          if (open?.reason !== 'draft-gone' && open?.reason !== 'instruction-gone') setConflict({ reason: 'draft-gone' })
          return
        }
        if (found.kind !== 'ok') return
        const stored = found.stored

        if (open) {
          if (open.reason === 'instruction-gone') return
          if (open.reason === 'changed' && open.theirs.revision === stored.revision && open.theirs.updatedAt === stored.updatedAt) return
          // Черновик снова изменён (или появился заново) — конфликт теперь с этой версией текста.
          setConflict({ reason: 'changed', theirs: stored })
          return
        }
        if (stored.revision === current.revision) return
        if (!changes.unconfirmed) {
          // Здесь нет несохранённых правок — просто показываем свежий текст.
          if (!sameDraftContent(stored, current)) toast.info('Черновик обновлён: его изменили в другой вкладке.')
          adopt(stored)
        } else {
          setConflict({ reason: 'changed', theirs: stored })
        }
      }).catch(ignore),
    [adopt, changes, enqueue, readStored, setConflict],
  )

  // Следим за изменениями базы, в том числе из других вкладок.
  useEffect(() => {
    let scheduled: number | undefined
    const onMutated = () => {
      window.clearTimeout(scheduled)
      scheduled = window.setTimeout(() => void check(), WATCH_DELAY_MS)
    }
    Dexie.on('storagemutated', onMutated)
    return () => {
      window.clearTimeout(scheduled)
      Dexie.on.storagemutated.unsubscribe(onMutated)
    }
  }, [check])

  // Отметка «открыт в редакторе». Фоновой уборки нет; единственное автоматическое удаление —
  // при уходе из редактора пустой инструкции без версий, и только если точно известно,
  // что её не открыли в другой вкладке (Web Locks) и не меняли там (та же ревизия).
  useEffect(() => {
    const close = markEditorOpen(instructionId)
    return () => {
      void (async () => {
        await changes.settled()
        await close()
        const current = latest.current
        if (closing.current || !current || changes.unconfirmed || !isDraftBlank(current)) return
        const inUse = await openEditors()
        // Без Web Locks нельзя знать, открыта ли инструкция в другой вкладке, — ничего не удаляем.
        if (inUse === null || inUse.has(instructionId)) return
        if (await removeBlankInstruction(db, instructionId, current.revision)) await useLibrary.getState().refresh()
      })().catch(ignore)
    }
  }, [changes, instructionId])

  // Внутренняя навигация: не даём размонтировать редактор с неподтверждёнными правками без решения пользователя.
  // Если запись ещё идёт, переход ждёт её результата.
  useEffect(
    () =>
      guardLeave(changes, {
        flush,
        closing: () => closing.current,
        canRetry: () => conflictRef.current === null,
        discard: () => window.clearTimeout(timer.current),
        describe: () =>
          conflictRef.current
            ? 'Черновик изменили в другой вкладке, а правки этой вкладки ещё не сохранены. Если уйти, они пропадут. Останьтесь, чтобы выбрать, какой текст сохранить.'
            : 'Последние правки не удалось сохранить в браузере. Если уйти сейчас, они пропадут. Останьтесь и повторите сохранение.',
      }),
    [changes, flush],
  )

  // Дописываем несохранённое при скрытии вкладки и при уходе из редактора.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') flush().catch(ignore)
    }
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (changes.unconfirmed) {
        flush().catch(ignore)
        event.preventDefault()
      }
    }
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('beforeunload', onBeforeUnload)
      flush().catch(ignore)
    }
  }, [changes, flush])

  /** Забыть несохранённые правки — после удаления или публикации черновика. */
  const abandon = useCallback(() => {
    window.clearTimeout(timer.current)
    changes.markClean()
  }, [changes])

  /**
   * Публикует ровно тот текст, который пользователь подтвердил.
   * Сначала дописывает несохранённое; если запись не удалась или текст успел измениться,
   * публикация отменяется, а правки остаются в редакторе.
   */
  const publish = useCallback(
    async (confirmed: Draft): Promise<InstructionVersion> => {
      closing.current = true
      try {
        await flush()
        const current = await enqueue(async () => latest.current)
        if (!current || changes.dirty || !sameDraftContent(current, confirmed)) throw new DraftNotSavedError()
        const version = await publishDraft(db, current)
        abandon()
        return version
      } catch (error) {
        closing.current = false
        if (error instanceof DraftConflictError) toConflict(error)
        throw error
      } finally {
        await useLibrary.getState().refresh()
      }
    },
    [abandon, changes, enqueue, flush, toConflict],
  )

  const discard = useCallback(async () => {
    closing.current = true
    abandon()
    try {
      return await discardDraft(db, instructionId)
    } catch (error) {
      closing.current = false
      throw error
    } finally {
      await useLibrary.getState().refresh()
    }
  }, [abandon, instructionId])

  // Разрешение конфликта — только явным выбором пользователя.

  /**
   * Показать текст из другой вкладки; несохранённые здесь правки отбрасываются.
   * Текст читается из базы заново: показывается актуальная ревизия, а не та, что была при открытии конфликта.
   */
  const takeTheirs = useCallback(async () => {
    if (conflictRef.current?.reason !== 'changed') return
    await enqueue(async () => {
      const found = await readStored()
      if (found.kind === 'ok') {
        setConflict(null)
        adopt(found.stored)
      } else if (found.kind === 'draft-gone' || found.kind === 'instruction-gone') {
        setConflict({ reason: found.kind })
        throw new DraftConflictError(found.kind, null)
      } else {
        throw new SaveFailedError('Черновик в браузере повреждён.')
      }
    })
  }, [adopt, enqueue, readStored, setConflict])

  /** Записать правки этой вкладки поверх версии из другой вкладки. */
  const keepMine = useCallback(async () => {
    const current = conflictRef.current
    const mine = latest.current
    if (current?.reason !== 'changed' || !mine) return
    latest.current = { ...mine, revision: current.theirs.revision, baseVersionId: current.theirs.baseVersionId }
    changes.markChanged()
    // Запись разрешена, но предупреждение остаётся на экране, пока она не удалась. Если данные
    // успели измениться снова, предупреждение не исчезает и не появляется заново, а показывает пояснение.
    conflictRef.current = null
    setSaveState({ status: 'pending', phase: 'local' })
    await flush()
    if (conflictRef.current === null) setConflictState(null)
  }, [changes, flush])

  /** Черновик закрыт в другой вкладке: начать новый черновик с текстом с экрана. */
  const reopenWithMine = useCallback(async () => {
    const mine = latest.current
    if (conflictRef.current?.reason !== 'draft-gone' || !mine) return
    try {
      const stored = await enqueue(() => reopenDraftWith(db, instructionId, mine))
      setConflict(null)
      adopt(stored)
    } catch (error) {
      // Например, пока выбирали, удалили всю инструкцию: показываем путь, который сработает.
      if (error instanceof DraftConflictError) toConflict(error)
      throw error
    } finally {
      await useLibrary.getState().refresh()
    }
  }, [adopt, enqueue, instructionId, setConflict, toConflict])

  /** Инструкцию удалили в другой вкладке: сохранить текст с экрана как новую инструкцию. */
  const recreate = useCallback(
    async (origin: Origin = 'user'): Promise<string | null> => {
      const mine = latest.current
      if (conflictRef.current?.reason !== 'instruction-gone' || !mine) return null
      const stored = await enqueue(() => recreateInstruction(db, mine, origin))
      closing.current = true
      abandon()
      await useLibrary.getState().refresh()
      return stored.instructionId
    },
    [abandon, enqueue],
  )

  return {
    draft,
    loadError,
    saveState,
    conflict,
    update,
    flush,
    publish,
    discard,
    resolve: { takeTheirs, keepMine, reopenWithMine, recreate },
  }
}
