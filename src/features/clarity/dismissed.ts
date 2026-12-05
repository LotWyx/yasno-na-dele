import { useCallback, useState } from 'react'

/**
 * Скрытые подсказки проверки ясности: ключи формулировок в localStorage, отдельно от инструкций.
 * В IndexedDB и в файлы переноса они не попадают. Изменился текст шага — ключ другой, подсказка вернётся.
 */
const STORAGE_KEY = 'yasno-na-dele:clarity-dismissed'
/** Старые ключи вытесняются: хранить вечно все скрытые формулировки незачем. */
const MAX_KEYS = 500

function read(): string[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    const list = raw ? (JSON.parse(raw) as unknown) : []
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function write(keys: string[]) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(keys.slice(-MAX_KEYS)))
  } catch {
    // Без localStorage скрытие действует до перезагрузки страницы.
  }
}

export function useDismissedHints() {
  const [keys, setKeys] = useState<ReadonlySet<string>>(() => new Set(read()))
  const dismiss = useCallback((key: string) => {
    const next = read().filter((k) => k !== key)
    next.push(key)
    write(next)
    setKeys((prev) => new Set([...prev, key]))
  }, [])
  const restore = useCallback((restored: ReadonlyArray<string>) => {
    const drop = new Set(restored)
    write(read().filter((k) => !drop.has(k)))
    setKeys((prev) => new Set([...prev].filter((k) => !drop.has(k))))
  }, [])
  return { dismissed: keys, dismiss, restore }
}
