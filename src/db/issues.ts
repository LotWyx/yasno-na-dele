import { createId, nowIso } from '../domain/ids'
import { ISSUE_LIMITS, issueSchema, type Issue, type IssueStatus } from '../domain/issues'
import { isDifficulty } from '../domain/trial'
import { normalizeText } from '../domain/draft'
import type { YasnoDatabase } from './database'
import { inspectWithin, TrialVersionError } from './trials'

/**
 * Хранилище задач редактору. Задача ссылается на шаг опубликованной версии и на исходные
 * наблюдения; ни версии, ни наблюдения она не меняет. Записи сверяют ревизию, как черновик и испытание.
 */

export class IssueConflictError extends Error {
  readonly stored: Issue | null
  constructor(stored: Issue | null) {
    super(stored ? 'Задачу изменили в другой вкладке.' : 'Задачу удалили в другой вкладке.')
    this.name = 'IssueConflictError'
    this.stored = stored
  }
}

/** Ссылки задачи не сходятся с данными: такой записи быть не должно. */
export class IssueReferenceError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'IssueReferenceError'
  }
}

/**
 * Проверяет, что наблюдения существуют в целых завершённых испытаниях этой версии, относятся
 * к этому шагу и отмечают затруднение. Вызывается внутри транзакции.
 */
async function checkSources(db: YasnoDatabase, versionId: string, stepId: string, ids: string[]) {
  if (new Set(ids).size !== ids.length) throw new IssueReferenceError('Наблюдения в задаче повторяются.')
  if (ids.length === 0) return
  const wanted = new Set(ids)
  const sessions = await db.sessions.where('instructionVersionId').equals(versionId).toArray()
  for (const raw of sessions) {
    const found = await inspectWithin(db, raw.id)
    if (found.kind !== 'ok' || found.session.status !== 'finished') continue
    for (const o of found.session.observations) {
      if (wanted.has(o.id) && o.stepId === stepId && isDifficulty(o.outcome)) wanted.delete(o.id)
    }
  }
  if (wanted.size > 0) throw new IssueReferenceError('Задача ссылается на наблюдения, которых нет в завершённых испытаниях этого действия.')
}

const cleanTask = (task: string) => normalizeText(task).slice(0, ISSUE_LIMITS.taskMax)

/** Создаёт задачу по шагу версии. Вторую задачу на тот же шаг создать нельзя. */
export async function createIssue(
  db: YasnoDatabase,
  input: { instructionVersionId: string; stepId: string; task: string; sourceObservationIds: string[] },
): Promise<Issue> {
  return db.transaction('rw', [db.instructions, db.versions, db.sessions, db.issues], async () => {
    const version = await db.versions.get(input.instructionVersionId)
    if (!version) throw new TrialVersionError('missing')
    if (!version.steps.some((s) => s.stepId === input.stepId)) throw new IssueReferenceError('Такого действия нет в версии.')
    const instruction = await db.instructions.get(version.instructionId)
    if (!instruction) throw new TrialVersionError('missing')
    const existing = await db.issues.where('[instructionVersionId+stepId]').equals([version.id, input.stepId]).first()
    if (existing) throw new IssueConflictError(issueSchema.parse(existing))
    await checkSources(db, version.id, input.stepId, input.sourceObservationIds)
    const now = nowIso()
    const issue = issueSchema.parse({
      id: createId(),
      instructionId: version.instructionId,
      instructionVersionId: version.id,
      versionNumber: version.number,
      stepId: input.stepId,
      origin: instruction.origin,
      status: 'new',
      task: cleanTask(input.task),
      sourceObservationIds: input.sourceObservationIds,
      createdAt: now,
      updatedAt: now,
      revision: 1,
    } satisfies Issue)
    await db.issues.add(issue)
    return issue
  })
}

/**
 * Меняет текст, статус или список наблюдений задачи. `issue.revision` — ревизия, от которой
 * сделано изменение; если в базе другая, запись отклоняется. Статус меняется только явно.
 */
export async function updateIssue(
  db: YasnoDatabase,
  issue: Pick<Issue, 'id' | 'revision'>,
  change: { task?: string; status?: IssueStatus; sourceObservationIds?: string[] },
): Promise<Issue> {
  return db.transaction('rw', [db.instructions, db.versions, db.sessions, db.issues], async () => {
    const raw = await db.issues.get(issue.id)
    if (!raw) throw new IssueConflictError(null)
    const stored = issueSchema.parse(raw)
    if (stored.revision !== issue.revision) throw new IssueConflictError(stored)
    if (change.sourceObservationIds) {
      await checkSources(db, stored.instructionVersionId, stored.stepId, change.sourceObservationIds)
    }
    const next = issueSchema.parse({
      ...stored,
      task: change.task === undefined ? stored.task : cleanTask(change.task),
      status: change.status ?? stored.status,
      sourceObservationIds: change.sourceObservationIds ?? stored.sourceObservationIds,
      updatedAt: nowIso(),
      revision: stored.revision + 1,
    })
    await db.issues.put(next)
    return next
  })
}
