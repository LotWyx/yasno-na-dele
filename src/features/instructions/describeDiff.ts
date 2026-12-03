import type { StepDiff } from '../../domain/diff'
import { plural } from './format'

/** Человекочитаемый перечень изменений: «изменено 2 шага», «добавлен 1 шаг»… */
export function describeDiff(diff: StepDiff): string[] {
  const parts: string[] = []
  const steps = (n: number) => plural(n, ['шаг', 'шага', 'шагов'])
  if (diff.titleChanged) parts.push('изменено название')
  if (diff.descriptionChanged) parts.push('изменено описание')
  if (diff.changed.size) parts.push(`${plural(diff.changed.size, ['изменён', 'изменено', 'изменено'])} ${diff.changed.size} ${steps(diff.changed.size)}`)
  if (diff.added.size) parts.push(`${plural(diff.added.size, ['добавлен', 'добавлено', 'добавлено'])} ${diff.added.size} ${steps(diff.added.size)}`)
  if (diff.removed.length) parts.push(`${plural(diff.removed.length, ['удалён', 'удалено', 'удалено'])} ${diff.removed.length} ${steps(diff.removed.length)}`)
  if (diff.reordered) parts.push('изменён порядок шагов')
  return parts
}
