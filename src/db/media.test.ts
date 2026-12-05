import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { computeVersionChecksum, isVersionIntact } from '../domain/checksum'
import { diffContent } from '../domain/diff'
import { createDraftStep, updateStepImage } from '../domain/draft'
import { detectImageType, fitWithin, fromBase64, imageChange, sha256Hex, toBase64 } from '../domain/media'
import { PublishValidationError } from '../domain/publish'
import type { InstructionVersion } from '../domain/types'
import { ImmutableMediaError, YasnoDatabase } from './database'
import { testImage } from '../test/images'
import { deleteUnusedMedia, findUnusedMedia, MediaUnavailableError, readImage, storeImage } from './media'
import { createInstruction, deleteInstruction, discardDraft, loadLibrary, openDraft, publishDraft, saveDraft } from './repository'

let db: YasnoDatabase
beforeEach(() => {
  db = new YasnoDatabase(`media-${crypto.randomUUID()}`)
})
afterEach(async () => {
  await db.delete()
})

async function draftWithImage(alt = 'Банан нарезан кружочками толщиной около сантиметра') {
  const { instruction, draft } = await createInstruction(db)
  const asset = await storeImage(db, await testImage(1))
  const steps = [createDraftStep('Очистите банан.'), createDraftStep('Нарежьте банан кружочками.')]
  const withImage = updateStepImage(steps, steps[1]!.stepId, { assetId: asset.id, contentHash: asset.contentHash, alt })
  const saved = await saveDraft(db, { ...draft, title: 'Десерт', steps: withImage })
  return { instruction, saved, asset, stepId: steps[1]!.stepId }
}

describe('тип файла по содержимому', () => {
  it('JPEG, PNG и WebP распознаются по первым байтам; SVG и прочее — нет', () => {
    expect(detectImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xdb]))).toBe('image/jpeg')
    expect(detectImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('image/png')
    const webp = new TextEncoder().encode('RIFF\u0000\u0000\u0000\u0000WEBPVP8 ')
    expect(detectImageType(webp)).toBe('image/webp')
    expect(detectImageType(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull()
    expect(detectImageType(new TextEncoder().encode('GIF89a'))).toBeNull()
    expect(detectImageType(new Uint8Array([]))).toBeNull()
  })

  it('уменьшение сохраняет пропорции и не увеличивает маленькие', () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 1600, height: 1200 })
    expect(fitWithin(900, 3600)).toEqual({ width: 400, height: 1600 })
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 })
  })

  it('base64 туда и обратно без потерь', async () => {
    const image = await testImage(5)
    const back = fromBase64(toBase64(image.data))
    expect(await sha256Hex(back)).toBe(image.contentHash)
  })
})

describe('таблица media', () => {
  it('одинаковое содержимое хранится один раз; запись изображения неизменяема', async () => {
    const a = await storeImage(db, await testImage(1))
    const b = await storeImage(db, await testImage(1))
    expect(b.id).toBe(a.id)
    expect(await db.media.count()).toBe(1)
    await expect(db.media.update(a.id, { width: 1 })).rejects.toThrow(ImmutableMediaError)
  })

  it('чтение различает «нет изображения» и «содержимое не совпадает»', async () => {
    const asset = await storeImage(db, await testImage(2))
    expect((await readImage(db, { assetId: asset.id, contentHash: asset.contentHash })).status).toBe('ok')
    expect((await readImage(db, { assetId: crypto.randomUUID(), contentHash: asset.contentHash })).status).toBe('missing')
    expect((await readImage(db, { assetId: asset.id, contentHash: 'a'.repeat(64) })).status).toBe('corrupt')
  })
})

describe('публикация с изображением', () => {
  it('версия ссылается на изображение, сумма (правило 2) покрывает хеш и описание', async () => {
    const { saved, asset, stepId } = await draftWithImage()
    const version = await publishDraft(db, saved)
    expect(version.integrity).toBe(2)
    const step = version.steps.find((s) => s.stepId === stepId)!
    expect(step.image).toEqual({ assetId: asset.id, contentHash: asset.contentHash, alt: 'Банан нарезан кружочками толщиной около сантиметра' })
    expect(isVersionIntact(version)).toBe(true)

    // Подмена описания или хеша при той же сумме — версия повреждена.
    const altered: InstructionVersion = {
      ...version,
      steps: version.steps.map((s) => (s.image ? { ...s, image: { ...s.image, alt: 'Другое описание' } } : s)),
    }
    expect(isVersionIntact(altered)).toBe(false)
    const swapped: InstructionVersion = {
      ...version,
      steps: version.steps.map((s) => (s.image ? { ...s, image: { ...s.image, contentHash: 'b'.repeat(64) } } : s)),
    }
    expect(isVersionIntact(swapped)).toBe(false)
  })

  it('без описания изображения версия не публикуется, черновик остаётся', async () => {
    const { saved, instruction } = await draftWithImage('   ')
    await expect(publishDraft(db, saved)).rejects.toThrow(PublishValidationError)
    await expect(publishDraft(db, saved)).rejects.toMatchObject({ problems: [expect.objectContaining({ code: 'image-alt-empty' })] })
    expect(await db.versions.count()).toBe(0)
    expect(await db.drafts.get(instruction.id)).toBeTruthy()
  })

  it('нет изображения или оно испорчено — публикация отменяется', async () => {
    const { saved, asset } = await draftWithImage()
    await db.media.delete(asset.id)
    await expect(publishDraft(db, saved)).rejects.toThrow(MediaUnavailableError)
    expect(await db.versions.count()).toBe(0)

    // Запись с тем же id и хешем, но другими байтами (подмена в обход приложения).
    const other = await testImage(9)
    await db.media.add({ ...asset, data: other.data })
    await expect(publishDraft(db, saved)).rejects.toMatchObject({ problems: [{ status: 'corrupt' }] })
    expect(await db.versions.count()).toBe(0)
  })

  it('старая версия (правило 1) проверяется по старому правилу; изображение в ней — признак подмены', async () => {
    const { instruction, draft } = await createInstruction(db)
    const saved = await saveDraft(db, { ...draft, title: 'Т', steps: [createDraftStep('Шаг один.'), createDraftStep('Шаг два.')] })
    const v2 = await publishDraft(db, saved)
    const { integrity: _rule, checksum: _sum, ...content } = v2
    const legacy = { ...content, instructionId: instruction.id }
    const v1: InstructionVersion = { ...legacy, checksum: computeVersionChecksum(legacy) }
    expect(v1.integrity).toBeUndefined()
    expect(isVersionIntact(v1)).toBe(true)
    const asset = await storeImage(db, await testImage(3))
    const injected: InstructionVersion = {
      ...v1,
      steps: v1.steps.map((s, i) => (i === 0 ? { ...s, image: { assetId: asset.id, contentHash: asset.contentHash, alt: 'x' } } : s)),
    }
    expect(isVersionIntact(injected)).toBe(false)
  })

  it('пропавшее изображение помечает версию как неготовую', async () => {
    const { saved, asset } = await draftWithImage()
    const version = await publishDraft(db, saved)
    expect((await loadLibrary(db)).mediaMissingVersionIds.size).toBe(0)
    await db.media.delete(asset.id)
    expect((await loadLibrary(db)).mediaMissingVersionIds).toEqual(new Set([version.id]))
  })

  it('новый черновик от версии сохраняет изображение', async () => {
    const { saved, instruction, asset } = await draftWithImage()
    await publishDraft(db, saved)
    const next = await openDraft(db, instruction.id)
    expect(next.steps.some((s) => s.image?.assetId === asset.id)).toBe(true)
  })
})

describe('удаление', () => {
  it('удаление инструкции и черновика не удаляет изображения автоматически; явная очистка — только неиспользуемые', async () => {
    const first = await draftWithImage()
    await publishDraft(db, first.saved)
    const own = await storeImage(db, await testImage(7))
    const { instruction, draft } = await createInstruction(db)
    const steps = [createDraftStep('Один.'), createDraftStep('Два.')]
    await saveDraft(db, {
      ...draft,
      title: 'Своя',
      steps: updateStepImage(steps, steps[0]!.stepId, { assetId: own.id, contentHash: own.contentHash, alt: 'Описание' }),
    })

    await discardDraft(db, instruction.id)
    expect(await db.media.get(own.id)).toBeTruthy()
    await deleteInstruction(db, first.instruction.id)
    expect(await db.media.get(first.asset.id)).toBeTruthy()

    // Явная очистка удаляет только то, на что не ссылается ни версия, ни черновик.
    const keep = await draftWithImage()
    const unused = await findUnusedMedia(db)
    expect(unused.ids.sort()).toEqual([own.id].sort())
    expect(unused.ids).not.toContain(keep.asset.id)
    expect(await deleteUnusedMedia(db, unused.ids)).toBe(1)
    expect(await db.media.get(own.id)).toBeUndefined()
    expect(await db.media.get(keep.asset.id)).toBeTruthy()
  })
})

describe('сравнение изображений', () => {
  it('добавлено, заменено, убрано, изменено описание', () => {
    const a = { contentHash: 'a'.repeat(64), alt: 'Банан' }
    expect(imageChange(null, a)).toBe('added')
    expect(imageChange(a, null)).toBe('removed')
    expect(imageChange(a, { ...a, contentHash: 'b'.repeat(64) })).toBe('replaced')
    expect(imageChange(a, { ...a, alt: 'Банан на доске' })).toBe('alt')
    expect(imageChange(a, { ...a, alt: ' Банан ' })).toBeNull()
    const diff = diffContent(
      { title: 'T', description: '', steps: [{ stepId: '1', text: 'Шаг' }] },
      { title: 'T', description: '', steps: [{ stepId: '1', text: 'Шаг', image: a }] },
    )
    expect(diff.hasChanges).toBe(true)
    expect(diff.imageChanged.get('1')).toBe('added')
    expect(diff.changed.size).toBe(0)
  })
})

describe('схема 4', () => {
  it('обновление базы третьей схемы сохраняет все записи и добавляет пустую таблицу изображений', async () => {
    const name = `upgrade4-${crypto.randomUUID()}`
    const source = new YasnoDatabase(`source-${crypto.randomUUID()}`)
    const { instruction, draft } = await createInstruction(source)
    const saved = await saveDraft(source, { ...draft, title: 'Старая', steps: [createDraftStep('Раз.'), createDraftStep('Два.')] })
    await publishDraft(source, saved)
    const [instructions, versions] = await Promise.all([source.instructions.toArray(), source.versions.toArray()])
    // Версия, опубликованная до изображений: без поля integrity, сумма по правилу 1.
    const legacy = versions.map(({ integrity: _rule, checksum: _sum, ...content }) => ({ ...content, checksum: computeVersionChecksum(content) }))
    await source.delete()

    const old = new Dexie(name)
    old.version(1).stores({ instructions: 'id, origin, updatedAt', versions: 'id, instructionId, &[instructionId+number]', drafts: 'instructionId' })
    old.version(2).stores({ sessions: 'id, instructionId, instructionVersionId, status, updatedAt' })
    old.version(3).stores({ issues: 'id, instructionId, &[instructionVersionId+stepId], status, updatedAt' })
    await old.table('instructions').bulkAdd(instructions)
    await old.table('versions').bulkAdd(legacy)
    old.close()

    const upgraded = new YasnoDatabase(name)
    expect(await upgraded.instructions.toArray()).toEqual(instructions)
    const stored = await upgraded.versions.toArray()
    expect(stored).toEqual(legacy)
    expect(stored.every((v) => isVersionIntact(v))).toBe(true)
    expect(await upgraded.media.count()).toBe(0)
    expect(upgraded.verno).toBe(5)
    const library = await loadLibrary(upgraded)
    expect(library.tamperedVersionIds.size).toBe(0)
    expect(library.mediaMissingVersionIds.size).toBe(0)
    expect(library.instructions.map((i) => i.id)).toEqual([instruction.id])
    await upgraded.delete()
  })
})
