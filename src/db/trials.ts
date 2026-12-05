import { createId, nowIso } from '../domain/ids'
import {
  checkTrialIntegrity,
  checkVersionRecord,
  trialSessionSchema,
  validateTrialRecord,
  type TrialIntegrityProblem,
  type TrialRecordProblem,
  type TrialSession,
} from '../domain/trial'
import { instructionVersionSchema, type InstructionVersion } from '../domain/types'
import type { YasnoDatabase } from './database'
import { assertImagesPresent, checkStepImages, MediaUnavailableError } from './media'
import { NotFoundError } from './repository'

/**
 * Хранилище испытаний. Отдельный модуль: испытания ссылаются на опубликованные версии,
 * но не меняют ни версии, ни черновики.
 *
 * Гарантии те же, что у черновика:
 * - каждая запись сверяет ревизию с базой — изменения другой вкладки не затираются молча;
 * - каждая запись проверяет связность: наблюдения только по шагам своей версии;
 * - завершённое испытание больше не меняется;
 * - открытие, продолжение, запись и сверка с другой вкладкой проходят одну проверку целостности
 *   (`inspectTrial` → `validateTrialRecord`). Повреждённая запись не показывается как рабочая,
 *   не перезаписывается и не удаляется автоматически.
 */

export type TrialConflictReason = 'changed' | 'gone' | 'finished'

/** Испытание изменили, завершили или удалили в другой вкладке. */
export class TrialConflictError extends Error {
  readonly reason: TrialConflictReason
  readonly stored: TrialSession | null
  constructor(reason: TrialConflictReason, stored: TrialSession | null) {
    super(
      reason === 'gone'
        ? 'Испытание удалили в другой вкладке.'
        : reason === 'finished'
          ? 'Испытание уже завершено — его отметки больше не меняются.'
          : 'Отметки этого испытания изменили в другой вкладке.',
    )
    this.name = 'TrialConflictError'
    this.reason = reason
    this.stored = stored
  }
}

/** Версия для испытания отсутствует или её запись повреждена. */
export class TrialVersionError extends Error {
  readonly reason: 'missing' | 'tampered'
  constructor(reason: 'missing' | 'tampered') {
    super(
      reason === 'missing'
        ? 'Опубликованная версия не найдена. Испытание можно начать только по опубликованной версии.'
        : 'Запись версии изменена в обход приложения. Испытание по ней не проводится.',
    )
    this.name = 'TrialVersionError'
    this.reason = reason
  }
}

/** Наблюдения не согласуются с версией — такую запись сохранять нельзя. */
export class TrialIntegrityError extends Error {
  readonly problems: TrialIntegrityProblem[]
  constructor(problems: TrialIntegrityProblem[]) {
    super('Отметки испытания не соответствуют действиям версии.')
    this.name = 'TrialIntegrityError'
    this.problems = problems
  }
}

/** Запись испытания повреждена: её нельзя показывать как рабочую и продолжать. */
export class TrialCorruptError extends Error {
  readonly problems: TrialRecordProblem[]
  constructor(problems: TrialRecordProblem[]) {
    super('Запись испытания в браузере повреждена.')
    this.name = 'TrialCorruptError'
    this.problems = problems
  }
}

async function readVersion(db: YasnoDatabase, versionId: string): Promise<InstructionVersion> {
  const parsed = instructionVersionSchema.safeParse(await db.versions.get(versionId))
  if (!parsed.success) throw new TrialVersionError('missing')
  if (checkVersionRecord(parsed.data).length > 0) throw new TrialVersionError('tampered')
  return parsed.data
}

export type TrialInspection =
  | { kind: 'ok'; session: TrialSession; version: InstructionVersion }
  | { kind: 'missing' }
  | { kind: 'corrupt'; problems: TrialRecordProblem[] }

/** Читает и проверяет испытание вместе с версией и инструкцией. Вызывается внутри транзакции. */
export async function inspectWithin(db: YasnoDatabase, sessionId: string): Promise<TrialInspection> {
  const raw = await db.sessions.get(sessionId)
  if (!raw) return { kind: 'missing' }
  const parsed = trialSessionSchema.safeParse(raw)
  if (!parsed.success) return { kind: 'corrupt', problems: [{ code: 'invalid-record' }] }
  const session = parsed.data
  const version = instructionVersionSchema.safeParse(await db.versions.get(session.instructionVersionId))
  if (!version.success) return { kind: 'corrupt', problems: [{ code: 'version-missing' }] }
  const instruction = await db.instructions.get(session.instructionId)
  const problems = validateTrialRecord(session, version.data, instruction !== undefined)
  return problems.length > 0 ? { kind: 'corrupt', problems } : { kind: 'ok', session, version: version.data }
}

/** Актуальное состояние испытания в базе — с полной проверкой целостности. */
export async function inspectTrial(db: YasnoDatabase, sessionId: string): Promise<TrialInspection> {
  return db.transaction('r', [db.instructions, db.versions, db.sessions], () => inspectWithin(db, sessionId))
}

/** Начинает испытание опубликованной версии. Черновики испытать нельзя — у них нет версии. */
export async function startTrial(db: YasnoDatabase, versionId: string): Promise<TrialSession> {
  // Испытание проверяет инструкцию целиком, вместе с изображениями: без них версия не готова.
  // Полная проверка (SHA-256) — до транзакции, в транзакции — повторная сверка записей.
  const before = instructionVersionSchema.safeParse(await db.versions.get(versionId))
  if (before.success) {
    const problems = await checkStepImages(db, before.data.steps)
    if (problems.length > 0) throw new MediaUnavailableError(problems)
  }
  return db.transaction('rw', [db.instructions, db.versions, db.sessions, db.media], async () => {
    // Тот же контракт, что при открытии: версия цела, шаги не повторяются, инструкция существует.
    const version = await readVersion(db, versionId)
    await assertImagesPresent(db, version.steps)
    const instruction = await db.instructions.get(version.instructionId)
    if (!instruction) throw new TrialVersionError('missing')
    const now = nowIso()
    const session = trialSessionSchema.parse({
      id: createId(),
      instructionId: version.instructionId,
      instructionVersionId: version.id,
      versionNumber: version.number,
      origin: instruction.origin,
      status: 'in_progress',
      currentStepId: version.steps[0]?.stepId ?? null,
      observations: [],
      startedAt: now,
      finishedAt: null,
      updatedAt: now,
      revision: 1,
    } satisfies TrialSession)
    await db.sessions.add(session)
    return session
  })
}

/** Испытание и его версия — только если запись прошла проверку целостности. */
export async function openTrial(
  db: YasnoDatabase,
  sessionId: string,
): Promise<{ session: TrialSession; version: InstructionVersion; title: string }> {
  const found = await inspectTrial(db, sessionId)
  if (found.kind === 'missing') throw new NotFoundError('Запись испытания')
  if (found.kind === 'corrupt') throw new TrialCorruptError(found.problems)
  return { session: found.session, version: found.version, title: found.version.title }
}

/**
 * Записывает отметки. `session.revision` — ревизия, от которой сделаны изменения:
 * если в базе другая, запись отклоняется с TrialConflictError.
 */
export async function saveTrial(db: YasnoDatabase, session: TrialSession): Promise<TrialSession> {
  return write(db, session, (next) => next)
}

/** Завершает испытание. Неотмеченные шаги остаются неотмеченными — их видно в отчёте. */
export async function finishTrial(db: YasnoDatabase, session: TrialSession): Promise<TrialSession> {
  return write(db, session, (next, now) => ({ ...next, status: 'finished', finishedAt: now }))
}

async function write(
  db: YasnoDatabase,
  session: TrialSession,
  change: (next: TrialSession, now: string) => TrialSession,
): Promise<TrialSession> {
  return db.transaction('rw', [db.instructions, db.versions, db.sessions], async () => {
    const found = await inspectWithin(db, session.id)
    if (found.kind === 'missing') throw new TrialConflictError('gone', null)
    // Повреждённую запись не перезаписываем: новые отметки поверх неё исказили бы наблюдения.
    if (found.kind === 'corrupt') throw new TrialCorruptError(found.problems)
    const { session: stored, version } = found
    if (stored.status === 'finished') throw new TrialConflictError('finished', stored)
    if (stored.revision !== session.revision) throw new TrialConflictError('changed', stored)
    // Привязку к версии нельзя подменить: она берётся из базы, а не из присланной записи.
    if (
      session.instructionVersionId !== stored.instructionVersionId ||
      session.instructionId !== stored.instructionId
    ) {
      throw new TrialIntegrityError([{ code: 'wrong-version' }])
    }
    const now = nowIso()
    const next = trialSessionSchema.parse(
      change(
        {
          ...session,
          versionNumber: stored.versionNumber,
          origin: stored.origin,
          startedAt: stored.startedAt,
          status: 'in_progress',
          finishedAt: null,
          updatedAt: now,
          revision: stored.revision + 1,
        },
        now,
      ),
    )
    const problems = checkTrialIntegrity(next, version)
    if (problems.length > 0) throw new TrialIntegrityError(problems)
    await db.sessions.put(next)
    return next
  })
}

/**
 * Удаляет испытание вместе с его отметками. Версия инструкции не меняется.
 * Наблюдения испытания убираются из задач редактору той же транзакцией: задача остаётся,
 * но не ссылается на то, чего больше нет.
 */
export async function deleteTrial(db: YasnoDatabase, sessionId: string): Promise<void> {
  await db.transaction('rw', [db.sessions, db.issues], async () => {
    const raw = await db.sessions.get(sessionId)
    await db.sessions.delete(sessionId)
    if (!raw) return
    const removed = new Set((raw.observations ?? []).map((o) => o.id))
    const issues = await db.issues.where('instructionId').equals(raw.instructionId).toArray()
    for (const issue of issues) {
      if (issue.instructionVersionId !== raw.instructionVersionId) continue
      const kept = issue.sourceObservationIds.filter((id) => !removed.has(id))
      if (kept.length === issue.sourceObservationIds.length) continue
      await db.issues.put({ ...issue, sourceObservationIds: kept, updatedAt: nowIso(), revision: issue.revision + 1 })
    }
  })
}
