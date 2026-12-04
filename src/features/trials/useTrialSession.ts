import Dexie from 'dexie'
import { useCallback, useEffect, useRef, useState } from 'react'
import { db } from '../../db/database'
import { NotFoundError } from '../../db/repository'
import {
  deleteTrial,
  finishTrial,
  inspectTrial,
  openTrial,
  saveTrial,
  TrialConflictError,
  TrialCorruptError,
} from '../../db/trials'
import { sameTrialContent, type TrialRecordProblem, type TrialSession } from '../../domain/trial'
import type { InstructionVersion } from '../../domain/types'
import { useLibrary } from '../../stores/libraryStore'
import { toast } from '../../stores/toastStore'
import { guardLeave, LocalChanges, type SaveState } from '../persistence/localChanges'

/** Испытание изменили в другой вкладке или его запись повреждена — молча сохранить отметки нельзя. */
export type TrialConflict =
  | { reason: 'changed'; theirs: TrialSession }
  | { reason: 'finished'; theirs: TrialSession }
  | { reason: 'gone' }
  | { reason: 'corrupt'; problems: TrialRecordProblem[] }

/** Последние отметки не записаны в базу. Они остаются на экране. */
export class TrialSaveFailedError extends Error {
  constructor() {
    super(SAVE_FAILED)
    this.name = 'TrialSaveFailedError'
  }
}

/** Пока завершали испытание, отметки на экране стали другими, чем подтвердил наставник. */
export class TrialNotConfirmedError extends Error {
  constructor() {
    super('Отметки изменились, пока завершали испытание. Проверьте их и завершите снова.')
    this.name = 'TrialNotConfirmedError'
  }
}

export type TrialLoadError =
  | { kind: 'missing' }
  | { kind: 'failed' }
  | { kind: 'corrupt'; problems: TrialRecordProblem[] }

const NOTE_DELAY_MS = 600
const WATCH_DELAY_MS = 120
const SAVE_FAILED = 'Не удалось сохранить отметку в браузере. Она осталась на экране — нажмите «Повторить».'
const ignore = () => {}

/**
 * Испытание на экране: локальное состояние + автосохранение в IndexedDB.
 *
 * - Выбор результата, причины и переход между шагами пишутся сразу, заметка — с короткой задержкой.
 * - Записи идут по очереди (общий контракт LocalChanges): пока транзакция не подтверждена,
 *   отметки считаются несохранёнными, и уйти без решения наставника нельзя.
 * - Ошибка записи не теряет отметки: они остаются на экране до повтора.
 * - Изменения из другой вкладки подхватываются, если здесь всё сохранено; иначе — конфликт,
 *   который наставник разрешает сам. Повреждённая запись останавливает запись поверх неё.
 * - Завершение фиксирует ровно тот снимок, который подтвердил наставник; пока оно идёт, отметки не меняются.
 */
export function useTrialSession(sessionId: string) {
  const [session, setSession] = useState<TrialSession | null>(null)
  const [version, setVersion] = useState<InstructionVersion | null>(null)
  const [loadError, setLoadError] = useState<TrialLoadError | null>(null)
  const [saveState, setSaveState] = useState<SaveState>({ status: 'saved', at: null })
  const [conflict, setConflictState] = useState<TrialConflict | null>(null)
  const [finishing, setFinishing] = useState(false)

  const latest = useRef<TrialSession | null>(null)
  const [changes] = useState(() => new LocalChanges())
  const conflictRef = useRef<TrialConflict | null>(null)
  /** Испытание удаляется этой вкладкой — его исчезновение ожидаемо. */
  const closing = useRef(false)
  /** Идёт завершение: новые отметки не принимаются, чтобы итог совпал с подтверждённым. */
  const finishingRef = useRef(false)
  const timer = useRef<number | undefined>(undefined)

  const setConflict = useCallback((next: TrialConflict | null) => {
    conflictRef.current = next
    setConflictState(next)
    if (next) setSaveState({ status: 'conflict' })
  }, [])

  const adopt = useCallback(
    (stored: TrialSession) => {
      latest.current = stored
      changes.markClean()
      setSession(stored)
      setSaveState({ status: 'saved', at: stored.updatedAt })
    },
    [changes],
  )

  const enqueue = useCallback(<T,>(task: () => Promise<T>): Promise<T> => changes.enqueue(task), [changes])

  const toConflict = useCallback(
    (error: unknown) => {
      if (error instanceof TrialCorruptError) setConflict({ reason: 'corrupt', problems: error.problems })
      else if (error instanceof TrialConflictError) {
        if (error.reason === 'gone' || !error.stored) setConflict({ reason: 'gone' })
        else setConflict({ reason: error.reason, theirs: error.stored })
      }
    },
    [setConflict],
  )

  useEffect(() => {
    let cancelled = false
    openTrial(db, sessionId)
      .then((loaded) => {
        if (cancelled) return
        latest.current = loaded.session
        setSession(loaded.session)
        setVersion(loaded.version)
        setSaveState({ status: 'saved', at: loaded.session.updatedAt })
      })
      .catch((error: unknown) => {
        if (cancelled) return
        if (error instanceof NotFoundError) setLoadError({ kind: 'missing' })
        else if (error instanceof TrialCorruptError) setLoadError({ kind: 'corrupt', problems: error.problems })
        else setLoadError({ kind: 'failed' })
      })
    return () => {
      cancelled = true
    }
  }, [sessionId])

  /** Записывает несохранённые отметки. Отклоняется при ошибке записи, конфликте или повреждении. */
  const flush = useCallback((): Promise<void> => {
    window.clearTimeout(timer.current)
    return enqueue(async () => {
      const current = latest.current
      if (!current || !changes.dirty) return
      const pending = conflictRef.current
      if (pending) {
        if (pending.reason === 'corrupt') throw new TrialCorruptError(pending.problems)
        throw new TrialConflictError(pending.reason, pending.reason === 'gone' ? null : pending.theirs)
      }
      try {
        setSaveState({ status: 'pending', phase: 'writing' })
        const stored = await changes.write(() => saveTrial(db, current))
        // Пока шла запись, могли появиться новые отметки — они продолжают записанную ревизию.
        const now = latest.current ?? stored
        latest.current = { ...now, revision: stored.revision, updatedAt: stored.updatedAt }
        // «Сохранено» — только когда транзакция подтверждена и новых отметок нет.
        if (!changes.unconfirmed) setSaveState({ status: 'saved', at: stored.updatedAt })
      } catch (error) {
        if (error instanceof TrialConflictError || error instanceof TrialCorruptError) {
          toConflict(error)
          throw error
        }
        setSaveState({ status: 'error', message: SAVE_FAILED })
        throw new TrialSaveFailedError()
      }
    })
  }, [changes, enqueue, toConflict])

  const update = useCallback(
    (change: (session: TrialSession) => TrialSession, options: { delayed?: boolean } = {}) => {
      const current = latest.current
      // Во время завершения отметки заморожены: итог должен совпасть с подтверждённым снимком.
      if (!current || current.status === 'finished' || finishingRef.current) return
      const next = change(current)
      if (next === current) return
      latest.current = next
      changes.markChanged()
      setSession(next)
      window.clearTimeout(timer.current)
      if (conflictRef.current) return
      setSaveState({ status: 'pending', phase: 'local' })
      if (options.delayed) timer.current = window.setTimeout(() => flush().catch(ignore), NOTE_DELAY_MS)
      else flush().catch(ignore)
    },
    [changes, flush],
  )

  /** Сверка с базой после изменений из другой вкладки. Работает и при открытом конфликте. */
  const check = useCallback(
    () =>
      enqueue(async () => {
        const current = latest.current
        if (!current || closing.current) return
        const found = await inspectTrial(db, sessionId)
        if (closing.current) return
        const open = conflictRef.current
        if (found.kind === 'missing') {
          if (open?.reason !== 'gone') setConflict({ reason: 'gone' })
          return
        }
        if (found.kind === 'corrupt') {
          // Запись испортили в обход приложения: запись поверх неё остановлена, отметки остаются на экране.
          if (open?.reason !== 'corrupt') setConflict({ reason: 'corrupt', problems: found.problems })
          return
        }
        const stored = found.session
        if (open) {
          if ((open.reason === 'changed' || open.reason === 'finished') && open.theirs.revision === stored.revision) return
          if (open.reason === 'corrupt' && stored.revision === current.revision) {
            // Запись снова цела и не менялась — можно продолжать.
            setConflict(null)
            setSaveState(changes.dirty ? { status: 'pending', phase: 'local' } : { status: 'saved', at: stored.updatedAt })
            if (changes.dirty) flush().catch(ignore)
            return
          }
          setConflict(stored.status === 'finished' ? { reason: 'finished', theirs: stored } : { reason: 'changed', theirs: stored })
          return
        }
        if (stored.revision === current.revision) return
        if (!changes.unconfirmed) {
          if (!sameTrialContent(stored, current)) {
            toast.info(
              stored.status === 'finished'
                ? 'Испытание завершили в другой вкладке.'
                : 'Отметки обновлены: их изменили в другой вкладке.',
            )
          }
          adopt(stored)
        } else {
          setConflict(stored.status === 'finished' ? { reason: 'finished', theirs: stored } : { reason: 'changed', theirs: stored })
        }
      }).catch(ignore),
    [adopt, changes, enqueue, flush, sessionId, setConflict],
  )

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

  // Внутренняя навигация: не даём уйти с неподтверждёнными отметками без решения наставника.
  // Если запись ещё идёт, переход ждёт её результата.
  useEffect(
    () =>
      guardLeave(changes, {
        flush,
        closing: () => closing.current,
        canRetry: () => conflictRef.current === null,
        discard: () => window.clearTimeout(timer.current),
        describe: () =>
          conflictRef.current?.reason === 'corrupt'
            ? 'Запись испытания в браузере повреждена, поэтому последние отметки не сохранены. Если уйти, они пропадут.'
            : conflictRef.current
              ? 'Испытание изменили в другой вкладке, а отметки этой вкладки ещё не сохранены. Если уйти, они пропадут. Останьтесь, чтобы выбрать, какие отметки оставить.'
              : 'Последние отметки не удалось сохранить в браузере. Если уйти сейчас, они пропадут. Останьтесь и повторите сохранение.',
      }),
    [changes, flush],
  )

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

  /**
   * Завершает испытание с отметками `confirmed` — теми, что наставник видел, нажимая «Завершить».
   * Отметки замораживаются, дописывается несохранённое, затем статус фиксируется одной транзакцией.
   * Если записать не удалось или отметки разошлись с подтверждёнными, испытание остаётся открытым
   * и редактирование возвращается без потери данных на экране.
   */
  const finish = useCallback(
    async (confirmed: TrialSession): Promise<TrialSession> => {
      if (finishingRef.current) throw new TrialNotConfirmedError()
      finishingRef.current = true
      setFinishing(true)
      try {
        await flush()
        return await enqueue(async () => {
          const current = latest.current
          if (!current || changes.dirty || !sameTrialContent(current, confirmed)) throw new TrialNotConfirmedError()
          try {
            const stored = await changes.track(() => finishTrial(db, current))
            adopt(stored)
            void useLibrary.getState().refresh()
            return stored
          } catch (error) {
            toConflict(error)
            throw error
          }
        })
      } finally {
        finishingRef.current = false
        setFinishing(false)
      }
    },
    [adopt, changes, enqueue, flush, toConflict],
  )

  const remove = useCallback(async () => {
    closing.current = true
    try {
      await enqueue(() => deleteTrial(db, sessionId))
      window.clearTimeout(timer.current)
      changes.markClean()
      await useLibrary.getState().refresh()
    } catch (error) {
      closing.current = false
      throw error
    }
  }, [changes, enqueue, sessionId])

  /** Взять отметки из базы (другой вкладки). Отметки этой вкладки отбрасываются. */
  const takeTheirs = useCallback(
    () =>
      enqueue(async () => {
        const found = await inspectTrial(db, sessionId)
        if (found.kind === 'missing') {
          setConflict({ reason: 'gone' })
          throw new TrialConflictError('gone', null)
        }
        if (found.kind === 'corrupt') {
          setConflict({ reason: 'corrupt', problems: found.problems })
          throw new TrialCorruptError(found.problems)
        }
        window.clearTimeout(timer.current)
        setConflict(null)
        adopt(found.session)
      }),
    [adopt, enqueue, sessionId, setConflict],
  )

  /** Сохранить отметки этой вкладки поверх изменений другой — только по явному выбору. */
  const keepMine = useCallback(async () => {
    const open = conflictRef.current
    const current = latest.current
    if (!open || open.reason !== 'changed' || !current) return
    latest.current = { ...current, revision: open.theirs.revision }
    changes.markChanged()
    // Запись разрешена, но предупреждение остаётся на экране, пока она не удалась. Если отметки
    // успели измениться снова, предупреждение не исчезает и не появляется заново, а показывает пояснение.
    conflictRef.current = null
    setSaveState({ status: 'pending', phase: 'local' })
    await flush()
    if (conflictRef.current === null) setConflictState(null)
  }, [changes, flush])

  return {
    session,
    version,
    loadError,
    saveState,
    conflict,
    finishing,
    update,
    flush,
    finish,
    remove,
    resolve: { takeTheirs, keepMine },
  }
}
