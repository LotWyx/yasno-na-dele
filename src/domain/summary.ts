import { diffContent, type StepDiff } from './diff'
import type { Draft, Instruction, InstructionVersion } from './types'

export type InstructionState =
  /** Опубликованной версии ещё нет. */
  | 'unpublished'
  /** Есть версия и черновик с неопубликованными правками. */
  | 'pending-changes'
  /** Последняя версия опубликована, черновика нет или он без правок. */
  | 'ready'

export type InstructionSummary = {
  instruction: Instruction
  versions: ReadonlyArray<Readonly<InstructionVersion>>
  latest: Readonly<InstructionVersion> | null
  draft: Draft | null
  /** Отличия черновика от последней версии. */
  draftDiff: StepDiff | null
  state: InstructionState
  tampered: boolean
  /** У какой-то версии нет изображений в этом браузере. */
  mediaMissing: boolean
  /** Требует внимания редактора: не опубликована, есть правки или нарушена целостность. */
  needsAttention: boolean
}

export function summarize(
  instruction: Instruction,
  allVersions: ReadonlyArray<Readonly<InstructionVersion>>,
  drafts: ReadonlyArray<Draft>,
  tamperedVersionIds: ReadonlySet<string>,
  mediaMissingVersionIds: ReadonlySet<string> = new Set(),
): InstructionSummary {
  const versions = allVersions
    .filter((v) => v.instructionId === instruction.id)
    .sort((a, b) => a.number - b.number)
  const latest = versions.at(-1) ?? null
  const draft = drafts.find((d) => d.instructionId === instruction.id) ?? null
  const draftDiff = draft && latest ? diffContent(latest, draft) : null
  const state: InstructionState = !latest
    ? 'unpublished'
    : draftDiff?.hasChanges
      ? 'pending-changes'
      : 'ready'
  const tampered = versions.some((v) => tamperedVersionIds.has(v.id))
  const mediaMissing = versions.some((v) => mediaMissingVersionIds.has(v.id))
  return {
    instruction,
    versions,
    latest,
    draft,
    draftDiff,
    state,
    tampered,
    mediaMissing,
    needsAttention: tampered || mediaMissing || state !== 'ready',
  }
}

/** Пользовательские инструкции: сначала требующие внимания, затем по дате изменения. */
export function sortSummaries(items: InstructionSummary[]): InstructionSummary[] {
  return [...items].sort(
    (a, b) =>
      Number(b.needsAttention) - Number(a.needsAttention) ||
      b.instruction.updatedAt.localeCompare(a.instruction.updatedAt),
  )
}
