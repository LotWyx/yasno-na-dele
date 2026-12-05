import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDraftStep } from '../domain/draft'
import { PublishValidationError } from '../domain/publish'
import { DEMO_IMAGE_ALT, loadDemo, removeDemo, restoreDemo } from '../features/demo/demo'
import { isVersionIntact } from '../domain/checksum'
import { readImage } from './media'
import type { InstructionVersion } from '../domain/types'
import { ImmutableVersionError, YasnoDatabase } from './database'
import { createIssue } from './issues'
import {
  createInstruction,
  deleteInstruction,
  discardDraft,
  DraftConflictError,
  DraftNotSavedError,
  loadLibrary,
  openDraft,
  publishDraft,
  recreateInstruction,
  removeBlankInstruction,
  reopenDraftWith,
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
  const saved = await saveDraft(db, { ...draft, title: 'Десерт', steps: texts.map((t) => createDraftStep(t)) })
  const version = await publishDraft(db, saved)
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

  it('удаляет пустую инструкцию только при той же ревизии и без версий (R1-03)', async () => {
    const { instruction, draft } = await createInstruction(db)
    expect(await removeBlankInstruction(db, instruction.id, draft.revision)).toBe(true)
    expect(await db.instructions.get(instruction.id)).toBeUndefined()
    expect(await db.drafts.get(instruction.id)).toBeUndefined()
  })

  it('не удаляет пустую инструкцию, если черновик меняли в другой вкладке (R1-03)', async () => {
    const { instruction, draft } = await createInstruction(db)
    // Другая вкладка что-то написала и стёрла: текст снова пуст, но ревизия другая.
    const typed = await saveDraft(db, { ...draft, title: 'А' })
    await saveDraft(db, { ...typed, title: '' })
    expect(await removeBlankInstruction(db, instruction.id, draft.revision)).toBe(false)
    expect(await db.instructions.get(instruction.id)).toBeDefined()
  })

  it('не удаляет заполненную или опубликованную инструкцию (R1-03)', async () => {
    const { instruction, draft } = await createInstruction(db)
    const saved = await saveDraft(db, { ...draft, title: 'Есть название' })
    expect(await removeBlankInstruction(db, instruction.id, saved.revision)).toBe(false)

    const { instruction: published } = await createPublished()
    const blank = await openDraft(db, published.id)
    await saveDraft(db, { ...blank, title: '', description: '', steps: [createDraftStep('')] })
    expect(await removeBlankInstruction(db, published.id, blank.revision + 1)).toBe(false)
    expect(await db.instructions.count()).toBe(2)
  })

  it('загрузка библиотеки ничего не удаляет, даже старые пустые инструкции (R1-03)', async () => {
    const { instruction } = await createInstruction(db)
    const old = '2020-01-01T00:00:00.000Z'
    await db.drafts.update(instruction.id, { updatedAt: old })
    await db.instructions.update(instruction.id, { updatedAt: old })
    const snapshot = await loadLibrary(db)
    expect(snapshot.instructions.map((i) => i.id)).toContain(instruction.id)
    expect(await db.drafts.get(instruction.id)).toBeDefined()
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
    const { instruction, draft } = await createInstruction(db)
    await expect(publishDraft(db, draft)).rejects.toBeInstanceOf(PublishValidationError)
    expect(await db.versions.count()).toBe(0)
    expect(await db.drafts.get(instruction.id)).toBeDefined()
  })

  it('правка в версии 2 не меняет текст версии 1', async () => {
    const { instruction, version: v1 } = await createPublished()
    const draft = await openDraft(db, instruction.id)
    expect(draft.baseVersionId).toBe(v1.id)
    draft.steps[2] = { ...draft.steps[2]!, text: 'Нарежьте банан кружочками толщиной с палец.' }
    const saved = await saveDraft(db, draft)
    const v2 = await publishDraft(db, saved)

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
    const v2draft = await saveDraft(db, { ...draft, title: 'Десерт 2' })
    await publishDraft(db, v2draft)
    // Старый черновик записан в обход проверки ревизии (например, восстановлен из старой копии).
    await db.drafts.put({ ...draft, title: 'Десерт 3' })
    await expect(publishDraft(db, { ...draft, title: 'Десерт 3' })).rejects.toBeInstanceOf(StaleDraftError)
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
    const user = await createPublished()
    const userIssue = await createIssue(db, {
      instructionVersionId: user.version.id,
      stepId: user.version.steps[0]!.stepId,
      task: 'Своя задача',
      sourceObservationIds: [],
    })
    const first = await loadDemo(db)
    expect(await loadDemo(db)).toBe(first)

    let snapshot = await loadLibrary(db)
    const demo = snapshot.instructions.find((i) => i.id === first)
    expect(demo?.origin).toBe('demo')
    expect(snapshot.versions.filter((v) => v.instructionId === first).map((v) => v.number)).toEqual([1, 2])
    expect(snapshot.tamperedVersionIds.size).toBe(0)
    // Готовый цикл: испытания обеих версий, задачи по повторяющимся затруднениям. Всё помечено как пример.
    const demoSessions = snapshot.sessions.filter((s) => s.instructionId === first)
    expect(demoSessions.map((s) => s.versionNumber).sort()).toEqual([1, 1, 1, 2, 2, 2])
    expect(demoSessions.every((s) => s.origin === 'demo' && s.status === 'finished')).toBe(true)
    expect(snapshot.corruptSessionIds.size).toBe(0)
    const demoIssues = snapshot.issues.filter((i) => i.instructionId === first)
    expect(demoIssues.map((i) => i.status).sort()).toEqual(['fixed', 'retest'])
    expect(demoIssues.every((i) => i.origin === 'demo' && i.sourceObservationIds.length > 0)).toBe(true)

    await removeDemo(db)
    snapshot = await loadLibrary(db)
    expect(snapshot.instructions.map((i) => i.origin)).toEqual(['user'])
    expect(snapshot.versions).toHaveLength(1)
    expect(snapshot.sessions).toEqual([])
    // Задача пользователя остаётся.
    expect(snapshot.issues).toEqual([userIssue])
  })
  it('во второй версии шаг 3 уточнён и показан изображением; повторный пример не дублирует изображение', async () => {
    const id = await loadDemo(db)
    const versions = (await db.versions.where('instructionId').equals(id).sortBy('number')) as InstructionVersion[]
    const [v1, v2] = versions
    expect(v1!.steps[2]!.text).toBe('Разделите банан на небольшие кусочки.')
    expect(v1!.steps.some((s) => s.image)).toBe(false)
    expect(v2!.steps[2]!.text).toBe('Нарежьте банан кружочками толщиной примерно 1 сантиметр.')
    expect(v2!.steps[2]!.image?.alt).toBe(DEMO_IMAGE_ALT)
    expect(v2!.integrity).toBe(2)
    expect(isVersionIntact(v2!)).toBe(true)
    expect((await readImage(db, v2!.steps[2]!.image!)).status).toBe('ok')
    const library = await loadLibrary(db)
    expect(library.mediaMissingVersionIds.size).toBe(0)

    // «Вернуть исходный пример» — новый пример, изображение одно.
    await restoreDemo(db)
    expect(await db.instructions.where('origin').equals('demo').count()).toBe(1)
    expect(await db.media.count()).toBe(1)
    await removeDemo(db)
    expect(await db.media.count()).toBe(0)
  })
})

describe('сбой записи перед публикацией (S1-01)', () => {
  it('публикует только сохранённую ревизию с подтверждённым текстом', async () => {
    const { instruction, version: v1 } = await createPublished()
    const opened = await openDraft(db, instruction.id)
    const saved = await saveDraft(db, { ...opened, title: 'Сохранённое название' })

    // Новая правка не записалась (отказ IndexedDB), но в подтверждении показан именно этот текст.
    const confirmed = { ...saved, title: 'Название в подтверждении' }
    await expect(publishDraft(db, confirmed)).rejects.toBeInstanceOf(DraftNotSavedError)
    expect(await db.versions.where('instructionId').equals(instruction.id).count()).toBe(1)
    expect((await db.drafts.get(instruction.id))?.title).toBe('Сохранённое название')
    expect((await db.versions.get(v1.id))?.title).toBe('Десерт')
  })

  it('после отказа записи правки можно сохранить повторно и опубликовать', async () => {
    const { instruction } = await createPublished()
    const opened = await openDraft(db, instruction.id)
    const edited = { ...opened, title: 'Название в подтверждении' }

    const originalPut = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      if (this.name === 'drafts') throw new DOMException('Simulated write failure', 'QuotaExceededError')
      return originalPut.apply(this, args)
    }
    try {
      await expect(saveDraft(db, edited)).rejects.toThrow()
    } finally {
      IDBObjectStore.prototype.put = originalPut
    }
    // Ничего не записано, ревизия в базе прежняя — повтор с той же ревизией проходит.
    expect((await db.drafts.get(instruction.id))?.revision).toBe(opened.revision)
    const saved = await saveDraft(db, edited)
    const v2 = await publishDraft(db, saved)
    expect(v2.title).toBe('Название в подтверждении')
  })

  it('не публикует, если ревизия в базе новее подтверждённой', async () => {
    const { instruction } = await createPublished()
    const opened = await openDraft(db, instruction.id)
    const mine = await saveDraft(db, { ...opened, title: 'Моё' })
    await saveDraft(db, { ...mine, title: 'Из другой вкладки' })
    const error = await publishDraft(db, mine).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(DraftConflictError)
    expect((error as DraftConflictError).reason).toBe('changed')
    expect(await db.versions.where('instructionId').equals(instruction.id).count()).toBe(1)
  })
})

describe('одновременная правка в двух вкладках (S1-02)', () => {
  it('вторая вкладка не перезаписывает молча правки первой', async () => {
    const { instruction } = await createPublished()
    // Обе вкладки открыли один и тот же черновик.
    const tabA = await openDraft(db, instruction.id)
    const tabB = await openDraft(db, instruction.id)
    expect(tabB.revision).toBe(tabA.revision)

    const savedA = await saveDraft(db, {
      ...tabA,
      steps: tabA.steps.map((s, i) => (i === 0 ? { ...s, text: 'Правка вкладки А' } : s)),
    })
    expect(savedA.revision).toBe(tabA.revision + 1)

    const editedB = { ...tabB, steps: tabB.steps.map((s, i) => (i === 1 ? { ...s, text: 'Правка вкладки Б' } : s)) }
    const error = await saveDraft(db, editedB).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(DraftConflictError)
    expect((error as DraftConflictError).reason).toBe('changed')
    expect((error as DraftConflictError).stored?.steps[0]?.text).toBe('Правка вкладки А')

    const stored = await db.drafts.get(instruction.id)
    expect(stored?.steps[0]?.text).toBe('Правка вкладки А')
    expect(stored?.steps[1]?.text).toBe('Очистите банан.')
  })

  it('явный выбор «сохранить текст этой вкладки» записывает его поверх', async () => {
    const { instruction } = await createPublished()
    const tabA = await openDraft(db, instruction.id)
    const tabB = await openDraft(db, instruction.id)
    const savedA = await saveDraft(db, { ...tabA, title: 'А' })
    const resolved = await saveDraft(db, { ...tabB, title: 'Б', revision: savedA.revision })
    expect(resolved.revision).toBe(savedA.revision + 1)
    expect((await db.drafts.get(instruction.id))?.title).toBe('Б')
  })

  it('сообщает, что черновик опубликован в другой вкладке, и позволяет продолжить с текстом с экрана', async () => {
    const { instruction } = await createPublished()
    const tabA = await openDraft(db, instruction.id)
    const tabB = await openDraft(db, instruction.id)
    const v2 = await publishDraft(db, await saveDraft(db, { ...tabA, title: 'Версия 2' }))

    const error = await saveDraft(db, { ...tabB, title: 'Правка Б' }).catch((e: unknown) => e)
    expect((error as DraftConflictError).reason).toBe('draft-gone')

    const reopened = await reopenDraftWith(db, instruction.id, { ...tabB, title: 'Правка Б' })
    expect(reopened.baseVersionId).toBe(v2.id)
    expect(reopened.title).toBe('Правка Б')
    expect((await saveDraft(db, { ...reopened, title: 'Правка Б, дальше' })).revision).toBe(1)
  })

  it('если инструкцию удалили, текст можно сохранить как новую инструкцию', async () => {
    const { instruction } = await createPublished()
    const tab = await openDraft(db, instruction.id)
    await deleteInstruction(db, instruction.id)
    const error = await saveDraft(db, { ...tab, title: 'Не потерять' }).catch((e: unknown) => e)
    expect((error as DraftConflictError).reason).toBe('instruction-gone')

    const copy = await recreateInstruction(db, { ...tab, title: 'Не потерять' })
    expect(copy.instructionId).not.toBe(instruction.id)
    expect((await db.instructions.get(copy.instructionId))?.title).toBe('Не потерять')
    expect((await db.drafts.get(copy.instructionId))?.steps.map((s) => s.text)).toEqual(tab.steps.map((s) => s.text))
  })

  it('новая инструкция из текста создаётся атомарно: при отказе не остаётся пустой заготовки', async () => {
    const { instruction } = await createPublished()
    const tab = await openDraft(db, instruction.id)
    await deleteInstruction(db, instruction.id)

    const originalAdd = IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['add']>) {
      if (this.name === 'drafts') throw new DOMException('Simulated write failure', 'QuotaExceededError')
      return originalAdd.apply(this, args)
    }
    try {
      await expect(recreateInstruction(db, { ...tab, title: 'Не потерять' })).rejects.toThrow()
    } finally {
      IDBObjectStore.prototype.add = originalAdd
    }
    expect(await db.instructions.count()).toBe(0)
    // Повтор после восстановления хранилища проходит.
    await recreateInstruction(db, { ...tab, title: 'Не потерять' })
    expect(await db.instructions.count()).toBe(1)
  })

  it('продолжение с текстом с экрана сообщает, что инструкцию уже удалили (R1-02)', async () => {
    const { instruction } = await createPublished()
    const tab = await openDraft(db, instruction.id)
    await deleteInstruction(db, instruction.id)
    const error = await reopenDraftWith(db, instruction.id, { ...tab, title: 'Правка' }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(DraftConflictError)
    expect((error as DraftConflictError).reason).toBe('instruction-gone')
  })

  it('черновики, сохранённые до появления ревизий, читаются как ревизия 0', async () => {
    const { instruction } = await createPublished()
    const draft = await openDraft(db, instruction.id)
    const { revision: _omit, ...legacy } = draft
    await db.drafts.put(legacy as typeof draft)
    const reopened = await openDraft(db, instruction.id)
    expect(reopened.revision).toBe(0)
    expect((await saveDraft(db, { ...reopened, title: 'Дальше' })).revision).toBe(1)
  })
})

describe('метаданные опубликованных версий (S1-03)', () => {
  it('название и описание старой версии не меняются от черновика и следующих версий', async () => {
    const { instruction, version: v1 } = await createPublished()
    const draft = await openDraft(db, instruction.id)
    const v2 = await publishDraft(
      db,
      await saveDraft(db, { ...draft, title: 'Новое название', description: 'Новое описание' }),
    )
    const v3draft = await openDraft(db, instruction.id)
    await saveDraft(db, { ...v3draft, title: 'Название черновика' })

    const snapshot = await loadLibrary(db)
    const byId = new Map(snapshot.versions.map((v) => [v.id, v]))
    expect(byId.get(v1.id)?.title).toBe('Десерт')
    expect(byId.get(v1.id)?.description).toBe('')
    expect(byId.get(v2.id)?.title).toBe('Новое название')
    expect(snapshot.instructions.find((i) => i.id === instruction.id)?.title).toBe('Название черновика')
  })
})
