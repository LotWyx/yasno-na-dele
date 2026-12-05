import { normalizeText } from './draft'
import { imageChange, type ImageChange } from './media'

/** Минимум, который нужен для сравнения: и черновик, и версия подходят. */
export type ComparableContent = {
  title: string
  description: string
  steps: ReadonlyArray<{ stepId: string; text: string; image?: { contentHash: string; alt: string } | undefined }>
}

export type StepDiff = {
  added: Set<string>
  /** stepId → прежний текст */
  changed: Map<string, string>
  /** stepId → как изменилось изображение шага, который есть в обеих версиях */
  imageChanged: Map<string, ImageChange>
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
  const beforeImage = new Map(before.steps.map((step) => [step.stepId, step.image]))
  const afterIds = new Set(after.steps.map((step) => step.stepId))

  const added = new Set<string>()
  const changed = new Map<string, string>()
  const imageChanged = new Map<string, ImageChange>()
  for (const step of after.steps) {
    const previous = beforeById.get(step.stepId)
    if (previous === undefined) {
      added.add(step.stepId)
      continue
    }
    if (normalizeText(previous) !== normalizeText(step.text)) changed.set(step.stepId, previous)
    const image = imageChange(beforeImage.get(step.stepId), step.image)
    if (image) imageChanged.set(step.stepId, image)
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
    imageChanged,
    removed,
    reordered,
    titleChanged,
    descriptionChanged,
    hasChanges:
      added.size > 0 ||
      changed.size > 0 ||
      imageChanged.size > 0 ||
      removed.length > 0 ||
      reordered ||
      titleChanged ||
      descriptionChanged,
  }
}
