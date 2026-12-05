import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDraftStep } from '../domain/draft'
import { PublishValidationError, validateDraftForPublish } from '../domain/publish'
import { packBundle, parseBundle, TransferFileError, TRANSFER_MAX_BYTES, type TransferBundle } from '../domain/transfer'
import { YasnoDatabase } from './database'
import { createInstruction, loadLibrary, openDraft, publishDraft, saveDraft } from './repository'
import { createIssue } from './issues'
import { commitImport, exportFiles, exportInstruction, ImportConflictError, planHasChanges, planImport } from './transfer'
import { finishTrial, saveTrial, startTrial } from './trials'
import { setObservation } from '../domain/trial'

/** Регрессии по замечаниям аудита третьего этапа (reports/stage-3-review.md). */

let db: YasnoDatabase
beforeEach(() => {
  db = new YasnoDatabase(`s3fix-${crypto.randomUUID()}`)
})
afterEach(async () => {
  await db.delete()
})

async function publish(texts = ['Положите лист.', 'Сложите лист.', 'Нарисуйте круг.']) {
  const { instruction, draft } = await createInstruction(db)
  const saved = await saveDraft(db, { ...draft, title: 'Открытка', steps: texts.map((t) => createDraftStep(t)) })
  return { instructionId: instruction.id, version: await publishDraft(db, saved) }
}

describe('S3-02: повторяющиеся stepId в черновике', () => {
  it('импорт отклоняет черновик с повторяющимися шагами', async () => {
    const { instructionId, version } = await publish()
    const bundle = (await exportInstruction(db, instructionId, 'instruction', false)).bundle
    const stepId = crypto.randomUUID()
    const broken: TransferBundle = {
      ...bundle,
      kind: 'results',
      draft: {
        instructionId,
        title: 'Открытка',
        description: '',
        steps: [...version.steps.map((s) => ({ stepId: s.stepId, text: s.text })), { stepId, text: 'А' }, { stepId, text: 'Б' }],
        baseVersionId: version.id,
        revision: 1,
        updatedAt: new Date().toISOString(),
      },
    }
    expect(() => parseBundle(JSON.stringify(broken))).toThrowError(TransferFileError)
    expect(() => parseBundle(JSON.stringify(broken))).toThrowError(/черновике из файла повторяются действия/)
  })

  it('публикация черновика с повторяющимися шагами отклоняется, черновик и версии целы', async () => {
    const { instructionId, version } = await publish()
    const draft = await openDraft(db, instructionId)
    const stepId = crypto.randomUUID()
    // Запись в обход редактора — как после импорта старым кодом или ручной правки базы.
    await db.drafts.put({ ...draft, steps: [...draft.steps, { stepId, text: 'Новый А' }, { stepId, text: 'Новый Б' }] })
    const stored = (await db.drafts.get(instructionId))!

    expect(validateDraftForPublish(stored, version).map((p) => p.code)).toContain('duplicate-step-id')
    await expect(publishDraft(db, stored)).rejects.toBeInstanceOf(PublishValidationError)

    const snapshot = await loadLibrary(db)
    expect(snapshot.versions).toEqual([version])
    expect(snapshot.drafts).toHaveLength(1)
    expect(snapshot.drafts[0]!.steps).toHaveLength(5)
  })
})

describe('S3-03: большой набор', () => {
  const steps = Array.from({ length: 30 }, (_, i) => `Шаг номер ${i + 1}: аккуратно выполните действие.`)

  /** 60 завершённых испытаний × 30 шагов = 1800 наблюдений, заметки предельной длины, задача на все затруднения шага 1. */
  async function seedLarge(target: YasnoDatabase, count = 60) {
    const { instruction, draft } = await createInstruction(target)
    const saved = await saveDraft(target, { ...draft, title: 'Большая', steps: steps.map((t) => createDraftStep(t)) })
    const version = await publishDraft(target, saved)
    const sources: string[] = []
    const sessions = Array.from({ length: count }, (_, i) => {
      const at = new Date(Date.parse('2026-11-01T09:00:00.000Z') + i * 3_600_000).toISOString()
      return {
        id: crypto.randomUUID(),
        instructionId: instruction.id,
        instructionVersionId: version.id,
        versionNumber: 1,
        origin: 'user' as const,
        status: 'finished' as const,
        currentStepId: version.steps.at(-1)!.stepId,
        observations: version.steps.map((step, s) => {
          const id = crypto.randomUUID()
          if (s === 0) sources.push(id)
          return {
            id,
            stepId: step.stepId,
            outcome: s === 0 ? ('prompted' as const) : ('independent' as const),
            reasons: s === 0 ? ['quantity' as const] : [],
            note: `Заметка ${i}-${s} `.padEnd(250, 'ж'),
            updatedAt: at,
          }
        }),
        startedAt: at,
        finishedAt: at,
        updatedAt: at,
        revision: 2,
      }
    })
    await target.sessions.bulkAdd(sessions)
    const now = new Date().toISOString()
    await target.issues.add({
      id: crypto.randomUUID(),
      instructionId: instruction.id,
      instructionVersionId: version.id,
      versionNumber: 1,
      stepId: version.steps[0]!.stepId,
      origin: 'user',
      status: 'in_progress',
      task: 'Уточнить количество',
      sourceObservationIds: sources,
      createdAt: now,
      updatedAt: now,
      revision: 1,
    })
    return instruction.id
  }

  const sorted = <T extends { id: string }>(rows: ReadonlyArray<T>) => [...rows].sort((a, b) => a.id.localeCompare(b.id))
  async function same(a: YasnoDatabase, b: YasnoDatabase) {
    const [x, y] = [await loadLibrary(a), await loadLibrary(b)]
    expect(sorted(y.versions)).toEqual(sorted(x.versions))
    expect(sorted(y.sessions)).toEqual(sorted(x.sessions))
    expect(sorted(y.issues)).toEqual(sorted(x.issues))
    expect(y.corruptSessionIds.size).toBe(0)
  }

  it('файл с 1800 наблюдениями не больше предела и загружается в чистую базу целиком', async () => {
    const id = await seedLarge(db)
    const { files } = await exportFiles(db, id, 'results', false)
    for (const file of files) {
      expect(file.bytes).toBe(new TextEncoder().encode(file.text).length)
      expect(file.bytes).toBeLessThanOrEqual(TRANSFER_MAX_BYTES)
    }
    const other = new YasnoDatabase(`s3fix-b-${crypto.randomUUID()}`)
    for (const file of files) {
      const bundle = parseBundle(file.text)
      await commitImport(other, bundle, await planImport(other, bundle))
    }
    await same(db, other)
    await other.delete()
  })

  it('набор больше предела делится на части; по порядку восстанавливается полностью, без дублей', async () => {
    const id = await seedLarge(db)
    const { bundle } = await exportInstruction(db, id, 'results', false)
    const limit = 300_000
    const files = packBundle(bundle, limit)
    expect(files.length).toBeGreaterThan(2)
    expect(new Set(files.map((f) => f.bundle.part?.setId)).size).toBe(1)
    expect(files.map((f) => f.bundle.part?.index)).toEqual(files.map((_, i) => i + 1))
    for (const file of files) expect(file.bytes).toBeLessThanOrEqual(limit)
    // Ни одно испытание не потеряно и не повторено, наблюдения не обрезаны.
    const exported = files.flatMap((f) => f.bundle.sessions)
    expect(sorted(exported)).toEqual(sorted(bundle.sessions))
    expect(files.flatMap((f) => f.bundle.issues)).toEqual(bundle.issues)

    // Задача — в последней части: загрузка её первой отклоняется целиком, с указанием порядка.
    const last = parseBundle(files.at(-1)!.text)
    const early = new YasnoDatabase(`s3fix-c-${crypto.randomUUID()}`)
    const plan = await planImport(early, last)
    expect(plan.conflicts.join(' ')).toMatch(/Сначала загрузите части 1–/)
    await expect(commitImport(early, last, plan)).rejects.toThrow()
    expect(await early.sessions.count()).toBe(0)
    await early.delete()

    const other = new YasnoDatabase(`s3fix-b-${crypto.randomUUID()}`)
    for (const file of files) {
      const part = parseBundle(file.text)
      const p = await planImport(other, part)
      expect(p.conflicts).toEqual([])
      await commitImport(other, part, p)
    }
    await same(db, other)
    // Повторная загрузка любой части ничего не добавляет.
    for (const file of files) {
      const again = await planImport(other, parseBundle(file.text))
      expect(planHasChanges(again)).toBe(false)
    }
    await other.delete()
  })

  it('сообщение о слишком большом файле не утверждает, что приложение такой не создаёт', () => {
    expect(() => parseBundle(' '.repeat(TRANSFER_MAX_BYTES + 1))).toThrowError(/сохраняет большие наборы частями/)
  })
})

describe('S3-04: идентификаторы наблюдений уникальны во всей базе', () => {
  async function trialWithIssue(target: YasnoDatabase, title: string) {
    const { instruction, draft } = await createInstruction(target)
    const saved = await saveDraft(target, { ...draft, title, steps: ['Первый.', 'Второй.'].map((t) => createDraftStep(t)) })
    const version = await publishDraft(target, saved)
    let session = await startTrial(target, version.id)
    session = setObservation(session, version.steps[0]!.stepId, { outcome: 'assisted' }, new Date().toISOString(), () => crypto.randomUUID())
    session = await finishTrial(target, await saveTrial(target, session))
    const obs = session.observations[0]!
    await createIssue(target, { instructionVersionId: version.id, stepId: obs.stepId, task: title, sourceObservationIds: [obs.id] })
    return { instructionId: instruction.id, session }
  }

  /** Вторая инструкция с собственными id всего, кроме id наблюдений — они совпадают с первой. */
  async function collidingBundle(firstObservationId: string) {
    const other = new YasnoDatabase(`s3fix-o-${crypto.randomUUID()}`)
    const { instructionId } = await trialWithIssue(other, 'Вторая')
    const bundle = (await exportInstruction(other, instructionId, 'results', false)).bundle
    await other.delete()
    const ownId = bundle.sessions[0]!.observations[0]!.id
    const text = JSON.stringify(bundle).replaceAll(ownId, firstObservationId)
    return parseBundle(text)
  }

  it('коллизия с наблюдением другой инструкции — конфликт, ничего не записано', async () => {
    const { session } = await trialWithIssue(db, 'Первая')
    const bundle = await collidingBundle(session.observations[0]!.id)
    const before = await loadLibrary(db)
    const plan = await planImport(db, bundle)
    expect(plan.conflicts.join(' ')).toMatch(/совпадают по идентификатору с отметками другого испытания/)
    await expect(commitImport(db, bundle, plan)).rejects.toBeInstanceOf(ImportConflictError)
    expect(await loadLibrary(db)).toEqual(before)
  })

  it('коллизия, появившаяся после предпросмотра, обнаруживается внутри транзакции записи', async () => {
    const { session } = await trialWithIssue(db, 'Первая')
    const bundle = await collidingBundle(crypto.randomUUID())
    const plan = await planImport(db, bundle)
    expect(plan.conflicts).toEqual([])
    // Пока пользователь смотрел предпросмотр, в базе появилось испытание с тем же id наблюдения.
    const clash = bundle.sessions[0]!.observations[0]!.id
    await db.sessions.put({ ...session, id: crypto.randomUUID(), observations: [{ ...session.observations[0]!, id: clash }] })
    const before = await loadLibrary(db)
    await expect(commitImport(db, bundle, plan)).rejects.toBeInstanceOf(ImportConflictError)
    expect(await loadLibrary(db)).toEqual(before)
  })
})

describe('S3-05: устаревший черновик из файла', () => {
  it('черновик от v1 при опубликованной v2 не загружается, текст доступен в предпросмотре', async () => {
    const { instructionId, version: v1 } = await publish()
    const draft = await openDraft(db, instructionId)
    await publishDraft(db, await saveDraft(db, { ...draft, steps: draft.steps.map((s, i) => (i === 0 ? { ...s, text: 'Версия 2.' } : s)) }))
    const bundle = (await exportInstruction(db, instructionId, 'results', false)).bundle
    const stale = parseBundle(
      JSON.stringify({
        ...bundle,
        draft: {
          instructionId,
          title: 'Старые правки',
          description: '',
          steps: v1.steps.map((s) => ({ stepId: s.stepId, text: `${s.text} Правка.` })),
          baseVersionId: v1.id,
          revision: 3,
          updatedAt: new Date().toISOString(),
        },
      }),
    )
    const other = new YasnoDatabase(`s3fix-d-${crypto.randomUUID()}`)
    const plan = await planImport(other, stale)
    expect(plan.add.draft).toBeNull()
    expect(plan.staleDraft).toMatchObject({ baseNumber: 1, latestNumber: 2, draft: { title: 'Старые правки' } })
    expect(plan.notices.join(' ')).toMatch(/начат от версии 1, а последняя версия — 2/)
    await commitImport(other, stale, plan)
    expect(await other.drafts.count()).toBe(0)
    expect(await other.versions.count()).toBe(2)
    await other.delete()
  })

  it('черновик от последней версии загружается как прежде', async () => {
    const { instructionId } = await publish()
    const draft = await openDraft(db, instructionId)
    await saveDraft(db, { ...draft, title: 'Свежие правки' })
    const bundle = parseBundle(JSON.stringify((await exportInstruction(db, instructionId, 'results', true)).bundle))
    const other = new YasnoDatabase(`s3fix-e-${crypto.randomUUID()}`)
    const plan = await planImport(other, bundle)
    expect(plan.staleDraft).toBeNull()
    await commitImport(other, bundle, plan)
    expect((await other.drafts.get(instructionId))?.title).toBe('Свежие правки')
    await other.delete()
  })
})
