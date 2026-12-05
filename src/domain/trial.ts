import { z } from 'zod'
import { isVersionIntact } from './checksum'
import { duplicateStepPositions } from './draft'
import type { InstructionVersion } from './types'

/**
 * Испытание — проверка одной опубликованной версии инструкции на практике.
 * Наставник отмечает, как прошёл каждый шаг. Оцениваются шаги текста, а не человек:
 * в данных нет участника, только версия, шаги и результаты.
 */

export const TRIAL_LIMITS = {
  noteMax: 250,
} as const

export const outcomeSchema = z.enum(['independent', 'prompted', 'assisted', 'not_completed', 'not_tested'])
export type Outcome = z.infer<typeof outcomeSchema>

export const reasonSchema = z.enum([
  'wording',
  'quantity',
  'object',
  'sequence',
  'image',
  'image_mismatch',
  'completion',
  'safety',
  'other',
])
export type Reason = z.infer<typeof reasonSchema>

/** Порядок и подписи — общие для экрана испытания, проверки и результатов. */
export const OUTCOMES: ReadonlyArray<{ id: Outcome; label: string; short: string }> = [
  { id: 'independent', label: 'Самостоятельно', short: 'самостоятельно' },
  { id: 'prompted', label: 'С подсказкой', short: 'с подсказкой' },
  { id: 'assisted', label: 'С помощью', short: 'с помощью' },
  { id: 'not_completed', label: 'Не получилось', short: 'не получилось' },
  { id: 'not_tested', label: 'Не проверялось', short: 'не проверялось' },
]

export const REASONS: ReadonlyArray<{ id: Reason; label: string }> = [
  { id: 'wording', label: 'Непонятное слово' },
  { id: 'quantity', label: 'Неясное количество' },
  { id: 'object', label: 'Не найден предмет' },
  { id: 'sequence', label: 'Неясен порядок' },
  // Только у шагов с изображением.
  { id: 'image', label: 'По изображению непонятно, что делать' },
  { id: 'image_mismatch', label: 'Текст и изображение расходятся' },
  { id: 'completion', label: 'Неясно, когда действие закончено' },
  { id: 'safety', label: 'Безопасность' },
  { id: 'other', label: 'Другое' },
]

/** Причины, которые имеют смысл только для шага с изображением. */
export const IMAGE_REASONS: ReadonlySet<Reason> = new Set<Reason>(['image', 'image_mismatch'])

/** Причины для конкретного шага: без изображения пункты про изображение не предлагаются. */
export const reasonsFor = (hasImage: boolean) => REASONS.filter((r) => hasImage || !IMAGE_REASONS.has(r.id))

export const outcomeLabel = (outcome: Outcome) => OUTCOMES.find((o) => o.id === outcome)?.label ?? outcome
export const reasonLabel = (reason: Reason) => REASONS.find((r) => r.id === reason)?.label ?? reason

/** Результат с затруднением: для него предлагаются причины. */
export const isDifficulty = (outcome: Outcome | undefined) =>
  outcome === 'prompted' || outcome === 'assisted' || outcome === 'not_completed'

/**
 * Тон результата. Самостоятельно — сосна, затруднение — маркер («посмотрите на этот шаг»),
 * не проверялось — нейтральный пунктир.
 */
export function outcomeTone(outcome: Outcome | undefined): 'ok' | 'difficulty' | 'skipped' | 'none' {
  if (!outcome) return 'none'
  if (outcome === 'independent') return 'ok'
  if (isDifficulty(outcome)) return 'difficulty'
  return 'skipped'
}

const id = z.uuid()
const isoDate = z.iso.datetime({ offset: true })

/** Наблюдение по одному шагу. Не больше одного на шаг в пределах испытания. */
export const observationSchema = z.object({
  id,
  stepId: id,
  outcome: outcomeSchema,
  reasons: z.array(reasonSchema).max(REASONS.length),
  /** Без имён, диагнозов и других личных сведений. */
  note: z.string().max(TRIAL_LIMITS.noteMax),
  updatedAt: isoDate,
})
export type Observation = z.infer<typeof observationSchema>

export const trialStatusSchema = z.enum(['in_progress', 'finished'])
export type TrialStatus = z.infer<typeof trialStatusSchema>

export const trialSessionSchema = z.object({
  id,
  instructionId: id,
  /** Испытание навсегда привязано к одной опубликованной версии. */
  instructionVersionId: id,
  versionNumber: z.number().int().min(1),
  origin: z.enum(['user', 'demo']),
  status: trialStatusSchema,
  /** Шаг, на котором остановился наставник: после перезагрузки испытание продолжается с него. */
  currentStepId: id.nullable(),
  observations: z.array(observationSchema),
  startedAt: isoDate,
  finishedAt: isoDate.nullable(),
  updatedAt: isoDate,
  /** Растёт с каждой записью; запись сверяет его с базой, чтобы не затереть изменения другой вкладки. */
  revision: z.number().int().min(0),
})
export type TrialSession = z.infer<typeof trialSessionSchema>

export type TrialIntegrityProblem =
  | { code: 'foreign-step'; stepId: string }
  | { code: 'duplicate-step'; stepId: string }
  | { code: 'duplicate-observation'; observationId: string }
  | { code: 'duplicate-reason'; stepId: string }
  | { code: 'reasons-without-difficulty'; stepId: string }
  | { code: 'current-step'; stepId: string }
  | { code: 'wrong-version' }

/** Проблемы записи испытания целиком: сама сессия, её версия и инструкция. */
export type TrialRecordProblem =
  | TrialIntegrityProblem
  /** Запись испытания не соответствует схеме. */
  | { code: 'invalid-record' }
  /** Версии, к которой привязано испытание, нет (или её запись не читается). */
  | { code: 'version-missing' }
  /** Содержимое версии не совпадает с контрольной суммой — текст изменён в обход приложения. */
  | { code: 'version-tampered' }
  /** В версии повторяются идентификаторы шагов. */
  | { code: 'version-steps' }
  /** Инструкции, к которой относится испытание, нет. */
  | { code: 'instruction-missing' }
  /** Версия принадлежит другой инструкции или имеет другой номер. */
  | { code: 'version-mismatch' }
  /** Статус не согласуется с данными: завершённое без времени завершения или наоборот. */
  | { code: 'status' }

/**
 * Проверка связности испытания и версии: каждое наблюдение — по шагу именно этой версии,
 * не больше одного на шаг, без повторяющихся идентификаторов, причины только у затруднений и без повторов.
 */
export function checkTrialIntegrity(
  session: Pick<TrialSession, 'instructionVersionId' | 'observations' | 'currentStepId'>,
  version: Pick<InstructionVersion, 'id' | 'steps'>,
): TrialIntegrityProblem[] {
  const problems: TrialIntegrityProblem[] = []
  if (session.instructionVersionId !== version.id) problems.push({ code: 'wrong-version' })
  const stepIds = new Set(version.steps.map((s) => s.stepId))
  const seen = new Set<string>()
  const ids = new Set<string>()
  for (const observation of session.observations) {
    if (!stepIds.has(observation.stepId)) problems.push({ code: 'foreign-step', stepId: observation.stepId })
    if (seen.has(observation.stepId)) problems.push({ code: 'duplicate-step', stepId: observation.stepId })
    seen.add(observation.stepId)
    if (ids.has(observation.id)) problems.push({ code: 'duplicate-observation', observationId: observation.id })
    ids.add(observation.id)
    if (new Set(observation.reasons).size !== observation.reasons.length) {
      problems.push({ code: 'duplicate-reason', stepId: observation.stepId })
    }
    if (observation.reasons.length > 0 && !isDifficulty(observation.outcome)) {
      problems.push({ code: 'reasons-without-difficulty', stepId: observation.stepId })
    }
  }
  if (session.currentStepId !== null && !stepIds.has(session.currentStepId)) {
    problems.push({ code: 'current-step', stepId: session.currentStepId })
  }
  return problems
}

/** Проблемы самой опубликованной версии: подмена текста и повторяющиеся шаги. */
export function checkVersionRecord(version: InstructionVersion): TrialRecordProblem[] {
  const problems: TrialRecordProblem[] = []
  if (!isVersionIntact(version)) problems.push({ code: 'version-tampered' })
  if (duplicateStepPositions(version.steps).length > 0) problems.push({ code: 'version-steps' })
  return problems
}

/**
 * Единый контракт целостности испытания — для создания, открытия, продолжения, записи и сверки
 * с другой вкладкой (а позже — для импорта). Пустой список — запись можно показывать и продолжать.
 */
export function validateTrialRecord(
  session: TrialSession,
  version: InstructionVersion,
  instructionExists: boolean,
): TrialRecordProblem[] {
  const problems: TrialRecordProblem[] = [...checkVersionRecord(version)]
  if (!instructionExists) problems.push({ code: 'instruction-missing' })
  if (version.instructionId !== session.instructionId || version.number !== session.versionNumber) {
    problems.push({ code: 'version-mismatch' })
  }
  if ((session.status === 'finished') !== (session.finishedAt !== null)) problems.push({ code: 'status' })
  problems.push(...checkTrialIntegrity(session, version))
  return problems
}

/** Понятное описание проблемы для экрана повреждённой записи. */
export function describeTrialProblem(problem: TrialRecordProblem): string {
  switch (problem.code) {
    case 'invalid-record':
      return 'Запись испытания не читается: в ней нет нужных полей или они неверного вида.'
    case 'version-missing':
      return 'Версии инструкции, по которой шло испытание, нет в браузере.'
    case 'version-tampered':
      return 'Текст версии изменён в обход приложения: он не совпадает с тем, что был опубликован.'
    case 'version-steps':
      return 'В версии инструкции повторяются действия.'
    case 'instruction-missing':
      return 'Инструкции, к которой относится испытание, нет в браузере.'
    case 'version-mismatch':
      return 'Испытание ссылается на версию другой инструкции.'
    case 'status':
      return 'Статус испытания не согласуется с его данными.'
    case 'wrong-version':
      return 'Испытание привязано к другой версии.'
    case 'foreign-step':
      return 'Есть отметка по действию, которого нет в этой версии.'
    case 'duplicate-step':
      return 'По одному действию записано несколько отметок.'
    case 'duplicate-observation':
      return 'Две отметки записаны под одним идентификатором.'
    case 'duplicate-reason':
      return 'В отметке повторяются причины затруднения.'
    case 'reasons-without-difficulty':
      return 'Причины затруднения указаны у действия без затруднения.'
    case 'current-step':
      return 'Текущее действие испытания не из этой версии.'
  }
}

export const observationFor = (session: Pick<TrialSession, 'observations'>, stepId: string) =>
  session.observations.find((o) => o.stepId === stepId)

type Patch = { outcome?: Outcome; reasons?: Reason[]; note?: string }

/**
 * Меняет наблюдение по шагу (или создаёт его). Причины остаются только у затруднений:
 * если исправить результат на «самостоятельно», выбранные причины снимаются.
 * Пустое наблюдение без результата не хранится.
 */
export function setObservation(
  session: TrialSession,
  stepId: string,
  patch: Patch,
  now: string,
  newId: () => string,
): TrialSession {
  const existing = observationFor(session, stepId)
  const outcome = patch.outcome ?? existing?.outcome
  if (!outcome) return session
  const reasons = isDifficulty(outcome) ? [...new Set(patch.reasons ?? existing?.reasons ?? [])] : []
  const note = (patch.note ?? existing?.note ?? '').slice(0, TRIAL_LIMITS.noteMax)
  const next: Observation = { id: existing?.id ?? newId(), stepId, outcome, reasons, note, updatedAt: now }
  if (
    existing &&
    existing.outcome === next.outcome &&
    existing.note === next.note &&
    existing.reasons.join() === next.reasons.join()
  ) {
    return session
  }
  const observations = existing
    ? session.observations.map((o) => (o.stepId === stepId ? next : o))
    : [...session.observations, next]
  return { ...session, observations }
}

export function toggleReason(session: TrialSession, stepId: string, reason: Reason, now: string, newId: () => string) {
  const existing = observationFor(session, stepId)
  if (!existing || !isDifficulty(existing.outcome)) return session
  const reasons = existing.reasons.includes(reason)
    ? existing.reasons.filter((r) => r !== reason)
    : REASONS.map((r) => r.id).filter((r) => r === reason || existing.reasons.includes(r))
  return setObservation(session, stepId, { reasons }, now, newId)
}

export type TrialSummary = {
  total: number
  marked: number
  unmarked: number
  counts: Record<Outcome, number>
  /** Шаги с затруднением — в порядке инструкции. */
  difficultSteps: string[]
}

/** Итог по шагам. Это отчёт о тексте инструкции, а не оценка участника. */
export function summarizeTrial(
  session: Pick<TrialSession, 'observations'>,
  version: Pick<InstructionVersion, 'steps'>,
): TrialSummary {
  const counts: Record<Outcome, number> = {
    independent: 0,
    prompted: 0,
    assisted: 0,
    not_completed: 0,
    not_tested: 0,
  }
  const difficultSteps: string[] = []
  let marked = 0
  for (const step of version.steps) {
    const observation = observationFor(session, step.stepId)
    if (!observation) continue
    marked += 1
    counts[observation.outcome] += 1
    if (isDifficulty(observation.outcome)) difficultSteps.push(step.stepId)
  }
  return { total: version.steps.length, marked, unmarked: version.steps.length - marked, counts, difficultSteps }
}

/** Сравнение содержимого: отметки, шаг и статус. Ревизия и время записи не учитываются. */
export function sameTrialContent(a: TrialSession, b: TrialSession): boolean {
  const view = (s: TrialSession) =>
    JSON.stringify([
      s.status,
      s.currentStepId,
      s.observations.map((o) => [o.stepId, o.outcome, o.reasons, o.note]),
    ])
  return view(a) === view(b)
}
