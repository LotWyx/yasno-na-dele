import type { StepDiff } from '../../domain/diff'
import { plural } from './format'

/** Человекочитаемый перечень изменений: «изменено 2 действия», «добавлено 1 действие»… */
export function describeDiff(diff: StepDiff): string[] {
  const parts: string[] = []
  const steps = (n: number) => plural(n, ['действие', 'действия', 'действий'])
  if (diff.titleChanged) parts.push('изменено название')
  if (diff.descriptionChanged) parts.push('изменено описание')
  if (diff.changed.size) parts.push(`изменено ${diff.changed.size} ${steps(diff.changed.size)}`)
  if (diff.added.size) parts.push(`добавлено ${diff.added.size} ${steps(diff.added.size)}`)
  if (diff.removed.length) parts.push(`удалено ${diff.removed.length} ${steps(diff.removed.length)}`)
  if (diff.imageChanged.size) {
    const n = diff.imageChanged.size
    // Изображение заменено, добавлено, убрано или изменено его описание.
    parts.push(n === 1 ? 'изменено изображение в 1 действии' : `изменены изображения в ${n} ${plural(n, ['действии', 'действиях', 'действиях'])}`)
  }
  if (diff.reordered) parts.push('изменён порядок действий')
  return parts
}
