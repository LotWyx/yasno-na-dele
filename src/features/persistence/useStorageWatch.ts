import Dexie from 'dexie'
import { useEffect } from 'react'

/** Задержка после события Dexie: несколько записей подряд дают одну сверку. */
const WATCH_DELAY_MS = 120
/**
 * Страховочная сверка, пока вкладка видна. Изменение базы в обход Dexie (например, через
 * инструменты разработчика) не порождает событий — без неё повреждение заметили бы только
 * при следующей записи.
 */
const BACKSTOP_MS = 2000

/**
 * Запускает `check` после изменений базы из этой и других вкладок (событие Dexie).
 * С `backstop` — ещё и при возвращении на вкладку и периодически, пока она видна: так
 * испытание замечает запись, испорченную в обход приложения. `check` должен быть дешёвым и
 * идемпотентным: при неизменных данных он ничего не делает.
 */
export function useStorageWatch(check: () => void, { backstop = false }: { backstop?: boolean } = {}) {
  useEffect(() => {
    let scheduled: number | undefined
    const soon = () => {
      window.clearTimeout(scheduled)
      scheduled = window.setTimeout(check, WATCH_DELAY_MS)
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') soon()
    }
    Dexie.on('storagemutated', soon)
    const timer = backstop
      ? window.setInterval(() => {
          if (document.visibilityState === 'visible') check()
        }, BACKSTOP_MS)
      : undefined
    if (backstop) {
      window.addEventListener('focus', soon)
      document.addEventListener('visibilitychange', onVisible)
    }
    return () => {
      window.clearTimeout(scheduled)
      window.clearInterval(timer)
      Dexie.on.storagemutated.unsubscribe(soon)
      window.removeEventListener('focus', soon)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [check, backstop])
}
