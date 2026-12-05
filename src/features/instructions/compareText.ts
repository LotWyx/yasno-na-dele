import { COMPARE_MIN_TESTED, type CompareRow, type StepStats } from '../../domain/compare'

/** Подписи сравнения версий — общие для экрана сравнения и печатного отчёта. */

export function statsText(stats: StepStats | null): string {
  if (!stats) return 'Действия нет'
  if (stats.tested === 0) return stats.notTested > 0 ? 'Не проверялось' : 'Нет отметок'
  return `Затруднение в ${stats.difficulty} из ${stats.tested}`
}

export function verdictText(row: CompareRow, fromNumber: number, toNumber: number): string {
  switch (row.verdict.kind) {
    case 'incomparable':
      return row.change === 'added'
        ? `Несопоставимо: этого действия не было в версии ${fromNumber}.`
        : `Несопоставимо: этого действия нет в версии ${toNumber}.`
    case 'insufficient':
      return `Недостаточно данных: действие проверено меньше чем в ${COMPARE_MIN_TESTED} испытаниях одной из версий.`
    case 'fewer':
      return `В этих испытаниях версии ${toNumber} затруднений с этим действием меньше.`
    case 'more':
      return `В этих испытаниях версии ${toNumber} затруднений с этим действием больше.`
    case 'same':
      return 'Доля затруднений в этих испытаниях одинаковая.'
  }
}
