import { isArrayBuffer, isAssetIntact, mediaAssetSchema, sameBytes, type MediaAsset, type MediaMime } from '../domain/media'
import { createId, nowIso } from '../domain/ids'
import type { YasnoDatabase } from './database'

/** Изображение после обработки в браузере: уменьшено, без метаданных, с хешем содержимого. */
export type ProcessedImage = {
  data: ArrayBuffer
  mimeType: MediaMime
  width: number
  height: number
  contentHash: string
}

/**
 * Сохраняет изображение. Если такое же содержимое уже есть (тот же SHA-256 и те же байты) —
 * новая запись не создаётся, возвращается существующая: одинаковая картинка в двух шагах хранится один раз.
 *
 * Полю `contentHash` найденной записи не доверяем: её байты сравниваются с байтами нового
 * изображения (они уже сверены по SHA-256 до транзакции, сравнение внутри неё синхронное).
 * Если запись с тем же хешем повреждена, её содержимое восстанавливается проверенными байтами —
 * id и хеш, на которые ссылаются версии, не меняются.
 */
export async function storeImage(db: YasnoDatabase, image: ProcessedImage): Promise<MediaAsset> {
  const candidate = mediaAssetSchema.parse({
    id: createId(),
    mimeType: image.mimeType,
    width: image.width,
    height: image.height,
    byteSize: image.data.byteLength,
    contentHash: image.contentHash,
    data: image.data,
    createdAt: nowIso(),
  })
  if (!(await isAssetIntact(candidate))) throw new Error('Хеш изображения не совпадает с содержимым.')
  return db.transaction('rw', db.media, async () => {
    const sameHash = await db.media.where('contentHash').equals(candidate.contentHash).toArray()
    const intact = sameHash.find((raw) => recordMatches(raw, candidate))
    if (intact) return mediaAssetSchema.parse(intact)
    const damaged = sameHash[0] as { id?: unknown; createdAt?: unknown } | undefined
    if (damaged && typeof damaged.id === 'string') {
      const repaired = await replaceDamaged(db, damaged, candidate)
      if (repaired) return repaired
    }
    await db.media.add(candidate)
    return candidate
  })
}

/** Запись в базе содержит ровно эти проверенные байты (сравнение синхронное — можно внутри транзакции). */
function recordMatches(raw: unknown, asset: MediaAsset): boolean {
  const parsed = mediaAssetSchema.safeParse(raw)
  return (
    parsed.success &&
    parsed.data.contentHash === asset.contentHash &&
    parsed.data.mimeType === asset.mimeType &&
    parsed.data.byteSize === asset.byteSize &&
    sameBytes(parsed.data.data, asset.data)
  )
}

/**
 * Восстанавливает повреждённую запись проверенными байтами того же содержимого (тот же SHA-256).
 * Записи media неизменяемы (hook updating), поэтому это удаление и добавление с тем же id внутри
 * транзакции вызывающего. Возвращает восстановленную запись.
 */
async function replaceDamaged(db: YasnoDatabase, damaged: { id?: unknown; createdAt?: unknown }, verified: MediaAsset): Promise<MediaAsset | null> {
  if (typeof damaged.id !== 'string') return null
  const createdAt = typeof damaged.createdAt === 'string' ? damaged.createdAt : verified.createdAt
  const restored = mediaAssetSchema.safeParse({ ...verified, id: damaged.id, createdAt })
  if (!restored.success) return null
  await db.media.delete(damaged.id)
  await db.media.add(restored.data)
  return restored.data
}

/** Запись с этим id объявляет другое содержимое (другой хеш) — это не повреждение, а другое изображение. */
function otherContent(raw: unknown, asset: MediaAsset): boolean {
  const hash = (raw as { contentHash?: unknown }).contentHash
  return typeof hash === 'string' && hash !== asset.contentHash
}

/** На устройстве уже есть изображение с этим id, но с другим содержимым. Ничего не записано. */
export class MediaIdConflictError extends Error {
  constructor() {
    super('На этом устройстве под тем же идентификатором сохранено другое изображение.')
    this.name = 'MediaIdConflictError'
  }
}

/**
 * Возвращает в базу проверенное изображение (например, для кнопки «Вернуть»), если его записи
 * нет или её байты повреждены. Запись с тем же id и другим хешем не трогается — MediaIdConflictError.
 * `asset` должен быть уже сверен по SHA-256 (readImage или decodeTransferMedia).
 */
export async function restoreImageRecord(db: YasnoDatabase, asset: MediaAsset): Promise<'present' | 'added' | 'repaired'> {
  const verified = mediaAssetSchema.parse(asset)
  return db.transaction('rw', db.media, async () => {
    const raw = await db.media.get(verified.id)
    if (!raw) {
      await db.media.add(verified)
      return 'added'
    }
    if (recordMatches(raw, verified)) return 'present'
    if (otherContent(raw, verified)) throw new MediaIdConflictError()
    await replaceDamaged(db, raw, verified)
    return 'repaired'
  })
}

/**
 * Записывает изображения из файла внутри транзакции вызывающего: `add` — новых записей,
 * `repair` — записей, которые на устройстве есть, но их байты повреждены (сверено в плане синхронно).
 */
export async function writeVerifiedMedia(
  db: YasnoDatabase,
  add: ReadonlyArray<string>,
  repair: ReadonlyArray<string>,
  assets: ReadonlyArray<MediaAsset>,
): Promise<void> {
  if (add.length === 0 && repair.length === 0) return
  const byId = new Map(assets.map((a) => [a.id, a]))
  const pick = (id: string) => {
    const asset = byId.get(id)
    if (!asset) throw new Error('Изображение из файла не подготовлено к записи.')
    return asset
  }
  if (add.length > 0) await db.media.bulkAdd(add.map(pick))
  for (const id of repair) {
    const asset = pick(id)
    const raw = await db.media.get(id)
    if (!raw) await db.media.add(asset)
    else if (!recordMatches(raw, asset)) {
      if (otherContent(raw, asset)) throw new MediaIdConflictError()
      await replaceDamaged(db, raw, asset)
    }
  }
}

/**
 * Совпадает ли запись на устройстве с изображением из файла (байты из base64 файла).
 * Синхронно — вызывается внутри транзакции сверки. Хеш в записи — только метаданные: сравниваются байты.
 */
export function storedMatchesBytes(raw: unknown, bytes: ArrayBuffer, contentHash: string): boolean {
  const record = raw as { contentHash?: unknown; data?: unknown; byteSize?: unknown } | undefined
  return (
    record !== undefined &&
    record.contentHash === contentHash &&
    isArrayBuffer(record.data) &&
    record.byteSize === bytes.byteLength &&
    sameBytes(record.data, bytes)
  )
}

export type MediaState =
  | { status: 'ok'; asset: MediaAsset }
  /** Записи нет: ссылка есть, а изображения в этом браузере нет. */
  | { status: 'missing' }
  /** Запись есть, но её содержимое не совпадает с хешем из шага. */
  | { status: 'corrupt' }

/** Читает изображение и сверяет его содержимое с хешем, на который ссылается шаг. */
export async function readImage(db: YasnoDatabase, ref: { assetId: string; contentHash: string }): Promise<MediaState> {
  const raw = await db.media.get(ref.assetId)
  if (!raw) return { status: 'missing' }
  const parsed = mediaAssetSchema.safeParse(raw)
  if (!parsed.success || parsed.data.contentHash !== ref.contentHash) return { status: 'corrupt' }
  if (!(await isAssetIntact(parsed.data))) return { status: 'corrupt' }
  return { status: 'ok', asset: parsed.data }
}

export type MediaProblem = { stepId: string; status: 'missing' | 'corrupt' }

/** Проверяет все изображения версии или черновика (полностью, с пересчётом хеша). Пустой список — всё на месте. */
export async function checkStepImages(
  db: YasnoDatabase,
  steps: ReadonlyArray<{ stepId: string; image?: { assetId: string; contentHash: string } | undefined }>,
): Promise<MediaProblem[]> {
  const problems: MediaProblem[] = []
  for (const step of steps) {
    if (!step.image) continue
    const state = await readImage(db, step.image)
    if (state.status !== 'ok') problems.push({ stepId: step.stepId, status: state.status })
  }
  return problems
}

export class MediaUnavailableError extends Error {
  readonly problems: MediaProblem[]
  constructor(problems: MediaProblem[]) {
    super(
      problems.some((p) => p.status === 'corrupt')
        ? 'Изображение в действии повреждено: его содержимое не совпадает с сохранённым. Замените его или уберите.'
        : 'Изображения из действия нет в этом браузере. Добавьте его заново или уберите.',
    )
    this.name = 'MediaUnavailableError'
    this.problems = problems
  }
}

/**
 * Внутри транзакции: записи изображений на месте и с тем же хешем. Содержимое уже проверено
 * пересчётом SHA-256 до транзакции; записи media неизменяемы (hook updating), поэтому совпадение
 * id и хеша здесь означает то же содержимое.
 */
export async function assertImagesPresent(
  db: YasnoDatabase,
  steps: ReadonlyArray<{ stepId: string; image?: { assetId: string; contentHash: string } | undefined }>,
): Promise<void> {
  const problems: MediaProblem[] = []
  for (const step of steps) {
    if (!step.image) continue
    const raw = await db.media.get(step.image.assetId)
    if (!raw) problems.push({ stepId: step.stepId, status: 'missing' })
    else if ((raw as MediaAsset).contentHash !== step.image.contentHash) problems.push({ stepId: step.stepId, status: 'corrupt' })
  }
  if (problems.length > 0) throw new MediaUnavailableError(problems)
}

/** Изображения, нужные хотя бы одной версии или черновику. */
function referencedAssetIds(versions: ReadonlyArray<unknown>, drafts: ReadonlyArray<unknown>): Set<string> {
  const ids = new Set<string>()
  for (const item of [...versions, ...drafts]) {
    const steps = (item as { steps?: unknown }).steps
    if (!Array.isArray(steps)) continue
    for (const step of steps) {
      const assetId = (step as { image?: { assetId?: unknown } } | null)?.image?.assetId
      if (typeof assetId === 'string') ids.add(assetId)
    }
  }
  return ids
}

/*
 * Автоматической уборки изображений нет (V5.1). Раньше фото без ссылок удалялись при публикации
 * и удалении, но «без ссылки в базе» не значит «не нужно»: фото может ждать кнопки «Вернуть»
 * в открытом редакторе, продолжения загрузки файла по частям или правок, оставшихся на экране
 * в другой вкладке. Лучше оставить в браузере неиспользуемый файл, чем потерять фотографию.
 * Неиспользуемые изображения удаляются только явным действием на странице «Данные».
 */

export type UnusedMedia = { ids: string[]; bytes: number }

/** Изображения, на которые сейчас не ссылается ни одна версия и ни один черновик. Только чтение. */
export async function findUnusedMedia(db: YasnoDatabase): Promise<UnusedMedia> {
  return db.transaction('r', [db.versions, db.drafts, db.media], async () => {
    const [versions, drafts] = await Promise.all([db.versions.toArray(), db.drafts.toArray()])
    const keep = referencedAssetIds(versions, drafts)
    const ids: string[] = []
    let bytes = 0
    await db.media.each((raw) => {
      const record = raw as { id?: unknown; byteSize?: unknown }
      if (typeof record.id !== 'string' || keep.has(record.id)) return
      ids.push(record.id)
      bytes += typeof record.byteSize === 'number' ? record.byteSize : 0
    })
    return { ids: ids.sort(), bytes }
  })
}

/**
 * Удаляет неиспользуемые изображения по явному решению пользователя. Удаляются только те из
 * `confirmed`, на которые и сейчас (внутри транзакции) не ссылается ни одна версия и ни один черновик.
 * Возвращает число удалённых записей.
 */
export async function deleteUnusedMedia(db: YasnoDatabase, confirmed: ReadonlyArray<string>): Promise<number> {
  return db.transaction('rw', [db.versions, db.drafts, db.media], async () => {
    const [versions, drafts] = await Promise.all([db.versions.toArray(), db.drafts.toArray()])
    const keep = referencedAssetIds(versions, drafts)
    const ids = confirmed.filter((id) => !keep.has(id))
    if (ids.length > 0) await db.media.bulkDelete(ids)
    return ids.length
  })
}
