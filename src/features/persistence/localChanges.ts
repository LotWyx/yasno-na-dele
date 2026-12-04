import { setLeaveGuard } from '../../app/leaveGuard'

/**
 * Общий контракт жизненного цикла локальных данных — для редактора черновика и испытания.
 *
 * Правка проходит состояния:
 * 1. `local`   — есть только на экране (например, ждёт паузы в наборе);
 * 2. `queued`  — запись поставлена в очередь, но ещё не начата (флаг `dirty` всё ещё поднят);
 * 3. `writing` — транзакция IndexedDB выполняется, результата нет;
 * 4. `saved`   — транзакция подтверждена: Dexie разрешает промис только после commit;
 * 5. `error`   — запись не удалась, правка снова считается локальной и остаётся на экране.
 *
 * Уход с экрана безопасен, только когда нет ни локальных правок, ни выполняющейся записи.
 * Раньше флаг правок снимался в начале записи — и на время транзакции экран считался сохранённым.
 */
export type SaveState =
  | { status: 'saved'; at: string | null }
  | { status: 'pending'; phase: 'local' | 'writing' }
  | { status: 'error'; message: string }
  | { status: 'conflict' }

export class LocalChanges {
  private local = false
  private writes = 0

  /** Есть правки, которые ещё не отданы в запись (локальные или ждущие в очереди). */
  get dirty(): boolean {
    return this.local
  }

  /** На экране появилась правка, которой нет в базе. */
  markChanged(): void {
    this.local = true
  }

  /** Экран показывает ровно то, что в базе (загружено, принято из другой вкладки или правки отброшены). */
  markClean(): void {
    this.local = false
  }
  private chain: Promise<unknown> = Promise.resolve()

  /** Транзакция записи начата и ещё не подтверждена. */
  get writing(): boolean {
    return this.writes > 0
  }

  /** Есть данные, которые пропадут, если уйти прямо сейчас. */
  get unconfirmed(): boolean {
    return this.dirty || this.writes > 0
  }

  /** Ставит задачу в общую очередь записей и сверок. Очередь не обрывается на ошибке. */
  enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.chain.then(task)
    this.chain = run.catch(() => {})
    return run
  }

  /** Запись снимка правок: на время транзакции правки считаются неподтверждёнными, при ошибке — снова локальными. */
  async write<T>(task: () => Promise<T>): Promise<T> {
    this.local = false
    this.writes += 1
    try {
      return await task()
    } catch (error) {
      this.local = true
      throw error
    } finally {
      this.writes -= 1
    }
  }

  /** Операция, которая не несёт новых правок (например, завершение), но пока она идёт — уходить рано. */
  async track<T>(task: () => Promise<T>): Promise<T> {
    this.writes += 1
    try {
      return await task()
    } finally {
      this.writes -= 1
    }
  }

  /** Дождаться всех поставленных в очередь операций. */
  async settled(): Promise<void> {
    await this.chain
  }
}

/**
 * Охранник ухода для экрана с локальными данными. Пока есть неподтверждённые правки, роутер
 * не размонтирует экран: сначала дожидается записи (`flush` встаёт в очередь после выполняющейся),
 * и только при отказе спрашивает пользователя.
 */
export function guardLeave(
  changes: LocalChanges,
  options: {
    flush: () => Promise<void>
    /** Экран сам закрывает данные (публикация, удаление) — их исчезновение ожидаемо. */
    closing: () => boolean
    canRetry: () => boolean
    discard: () => void
    describe: () => string
  },
): () => void {
  return setLeaveGuard({
    isBlocking: () => changes.unconfirmed && !options.closing(),
    trySave: () =>
      options.flush().then(
        () => !changes.unconfirmed,
        () => false,
      ),
    canRetry: options.canRetry,
    discard: () => {
      options.discard()
      changes.markClean()
    },
    describe: options.describe,
  })
}
