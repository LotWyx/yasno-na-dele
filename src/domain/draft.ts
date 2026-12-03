import { createId } from './ids'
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
    updatedAt: now,
  }
}

/** Новый черновик копирует текст версии и сохраняет идентификаторы шагов. */
export function draftFromVersion(version: InstructionVersion, now: string): Draft {
  return {
    instructionId: version.instructionId,
    title: version.title,
    description: version.description,
    steps: version.steps.map((step) => ({ stepId: step.stepId, text: step.text })),
    baseVersionId: version.id,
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
