import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { entriesChecksum, parseBackup } from '../domain/backup'
import { createDraftStep, updateStepImage } from '../domain/draft'
import { nowIso } from '../domain/ids'
import { decodeTransferMedia, MediaFileError } from '../domain/media'
import { setObservation } from '../domain/trial'
import { packBundle, parseBundle, TransferFileError, type TransferBundle } from '../domain/transfer'
import type { InstructionVersion } from '../domain/types'
import { commitRestore, exportBackup, planRestore } from './backup'
import { YasnoDatabase } from './database'
import { nodeImageDecoder, testImage } from '../test/images'
import { readImage, storeImage } from './media'
import { createInstruction, loadLibrary, publishDraft, saveDraft } from './repository'
import { commitImport, exportInstruction, ImportConflictError, planImport, planTouchesInstruction } from './transfer'
import { finishTrial, saveTrial, startTrial } from './trials'

/**
 * Перенос и резервная копия с изображениями. Все «изображения» — вымышленные байты с сигнатурой JPEG,
 * не фотографии и не данные людей.
 */

let a: YasnoDatabase
let b: YasnoDatabase
beforeEach(() => {
  a = new YasnoDatabase(`tm-a-${crypto.randomUUID()}`)
  b = new YasnoDatabase(`tm-b-${crypto.randomUUID()}`)
})
afterEach(async () => {
  await a.delete()
  await b.delete()
})

/** Инструкция из трёх шагов; у шагов из `withImages` — по своему изображению. */
async function publishWithImages(db: YasnoDatabase, withImages: number[] = [1], size = 64) {
  const { instruction, draft } = await createInstruction(db)
  let steps = ['Возьмите миску.', 'Очистите банан.', 'Нарежьте банан кружочками.'].map((t) => createDraftStep(t))
  for (const index of withImages) {
    const asset = await storeImage(db, await testImage(index + 10, size))
    steps = updateStepImage(steps, steps[index]!.stepId, { assetId: asset.id, contentHash: asset.contentHash, alt: `Рисунок к шагу ${index + 1}` })
  }
  const saved = await saveDraft(db, { ...draft, title: 'Десерт', steps })
  return { instructionId: instruction.id, version: await publishDraft(db, saved) }
}

async function finishedTrial(db: YasnoDatabase, version: InstructionVersion) {
  let session = await startTrial(db, version.id)
  for (const step of version.steps) {
    session = setObservation(session, step.stepId, { outcome: 'prompted' }, nowIso(), () => crypto.randomUUID())
  }
  return finishTrial(db, await saveTrial(db, session))
}

/** Через текст — как настоящий файл: разбор, проверка изображений по SHA-256, предпросмотр, запись. */
async function importText(db: YasnoDatabase, text: string) {
  const bundle = parseBundle(text)
  const assets = await decodeTransferMedia(bundle.media, nowIso(), nodeImageDecoder)
  const plan = await planImport(db, bundle)
  if (plan.conflicts.length > 0) return { plan, bundle }
  return { plan: await commitImport(db, bundle, plan, assets), bundle }
}

const textOf = (bundle: TransferBundle) => JSON.stringify(bundle)

describe('файл переноса с изображениями', () => {
  it('изображение переносится один раз, сверяется по SHA-256 и показывается на другом устройстве', async () => {
    const { instructionId, version } = await publishWithImages(a, [1, 2])
    const { bundle } = await exportInstruction(a, instructionId, 'instruction', false)
    expect(bundle.formatVersion).toBe(2)
    expect(bundle.media).toHaveLength(2)

    const { plan } = await importText(b, textOf(bundle))
    expect(plan.add.versions).toHaveLength(1)
    expect(plan.add.media).toHaveLength(2)
    const stored = (await b.versions.get(version.id))!
    for (const step of stored.steps.filter((s) => s.image)) {
      expect((await readImage(b, step.image!)).status).toBe('ok')
    }
    const library = await loadLibrary(b)
    expect(library.tamperedVersionIds.size).toBe(0)
    expect(library.mediaMissingVersionIds.size).toBe(0)

    // Повторная загрузка ничего не дублирует.
    const again = await importText(b, textOf(bundle))
    expect(again.plan.add.media).toEqual([])
    expect(again.plan.same.media).toBe(2)
    expect(await b.media.count()).toBe(2)
  })

  it('одинаковое изображение в двух шагах записано в файле один раз', async () => {
    const { instruction, draft } = await createInstruction(a)
    const asset = await storeImage(a, await testImage(3))
    let steps = ['Первый.', 'Второй.'].map((t) => createDraftStep(t))
    for (const step of steps) steps = updateStepImage(steps, step.stepId, { assetId: asset.id, contentHash: asset.contentHash, alt: 'Миска' })
    await publishDraft(a, await saveDraft(a, { ...draft, title: 'Дубли', steps }))
    const { bundle } = await exportInstruction(a, instruction.id, 'instruction', false)
    expect(bundle.media.map((m) => m.id)).toEqual([asset.id])
  })

  it('изменённое в файле изображение не загружается: SHA-256 не совпадает', async () => {
    const { instructionId } = await publishWithImages(a)
    const { bundle } = await exportInstruction(a, instructionId, 'instruction', false)
    const data = bundle.media[0]!.data
    const swapped = data.slice(0, 10) + (data[10] === 'A' ? 'B' : 'A') + data.slice(11)
    const tampered = parseBundle(textOf({ ...bundle, media: [{ ...bundle.media[0]!, data: swapped }] }))
    await expect(decodeTransferMedia(tampered.media, nowIso(), nodeImageDecoder)).rejects.toThrow(MediaFileError)
  })

  it('целый файл без изображения или с лишним изображением отклоняется', async () => {
    const { instructionId } = await publishWithImages(a, [1, 2])
    const { bundle } = await exportInstruction(a, instructionId, 'instruction', false)
    expect(() => parseBundle(textOf({ ...bundle, media: bundle.media.slice(1) }))).toThrow(/нет изображения/)
    const other = await publishWithImages(a, [0])
    const extra = (await exportInstruction(a, other.instructionId, 'instruction', false)).bundle.media[0]!
    expect(() => parseBundle(textOf({ ...bundle, media: [...bundle.media, extra] }))).toThrow(/не ссылается ни одно действие/)
  })

  it('файл без изображений нельзя сохранить, если изображения нет в браузере', async () => {
    const { instructionId } = await publishWithImages(a)
    await a.media.clear()
    await expect(exportInstruction(a, instructionId, 'instruction', false)).rejects.toThrow(TransferFileError)
  })

  it('файлы формата 1 (до изображений) по-прежнему загружаются', async () => {
    const { instruction, draft } = await createInstruction(a)
    const saved = await saveDraft(a, { ...draft, title: 'Старый файл', steps: [createDraftStep('Возьмите миску.'), createDraftStep('Очистите банан.')] })
    const version = await publishDraft(a, saved)
    // Версия, опубликованная до изображений: без поля integrity.
    const { integrity: _rule, ...legacyVersion } = version
    const { computeVersionChecksum } = await import('../domain/checksum')
    const v1 = { ...legacyVersion, checksum: computeVersionChecksum(legacyVersion) }
    const { bundle } = await exportInstruction(a, instruction.id, 'instruction', false)
    const { media: _media, ...rest } = bundle
    const old = { ...rest, formatVersion: 1, versions: [v1] }
    const { plan } = await importText(b, JSON.stringify(old))
    expect(plan.add.versions).toHaveLength(1)
    expect(await b.versions.count()).toBe(1)
  })

  it('та же картинка на устройстве под другим id не мешает загрузке', async () => {
    const { instructionId } = await publishWithImages(a)
    await storeImage(b, await testImage(11))
    const { bundle } = await exportInstruction(a, instructionId, 'instruction', false)
    const { plan } = await importText(b, textOf(bundle))
    expect(plan.conflicts).toEqual([])
    expect(await b.media.count()).toBe(2)
    expect((await loadLibrary(b)).mediaMissingVersionIds.size).toBe(0)
  })

  it('расхождение изображения, появившееся после предпросмотра, отменяет всю запись', async () => {
    const { instructionId } = await publishWithImages(a)
    const { bundle } = await exportInstruction(a, instructionId, 'instruction', false)
    const parsed = parseBundle(textOf(bundle))
    const assets = await decodeTransferMedia(parsed.media, nowIso(), nodeImageDecoder)
    const plan = await planImport(b, parsed)
    // Другая вкладка успела записать другое содержимое под тем же id.
    const other = await testImage(99)
    await b.media.add({ id: parsed.media[0]!.id, mimeType: other.mimeType, width: other.width, height: other.height, byteSize: other.data.byteLength, contentHash: other.contentHash, data: other.data, createdAt: nowIso() })
    await expect(commitImport(b, parsed, plan, assets)).rejects.toThrow(ImportConflictError)
    expect(await b.versions.count()).toBe(0)
    expect(await b.instructions.count()).toBe(0)
    expect(await b.media.count()).toBe(1)
  })
})

describe('большой набор с изображениями: части', () => {
  it('сначала части с изображениями; версия появляется, только когда все её изображения на месте', async () => {
    const { instructionId, version } = await publishWithImages(a, [0, 1, 2], 3000)
    const { bundle } = await exportInstruction(a, instructionId, 'instruction', false)
    // Предел подобран так, чтобы в часть помещалось одно изображение.
    const base = textOf({ ...bundle, media: [] }).length + 200
    const files = packBundle(bundle, base + 4200)
    expect(files.length).toBe(3)
    for (const file of files) expect(file.bundle.media).toHaveLength(1)

    const first = await importText(b, files[0]!.text)
    expect(first.plan.waiting.versions).toEqual([1])
    expect(planTouchesInstruction(first.plan)).toBe(false)
    expect(await b.instructions.count()).toBe(0)
    expect(await b.versions.count()).toBe(0)
    expect(await b.media.count()).toBe(1)

    // Части с изображениями можно загружать в любом порядке.
    await importText(b, files[2]!.text)
    expect(await b.versions.count()).toBe(0)
    const last = await importText(b, files[1]!.text)
    expect(last.plan.add.versions.map((v) => v.id)).toEqual([version.id])
    expect((await loadLibrary(b)).mediaMissingVersionIds.size).toBe(0)
  })

  it('часть с испытаниями раньше частей с изображениями не загружается', async () => {
    const { instructionId, version } = await publishWithImages(a, [0, 1], 3000)
    await finishedTrial(a, version)
    const { bundle } = await exportInstruction(a, instructionId, 'results', false)
    const base = textOf({ ...bundle, media: [], sessions: [] }).length + 200
    const files = packBundle(bundle, base + 4200)
    const sessionPart = files.find((f) => f.bundle.sessions.length > 0)!
    expect(sessionPart.bundle.part!.index).toBe(files.length)
    const early = await importText(b, sessionPart.text)
    expect(early.plan.conflicts.join(' ')).toMatch(/Сначала загрузите части 1–/)
    expect(await b.sessions.count()).toBe(0)

    for (const file of files) await importText(b, file.text)
    expect(await b.sessions.count()).toBe(1)
    expect(await b.versions.count()).toBe(1)
  })
})

describe('резервная копия с изображениями', () => {
  it('копия содержит изображения и восстанавливает их; изображения сверяются по SHA-256', async () => {
    const { version } = await publishWithImages(a, [1, 2])
    const backup = await exportBackup(a)
    expect(backup.counts.images).toBe(2)
    expect(backup.files).toHaveLength(1)
    const file = parseBackup(backup.files[0]!.text)
    expect(file.formatVersion).toBe(2)
    const assets = await decodeTransferMedia(file.media, nowIso(), nodeImageDecoder)
    const plan = await planRestore(b, file)
    expect(plan.add.images).toBe(2)
    await commitRestore(b, file, plan, assets)
    const stored = (await b.versions.get(version.id))!
    for (const step of stored.steps.filter((s) => s.image)) expect((await readImage(b, step.image!)).status).toBe('ok')
  })

  it('правка изображения в файле копии замечается контрольной суммой', async () => {
    await publishWithImages(a)
    const { files } = await exportBackup(a)
    const raw = JSON.parse(files[0]!.text) as { media: Array<{ data: string }> }
    const data = raw.media[0]!.data
    raw.media[0]!.data = data.slice(0, 10) + (data[10] === 'A' ? 'B' : 'A') + data.slice(11)
    expect(() => parseBackup(JSON.stringify(raw))).toThrow(/изменена или повреждена/)
  })

  it('копии формата 1 (до изображений) по-прежнему восстанавливаются', async () => {
    const { instruction, draft } = await createInstruction(a)
    await saveDraft(a, { ...draft, title: 'Старая копия', steps: [createDraftStep('Возьмите миску.')] })
    const { files } = await exportBackup(a)
    const raw = JSON.parse(files[0]!.text) as { formatVersion: number; checksum: string; entries: unknown; media?: unknown }
    delete raw.media
    const old = { ...raw, formatVersion: 1, checksum: entriesChecksum(raw.entries) }
    const file = parseBackup(JSON.stringify(old))
    expect(file.media).toEqual([])
    await commitRestore(b, file, await planRestore(b, file))
    expect((await b.drafts.get(instruction.id))?.title).toBe('Старая копия')
  })

  it('без изображения версии полная копия не создаётся; неполная — только явно и с перечнем пропусков', async () => {
    await publishWithImages(a)
    await a.media.clear()
    await expect(exportBackup(a)).rejects.toThrow(/полную резервную копию/)
    const backup = await exportBackup(a, { allowIncomplete: true })
    expect(backup.entries).toHaveLength(0)
    expect(backup.files).toEqual([])
    expect(backup.ownInstructions).toBe(1)
    expect(backup.skipped[0]).toMatchObject({ scope: 'instruction', reason: expect.stringMatching(/нет изображения/) })
  })
})

describe('миграция схемы 4 → 5', () => {
  it('изображения сохраняются, одинаковый хеш под разными id теперь допустим', async () => {
    const name = `migrate-media-${crypto.randomUUID()}`
    const old = new Dexie(name)
    old.version(1).stores({ instructions: 'id, origin, updatedAt', versions: 'id, instructionId, &[instructionId+number]', drafts: 'instructionId' })
    old.version(2).stores({ sessions: 'id, instructionId, instructionVersionId, status, updatedAt' })
    old.version(3).stores({ issues: 'id, instructionId, &[instructionVersionId+stepId], status, updatedAt' })
    old.version(4).stores({ media: 'id, &contentHash, createdAt' })
    const image = await testImage(7)
    const record = { id: crypto.randomUUID(), mimeType: image.mimeType, width: image.width, height: image.height, byteSize: image.data.byteLength, contentHash: image.contentHash, data: image.data, createdAt: nowIso() }
    await old.table('media').add(record)
    old.close()

    const upgraded = new YasnoDatabase(name)
    expect(upgraded.verno).toBe(5)
    expect((await readImage(upgraded, { assetId: record.id, contentHash: record.contentHash })).status).toBe('ok')
    await upgraded.media.add({ ...record, id: crypto.randomUUID() })
    expect(await upgraded.media.where('contentHash').equals(record.contentHash).count()).toBe(2)
    await upgraded.delete()
  })
})
