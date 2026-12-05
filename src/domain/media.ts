import { z } from 'zod'

/**
 * Изображения шагов. Хранятся только в этом браузере (IndexedDB), никуда не отправляются.
 * Байты лежат отдельно от версии — в таблице media; шаг ссылается на них по id и SHA-256 содержимого.
 * Хеш входит в контрольную сумму версии, поэтому подмена картинки так же заметна, как подмена текста.
 */
export const MEDIA_LIMITS = {
  /** Исходный файл: больше — не читается (защита памяти телефона). */
  inputMaxBytes: 20 * 1024 * 1024,
  /** Длинная сторона после уменьшения. */
  maxSide: 1600,
  /**
   * Готовое изображение после обработки. 2,5 МиБ в base64 — около 3,4 МиБ: такое изображение
   * помещается в один файл переноса (4 МиБ) вместе с текстом версий.
   */
  storedMaxBytes: 2.5 * 1024 * 1024,
  altMax: 300,
} as const

export const MEDIA_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const
export const mediaMimeSchema = z.enum(MEDIA_MIME_TYPES)
export type MediaMime = z.infer<typeof mediaMimeSchema>

const sha256 = z.string().regex(/^[0-9a-f]{64}$/)

export const isArrayBuffer = (value: unknown): value is ArrayBuffer =>
  Object.prototype.toString.call(value) === '[object ArrayBuffer]'

/** Побайтовое сравнение. Синхронное: его можно выполнять внутри транзакции IndexedDB. */
export function sameBytes(a: ArrayBuffer, b: ArrayBuffer): boolean {
  if (a.byteLength !== b.byteLength) return false
  const x = new Uint8Array(a)
  const y = new Uint8Array(b)
  for (let i = 0; i < x.length; i += 1) if (x[i] !== y[i]) return false
  return true
}

/** Запись в таблице media. Неизменяема: на одно содержимое — одна запись. */
export const mediaAssetSchema = z.object({
  id: z.uuid(),
  mimeType: mediaMimeSchema,
  width: z.number().int().min(1).max(MEDIA_LIMITS.maxSide),
  height: z.number().int().min(1).max(MEDIA_LIMITS.maxSide),
  byteSize: z.number().int().min(1).max(MEDIA_LIMITS.storedMaxBytes),
  contentHash: sha256,
  data: z.custom<ArrayBuffer>(isArrayBuffer, 'Ожидались байты изображения'),
  createdAt: z.iso.datetime({ offset: true }),
})
export type MediaAsset = z.infer<typeof mediaAssetSchema>

/** Изображение шага опубликованной версии: описание обязательно. */
export const stepImageSchema = z.object({
  assetId: z.uuid(),
  contentHash: sha256,
  alt: z.string().trim().min(1).max(MEDIA_LIMITS.altMax),
})
export type StepImage = z.infer<typeof stepImageSchema>

/** Изображение шага черновика: описание может быть пустым, пока редактор работает. */
export const draftStepImageSchema = z.object({
  assetId: z.uuid(),
  contentHash: sha256,
  alt: z.string().max(MEDIA_LIMITS.altMax * 2),
})
export type DraftStepImage = z.infer<typeof draftStepImageSchema>

/** Тип по первым байтам файла, а не по имени или заявленному типу. SVG и прочее — null. */
export function detectImageType(bytes: Uint8Array): MediaMime | null {
  const at = (i: number) => bytes[i] ?? -1
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return 'image/jpeg'
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => at(i) === b)) return 'image/png'
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to))
  if (bytes.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
  return null
}

export async function sha256Hex(data: ArrayBuffer | Uint8Array): Promise<string> {
  const view = data instanceof Uint8Array ? data : new Uint8Array(data)
  // Копия в отдельный буфер: subtle.digest не принимает представления разделяемой памяти.
  const digest = await crypto.subtle.digest('SHA-256', view.slice())
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Совпадает ли содержимое записи с её хешем — признак, что байты не испорчены и не подменены. */
export async function isAssetIntact(asset: Pick<MediaAsset, 'data' | 'contentHash' | 'byteSize'>): Promise<boolean> {
  if (asset.data.byteLength !== asset.byteSize) return false
  return (await sha256Hex(asset.data)) === asset.contentHash
}

/** Размеры после уменьшения: длинная сторона не больше maxSide, пропорции сохраняются. */
export function fitWithin(width: number, height: number, maxSide: number = MEDIA_LIMITS.maxSide) {
  const scale = Math.min(1, maxSide / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/** Base64 для файлов переноса. Кусками: большой массив не переполняет стек. */
export function toBase64(data: ArrayBuffer): string {
  const bytes = new Uint8Array(data)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

export function fromBase64(text: string): ArrayBuffer {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes.buffer
}

export type ImageChange = 'added' | 'replaced' | 'removed' | 'alt'

/** Как изменилось изображение шага между двумя состояниями. null — не изменилось (или его нет в обоих). */
export function imageChange(
  before: { contentHash: string; alt: string } | null | undefined,
  after: { contentHash: string; alt: string } | null | undefined,
): ImageChange | null {
  if (!before && !after) return null
  if (!before) return 'added'
  if (!after) return 'removed'
  if (before.contentHash !== after.contentHash) return 'replaced'
  if (before.alt.trim().replace(/\s+/g, ' ') !== after.alt.trim().replace(/\s+/g, ' ')) return 'alt'
  return null
}

export const IMAGE_CHANGE_LABEL: Record<ImageChange, string> = {
  added: 'Добавлено изображение',
  replaced: 'Изображение заменено',
  removed: 'Изображение убрано',
  alt: 'Изменено описание изображения',
}

/* ───────────── Изображения в файлах переноса и резервных копиях ───────────── */

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/
const base64Length = (bytes: number) => Math.ceil(bytes / 3) * 4

/**
 * Изображение в файле: те же поля, что в базе, байты — в base64. В файле каждое изображение
 * записано один раз, шаги ссылаются на него по id и SHA-256. Дата сохранения не переносится:
 * на новом устройстве изображение получает свою.
 */
export const transferMediaSchema = z
  .object({
    id: z.uuid(),
    mimeType: mediaMimeSchema,
    width: z.number().int().min(1).max(MEDIA_LIMITS.maxSide),
    height: z.number().int().min(1).max(MEDIA_LIMITS.maxSide),
    byteSize: z.number().int().min(1).max(MEDIA_LIMITS.storedMaxBytes),
    contentHash: sha256,
    data: z.string().max(base64Length(MEDIA_LIMITS.storedMaxBytes)).regex(BASE64),
  })
  .refine((m) => m.data.length === base64Length(m.byteSize), 'Размер изображения не совпадает с его данными')
export type TransferMedia = z.infer<typeof transferMediaSchema>

/** Наибольшее число изображений в одном файле. */
export const TRANSFER_MEDIA_MAX = 500

export function toTransferMedia(asset: MediaAsset): TransferMedia {
  return {
    id: asset.id,
    mimeType: asset.mimeType,
    width: asset.width,
    height: asset.height,
    byteSize: asset.byteSize,
    contentHash: asset.contentHash,
    data: toBase64(asset.data),
  }
}

/** Изображение из файла повреждено или подменено: файл не загружается. */
export class MediaFileError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MediaFileError'
  }
}

/** Ширина и высота изображения. */
export type ImageSize = { width: number; height: number }

/**
 * Настоящее декодирование изображения (в браузере — `createImageBitmap`). Должно отклонить
 * (reject) байты, которые не являются корректным изображением, и вернуть фактические размеры.
 */
export type ImageDecoder = (data: ArrayBuffer, mimeType: MediaMime) => Promise<ImageSize>

/**
 * Размеры из заголовка файла: PNG (IHDR), JPEG (SOFn), WebP (VP8, VP8L, VP8X). Только чтение байтов,
 * без декодирования — чтобы не открывать изображение, которое заведомо больше допустимого.
 * null — заголовок не найден или не читается.
 */
export function readImageDimensions(bytes: Uint8Array, mimeType: MediaMime): ImageSize | null {
  const u8 = (i: number) => bytes[i] ?? 0
  const be16 = (i: number) => (u8(i) << 8) | u8(i + 1)
  const be32 = (i: number) => ((u8(i) << 24) >>> 0) + (u8(i + 1) << 16) + (u8(i + 2) << 8) + u8(i + 3)
  const le16 = (i: number) => u8(i) | (u8(i + 1) << 8)
  const le24 = (i: number) => u8(i) | (u8(i + 1) << 8) | (u8(i + 2) << 16)
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to))
  const size = (width: number, height: number) => (width > 0 && height > 0 ? { width, height } : null)

  if (mimeType === 'image/png') {
    if (bytes.length < 24 || ascii(12, 16) !== 'IHDR') return null
    return size(be32(16), be32(20))
  }
  if (mimeType === 'image/jpeg') {
    let i = 2
    while (i + 9 < bytes.length) {
      if (u8(i) !== 0xff) return null
      const marker = u8(i + 1)
      if (marker === 0xff) {
        i += 1
        continue
      }
      // Маркеры без длины.
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
        i += 2
        continue
      }
      // Конец изображения или начало данных раньше заголовка кадра — размеров нет.
      if (marker === 0xd9 || marker === 0xda) return null
      const length = be16(i + 2)
      if (length < 2) return null
      const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
      if (isFrame) return size(be16(i + 7), be16(i + 5))
      i += 2 + length
    }
    return null
  }
  // WebP
  if (bytes.length < 30 || ascii(0, 4) !== 'RIFF' || ascii(8, 12) !== 'WEBP') return null
  const chunk = ascii(12, 16)
  if (chunk === 'VP8 ') {
    if (u8(23) !== 0x9d || u8(24) !== 0x01 || u8(25) !== 0x2a) return null
    return size(le16(26) & 0x3fff, le16(28) & 0x3fff)
  }
  if (chunk === 'VP8L') {
    if (u8(20) !== 0x2f) return null
    const b1 = u8(21)
    const b2 = u8(22)
    const b3 = u8(23)
    const b4 = u8(24)
    return size(1 + (((b2 & 0x3f) << 8) | b1), 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6)))
  }
  if (chunk === 'VP8X') return size(1 + le24(24), 1 + le24(27))
  return null
}

/**
 * Раскодирует изображения файла и проверяет каждое до записи в базу:
 * 1) base64 читается; 2) тип — по содержимому; 3) размер в байтах совпадает; 4) SHA-256 совпадает;
 * 5) размеры из заголовка совпадают с записанными и не больше допустимых;
 * 6) изображение действительно декодируется, и его фактические размеры те же.
 * Байты не меняются: опубликованные версии ссылаются на этот SHA-256.
 * Вызывается до транзакции записи (хеш и декодирование асинхронные).
 */
export async function decodeTransferMedia(items: ReadonlyArray<TransferMedia>, now: string, decode: ImageDecoder): Promise<MediaAsset[]> {
  const assets: MediaAsset[] = []
  for (const item of items) {
    let data: ArrayBuffer
    try {
      data = fromBase64(item.data)
    } catch {
      throw new MediaFileError('Изображение в файле повреждено: его данные не читаются. Выберите другую копию файла.')
    }
    const bytes = new Uint8Array(data)
    const type = detectImageType(bytes.subarray(0, Math.min(16, bytes.length)))
    if (data.byteLength !== item.byteSize || type !== item.mimeType) {
      throw new MediaFileError('Изображение в файле повреждено: его размер или тип не совпадают с записанными. Выберите другую копию файла.')
    }
    if ((await sha256Hex(data)) !== item.contentHash) {
      throw new MediaFileError('Изображение в файле изменено или повреждено после сохранения. Выберите другую копию файла.')
    }
    const header = readImageDimensions(bytes, type)
    if (!header) {
      throw new MediaFileError('Изображение в файле повреждено: не удалось прочитать его размеры. Выберите другую копию файла.')
    }
    if (Math.max(header.width, header.height) > MEDIA_LIMITS.maxSide) {
      throw new MediaFileError(
        `Изображение в файле слишком большое: ${header.width} × ${header.height} пикселей. Допустимо не больше ${MEDIA_LIMITS.maxSide} пикселей по длинной стороне.`,
      )
    }
    if (header.width !== item.width || header.height !== item.height) {
      throw new MediaFileError('Изображение в файле повреждено: его размеры не совпадают с записанными. Выберите другую копию файла.')
    }
    let actual: ImageSize
    try {
      actual = await decode(data, type)
    } catch {
      throw new MediaFileError('Изображение в файле повреждено: браузер не смог его открыть. Выберите другую копию файла.')
    }
    if (actual.width !== item.width || actual.height !== item.height) {
      throw new MediaFileError('Изображение в файле повреждено: его размеры не совпадают с записанными. Выберите другую копию файла.')
    }
    assets.push(mediaAssetSchema.parse({ ...item, data, createdAt: now }))
  }
  return assets
}

/** Ссылки шагов на изображения (версии, черновик) — по одной на шаг. */
export type ImageRefWithPlace = { assetId: string; contentHash: string; where: string }

export function stepImageRefs(
  items: ReadonlyArray<{ label: string; steps: ReadonlyArray<{ image?: { assetId: string; contentHash: string } | undefined }> }>,
): ImageRefWithPlace[] {
  const refs: ImageRefWithPlace[] = []
  for (const item of items) {
    item.steps.forEach((step, index) => {
      if (step.image) refs.push({ assetId: step.image.assetId, contentHash: step.image.contentHash, where: `действие ${index + 1} ${item.label}` })
    })
  }
  return refs
}

/**
 * Изображения файла согласованы со ссылками шагов. `complete` — файл целый (не часть набора):
 * все нужные изображения в нём есть и лишних нет. В части набора изображение может лежать в другой части.
 */
export function checkMediaRefs(media: ReadonlyArray<TransferMedia>, refs: ReadonlyArray<ImageRefWithPlace>, complete: boolean): string[] {
  const problems: string[] = []
  const byId = new Map(media.map((m) => [m.id, m]))
  if (byId.size !== media.length) problems.push('В файле повторяются изображения.')
  for (const ref of refs) {
    const found = byId.get(ref.assetId)
    if (found && found.contentHash !== ref.contentHash) problems.push(`Изображение (${ref.where}) не совпадает с записанным в файле. Файл повреждён.`)
    else if (!found && complete) problems.push(`В файле нет изображения (${ref.where}). Проверьте, что выбраны все части файла.`)
  }
  if (complete) {
    const used = new Set(refs.map((r) => r.assetId))
    if (media.some((m) => !used.has(m.id))) problems.push('В файле есть изображение, на которое не ссылается ни одно действие.')
  }
  return problems
}
