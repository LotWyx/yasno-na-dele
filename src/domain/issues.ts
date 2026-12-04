import { z } from 'zod'
import { isDifficulty, OUTCOMES, REASONS, type Outcome, type Reason, type TrialSession } from './trial'
import { originSchema, type InstructionVersion } from './types'

/**
 * Замечания по шагам. Карточка проблемы — вычисляемая группа наблюдений по паре
 * `instructionVersionId + stepId` из завершённых и целых испытаний. Задача редактору — отдельная
 * сохраняемая сущность: что исправить и в каком состоянии работа. Решение о причине принимает
 * редактор: группировка не утверждает, что затруднение вызвано именно текстом.
 */

export const ISSUE_LIMITS = { taskMax: 500 } as const

export const issueStatusSchema = z.enum(['new', 'in_progress', 'fixed', 'retest'])
export type IssueStatus = z.infer<typeof issueStatusSchema>

export const ISSUE_STATUSES: ReadonlyArray<{ id: IssueStatus; label: string; hint: string }> = [
  { id: 'new', label: 'Новая', hint: 'Замечание принято, работа не начата.' },
  { id: 'in_progress', label: 'В работе', hint: 'Формулировка уточняется в черновике.' },
  { id: 'fixed', label: 'Исправлено', hint: 'Редактор считает правку готовой.' },
  { id: 'retest', label: 'Проверить повторно', hint: 'Нужно испытание новой версии.' },
]
export const issueStatusLabel = (status: IssueStatus) => ISSUE_STATUSES.find((s) => s.id === status)?.label ?? status

const id = z.uuid()
const isoDate = z.iso.datetime({ offset: true })

export const issueSchema = z.object({
  id,
  instructionId: id,
  /** Задача относится к шагу конкретной опубликованной версии — там, где наблюдали затруднение. */
  instructionVersionId: id,
  versionNumber: z.number().int().min(1),
  stepId: id,
  origin: originSchema,
  status: issueStatusSchema,
  /** Что исправить — словами редактора. Без личных сведений участников. */
  task: z.string().max(ISSUE_LIMITS.taskMax),
  /** Наблюдения, на которых основана задача. Исходные наблюдения не меняются и не удаляются. */
  sourceObservationIds: z.array(id).max(1000),
  createdAt: isoDate,
  updatedAt: isoDate,
  /** Растёт с каждой записью: правка из другой вкладки не затирается молча. */
  revision: z.number().int().min(0),
})
export type Issue = z.infer<typeof issueSchema>

/** Одно проблемное наблюдение с указанием источника. */
export type ProblemObservation = {
  observationId: string
  sessionId: string
  outcome: Outcome
  reasons: Reason[]
  note: string
  finishedAt: string
}

/** Карточка проблемы: шаг версии, у которого в завершённых испытаниях отмечены затруднения. */
export type ProblemCard = {
  key: string
  instructionId: string
  version: InstructionVersion
  stepId: string
  stepIndex: number
  stepText: string
  /** Завершённые испытания версии, в которых этот шаг отмечен любым результатом. */
  sessionsMarked: number
  /** Из них — с затруднением на этом шаге. */
  sessionsWithDifficulty: number
  /** Абсолютные числа результатов по шагу. */
  outcomes: Record<Outcome, number>
  /** Причины затруднений и сколько раз они отмечены (только встреченные, в порядке справочника). */
  reasons: Array<{ reason: Reason; count: number }>
  /** Наблюдения с затруднением — каждое со ссылкой на своё испытание. */
  observations: ProblemObservation[]
  issue: Issue | null
}

export const problemKey = (versionId: string, stepId: string) => `${versionId}:${stepId}`

const emptyOutcomes = (): Record<Outcome, number> => ({
  independent: 0,
  prompted: 0,
  assisted: 0,
  not_completed: 0,
  not_tested: 0,
})

/**
 * Собирает карточки проблем. Учитываются только завершённые испытания, которые прошли проверку
 * целостности (повреждённые передаются в `excludedSessionIds`). Затруднение — «с подсказкой»,
 * «с помощью», «не получилось»; «не проверялось» и отсутствие отметки затруднением не считаются.
 * Карточка появляется и для шага, по которому есть задача, даже если её наблюдения удалены.
 */
export function buildProblemCards(
  versions: ReadonlyArray<InstructionVersion>,
  sessions: ReadonlyArray<TrialSession>,
  issues: ReadonlyArray<Issue>,
  excludedSessionIds: ReadonlySet<string> = new Set(),
): ProblemCard[] {
  const byVersion = new Map(versions.map((v) => [v.id, v]))
  const cards = new Map<string, ProblemCard>()

  const cardFor = (version: InstructionVersion, stepId: string): ProblemCard | null => {
    const key = problemKey(version.id, stepId)
    const existing = cards.get(key)
    if (existing) return existing
    const stepIndex = version.steps.findIndex((s) => s.stepId === stepId)
    if (stepIndex < 0) return null
    const card: ProblemCard = {
      key,
      instructionId: version.instructionId,
      version,
      stepId,
      stepIndex,
      stepText: version.steps[stepIndex]!.text,
      sessionsMarked: 0,
      sessionsWithDifficulty: 0,
      outcomes: emptyOutcomes(),
      reasons: [],
      observations: [],
      issue: null,
    }
    cards.set(key, card)
    return card
  }

  const finished = sessions.filter((s) => s.status === 'finished' && !excludedSessionIds.has(s.id))
  // Сначала — шаги с затруднениями: карточка нужна только им.
  for (const session of finished) {
    const version = byVersion.get(session.instructionVersionId)
    if (!version) continue
    for (const observation of session.observations) {
      if (!isDifficulty(observation.outcome)) continue
      const card = cardFor(version, observation.stepId)
      card?.observations.push({
        observationId: observation.id,
        sessionId: session.id,
        outcome: observation.outcome,
        reasons: observation.reasons,
        note: observation.note,
        finishedAt: session.finishedAt ?? session.updatedAt,
      })
    }
  }
  for (const issue of issues) {
    const version = byVersion.get(issue.instructionVersionId)
    const card = version ? cardFor(version, issue.stepId) : null
    if (card) card.issue = issue
  }
  // Затем — абсолютные числа по всем завершённым испытаниям этих шагов.
  for (const session of finished) {
    for (const observation of session.observations) {
      const card = cards.get(problemKey(session.instructionVersionId, observation.stepId))
      if (!card) continue
      card.sessionsMarked += 1
      card.outcomes[observation.outcome] += 1
      if (isDifficulty(observation.outcome)) card.sessionsWithDifficulty += 1
    }
  }
  for (const card of cards.values()) {
    const counts = new Map<Reason, number>()
    for (const o of card.observations) for (const r of o.reasons) counts.set(r, (counts.get(r) ?? 0) + 1)
    card.reasons = REASONS.filter((r) => counts.has(r.id)).map((r) => ({ reason: r.id, count: counts.get(r.id)! }))
    card.observations.sort((a, b) => a.finishedAt.localeCompare(b.finishedAt))
  }

  // Новые версии выше; внутри версии — в порядке шагов.
  return [...cards.values()].sort((a, b) => b.version.number - a.version.number || a.stepIndex - b.stepIndex)
}

/** Наблюдения карточки, которых ещё нет в задаче (появились после её создания). */
export function newObservationIds(card: ProblemCard): string[] {
  const known = new Set(card.issue?.sourceObservationIds ?? [])
  return card.observations.map((o) => o.observationId).filter((id) => !known.has(id))
}

/** Порядок вывода результатов в карточке — как в испытании. */
export const OUTCOME_ORDER = OUTCOMES.map((o) => o.id)

/** Что стало с шагом карточки дальше: помогает решить, нужна ли правка или повторное испытание. */
export type StepFate =
  /** Карточка относится к последней версии: шаг ещё не менялся (или меняется в черновике). */
  | { kind: 'current'; draft: 'unchanged' | 'changed' | 'removed' | 'none' }
  /** В последней опубликованной версии шаг переписан. */
  | { kind: 'reworded'; versionNumber: number }
  | { kind: 'same'; versionNumber: number }
  | { kind: 'removed'; versionNumber: number }

export function stepFate(
  card: Pick<ProblemCard, 'version' | 'stepId' | 'stepText'>,
  versions: ReadonlyArray<InstructionVersion>,
  draft: { steps: ReadonlyArray<{ stepId: string; text: string }> } | null,
): StepFate {
  const latest = [...versions].sort((a, b) => a.number - b.number).at(-1)
  const same = (a: string, b: string) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim()
  if (!latest || latest.id === card.version.id) {
    if (!draft) return { kind: 'current', draft: 'none' }
    const inDraft = draft.steps.find((s) => s.stepId === card.stepId)
    if (!inDraft) return { kind: 'current', draft: 'removed' }
    return { kind: 'current', draft: same(inDraft.text, card.stepText) ? 'unchanged' : 'changed' }
  }
  const later = latest.steps.find((s) => s.stepId === card.stepId)
  if (!later) return { kind: 'removed', versionNumber: latest.number }
  return same(later.text, card.stepText)
    ? { kind: 'same', versionNumber: latest.number }
    : { kind: 'reworded', versionNumber: latest.number }
}
