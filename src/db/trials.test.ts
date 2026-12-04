import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDraftStep, draftFromVersion } from '../domain/draft'
import { checkTrialIntegrity, setObservation, summarizeTrial, toggleReason, type TrialSession } from '../domain/trial'
import { loadDemo, removeDemo } from '../features/demo/demo'
import { YasnoDatabase } from './database'
import { createInstruction, deleteInstruction, loadLibrary, publishDraft, saveDraft } from './repository'
import {
  deleteTrial,
  finishTrial,
  inspectTrial,
  openTrial,
  saveTrial,
  startTrial,
  TrialConflictError,
  TrialCorruptError,
  TrialIntegrityError,
  TrialVersionError,
} from './trials'

let db: YasnoDatabase
const now = () => new Date().toISOString()
const newId = () => crypto.randomUUID()

beforeEach(() => {
  db = new YasnoDatabase(`trials-${crypto.randomUUID()}`)
})
afterEach(async () => {
  await db.delete()
})

async function publish(texts = ['Возьмите миску.', 'Очистите банан.', 'Нарежьте банан.', 'Добавьте йогурт.', 'Перемешайте.']) {
  const { instruction, draft } = await createInstruction(db)
  const saved = await saveDraft(db, { ...draft, title: 'Десерт', steps: texts.map((t) => createDraftStep(t)) })
  const version = await publishDraft(db, saved)
  return { instruction, version }
}

describe('начало испытания', () => {
  it('создаёт отдельную сессию, привязанную к опубликованной версии', async () => {
    const { instruction, version } = await publish()
    const session = await startTrial(db, version.id)
    expect(session).toMatchObject({
      instructionId: instruction.id,
      instructionVersionId: version.id,
      versionNumber: 1,
      status: 'in_progress',
      currentStepId: version.steps[0]?.stepId,
      observations: [],
      origin: 'user',
    })
    // Испытание не меняет ни версию, ни черновик.
    const snapshot = await loadLibrary(db)
    expect(snapshot.sessions).toHaveLength(1)
    expect(snapshot.versions).toHaveLength(1)
  })

  it('не начинается без опубликованной версии', async () => {
    await expect(startTrial(db, crypto.randomUUID())).rejects.toBeInstanceOf(TrialVersionError)
    expect(await db.sessions.count()).toBe(0)
  })

  it('не начинается по повреждённой версии', async () => {
    const { version } = await publish()
    // Подмена текста в обход приложения (хук запрета изменений обходим удалением и вставкой).
    const raw = { ...version, steps: version.steps.map((s, i) => (i === 0 ? { ...s, text: 'Подменено.' } : s)) }
    await db.versions.delete(version.id)
    await db.versions.add(raw)
    await expect(startTrial(db, version.id)).rejects.toMatchObject({ reason: 'tampered' })
  })
})

describe('отметки', () => {
  it('сохраняет наблюдения и продолжает после «перезагрузки»', async () => {
    const { version } = await publish()
    let session = await startTrial(db, version.id)
    const [s1, s2] = version.steps
    session = setObservation(session, s1!.stepId, { outcome: 'independent' }, now(), newId)
    session = setObservation(session, s2!.stepId, { outcome: 'prompted' }, now(), newId)
    session = toggleReason(session, s2!.stepId, 'quantity', now(), newId)
    session = setObservation(session, s2!.stepId, { note: 'Спросил, сколько ложек.' }, now(), newId)
    session = await saveTrial(db, { ...session, currentStepId: s2!.stepId })

    const reopened = new YasnoDatabase(db.name)
    const { session: loaded } = await openTrial(reopened, session.id)
    reopened.close()
    expect(loaded.currentStepId).toBe(s2!.stepId)
    expect(loaded.observations).toHaveLength(2)
    expect(loaded.observations[1]).toMatchObject({ outcome: 'prompted', reasons: ['quantity'], note: 'Спросил, сколько ложек.' })
  })

  it('исправление ответа заменяет наблюдение, а не добавляет второе', async () => {
    const { version } = await publish()
    let session = await startTrial(db, version.id)
    const stepId = version.steps[0]!.stepId
    session = setObservation(session, stepId, { outcome: 'assisted' }, now(), newId)
    session = toggleReason(session, stepId, 'object', now(), newId)
    session = await saveTrial(db, session)
    const firstId = session.observations[0]!.id
    session = setObservation(session, stepId, { outcome: 'independent' }, now(), newId)
    session = await saveTrial(db, session)
    expect(session.observations).toHaveLength(1)
    // Причины снимаются, когда затруднения больше нет; идентификатор наблюдения сохраняется.
    expect(session.observations[0]).toMatchObject({ id: firstId, outcome: 'independent', reasons: [] })
  })

  it('отклоняет наблюдение по шагу другой версии', async () => {
    const { version } = await publish()
    const other = await publish(['Чужой шаг один.', 'Чужой шаг два.'])
    const session = await startTrial(db, version.id)
    const foreign = setObservation(session, other.version.steps[0]!.stepId, { outcome: 'independent' }, now(), newId)
    await expect(saveTrial(db, foreign)).rejects.toBeInstanceOf(TrialIntegrityError)
    const { session: stored } = await openTrial(db, session.id)
    expect(stored.observations).toHaveLength(0)
  })

  it('не даёт перепривязать испытание к другой версии', async () => {
    const { version } = await publish()
    const other = await publish(['Чужой шаг один.', 'Чужой шаг два.'])
    const session = await startTrial(db, version.id)
    await expect(
      saveTrial(db, { ...session, instructionVersionId: other.version.id, currentStepId: other.version.steps[0]!.stepId }),
    ).rejects.toBeInstanceOf(TrialIntegrityError)
  })

  it('изменение из другой вкладки не затирается молча', async () => {
    const { version } = await publish()
    const session = await startTrial(db, version.id)
    const stepId = version.steps[0]!.stepId
    // Вкладка А сохранила отметку.
    await saveTrial(db, setObservation(session, stepId, { outcome: 'independent' }, now(), newId))
    // Вкладка Б всё ещё работает от исходной ревизии.
    const fromB = setObservation(session, stepId, { outcome: 'not_completed' }, now(), newId)
    const error = await saveTrial(db, fromB).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(TrialConflictError)
    expect((error as TrialConflictError).reason).toBe('changed')
    expect((error as TrialConflictError).stored?.observations[0]?.outcome).toBe('independent')
  })

  it('завершённое испытание больше не меняется', async () => {
    const { version } = await publish()
    let session = await startTrial(db, version.id)
    session = setObservation(session, version.steps[0]!.stepId, { outcome: 'independent' }, now(), newId)
    const finished = await finishTrial(db, session)
    expect(finished.status).toBe('finished')
    expect(finished.finishedAt).not.toBeNull()
    const late = setObservation(finished, version.steps[1]!.stepId, { outcome: 'assisted' }, now(), newId)
    await expect(saveTrial(db, late)).rejects.toMatchObject({ reason: 'finished' })
  })

  it('удалённое испытание нельзя сохранить', async () => {
    const { version } = await publish()
    const session = await startTrial(db, version.id)
    await deleteTrial(db, session.id)
    await expect(saveTrial(db, session)).rejects.toMatchObject({ reason: 'gone' })
  })
})

describe('связность и итоги', () => {
  it('находит чужие шаги, повторы и причины без затруднения', () => {
    const steps = [crypto.randomUUID(), crypto.randomUUID()].map((stepId, order) => ({ stepId, order, text: 'Шаг.' }))
    const version = { id: crypto.randomUUID(), steps }
    const base = { instructionVersionId: version.id, currentStepId: steps[0]!.stepId }
    const obs = (stepId: string, extra: Partial<TrialSession['observations'][number]> = {}) => ({
      id: newId(),
      stepId,
      outcome: 'independent' as const,
      reasons: [],
      note: '',
      updatedAt: now(),
      ...extra,
    })
    expect(checkTrialIntegrity({ ...base, observations: [obs(steps[0]!.stepId)] }, version)).toEqual([])
    const foreign = crypto.randomUUID()
    expect(
      checkTrialIntegrity(
        {
          ...base,
          observations: [
            obs(foreign),
            obs(steps[1]!.stepId),
            obs(steps[1]!.stepId),
            obs(steps[0]!.stepId, { outcome: 'independent', reasons: ['wording'] }),
          ],
        },
        version,
      ).map((p) => p.code),
    ).toEqual(['foreign-step', 'duplicate-step', 'reasons-without-difficulty'])
  })

  it('итог считает отмеченные и пропущенные шаги', async () => {
    const { version } = await publish()
    let session = await startTrial(db, version.id)
    const [a, b, c] = version.steps
    session = setObservation(session, a!.stepId, { outcome: 'independent' }, now(), newId)
    session = setObservation(session, b!.stepId, { outcome: 'assisted' }, now(), newId)
    session = setObservation(session, c!.stepId, { outcome: 'not_tested' }, now(), newId)
    const summary = summarizeTrial(session, version)
    expect(summary).toMatchObject({ total: 5, marked: 3, unmarked: 2, difficultSteps: [b!.stepId] })
    expect(summary.counts).toMatchObject({ independent: 1, assisted: 1, not_tested: 1, prompted: 0 })
  })

  it('удаление инструкции удаляет её испытания; удаление примера не трогает пользовательские', async () => {
    const mine = await publish()
    const own = await startTrial(db, mine.version.id)
    const demoId = await loadDemo(db)
    const demoVersion = (await db.versions.where('instructionId').equals(demoId).toArray())[0]!
    const demoTrial = await startTrial(db, demoVersion.id)
    expect(demoTrial.origin).toBe('demo')

    await removeDemo(db)
    expect((await db.sessions.toArray()).map((s) => s.id)).toEqual([own.id])
    await deleteInstruction(db, mine.instruction.id)
    expect(await db.sessions.count()).toBe(0)
  })

  it('черновик следующей версии не влияет на идущее испытание', async () => {
    const { instruction, version } = await publish()
    const session = await startTrial(db, version.id)
    const draft = draftFromVersion(version, now())
    await db.drafts.put({ ...draft, instructionId: instruction.id, title: 'Новое название', revision: 5 })
    const { version: loaded } = await openTrial(db, session.id)
    expect(loaded.title).toBe('Десерт')
  })
})

describe('целостность при открытии и продолжении (S2-04)', () => {
  /** Испытание с одной отметкой; возвращает запись и версию. */
  async function started() {
    const { instruction, version } = await publish()
    let session = await startTrial(db, version.id)
    session = await saveTrial(db, setObservation(session, version.steps[0]!.stepId, { outcome: 'independent' }, now(), newId))
    return { instruction, version, session }
  }

  /** Повреждение в обход приложения (как при ручной правке IndexedDB). */
  async function corrupt(session: TrialSession) {
    await db.sessions.put(session)
  }

  async function expectCorrupt(sessionId: string, code: string) {
    const error = await openTrial(db, sessionId).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(TrialCorruptError)
    expect((error as TrialCorruptError).problems.map((p) => p.code)).toContain(code)
  }

  it('целая запись открывается', async () => {
    const { session } = await started()
    expect((await inspectTrial(db, session.id)).kind).toBe('ok')
    expect((await inspectTrial(db, crypto.randomUUID())).kind).toBe('missing')
  })

  it('подменённый текст версии при прежней контрольной сумме', async () => {
    const { version, session } = await started()
    await db.versions.delete(version.id)
    await db.versions.add({ ...version, steps: version.steps.map((s, i) => (i === 0 ? { ...s, text: 'Подменено.' } : s)) })
    await expectCorrupt(session.id, 'version-tampered')
  })

  it('версии нет', async () => {
    const { version, session } = await started()
    await db.versions.delete(version.id)
    await expectCorrupt(session.id, 'version-missing')
  })

  it('инструкции нет', async () => {
    const { instruction, session } = await started()
    await db.instructions.delete(instruction.id)
    await expectCorrupt(session.id, 'instruction-missing')
  })

  it('версия другой инструкции', async () => {
    const { session } = await started()
    const other = await publish(['Чужой шаг один.', 'Чужой шаг два.'])
    await corrupt({ ...session, instructionId: other.instruction.id })
    await expectCorrupt(session.id, 'version-mismatch')
  })

  it('наблюдение по чужому шагу, повтор шага и повтор идентификатора', async () => {
    const { version, session } = await started()
    const first = session.observations[0]!
    await corrupt({
      ...session,
      observations: [
        first,
        { ...first, id: newId(), stepId: crypto.randomUUID() },
        { ...first, stepId: version.steps[1]!.stepId },
        { ...first, id: newId() },
      ],
    })
    const error = (await openTrial(db, session.id).catch((e: unknown) => e)) as TrialCorruptError
    expect(error.problems.map((p) => p.code)).toEqual(
      expect.arrayContaining(['foreign-step', 'duplicate-observation', 'duplicate-step']),
    )
  })

  it('недопустимый текущий шаг', async () => {
    const { session } = await started()
    await corrupt({ ...session, currentStepId: crypto.randomUUID() })
    await expectCorrupt(session.id, 'current-step')
  })

  it('статус не согласуется с данными', async () => {
    const { session } = await started()
    await corrupt({ ...session, status: 'finished', finishedAt: null })
    await expectCorrupt(session.id, 'status')
    await corrupt({ ...session, status: 'in_progress', finishedAt: now() })
    await expectCorrupt(session.id, 'status')
  })

  it('запись не по схеме', async () => {
    const { session } = await started()
    await db.sessions.put({ ...session, revision: -5 })
    await expectCorrupt(session.id, 'invalid-record')
  })

  it('новые отметки поверх повреждённой записи не пишутся; запись не удаляется', async () => {
    const { version, session } = await started()
    const broken = { ...session, currentStepId: crypto.randomUUID() }
    await corrupt(broken)
    const next = setObservation(session, version.steps[1]!.stepId, { outcome: 'assisted' }, now(), newId)
    await expect(saveTrial(db, next)).rejects.toBeInstanceOf(TrialCorruptError)
    await expect(finishTrial(db, next)).rejects.toBeInstanceOf(TrialCorruptError)
    expect(await db.sessions.get(session.id)).toEqual(broken)
  })

  it('испытание не начинается по версии с повторяющимися шагами', async () => {
    const { version } = await publish()
    const steps = [version.steps[0]!, { ...version.steps[0]!, order: 1 }]
    const { computeVersionChecksum } = await import('../domain/checksum')
    const { checksum: _omit, ...content } = { ...version, steps }
    await db.versions.delete(version.id)
    await db.versions.add({ ...content, checksum: computeVersionChecksum(content) })
    await expect(startTrial(db, version.id)).rejects.toMatchObject({ reason: 'tampered' })
  })
})
