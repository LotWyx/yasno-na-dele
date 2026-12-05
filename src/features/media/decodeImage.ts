import type { ImageDecoder } from '../../domain/media'

/**
 * Настоящее декодирование изображения в браузере. Отклоняет байты, которые браузер не может
 * открыть как изображение, и возвращает фактические размеры. Изображение никуда не отправляется.
 */
export const browserImageDecoder: ImageDecoder = async (data, mimeType) => {
  const blob = new Blob([data], { type: mimeType })
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob)
    try {
      return { width: bitmap.width, height: bitmap.height }
    } finally {
      bitmap.close()
    }
  }
  // Запасной путь для браузеров без createImageBitmap.
  const url = URL.createObjectURL(blob)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    return { width: image.naturalWidth, height: image.naturalHeight }
  } finally {
    URL.revokeObjectURL(url)
  }
}
