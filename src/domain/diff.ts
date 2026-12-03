import { normalizeText } from './draft'

/** Минимум, который нужен для сравнения: и черновик, и версия подходят. */
export type ComparableContent = {
  title: string
  description: string
  steps: ReadonlyArray<{ stepId: string; text: string }>
}

export type StepDiff = {
  added: Set<string>
  /** stepId → прежний текст */
  changed: Map<string, string>
  removed: Array<{ stepId: string; text: string; position: number }>
  /** Шаги, которые есть в обеих версиях, идут в другом порядке. */
  reordered: boolean
  titleChanged: boolean
  descriptionChanged: boolean
  hasChanges: boolean
}

/**
 * Сопоставление идёт только по `stepId`, никогда по позиции:
 * новый шаг на месте удалённого не считается «изменённым».
 */
export function diffContent(before: ComparableContent, after: ComparableContent): StepDiff {
  const beforeById = new Map(before.steps.map((step) => [step.stepId, step.text]))
  const afterIds = new Set(after.steps.map((step) => step.stepId))

  const added = new Set<string>()
  const changed = new Map<string, string>()
  for (const step of after.steps) {
    const previous = beforeById.get(step.stepId)
    if (previous === undefined) added.add(step.stepId)
    else if (normalizeText(previous) !== normalizeText(step.text)) changed.set(step.stepId, previous)
  }

  const removed = before.steps
    .map((step, position) => ({ stepId: step.stepId, text: step.text, position }))
    .filter((step) => !afterIds.has(step.stepId))

  const commonBefore = before.steps.filter((s) => afterIds.has(s.stepId)).map((s) => s.stepId)
  const commonAfter = after.steps.filter((s) => beforeById.has(s.stepId)).map((s) => s.stepId)
  const reordered = commonBefore.some((stepId, index) => commonAfter[index] !== stepId)

  const titleChanged = normalizeText(before.title) !== normalizeText(after.title)
  const descriptionChanged = normalizeText(before.description) !== normalizeText(after.description)

  return {
    added,
    changed,
    removed,
    reordered,
    titleChanged,
    descriptionChanged,
    hasChanges:
      added.size > 0 ||
      changed.size > 0 ||
      removed.length > 0 ||
      reordered ||
      titleChanged ||
      descriptionChanged,
  }
}
