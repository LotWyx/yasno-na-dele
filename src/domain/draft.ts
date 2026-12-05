import { createId } from './ids'
import type { DraftStepImage } from './media'
import type { Draft, DraftStep, InstructionVersion } from './types'

/** Приводит текст шага к виду, в котором он будет опубликован. */
export function normalizeText(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** Маркеры списков, которые часто остаются при вставке из документа: «1.», «2)», «-», «•». */
const LIST_MARKER = /^(?:\d{1,3}[.)]|[-–—•*])\s+/

/** Каждая непустая строка становится шагом; нумерация и маркеры списка убираются. */
export function parseStepLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => normalizeText(line.replace(LIST_MARKER, '')))
    .filter((line) => line.length > 0)
}

export function createDraftStep(text = ''): DraftStep {
  return { stepId: createId(), text }
}

export function createEmptyDraft(instructionId: string, now: string): Draft {
  return {
    instructionId,
    title: '',
    description: '',
    steps: [createDraftStep()],
    baseVersionId: null,
    revision: 0,
    updatedAt: now,
  }
}

/** Новый черновик копирует текст версии и сохраняет идентификаторы шагов. */
export function draftFromVersion(version: InstructionVersion, now: string): Draft {
  return {
    instructionId: version.instructionId,
    title: version.title,
    description: version.description,
    steps: version.steps.map((step) => ({
      stepId: step.stepId,
      text: step.text,
      ...(step.image ? { image: { ...step.image } } : {}),
    })),
    baseVersionId: version.id,
    revision: 0,
    updatedAt: now,
  }
}

export function isDraftBlank(draft: Draft): boolean {
  return (
    normalizeText(draft.title) === '' &&
    normalizeText(draft.description) === '' &&
    draft.steps.every((step) => normalizeText(step.text) === '')
  )
}

// Операции над списком шагов. Возвращают новый массив, исходный не меняется.

export function insertStepsAt(steps: DraftStep[], index: number, added: DraftStep[]): DraftStep[] {
  const at = Math.max(0, Math.min(index, steps.length))
  return [...steps.slice(0, at), ...added, ...steps.slice(at)]
}

export function updateStepText(steps: DraftStep[], stepId: string, text: string): DraftStep[] {
  return steps.map((step) => (step.stepId === stepId ? { ...step, text } : step))
}

/** Ставит, заменяет или убирает (undefined) изображение шага. */
export function updateStepImage(steps: DraftStep[], stepId: string, image: DraftStepImage | undefined): DraftStep[] {
  return steps.map((step) => {
    if (step.stepId !== stepId) return step
    if (!image) {
      const { image: _removed, ...rest } = step
      return rest
    }
    return { ...step, image }
  })
}

const sameImage = (a: DraftStepImage | undefined, b: DraftStepImage | undefined) =>
  a === b || (a !== undefined && b !== undefined && a.assetId === b.assetId && a.contentHash === b.contentHash && a.alt === b.alt)

export function removeStep(steps: DraftStep[], stepId: string): DraftStep[] {
  return steps.filter((step) => step.stepId !== stepId)
}

/** Перемещает шаг на `delta` позиций. За пределы списка не выходит. */
export function moveStep(steps: DraftStep[], stepId: string, delta: number): DraftStep[] {
  const from = steps.findIndex((step) => step.stepId === stepId)
  if (from === -1) return steps
  const to = Math.max(0, Math.min(steps.length - 1, from + delta))
  if (to === from) return steps
  const next = [...steps]
  const [moved] = next.splice(from, 1)
  if (!moved) return steps
  next.splice(to, 0, moved)
  return next
}

/** Совпадает ли содержимое двух черновиков (без служебных полей: ревизии и даты). */
export function sameDraftContent(
  a: Pick<Draft, 'title' | 'description' | 'steps'>,
  b: Pick<Draft, 'title' | 'description' | 'steps'>,
): boolean {
  return (
    a.title === b.title &&
    a.description === b.description &&
    a.steps.length === b.steps.length &&
    a.steps.every(
      (step, index) =>
        step.stepId === b.steps[index]?.stepId && step.text === b.steps[index]?.text && sameImage(step.image, b.steps[index]?.image),
    )
  )
}

/** Единственный пустой шаг — заготовка новой инструкции. Вставленный список заменяет его. */
export function isOnlyBlankStep(steps: DraftStep[]): boolean {
  return steps.length === 1 && normalizeText(steps[0]?.text ?? '') === ''
}

/** Сколько шагов ещё можно добавить списком с учётом заменяемой заготовки. */
export function roomForStepList(steps: DraftStep[], max: number): number {
  return isOnlyBlankStep(steps) ? max : Math.max(0, max - steps.length)
}

/**
 * Добавляет строки как шаги в конец. Единственный пустой шаг заменяется списком.
 * Если места не хватает, возвращает `null` — список не обрезается молча.
 */
export function appendStepLines(steps: DraftStep[], lines: string[], max: number): DraftStep[] | null {
  if (lines.length > roomForStepList(steps, max)) return null
  const created = lines.map((text) => createDraftStep(text))
  return isOnlyBlankStep(steps) ? created : [...steps, ...created]
}

/**
 * Позиции (с нуля) шагов, чей `stepId` уже встречался выше. Общее правило для импорта, публикации
 * и редактора: у каждого шага черновика и версии свой идентификатор, иначе отметки испытаний
 * и сравнение версий не могут однозначно сослаться на шаг.
 */
export function duplicateStepPositions(steps: ReadonlyArray<{ stepId: string }>): number[] {
  const seen = new Set<string>()
  const repeated: number[] = []
  steps.forEach((step, index) => {
    if (seen.has(step.stepId)) repeated.push(index)
    seen.add(step.stepId)
  })
  return repeated
}

/**
 * Явное восстановление по решению редактора: повторный шаг получает новый идентификатор, текст не меняется.
 * Первый шаг с этим идентификатором сохраняет его — и связь с опубликованной версией.
 */
export function separateDuplicateSteps(steps: DraftStep[]): DraftStep[] {
  const repeated = new Set(duplicateStepPositions(steps))
  return steps.map((step, index) => (repeated.has(index) ? { ...step, stepId: createId() } : step))
}
