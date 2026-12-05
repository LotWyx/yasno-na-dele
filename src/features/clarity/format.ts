import type { ClarityState } from './useClarity'

/** «1 место», «3 места», «5 мест» — сколько мест стоит перечитать. */
export function hintCountLabel(count: number): string {
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) return `${count} место`
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} места`
  return `${count} мест`
}

/** «1 подсказка», «3 подсказки», «5 подсказок». */
export function hintsLabel(count: number): string {
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) return `${count} подсказка`
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} подсказки`
  return `${count} подсказок`
}

function stepWord(count: number): string {
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) return 'действии'
  return 'действиях'
}

/** Текст сводки. Отсутствие подсказок не выдаётся за «инструкция понятна». */
export function claritySummary(clarity: Pick<ClarityState, 'count' | 'groups' | 'hasText'>): string {
  if (!clarity.hasText) return 'Подсказки появятся, когда в действиях будет текст.'
  if (clarity.count === 0) {
    return 'Замечаний по известным правилам нет. Это не гарантирует, что инструкция понятна: автоматическая проверка ищет только знакомые ей формулировки, а понятность показывает испытание.'
  }
  return `${hintCountLabel(clarity.count)} стоит перечитать: в ${clarity.groups.length} ${stepWord(clarity.groups.length)}. Подсказки — под этими действиями.`
}
