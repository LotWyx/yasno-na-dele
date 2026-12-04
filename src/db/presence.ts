/**
 * Какие инструкции сейчас открыты в редакторе — в этой и в других вкладках.
 *
 * Используется Web Locks API: открытый редактор держит разделяемую блокировку
 * с именем инструкции. Браузер снимает её сам, когда вкладку закрывают.
 * Без поддержки API ответ — «неизвестно» (null), и тогда приложение ничего не удаляет.
 */
const PREFIX = 'yasno-na-dele:editor:'

/** Редакторы, открытые в этой вкладке. Учитывает повторный монтаж в StrictMode. */
const localEditors = new Map<string, number>()

function locks(): LockManager | null {
  if (typeof navigator === 'undefined') return null
  const manager = (navigator as { locks?: LockManager | null }).locks
  return manager && typeof manager.request === 'function' && typeof manager.query === 'function' ? manager : null
}

/** Отмечает инструкцию открытой в редакторе. Возвращает функцию, снимающую отметку. */
export function markEditorOpen(instructionId: string): () => Promise<void> {
  localEditors.set(instructionId, (localEditors.get(instructionId) ?? 0) + 1)
  const manager = locks()
  let release = () => {}
  let held: Promise<unknown> = Promise.resolve()
  if (manager) {
    const until = new Promise<void>((resolve) => {
      release = resolve
    })
    held = manager.request(PREFIX + instructionId, { mode: 'shared' }, () => until).catch(() => undefined)
  }
  let closed = false
  return async () => {
    if (closed) return
    closed = true
    const count = (localEditors.get(instructionId) ?? 1) - 1
    if (count > 0) localEditors.set(instructionId, count)
    else localEditors.delete(instructionId)
    release()
    await held
  }
}

/**
 * Инструкции, открытые в редакторе в любой вкладке этого браузера.
 * `null` — браузер не позволяет это узнать.
 */
export async function openEditors(): Promise<Set<string> | null> {
  const ids = new Set(localEditors.keys())
  const manager = locks()
  if (!manager) return null
  try {
    const { held = [], pending = [] } = await manager.query()
    for (const lock of [...held, ...pending]) {
      if (lock.name?.startsWith(PREFIX)) ids.add(lock.name.slice(PREFIX.length))
    }
    return ids
  } catch {
    return null
  }
}
