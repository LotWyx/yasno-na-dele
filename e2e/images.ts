import { writeFile } from 'node:fs/promises'
import type { Browser } from '@playwright/test'

/**
 * Тестовые изображения создаются во время прогона (canvas в Chromium), без бинарных файлов в репозитории.
 * Все картинки — простые рисунки, не фотографии людей.
 */
export type ImageFixtures = {
  /** JPEG 2400 × 1200 с EXIF: поворот 6 (90°), вымышленная камера «SecretCam-Test» и блок GPS. */
  jpegWithExif: string
  /** PNG 800 × 600. */
  png: string
  /** Второй PNG — для замены. */
  pngOther: string
  webp: string
  svg: string
  /** Текст с расширением .jpg. */
  fakeJpg: string
  /** Обрезанный JPEG: верная сигнатура, но не декодируется. */
  brokenJpg: string
}

async function draw(browser: Browser, type: 'image/jpeg' | 'image/png' | 'image/webp', width: number, height: number, hue: number) {
  const page = await browser.newPage()
  const base64 = await page.evaluate(
    ({ type, width, height, hue }) => {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const c = canvas.getContext('2d')!
      c.fillStyle = `hsl(${hue} 60% 88%)`
      c.fillRect(0, 0, width, height)
      c.fillStyle = `hsl(${hue} 70% 40%)`
      // Метка «верх» в левом верхнем углу — по ней видно, учтён ли поворот.
      c.fillRect(0, 0, width / 4, height / 8)
      for (let i = 0; i < 6; i += 1) {
        c.beginPath()
        c.arc(width * (0.2 + i * 0.12), height * 0.6, Math.min(width, height) * 0.08, 0, Math.PI * 2)
        c.fill()
      }
      return canvas.toDataURL(type, 0.9).split(',')[1]!
    },
    { type, width, height, hue },
  )
  await page.close()
  return Buffer.from(base64, 'base64')
}

/** APP1 Exif: Orientation = 6, Make = «SecretCam-Test», ссылка на пустой GPS IFD. */
function exifSegment(): Buffer {
  const make = Buffer.from('SecretCam-Test\0', 'ascii')
  const entries = 3
  const ifdSize = 2 + entries * 12 + 4
  const makeOffset = 8 + ifdSize
  const gpsOffset = makeOffset + make.length
  const tiff = Buffer.alloc(gpsOffset + 2 + 12 + 4)
  tiff.write('MM', 0, 'ascii')
  tiff.writeUInt16BE(42, 2)
  tiff.writeUInt32BE(8, 4)
  let p = 8
  tiff.writeUInt16BE(entries, p)
  p += 2
  // Make (0x010f), ASCII
  tiff.writeUInt16BE(0x010f, p)
  tiff.writeUInt16BE(2, p + 2)
  tiff.writeUInt32BE(make.length, p + 4)
  tiff.writeUInt32BE(makeOffset, p + 8)
  p += 12
  // Orientation (0x0112), SHORT = 6
  tiff.writeUInt16BE(0x0112, p)
  tiff.writeUInt16BE(3, p + 2)
  tiff.writeUInt32BE(1, p + 4)
  tiff.writeUInt16BE(6, p + 8)
  p += 12
  // GPSInfo (0x8825), LONG offset
  tiff.writeUInt16BE(0x8825, p)
  tiff.writeUInt16BE(4, p + 2)
  tiff.writeUInt32BE(1, p + 4)
  tiff.writeUInt32BE(gpsOffset, p + 8)
  p += 12
  tiff.writeUInt32BE(0, p)
  make.copy(tiff, makeOffset)
  // GPS IFD: одна запись GPSVersionID — признак наличия координат в исходнике.
  tiff.writeUInt16BE(1, gpsOffset)
  tiff.writeUInt16BE(0x0000, gpsOffset + 2)
  tiff.writeUInt16BE(1, gpsOffset + 4)
  tiff.writeUInt32BE(4, gpsOffset + 6)
  tiff.writeUInt32BE(0x02020000, gpsOffset + 10)
  tiff.writeUInt32BE(0, gpsOffset + 14)
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'ascii'), tiff])
  const header = Buffer.alloc(4)
  header.writeUInt16BE(0xffe1, 0)
  header.writeUInt16BE(body.length + 2, 2)
  return Buffer.concat([header, body])
}

export async function makeImageFixtures(browser: Browser, dir: string): Promise<ImageFixtures> {
  const jpeg = await draw(browser, 'image/jpeg', 2400, 1200, 45)
  // EXIF вставляется сразу после SOI (FFD8).
  const withExif = Buffer.concat([jpeg.subarray(0, 2), exifSegment(), jpeg.subarray(2)])
  const files: Record<keyof ImageFixtures, [string, Buffer | string]> = {
    jpegWithExif: ['banana-exif.jpg', withExif],
    png: ['slices.png', await draw(browser, 'image/png', 800, 600, 95)],
    pngOther: ['slices-other.png', await draw(browser, 'image/png', 640, 640, 200)],
    webp: ['bowl.webp', await draw(browser, 'image/webp', 900, 600, 20)],
    svg: ['drawing.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>'],
    fakeJpg: ['not-an-image.jpg', 'Это текст, а не изображение.'],
    brokenJpg: ['broken.jpg', Buffer.concat([withExif.subarray(0, 300)])],
  }
  const result = {} as ImageFixtures
  for (const [key, [name, content]] of Object.entries(files) as Array<[keyof ImageFixtures, [string, Buffer | string]]>) {
    const path = `${dir}/${name}`
    await writeFile(path, content)
    result[key] = path
  }
  return result
}
