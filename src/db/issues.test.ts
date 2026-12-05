import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDraftStep } from '../domain/draft'
import { buildProblemCards, newObservationIds } from '../domain/issues'
import { setObservation, toggleReason, type Outcome, type TrialSession } from '../domain/trial'
import type { InstructionVersion } from '../domain/types'
import { YasnoDatabase } from './database'
import { createIssue, IssueConflictError, IssueReferenceError, updateIssue } from './issues'
import { createInstruction, deleteInstruction, loadLibrary, publishDraft, saveDraft } from './repository'
import { deleteTrial, finishTrial, saveTrial, startTrial } from './trials'

let db: YasnoDatabase
const now = () => new Date().toISOString()
const newId = () => crypto.randomUUID()

beforeEach(() => {
  db = new YasnoDatabase(`issues-${crypto.randomUUID()}`)
})
afterEach(async () => {
  await db.delete()
})

async function publish() {
  const { instruction, draft } = await createInstruction(db)
  const texts = ['Возьмите миску.', 'Очистите банан.', 'Нарежьте банан.', 'Добавьте йогурт.']
  const saved = await saveDraft(db, { ...draft, title: 'Десерт', steps: texts.map((t) => createDraftStep(t)) })
  return { instruction, version: await publishDraft(db, saved) }
}

/** Проводит и завершает испытание: `marks` — результат по индексу шага. */
async function runTrial(version: InstructionVersion, marks: Record<number, Outcome>, finish = true) {
  let session = await startTrial(db, version.id)
  for (const [index, outcome] of Object.entries(marks)) {
    const stepId = version.steps[Number(index)]!.stepId
    session = setObservation(session, stepId, { outcome }, now(), newId)
    if (outcome === 'prompted') session = toggleReason(session, stepId, 'quantity', now(), newId)
  }
  session = await saveTrial(db, session)
  return finish ? finishTrial(db, session) : session
}

async function cards() {
  const snapshot = await loadLibrary(db)
  return buildProblemCards(snapshot.versions, snapshot.sessions, snapshot.issues, snapshot.corruptSessionIds)
}

describe('карточки проблем', () => {
  it('два затруднения на одном шаге — одна карточка, исходные наблюдения сохранены', async () => {
    const { version } = await publish()
    const a = await runTrial(version, { 0: 'independent', 2: 'prompted' })
    const b = await runTrial(version, { 2: 'assisted', 3: 'not_tested' })
    await runTrial(version, { 2: 'independent' })
    const list = await cards()
    expect(list).toHaveLength(1)
    const card = list[0]!
    expect(card.stepId).toBe(version.steps[2]!.stepId)
    expect(card.sessionsWithDifficulty).toBe(2)
    expect(card.sessionsMarked).toBe(3)
    expect(card.outcomes).toMatchObject({ prompted: 1, assisted: 1, independent: 1, not_tested: 0 })
    expect(card.reasons).toEqual([{ reason: 'quantity', count: 1 }])
    expect(card.observations.map((o) => o.sessionId).sort()).toEqual([a.id, b.id].sort())
  })

  it('«не проверялось», пустые отметки, незавершённые и повреждённые испытания не дают карточек', async () => {
    const { version } = await publish()
    await runTrial(version, { 0: 'not_tested', 1: 'independent' })
    await runTrial(version, { 2: 'not_completed' }, false)
    const broken = await runTrial(version, { 3: 'assisted' })
    await db.sessions.put({ ...broken, currentStepId: crypto.randomUUID() })
    expect(await cards()).toEqual([])
    expect((await loadLibrary(db)).corruptSessionIds.has(broken.id)).toBe(true)
  })
})

describe('задачи редактору', () => {
  async function withProblem() {
    const { instruction, version } = await publish()
    const trial = await runTrial(version, { 2: 'prompted' })
    const card = (await cards())[0]!
    return { instruction, version, trial, card }
  }

  it('создаётся с исходными наблюдениями, статус меняется только явно', async () => {
    const { version, card } = await withProblem()
    const issue = await createIssue(db, {
      instructionVersionId: version.id,
      stepId: card.stepId,
      task: '  Указать размер кусочков. ',
      sourceObservationIds: card.observations.map((o) => o.observationId),
    })
    expect(issue).toMatchObject({ status: 'new', task: 'Указать размер кусочков.', versionNumber: 1 })
    const updated = await updateIssue(db, issue, { status: 'in_progress' })
    expect(updated).toMatchObject({ status: 'in_progress', revision: 2 })
    // Правка из устаревшего состояния не затирает изменения.
    await expect(updateIssue(db, issue, { status: 'fixed' })).rejects.toBeInstanceOf(IssueConflictError)
    expect((await cards())[0]!.issue?.status).toBe('in_progress')
  })

  it('вторую задачу на тот же шаг создать нельзя', async () => {
    const { version, card } = await withProblem()
    const input = { instructionVersionId: version.id, stepId: card.stepId, task: 'А', sourceObservationIds: [] }
    await createIssue(db, input)
    await expect(createIssue(db, input)).rejects.toBeInstanceOf(IssueConflictError)
  })

  it('не принимает ссылки на чужие или несуществующие наблюдения', async () => {
    const { version, card } = await withProblem()
    await expect(
      createIssue(db, { instructionVersionId: version.id, stepId: card.stepId, task: '', sourceObservationIds: [crypto.randomUUID()] }),
    ).rejects.toBeInstanceOf(IssueReferenceError)
    // Наблюдение существует, но относится к другому шагу.
    await expect(
      createIssue(db, { instructionVersionId: version.id, stepId: version.steps[0]!.stepId, task: '', sourceObservationIds: card.observations.map((o) => o.observationId) }),
    ).rejects.toBeInstanceOf(IssueReferenceError)
  })

  it('новые наблюдения после создания задачи видны отдельно и добавляются явно', async () => {
    const { version, card } = await withProblem()
    const issue = await createIssue(db, {
      instructionVersionId: version.id,
      stepId: card.stepId,
      task: '',
      sourceObservationIds: card.observations.map((o) => o.observationId),
    })
    await runTrial(version, { 2: 'assisted' })
    const fresh = (await cards())[0]!
    const added = newObservationIds(fresh)
    expect(added).toHaveLength(1)
    const merged = await updateIssue(db, issue, { sourceObservationIds: [...issue.sourceObservationIds, ...added] })
    expect(merged.sourceObservationIds).toHaveLength(2)
  })

  it('удаление испытания убирает его наблюдения из задачи, но не саму задачу', async () => {
    const { version, trial, card } = await withProblem()
    await createIssue(db, {
      instructionVersionId: version.id,
      stepId: card.stepId,
      task: 'Уточнить',
      sourceObservationIds: card.observations.map((o) => o.observationId),
    })
    await deleteTrial(db, trial.id)
    const [issue] = (await loadLibrary(db)).issues
    expect(issue?.sourceObservationIds).toEqual([])
    expect(issue?.task).toBe('Уточнить')
    // Карточка остаётся ради задачи; наблюдений в ней больше нет.
    const left = await cards()
    expect(left).toHaveLength(1)
    expect(left[0]!.observations).toEqual([])
  })

  it('удаление инструкции удаляет её задачи', async () => {
    const { instruction, version, card } = await withProblem()
    await createIssue(db, { instructionVersionId: version.id, stepId: card.stepId, task: '', sourceObservationIds: [] })
    await deleteInstruction(db, instruction.id)
    expect(await db.issues.count()).toBe(0)
  })

  it('задача не меняет ни версию, ни наблюдения', async () => {
    const { version, trial, card } = await withProblem()
    const before = { version: await db.versions.get(version.id), trial: await db.sessions.get(trial.id) }
    const issue = await createIssue(db, { instructionVersionId: version.id, stepId: card.stepId, task: 'x', sourceObservationIds: [] })
    await updateIssue(db, issue, { status: 'fixed' })
    expect(await db.versions.get(version.id)).toEqual(before.version)
    expect((await db.sessions.get(trial.id)) as TrialSession).toEqual(before.trial)
  })
})

describe('схема 3', () => {
  it('обновление базы второй схемы сохраняет записи и добавляет пустую таблицу задач', async () => {
    const { default: Dexie } = await import('dexie')
    const name = `upgrade-${crypto.randomUUID()}`
    const old = new Dexie(name)
    old.version(1).stores({ instructions: 'id, origin, updatedAt', versions: 'id, instructionId, &[instructionId+number]', drafts: 'instructionId' })
    old.version(2).stores({ sessions: 'id, instructionId, instructionVersionId, status, updatedAt' })
    const record = { id: crypto.randomUUID(), title: 'Старое', description: '', origin: 'user', createdAt: now(), updatedAt: now() }
    await old.table('instructions').add(record)
    old.close()

    const upgraded = new YasnoDatabase(name)
    expect(await upgraded.instructions.toArray()).toEqual([record])
    expect(await upgraded.issues.count()).toBe(0)
    // Текущая схема — 5 (изображения); миграции 3 → 4 → 5 проверяются в media.test.ts.
    expect(upgraded.verno).toBe(5)
    await upgraded.delete()
  })
})
