import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parseBackup } from '../domain/backup'
import { createDraftStep, updateStepImage } from '../domain/draft'
import { nowIso } from '../domain/ids'
import {
  decodeTransferMedia,
  MediaFileError,
  readImageDimensions,
  sha256Hex,
  toBase64,
  type MediaAsset,
  type TransferMedia,
} from '../domain/media'
import { packBundle, parseBundle } from '../domain/transfer'
import { makePng, nodeImageDecoder, testImage } from '../test/images'
import { BackupIncompleteError, collectBackup, commitRestore, exportBackup, planRestore } from './backup'
import { YasnoDatabase } from './database'
import { deleteUnusedMedia, findUnusedMedia, readImage, restoreImageRecord, storeImage } from './media'
import {
  checkAfterFailedPublish,
  createInstruction,
  deleteInstruction,
  discardDraft,
  loadLibrary,
  openDraft,
  publishDraft,
  saveDraft,
} from './repository'
import { commitImport, exportInstruction, planHasChanges, planImport } from './transfer'

/**
 * Регрессии аудита V5 (Codex): V5-01…V5-05, V5-07. Все изображения — настоящие PNG-байты
 * (вымышленные узоры), все записи — настоящие транзакции Dexie над IndexedDB в памяти.
 */

let a: YasnoDatabase
let b: YasnoDatabase
beforeEach(() => {
  a = new YasnoDatabase(`v51-a-${crypto.randomUUID()}`)
  b = new YasnoDatabase(`v51-b-${crypto.randomUUID()}`)
})
afterEach(async () => {
  a.close()
  b.close()
  await a.delete()
  await b.delete()
})

const DAY = 24 * 60 * 60_000
const refOf = (asset: { id: string; contentHash: string }) => ({ assetId: asset.id, contentHash: asset.contentHash })
const longAgo = () => new Date(Date.now() - 30 * DAY).toISOString()

/** SHA-256 байтов, которые реально лежат в базе под этим id (не поле contentHash). */
async function storedSha(db: YasnoDatabase, id: string): Promise<string | null> {
  const raw = (await db.media.get(id)) as { data?: ArrayBuffer } | undefined
  return raw?.data ? sha256Hex(raw.data) : null
}

/** Подмена байтов записи в обход приложения: id, хеш и размеры прежние (как повреждение диска). */
async function corruptBytes(db: YasnoDatabase, id: string) {
  const raw = (await db.media.get(id))!
  const bytes = new Uint8Array(raw.data.slice(0))
  bytes[bytes.length - 20] = bytes[bytes.length - 20]! ^ 0xff
  await db.media.delete(id)
  await db.media.add({ ...raw, data: bytes.buffer })
}

/** Изображение, сохранённое «давно»: запись с датой создания месяц назад. */
async function oldImage(db: YasnoDatabase, seed: number): Promise<MediaAsset> {
  const image = await testImage(seed)
  const asset: MediaAsset = {
    id: crypto.randomUUID(),
    mimeType: image.mimeType,
    width: image.width,
    height: image.height,
    byteSize: image.data.byteLength,
    contentHash: image.contentHash,
    data: image.data,
    createdAt: longAgo(),
  }
  await db.media.add(asset)
  return asset
}

async function publishPlain(db: YasnoDatabase, title: string) {
  const { draft } = await createInstruction(db)
  const saved = await saveDraft(db, { ...draft, title, steps: [createDraftStep('Возьмите миску.'), createDraftStep('Поставьте её на стол.')] })
  return publishDraft(db, saved)
}

async function publishWithImage(db: YasnoDatabase, seed: number, title = 'Десерт') {
  const { instruction, draft } = await createInstruction(db)
  const asset = await storeImage(db, await testImage(seed))
  const steps = [createDraftStep('Возьмите банан.'), createDraftStep('Нарежьте банан кружочками.')]
  const withImage = updateStepImage(steps, steps[1]!.stepId, { assetId: asset.id, contentHash: asset.contentHash, alt: 'Кружочки банана на доске' })
  const version = await publishDraft(db, await saveDraft(db, { ...draft, title, steps: withImage }))
  return { instructionId: instruction.id, version, asset }
}

async function importText(db: YasnoDatabase, text: string) {
  const bundle = parseBundle(text)
  const assets = await decodeTransferMedia(bundle.media, nowIso(), nodeImageDecoder)
  const plan = await planImport(db, bundle)
  if (plan.conflicts.length > 0 || !planHasChanges(plan)) return plan
  return commitImport(db, bundle, plan, assets)
}

describe('V5-01: изображения не удаляются автоматически', () => {
  it('старое фото, «Убрать», публикация другой инструкции, «Вернуть», перезагрузка — байты целы', async () => {
    const asset = await oldImage(a, 1)
    const { instruction, draft } = await createInstruction(a)
    const steps = [createDraftStep('Возьмите банан.'), createDraftStep('Нарежьте банан.')]
    const ref = { assetId: asset.id, contentHash: asset.contentHash, alt: 'Банан на доске' }
    let saved = await saveDraft(a, { ...draft, title: 'Десерт', steps: updateStepImage(steps, steps[1]!.stepId, ref) })

    // «Убрать»: черновик сохранён без ссылки — изображение ни на что не ссылается.
    saved = await saveDraft(a, { ...saved, steps: updateStepImage(saved.steps, steps[1]!.stepId, undefined) })
    // Несвязанные действия в «другой вкладке»: публикация, удаление черновика и инструкции.
    await publishPlain(a, 'Чай')
    const other = await createInstruction(a)
    await discardDraft(a, other.instruction.id)
    const third = await publishPlain(a, 'Бутерброд')
    await deleteInstruction(a, third.instructionId)

    // «Вернуть»: ссылка возвращается в черновик.
    saved = await saveDraft(a, { ...saved, steps: updateStepImage(saved.steps, steps[1]!.stepId, ref) })
    // «Перезагрузка»: новое соединение с той же базой.
    a.close()
    const reopened = new YasnoDatabase(a.name)
    expect((await readImage(reopened, ref)).status).toBe('ok')
    expect(await storedSha(reopened, asset.id)).toBe(asset.contentHash)
    expect((await reopened.drafts.get(instruction.id))!.steps[1]!.image?.assetId).toBe(asset.id)
    reopened.close()
    a = new YasnoDatabase(a.name)
  })

  it('«Вернуть» возвращает запись изображения, даже если её явно удалили, пока кнопка была доступна', async () => {
    const asset = await storeImage(a, await testImage(2))
    const state = await readImage(a, refOf(asset))
    expect(state.status).toBe('ok')
    const kept = state.status === 'ok' ? state.asset : null
    // Явная очистка неиспользуемых в другой вкладке.
    await deleteUnusedMedia(a, (await findUnusedMedia(a)).ids)
    expect(await a.media.get(asset.id)).toBeUndefined()
    expect(await restoreImageRecord(a, kept!)).toBe('added')
    expect(await storedSha(a, asset.id)).toBe(asset.contentHash)
    expect(await restoreImageRecord(a, kept!)).toBe('present')
  })

  it('незавершённая загрузка по частям: изображения первой части переживают другие действия', async () => {
    const { instruction, draft } = await createInstruction(a)
    let steps = ['Возьмите миску.', 'Очистите банан.', 'Нарежьте банан.'].map((t) => createDraftStep(t))
    for (const index of [1, 2]) {
      const asset = await storeImage(a, await testImage(30 + index, 3000))
      steps = updateStepImage(steps, steps[index]!.stepId, { assetId: asset.id, contentHash: asset.contentHash, alt: `Рисунок ${index}` })
    }
    const version = await publishDraft(a, await saveDraft(a, { ...draft, title: 'Десерт', steps }))
    const { bundle } = await exportInstruction(a, instruction.id, 'instruction', false)
    const files = packBundle(bundle, JSON.stringify({ ...bundle, media: [] }).length + 200 + 4200)
    expect(files.length).toBe(2)

    // Только первая часть: её изображение сохранено, версия ждёт второе.
    await importText(b, files[0]!.text)
    const firstId = files[0]!.bundle.media[0]!.id
    expect(await b.versions.count()).toBe(0)
    // Эквивалент «прошла неделя» + несвязанные действия, которые раньше вызывали уборку.
    const raw = (await b.media.get(firstId))!
    await b.media.delete(firstId)
    await b.media.add({ ...raw, createdAt: longAgo() })
    await publishPlain(b, 'Чай')
    const extra = await publishPlain(b, 'Каша')
    await deleteInstruction(b, extra.instructionId)
    expect(await storedSha(b, firstId)).toBe(files[0]!.bundle.media[0]!.contentHash)

    await importText(b, files[1]!.text)
    expect(await b.versions.get(version.id)).toBeTruthy()
    expect((await loadLibrary(b)).mediaMissingVersionIds.size).toBe(0)
    for (const item of bundle.media) expect(await storedSha(b, item.id)).toBe(item.contentHash)
  })

  it('явная очистка не удаляет изображение, на которое черновик сослался после подсчёта', async () => {
    const asset = await storeImage(a, await testImage(4))
    const unused = await findUnusedMedia(a)
    expect(unused.ids).toEqual([asset.id])
    const { draft } = await createInstruction(a)
    const steps = [createDraftStep('Раз.')]
    await saveDraft(a, { ...draft, steps: updateStepImage(steps, steps[0]!.stepId, { assetId: asset.id, contentHash: asset.contentHash, alt: '' }) })
    expect(await deleteUnusedMedia(a, unused.ids)).toBe(0)
    expect(await storedSha(a, asset.id)).toBe(asset.contentHash)
  })
})

describe('V5-03: резервная копия не бывает молча неполной', () => {
  it('порча изображения после предпросмотра: полная копия не создаётся, состав — по свежим данным', async () => {
    const withImage = await publishWithImage(a, 5, 'Десерт')
    await publishPlain(a, 'Чай')
    const before = await collectBackup(a)
    expect(before.complete).toBe(true)
    expect(before.counts.instructions).toBe(2)

    await corruptBytes(a, withImage.asset.id)
    const failure = await exportBackup(a).catch((e: unknown) => e)
    expect(failure).toBeInstanceOf(BackupIncompleteError)
    const fresh = (failure as BackupIncompleteError).preview
    expect(fresh.counts.instructions).toBe(1)
    expect(fresh.skipped).toEqual([expect.objectContaining({ title: 'Десерт', scope: 'instruction', reason: expect.stringMatching(/повреждено/) })])

    // Неполная копия — отдельное явное действие; в файле перечень пропусков, состав = сводке.
    const partial = await exportBackup(a, { allowIncomplete: true })
    expect(partial.files).toHaveLength(1)
    const json = JSON.parse(partial.files[0]!.text) as { entries: Array<{ instruction: { title: string } }>; omitted: unknown[] }
    expect(json.entries.map((e) => e.instruction.title)).toEqual(['Чай'])
    expect(json.omitted).toEqual([{ title: 'Десерт', reason: expect.stringMatching(/повреждено/) }])
    expect(partial.counts.instructions).toBe(json.entries.length)
  })

  it('проблема только с изображением черновика — не входит лишь черновик, версии и история сохраняются', async () => {
    const { instructionId } = await publishWithImage(a, 6)
    const draft = await openDraft(a, instructionId)
    const extra = await storeImage(a, await testImage(60))
    const steps = updateStepImage(draft.steps, draft.steps[0]!.stepId, { assetId: extra.id, contentHash: extra.contentHash, alt: 'Миска' })
    await saveDraft(a, { ...draft, steps })
    await a.media.delete(extra.id)
    const preview = await collectBackup(a)
    expect(preview.complete).toBe(false)
    expect(preview.entries).toHaveLength(1)
    expect(preview.entries[0]!.draft).toBeNull()
    expect(preview.entries[0]!.versions).toHaveLength(1)
    expect(preview.skipped).toEqual([expect.objectContaining({ scope: 'part', reason: expect.stringMatching(/Черновик не войдёт/) })])
  })

  it('исправная копия с изображением: полная, восстанавливается в чистую базу с теми же байтами', async () => {
    const { version, asset } = await publishWithImage(a, 7)
    const backup = await exportBackup(a)
    expect(backup.complete).toBe(true)
    const file = parseBackup(backup.files[0]!.text)
    expect(file.omitted).toBeUndefined()
    const assets = await decodeTransferMedia(file.media, nowIso(), nodeImageDecoder)
    await commitRestore(b, file, await planRestore(b, file), assets)
    expect(await b.versions.get(version.id)).toBeTruthy()
    expect(await storedSha(b, asset.id)).toBe(asset.contentHash)
  })
})

describe('V5-02: повреждённая запись на устройстве не считается исправной', () => {
  it('повторный импорт видит порчу и восстанавливает байты из проверенного файла', async () => {
    const { instructionId, asset } = await publishWithImage(a, 8)
    const { bundle } = await exportInstruction(a, instructionId, 'instruction', false)
    const text = JSON.stringify(bundle)
    await importText(b, text)
    await corruptBytes(b, asset.id)
    expect((await readImage(b, refOf(asset))).status).toBe('corrupt')

    const plan = await planImport(b, parseBundle(text))
    expect(plan.repair.media).toEqual([asset.id])
    expect(plan.same.media).toBe(0)
    expect(planHasChanges(plan)).toBe(true)
    await importText(b, text)
    expect(await storedSha(b, asset.id)).toBe(asset.contentHash)
    expect((await readImage(b, refOf(asset))).status).toBe('ok')
    // Теперь — действительно «всё уже есть».
    const again = await planImport(b, parseBundle(text))
    expect(again.repair.media).toEqual([])
    expect(planHasChanges(again)).toBe(false)
  })

  it('восстановление резервной копии чинит повреждённое изображение, а не считает его имеющимся', async () => {
    const { asset } = await publishWithImage(a, 9)
    const text = (await exportBackup(a)).files[0]!.text
    const file = parseBackup(text)
    const assets = await decodeTransferMedia(file.media, nowIso(), nodeImageDecoder)
    await commitRestore(b, file, await planRestore(b, file), assets)
    await corruptBytes(b, asset.id)

    const plan = await planRestore(b, file)
    expect(plan.repairImages).toEqual([asset.id])
    expect(plan.same.images).toBe(0)
    await commitRestore(b, file, plan, assets)
    expect(await storedSha(b, asset.id)).toBe(asset.contentHash)
  })

  it('повторная загрузка того же фото не возвращает повреждённую запись', async () => {
    const image = await testImage(10)
    const first = await storeImage(a, image)
    await corruptBytes(a, first.id)
    const again = await storeImage(a, await testImage(10))
    expect(again.id).toBe(first.id)
    expect(await storedSha(a, again.id)).toBe(image.contentHash)
    expect((await readImage(a, refOf(again))).status).toBe('ok')
  })

  it('запись с тем же id, но другим хешем — конфликт, а не «починка»', async () => {
    const { instructionId, asset } = await publishWithImage(a, 11)
    const { bundle } = await exportInstruction(a, instructionId, 'instruction', false)
    const other = await testImage(12)
    await b.media.add({ id: asset.id, mimeType: other.mimeType, width: other.width, height: other.height, byteSize: other.data.byteLength, contentHash: other.contentHash, data: other.data, createdAt: nowIso() })
    const plan = await planImport(b, parseBundle(JSON.stringify(bundle)))
    expect(plan.conflicts.join(' ')).toMatch(/Изображение в файле отличается/)
    expect(plan.repair.media).toEqual([])
    expect(await storedSha(b, asset.id)).toBe(other.contentHash)
  })
})

describe('V5-04: изображения из файла действительно декодируются', () => {
  async function media(bytes: Uint8Array, override: Partial<TransferMedia> = {}): Promise<TransferMedia> {
    const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
    const size = readImageDimensions(bytes, 'image/png') ?? { width: 1, height: 1 }
    return {
      id: crypto.randomUUID(),
      mimeType: 'image/png',
      width: size.width,
      height: size.height,
      byteSize: data.byteLength,
      contentHash: await sha256Hex(data),
      data: toBase64(data),
      ...override,
    }
  }
  const decode = (item: TransferMedia) => decodeTransferMedia([item], nowIso(), nodeImageDecoder)

  it('правильный PNG принимается', async () => {
    const [asset] = await decode(await media(makePng(12, 9, 3)))
    expect(asset).toMatchObject({ width: 12, height: 9 })
  })

  it('PNG только из сигнатуры отклоняется', async () => {
    await expect(decode(await media(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))).rejects.toThrow(MediaFileError)
  })

  it('ложные размеры отклоняются', async () => {
    await expect(decode(await media(makePng(64, 8, 4), { width: 1, height: 1 }))).rejects.toThrow(/размеры не совпадают/)
  })

  it('изображение больше допустимого отклоняется до декодирования', async () => {
    const tall = makePng(2, 2000, 5)
    let decoded = false
    const item = await media(tall, { width: 2, height: 1600 })
    await expect(
      decodeTransferMedia([item], nowIso(), async () => {
        decoded = true
        return { width: 2, height: 2000 }
      }),
    ).rejects.toThrow(/слишком большое/)
    expect(decoded).toBe(false)
  })

  it('несовпадающий SHA-256 отклоняется', async () => {
    await expect(decode(await media(makePng(8, 8, 6), { contentHash: 'a'.repeat(64) }))).rejects.toThrow(/изменено или повреждено/)
  })

  it('повреждённые байты при верном SHA-256 отклоняются декодированием', async () => {
    const broken = makePng(8, 8, 7)
    broken[60] = broken[60]! ^ 0xff // внутри IDAT: CRC блока больше не сходится
    await expect(decode(await media(broken))).rejects.toThrow(/не смог его открыть/)
  })

  it('заголовки JPEG и WebP читаются без декодирования', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x58, 0x03, 0x20, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
    expect(readImageDimensions(jpeg, 'image/jpeg')).toEqual({ width: 800, height: 600 })
    const webp = new Uint8Array(30)
    webp.set(new TextEncoder().encode('RIFF'), 0)
    webp.set(new TextEncoder().encode('WEBPVP8X'), 8)
    webp.set([0x1f, 0x03, 0x00, 0x57, 0x02, 0x00], 24) // 800 × 600
    expect(readImageDimensions(webp, 'image/webp')).toEqual({ width: 800, height: 600 })
  })
})

describe('V5-05: после отказа публикации сообщение опирается на проверку базы', () => {
  it('отказ записи версии: версия не опубликована, черновик подтверждён; повторная попытка проходит', async () => {
    const { instruction, draft } = await createInstruction(a)
    const saved = await saveDraft(a, { ...draft, title: 'Чай', steps: [createDraftStep('Налейте воду.'), createDraftStep('Включите чайник.')] })
    const failOnce = () => {
      throw new DOMException('The transaction was aborted, so the request cannot be fulfilled.', 'AbortError')
    }
    a.versions.hook('creating', failOnce)
    await expect(publishDraft(a, saved)).rejects.toThrow()
    a.versions.hook('creating').unsubscribe(failOnce)
    expect(await a.versions.count()).toBe(0)
    expect(await checkAfterFailedPublish(a, saved)).toEqual({ kind: 'draft-kept' })
    const version = await publishDraft(a, saved)
    expect(version.number).toBe(1)
    expect(await a.drafts.get(instruction.id)).toBeUndefined()
  })
})

describe('V5-07: кэш изображений ограничен', () => {
  it('после множества открытых изображений в памяти остаётся не больше предела', async () => {
    const { db } = await import('./database')
    const { loadStepImage, imageCacheStats, IMAGE_CACHE_MAX_ITEMS, IMAGE_CACHE_MAX_BYTES } = await import('../features/media/useStepImage')
    const refs = []
    for (let i = 0; i < IMAGE_CACHE_MAX_ITEMS + 12; i += 1) refs.push(await storeImage(db, await testImage(1000 + i)))
    for (const ref of refs) expect((await loadStepImage(refOf(ref))).status).toBe('ok')
    const stats = imageCacheStats()
    expect(stats.items).toBeLessThanOrEqual(IMAGE_CACHE_MAX_ITEMS)
    expect(stats.bytes).toBeLessThanOrEqual(IMAGE_CACHE_MAX_BYTES)
    // Вытесненное изображение снова читается и проверяется.
    expect((await loadStepImage(refOf(refs[0]!))).status).toBe('ok')
    await db.media.clear()
  })
})
