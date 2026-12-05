import type { ProcessedImage } from '../../db/media'
import { detectImageType, fitWithin, MEDIA_LIMITS, sha256Hex, type MediaMime } from '../../domain/media'

/** Понятная причина, почему изображение не добавлено. */
export class ImageInputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ImageInputError'
  }
}

const MB = 1024 * 1024

/**
 * Готовит фото для шага прямо в браузере, ничего не отправляя:
 * 1) тип определяется по содержимому файла (JPEG, PNG, WebP; SVG и остальное — отказ);
 * 2) изображение декодируется с учётом поворота из EXIF;
 * 3) длинная сторона уменьшается до 1600 px;
 * 4) картинка перерисовывается заново — метаданные (EXIF: место съёмки, камера, дата) не переносятся;
 * 5) считается SHA-256 готовых байтов.
 */
export async function processImageFile(file: File): Promise<ProcessedImage> {
  if (file.size === 0) throw new ImageInputError('Файл пустой. Выберите другое изображение.')
  if (file.size > MEDIA_LIMITS.inputMaxBytes) {
    throw new ImageInputError(`Файл больше ${MEDIA_LIMITS.inputMaxBytes / MB} МБ. Выберите фото поменьше.`)
  }
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer())
  const sourceType = detectImageType(head)
  if (!sourceType) {
    const looksSvg = /svg/i.test(file.type) || /\.svg$/i.test(file.name)
    throw new ImageInputError(
      looksSvg
        ? 'SVG не поддерживается: подходят фотографии и картинки JPEG, PNG или WebP.'
        : 'Это не изображение JPEG, PNG или WebP. Выберите фото в одном из этих форматов.',
    )
  }

  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    throw new ImageInputError('Изображение повреждено или не открывается. Выберите другой файл.')
  }
  try {
    const size = fitWithin(bitmap.width, bitmap.height)
    const canvas = document.createElement('canvas')
    canvas.width = size.width
    canvas.height = size.height
    const context = canvas.getContext('2d')
    if (!context) throw new ImageInputError('Браузер не смог обработать изображение. Попробуйте другой файл.')

    // PNG остаётся PNG (схемы, снимки экрана), если не слишком большой; остальное — JPEG.
    const encode = async (type: MediaMime, quality?: number) => {
      context.clearRect(0, 0, size.width, size.height)
      if (type === 'image/jpeg') {
        // У JPEG нет прозрачности: прозрачные места — белые, как на бумаге.
        context.fillStyle = '#ffffff'
        context.fillRect(0, 0, size.width, size.height)
      }
      context.imageSmoothingQuality = 'high'
      context.drawImage(bitmap, 0, 0, size.width, size.height)
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality))
      if (!blob) throw new ImageInputError('Браузер не смог сохранить изображение. Попробуйте другой файл.')
      return blob
    }
    const attempts: Array<[MediaMime, number | undefined]> =
      sourceType === 'image/png'
        ? [['image/png', undefined], ['image/jpeg', 0.85], ['image/jpeg', 0.7]]
        : [['image/jpeg', 0.85], ['image/jpeg', 0.7]]
    for (const [type, quality] of attempts) {
      const blob = await encode(type, quality)
      const data = await blob.arrayBuffer()
      // Проверяем, что получилось именно то, что заказано (браузер мог подменить формат).
      const actual = detectImageType(new Uint8Array(data, 0, Math.min(16, data.byteLength)))
      if (!actual || data.byteLength > MEDIA_LIMITS.storedMaxBytes) continue
      return { data, mimeType: actual, width: size.width, height: size.height, contentHash: await sha256Hex(data) }
    }
    throw new ImageInputError('Изображение слишком подробное и после уменьшения всё ещё велико. Выберите другое фото.')
  } finally {
    bitmap.close()
  }
}
