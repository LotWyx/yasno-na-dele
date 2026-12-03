import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDraftStep } from '../domain/draft'
import { PublishValidationError } from '../domain/publish'
import { loadDemo, removeDemo } from '../features/demo/demo'
import { ImmutableVersionError, YasnoDatabase } from './database'
import {
  createInstruction,
  deleteInstruction,
  discardDraft,
  loadLibrary,
  openDraft,
  publishDraft,
  removeAbandonedInstructions,
  saveDraft,
  StaleDraftError,
} from './repository'

let db: YasnoDatabase

beforeEach(() => {
  db = new YasnoDatabase(`test-${crypto.randomUUID()}`)
})
afterEach(async () => {
  await db.delete()
})

async function createPublished(texts = ['Возьмите миску.', 'Очистите банан.', 'Нарежьте банан.']) {
  const { instruction, draft } = await createInstruction(db)
  await saveDraft(db, { ...draft, title: 'Десерт', steps: texts.map((t) => createDraftStep(t)) })
  const version = await publishDraft(db, instruction.id)
  return { instruction, version }
}

describe('черновики', () => {
  it('сохраняет черновик и восстанавливает его в новом подключении', async () => {
    const { instruction, draft } = await createInstruction(db)
    const lines = ['Шаг 1', 'Шаг 2', 'Шаг 3', 'Шаг 4', 'Шаг 5']
    await saveDraft(db, { ...draft, title: 'Пять шагов', steps: lines.map((t) => createDraftStep(t)) })

    // Новый экземпляр базы с тем же именем — аналог перезагрузки страницы.
    const reopened = new YasnoDatabase(db.name)
    const snapshot = await loadLibrary(reopened)
    reopened.close()
    expect(snapshot.instructions.find((i) => i.id === instruction.id)?.title).toBe('Пять шагов')
    expect(snapshot.drafts[0]?.steps.map((s) => s.text)).toEqual(lines)
  })

  it('убирает брошенные пустые инструкции, но не трогает заполненные', async () => {
    await createInstruction(db)
    const { draft } = await createInstruction(db)
    await saveDraft(db, { ...draft, title: 'Есть название' })
    expect(await removeAbandonedInstructions(db)).toBe(1)
    expect(await db.instructions.count()).toBe(1)
  })

  it('отклоняет черновик неверной структуры', async () => {
    const { draft } = await createInstruction(db)
    await expect(saveDraft(db, { ...draft, baseVersionId: 'не-uuid' })).rejects.toThrow()
  })
})

describe('публикация версий', () => {
  it('создаёт версию 1 и удаляет черновик', async () => {
    const { instruction, version } = await createPublished()
    expect(version.number).toBe(1)
    expect(await db.drafts.get(instruction.id)).toBeUndefined()
    const snapshot = await loadLibrary(db)
    expect(snapshot.versions).toHaveLength(1)
    expect(snapshot.tamperedVersionIds.size).toBe(0)
  })

  it('не публикует некорректный черновик и ничего не записывает', async () => {
    const { instruction } = await createInstruction(db)
    await expect(publishDraft(db, instruction.id)).rejects.toBeInstanceOf(PublishValidationError)
    expect(await db.versions.count()).toBe(0)
    expect(await db.drafts.get(instruction.id)).toBeDefined()
  })

  it('правка в версии 2 не меняет текст версии 1', async () => {
    const { instruction, version: v1 } = await createPublished()
    const draft = await openDraft(db, instruction.id)
    expect(draft.baseVersionId).toBe(v1.id)
    draft.steps[2] = { ...draft.steps[2]!, text: 'Нарежьте банан кружочками толщиной с палец.' }
    await saveDraft(db, draft)
    const v2 = await publishDraft(db, instruction.id)

    expect(v2.number).toBe(2)
    expect(v2.steps[2]!.stepId).toBe(v1.steps[2]!.stepId)
    const storedV1 = await db.versions.get(v1.id)
    expect(storedV1?.steps[2]?.text).toBe('Нарежьте банан.')
  })

  it('запрещает изменять опубликованную версию в базе', async () => {
    const { version } = await createPublished()
    await expect(db.versions.update(version.id, { title: 'Подмена' })).rejects.toBeInstanceOf(ImmutableVersionError)
    await expect(db.versions.put({ ...version, title: 'Подмена' })).rejects.toBeInstanceOf(ImmutableVersionError)
    expect((await db.versions.get(version.id))?.title).toBe('Десерт')
  })

  it('обнаруживает подмену записи в обход приложения', async () => {
    const { version } = await createPublished()
    // Имитация ручного изменения IndexedDB: удаляем и записываем изменённую копию.
    await db.versions.delete(version.id)
    await db.versions.add({ ...version, steps: version.steps.map((s) => ({ ...s, text: s.text + '!' })) })
    const snapshot = await loadLibrary(db)
    expect(snapshot.tamperedVersionIds.has(version.id)).toBe(true)
  })

  it('отклоняет устаревший черновик, если уже вышла другая версия', async () => {
    const { instruction } = await createPublished()
    const draft = await openDraft(db, instruction.id)
    // Пока черновик открыт, в другой вкладке вышла версия 2.
    await saveDraft(db, { ...draft, title: 'Десерт 2' })
    await publishDraft(db, instruction.id)
    await saveDraft(db, { ...draft, title: 'Десерт 3' })
    await expect(publishDraft(db, instruction.id)).rejects.toBeInstanceOf(StaleDraftError)
  })

  it('удаление черновика возвращает название последней версии', async () => {
    const { instruction } = await createPublished()
    const draft = await openDraft(db, instruction.id)
    await saveDraft(db, { ...draft, title: 'Временное название' })
    expect(await discardDraft(db, instruction.id)).toBe('draft')
    expect((await db.instructions.get(instruction.id))?.title).toBe('Десерт')
  })

  it('удаляет инструкцию со всеми версиями', async () => {
    const { instruction } = await createPublished()
    await deleteInstruction(db, instruction.id)
    expect(await db.versions.count()).toBe(0)
    expect(await db.instructions.count()).toBe(0)
  })
})

describe('демонстрационный пример', () => {
  it('создаётся один раз, помечен и удаляется отдельно от пользовательских данных', async () => {
    await createPublished()
    const first = await loadDemo(db)
    expect(await loadDemo(db)).toBe(first)

    let snapshot = await loadLibrary(db)
    const demo = snapshot.instructions.find((i) => i.id === first)
    expect(demo?.origin).toBe('demo')
    expect(snapshot.versions.filter((v) => v.instructionId === first).map((v) => v.number)).toEqual([1, 2])
    expect(snapshot.tamperedVersionIds.size).toBe(0)

    await removeDemo(db)
    snapshot = await loadLibrary(db)
    expect(snapshot.instructions.map((i) => i.origin)).toEqual(['user'])
    expect(snapshot.versions).toHaveLength(1)
  })
})
