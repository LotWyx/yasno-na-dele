import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDraftStep } from '../domain/draft'
import { setObservation, type Outcome } from '../domain/trial'
import { parseBundle, TransferFileError, TRANSFER_MAX_BYTES, type TransferBundle } from '../domain/transfer'
import type { InstructionVersion } from '../domain/types'
import { YasnoDatabase } from './database'
import { createIssue } from './issues'
import { createInstruction, loadLibrary, openDraft, publishDraft, saveDraft } from './repository'
import { commitImport, exportInstruction, ImportChangedError, ImportConflictError, planHasChanges, planImport } from './transfer'
import { finishTrial, saveTrial, startTrial } from './trials'

let a: YasnoDatabase
let b: YasnoDatabase
const now = () => new Date().toISOString()

beforeEach(() => {
  a = new YasnoDatabase(`transfer-a-${crypto.randomUUID()}`)
  b = new YasnoDatabase(`transfer-b-${crypto.randomUUID()}`)
})
afterEach(async () => {
  await a.delete()
  await b.delete()
})

async function publish(db: YasnoDatabase, texts = ['Возьмите миску.', 'Очистите банан.', 'Нарежьте банан.']) {
  const { instruction, draft } = await createInstruction(db)
  const saved = await saveDraft(db, { ...draft, title: 'Десерт', steps: texts.map((t) => createDraftStep(t)) })
  return { instructionId: instruction.id, version: await publishDraft(db, saved) }
}

async function trial(db: YasnoDatabase, version: InstructionVersion, marks: Outcome[]) {
  let session = await startTrial(db, version.id)
  marks.forEach((outcome, i) => {
    session = setObservation(session, version.steps[i]!.stepId, { outcome }, now(), () => crypto.randomUUID())
  })
  return finishTrial(db, await saveTrial(db, session))
}

/** Файл проходит через текст, как через реальный файл. */
const roundTrip = (bundle: TransferBundle) => parseBundle(JSON.stringify(bundle))

async function importInto(db: YasnoDatabase, bundle: TransferBundle) {
  const plan = await planImport(db, bundle)
  return commitImport(db, bundle, plan)
}

describe('перенос между устройствами', () => {
  it('A → B инструкция, B → A результаты; повторный импорт не создаёт дублей', async () => {
    const { instructionId, version } = await publish(a)
    const forMentor = roundTrip((await exportInstruction(a, instructionId, 'instruction', false)).bundle)
    expect(forMentor.sessions).toEqual([])

    const intoB = await importInto(b, forMentor)
    expect(intoB.instructionExists).toBe(false)
    expect(intoB.add.versions).toHaveLength(1)

    const session = await trial(b, (await b.versions.get(version.id))!, ['independent', 'prompted', 'assisted'])
    const results = roundTrip((await exportInstruction(b, instructionId, 'results', false)).bundle)
    expect(results.sessions.map((s) => s.id)).toEqual([session.id])

    const before = await loadLibrary(a)
    const intoA = await importInto(a, results)
    expect(intoA).toMatchObject({ instructionExists: true, same: { versions: 1 } })
    expect(intoA.add.sessions).toHaveLength(1)
    const after = await loadLibrary(a)
    expect(after.sessions).toHaveLength(1)
    expect(after.sessions[0]).toMatchObject({ instructionVersionId: version.id, versionNumber: 1, status: 'finished' })
    expect(after.corruptSessionIds.size).toBe(0)
    // Прежние данные A не изменились.
    expect(after.versions).toEqual(before.versions)

    const again = await planImport(a, results)
    expect(planHasChanges(again)).toBe(false)
    expect(again.same.sessions).toBe(1)
    await commitImport(a, results, again)
    expect(await a.sessions.count()).toBe(1)
    expect(await a.versions.count()).toBe(1)
  })

  it('в файл результатов не попадают незавершённые и повреждённые испытания', async () => {
    const { instructionId, version } = await publish(a)
    await trial(a, version, ['independent'])
    await startTrial(a, version.id)
    const broken = await trial(a, version, ['assisted'])
    await a.sessions.put({ ...broken, currentStepId: crypto.randomUUID() })
    const { bundle, skipped } = await exportInstruction(a, instructionId, 'results', false)
    expect(bundle.sessions).toHaveLength(1)
    expect(skipped).toEqual({ running: 1, corrupt: 1 })
  })

  it('задачи и их ссылки на наблюдения переносятся вместе с испытаниями', async () => {
    const { instructionId, version } = await publish(a)
    const session = await trial(a, version, ['independent', 'prompted'])
    const observation = session.observations.find((o) => o.outcome === 'prompted')!
    await createIssue(a, {
      instructionVersionId: version.id,
      stepId: observation.stepId,
      task: 'Уточнить',
      sourceObservationIds: [observation.id],
    })
    const bundle = roundTrip((await exportInstruction(a, instructionId, 'results', false)).bundle)
    await importInto(b, bundle)
    const issue = (await loadLibrary(b)).issues[0]
    expect(issue).toMatchObject({ task: 'Уточнить', sourceObservationIds: [observation.id] })
  })

  it('параллельно опубликованная версия с тем же номером — конфликт, ничего не записано', async () => {
    const { instructionId } = await publish(a)
    await importInto(b, roundTrip((await exportInstruction(a, instructionId, 'instruction', false)).bundle))
    // Обе стороны публикуют свою версию 2.
    for (const [db, text] of [
      [a, 'Возьмите большую миску.'],
      [b, 'Возьмите глубокую миску.'],
    ] as const) {
      const draft = await openDraft(db, instructionId)
      await publishDraft(db, await saveDraft(db, { ...draft, steps: draft.steps.map((s, i) => (i === 0 ? { ...s, text } : s)) }))
    }
    const fromB = roundTrip((await exportInstruction(b, instructionId, 'results', false)).bundle)
    const plan = await planImport(a, fromB)
    expect(plan.conflicts.join(' ')).toMatch(/другая версия 2/)
    const before = await loadLibrary(a)
    await expect(commitImport(a, fromB, plan)).rejects.toBeInstanceOf(ImportConflictError)
    expect(await loadLibrary(a)).toEqual(before)
  })

  it('та же запись с другим содержимым — конфликт', async () => {
    const { instructionId, version } = await publish(a)
    await trial(a, version, ['assisted'])
    const bundle = (await exportInstruction(a, instructionId, 'results', false)).bundle
    await importInto(b, roundTrip(bundle))
    const session = bundle.sessions[0]!
    const changed = { ...bundle, sessions: [{ ...session, observations: [{ ...session.observations[0]!, note: 'Другое' }] }] }
    const plan = await planImport(b, roundTrip(changed))
    expect(plan.conflicts).toHaveLength(1)
  })

  it('отказ записи посреди импорта не оставляет частичных данных', async () => {
    const { instructionId, version } = await publish(a)
    await trial(a, version, ['assisted', 'independent'])
    const bundle = roundTrip((await exportInstruction(a, instructionId, 'results', false)).bundle)
    const plan = await planImport(b, bundle)
    const original = b.sessions.bulkAdd.bind(b.sessions)
    b.sessions.bulkAdd = (() => Promise.reject(new DOMException('Нет места', 'QuotaExceededError'))) as unknown as typeof original
    await expect(commitImport(b, bundle, plan)).rejects.toThrow()
    b.sessions.bulkAdd = original
    expect(await b.instructions.count()).toBe(0)
    expect(await b.versions.count()).toBe(0)
    expect(await b.sessions.count()).toBe(0)
  })

  it('данные изменились после предпросмотра — запись отменяется', async () => {
    const { instructionId, version } = await publish(a)
    const bundle = roundTrip((await exportInstruction(a, instructionId, 'instruction', false)).bundle)
    const plan = await planImport(b, bundle)
    await importInto(b, bundle)
    await expect(commitImport(b, bundle, plan)).rejects.toBeInstanceOf(ImportChangedError)
    expect(await b.versions.where('id').equals(version.id).count()).toBe(1)
  })

  it('черновик из файла не заменяет свой черновик', async () => {
    const { instructionId } = await publish(a)
    const draftA = await openDraft(a, instructionId)
    await saveDraft(a, { ...draftA, title: 'Черновик A' })
    const bundle = roundTrip((await exportInstruction(a, instructionId, 'results', true)).bundle)
    expect(bundle.draft?.title).toBe('Черновик A')
    await importInto(b, roundTrip((await exportInstruction(a, instructionId, 'instruction', false)).bundle))
    const draftB = await openDraft(b, instructionId)
    await saveDraft(b, { ...draftB, title: 'Черновик B' })
    const plan = await planImport(b, bundle)
    expect(plan.add.draft).toBeNull()
    expect(plan.notices.join(' ')).toMatch(/свой черновик/)
    await commitImport(b, bundle, plan)
    expect((await b.drafts.get(instructionId))?.title).toBe('Черновик B')
  })
})

describe('проверка файла', () => {
  async function validBundle() {
    const { instructionId, version } = await publish(a)
    await trial(a, version, ['assisted', 'independent'])
    return (await exportInstruction(a, instructionId, 'results', false)).bundle
  }
  const rejects = (value: unknown, message: RegExp) => {
    const text = typeof value === 'string' ? value : JSON.stringify(value)
    expect(() => parseBundle(text)).toThrowError(TransferFileError)
    expect(() => parseBundle(text)).toThrowError(message)
  }

  it('отклоняет не-JSON, чужой формат, новую версию формата и большой файл', () => {
    rejects('{"format":', /не JSON/)
    rejects({ hello: 'world' }, /не файл «Ясно на деле»/)
    rejects({ format: 'yasno-na-dele', formatVersion: 99 }, /более новой версией/)
    rejects(' '.repeat(TRANSFER_MAX_BYTES + 1), /больше 4 МБ/)
  })

  it('отклоняет подмену текста версии', async () => {
    const bundle = await validBundle()
    const v = bundle.versions[0]!
    rejects({ ...bundle, versions: [{ ...v, steps: v.steps.map((s, i) => (i === 0 ? { ...s, text: 'Подмена' } : s)) }] }, /изменён после сохранения/)
  })

  it('отклоняет нарушение связей', async () => {
    const bundle = await validBundle()
    const session = bundle.sessions[0]!
    rejects({ ...bundle, sessions: [{ ...session, instructionVersionId: crypto.randomUUID() }] }, /версию, которой в нём нет/)
    rejects(
      { ...bundle, sessions: [{ ...session, observations: [{ ...session.observations[0]!, stepId: crypto.randomUUID() }] }] },
      /не согласовано/,
    )
    rejects({ ...bundle, sessions: [session, session] }, /повторяются испытания/)
    rejects({ ...bundle, sessions: [{ ...session, status: 'in_progress', finishedAt: null }] }, /незавершённое/)
    rejects({ ...bundle, kind: 'instruction' }, /не должен содержать/)
    rejects({ ...bundle, versions: [{ ...bundle.versions[0]!, number: 2 }] }, /не по порядку|изменён после сохранения/)
    rejects(
      {
        ...bundle,
        issues: [
          {
            id: crypto.randomUUID(),
            instructionId: bundle.instruction.id,
            instructionVersionId: bundle.versions[0]!.id,
            versionNumber: 1,
            stepId: bundle.versions[0]!.steps[0]!.stepId,
            origin: 'user',
            status: 'new',
            task: '',
            sourceObservationIds: [crypto.randomUUID()],
            createdAt: now(),
            updatedAt: now(),
            revision: 1,
          },
        ],
      },
      /наблюдение, которого в файле нет/,
    )
  })

  it('отклоняет неизвестный статус задачи и лишние поля не пропускает дальше схемы', async () => {
    const bundle = await validBundle()
    rejects({ ...bundle, sessions: [{ ...bundle.sessions[0]!, status: 'paused' }] }, /повреждён/)
    const parsed = parseBundle(JSON.stringify({ ...bundle, extra: '<script>' }))
    expect('extra' in parsed).toBe(false)
  })
})
