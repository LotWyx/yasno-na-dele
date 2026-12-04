import { useState } from 'react'
import { requestLeave } from '../../app/leaveGuard'
import { navigate, normalizeHash, paths } from '../../app/router'
import { db } from '../../db/database'
import { mutate, useLibrary } from '../../stores/libraryStore'
import { toast } from '../../stores/toastStore'
import { loadDemo, restoreDemo } from '../demo/demo'
import { rememberOpener } from './focusReturn'
import { TOUR_STEPS, tourDataOf } from './tourSteps'
import { useTour } from './tourStore'

/** Знакомство начинается с первого этапа; если в примере чего-то не хватает, слой знакомства это объяснит. */
function beginTour() {
  const data = tourDataOf(useLibrary.getState().snapshot)
  const href = data?.complete ? TOUR_STEPS[0]!.href(data) : paths.library()
  useTour.getState().start()
  // Знакомство само переводит страницу: пока адрес меняется, это переход, а не уход пользователя.
  useTour.getState().setPending(normalizeHash(href))
  navigate(href)
}

/**
 * Запуск знакомства по явному нажатию. Если вымышленного примера нет, он загружается — кнопка
 * об этом предупреждает. Существующий пример не дублируется (`loadDemo` возвращает его), собственные
 * инструкции не затрагиваются.
 */
export function useStartTour() {
  const [busy, setBusy] = useState(false)
  const run = async (load: () => Promise<unknown>, failure: string) => {
    if (busy) return
    rememberOpener()
    if (!(await requestLeave())) return
    setBusy(true)
    try {
      await mutate(load)
      beginTour()
    } catch {
      toast.error(failure)
    } finally {
      setBusy(false)
    }
  }
  return {
    start: () => run(() => loadDemo(db), 'Не удалось загрузить пример: браузер не дал записать данные.'),
    /**
     * Только по явному нажатию в карточке «В примере не хватает испытаний»: прежний пример
     * (со всеми изменениями в нём) заменяется исходным. Собственные инструкции не затрагиваются.
     */
    restore: () => run(() => restoreDemo(db), 'Не удалось восстановить пример: браузер не дал записать данные.'),
    busy,
  }
}
