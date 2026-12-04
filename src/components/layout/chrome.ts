import { useEffect, useSyncExternalStore } from 'react'

/*
 * Испытание по умолчанию — режим сосредоточения без общей навигации.
 * Экраны маршрута испытания, где наставник уже не отмечает шаги (итоги, ошибки),
 * возвращают общую навигацию на время, пока они открыты.
 */
let chromeRequests = 0
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

export function useAppChromeRequested(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => chromeRequests > 0,
  )
}

/** Показать общую навигацию, пока компонент на экране. */
export function useShowAppChrome() {
  useEffect(() => {
    chromeRequests += 1
    emit()
    return () => {
      chromeRequests -= 1
      emit()
    }
  }, [])
}
