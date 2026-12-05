import { useDeferredValue, useMemo } from 'react'
import { analyzeSteps, countHints, type ClarityHint, type StepClarity } from '../../domain/clarity'
import type { DraftStep } from '../../domain/types'
import { useDismissedHints } from './dismissed'

export type ClarityState = {
  /** Видимые подсказки по шагам (без скрытых «Понятно»). */
  groups: StepClarity[]
  /** Те же подсказки по идентификатору шага — для показа прямо под полем действия. */
  byStep: ReadonlyMap<string, ReadonlyArray<ClarityHint>>
  count: number
  /** Ключи скрытых подсказок, которые относятся к текущему тексту. */
  hiddenKeys: string[]
  /** Есть ли в шагах хоть какой-то текст. */
  hasText: boolean
  dismiss: (key: string) => void
  restoreHidden: () => void
}

const NO_STEPS: ReadonlyArray<DraftStep> = []

/**
 * Подсказки по формулировкам для черновика. Анализ идёт по отложенному значению шагов: набор текста не ждёт
 * пересчёта подсказок. Ничего не записывает в черновик.
 */
export function useClarity(steps: ReadonlyArray<DraftStep> | undefined): ClarityState {
  const source = steps ?? NO_STEPS
  const lagging = useDeferredValue(source)
  // Первые данные (черновик загрузился) показываются сразу, без промежуточного «пустого» состояния
  // и скачка высоты панели; откладывается только пересчёт при наборе текста.
  const deferred = lagging === NO_STEPS ? source : lagging
  const { dismissed, dismiss, restore } = useDismissedHints()
  const all = useMemo(() => analyzeSteps(deferred), [deferred])
  return useMemo(() => {
    const groups = all
      .map((group) => ({ ...group, hints: group.hints.filter((hint) => !dismissed.has(hint.key)) }))
      .filter((group) => group.hints.length > 0)
    const hiddenKeys = [
      ...new Set(all.flatMap((group) => group.hints.filter((hint) => dismissed.has(hint.key)).map((hint) => hint.key))),
    ]
    return {
      groups,
      byStep: new Map(groups.map((group) => [group.stepId, group.hints])),
      count: countHints(groups),
      hiddenKeys,
      hasText: deferred.some((step) => step.text.trim() !== ''),
      dismiss,
      restoreHidden: () => restore(hiddenKeys),
    }
  }, [all, deferred, dismissed, dismiss, restore])
}
