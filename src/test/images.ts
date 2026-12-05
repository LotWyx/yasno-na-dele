import { readImageDimensions, sha256Hex, type ImageDecoder } from '../domain/media'
import type { ProcessedImage } from '../db/media'

/**
 * Настоящие PNG для unit-тестов: корректный заголовок, CRC каждого блока, сжатые данные zlib
 * (несжатые deflate-блоки). Это вымышленные цветные узоры, не фотографии и не данные людей.
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function adler32(bytes: Uint8Array): number {
  let a = 1
  let b = 0
  for (const byte of bytes) {
    a = (a + byte) % 65521
    b = (b + a) % 65521
  }
  return ((b << 16) | a) >>> 0
}

const be32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]

function chunk(type: string, data: Uint8Array): number[] {
  const typed = new Uint8Array([...[...type].map((ch) => ch.charCodeAt(0)), ...data])
  return [...be32(data.length), ...typed, ...be32(crc32(typed))]
}

/** zlib-поток из несжатых deflate-блоков: корректный, но не уменьшающий данные. */
function zlibStored(raw: Uint8Array): Uint8Array {
  const out: number[] = [0x78, 0x01]
  for (let i = 0; i < raw.length || i === 0; i += 65535) {
    const block = raw.subarray(i, i + 65535)
    const last = i + 65535 >= raw.length ? 1 : 0
    out.push(last, block.length & 0xff, block.length >>> 8, ~block.length & 0xff, (~block.length >>> 8) & 0xff, ...block)
    if (raw.length === 0) break
  }
  out.push(...be32(adler32(raw)))
  return new Uint8Array(out)
}

/** PNG RGB width × height; узор зависит от `seed`, поэтому разные seed — разные байты. */
export function makePng(width: number, height: number, seed = 1): Uint8Array {
  const row = 1 + width * 3
  const raw = new Uint8Array(row * height)
  for (let y = 0; y < height; y += 1) {
    raw[y * row] = 0 // фильтр None
    for (let x = 0; x < width; x += 1) {
      const p = y * row + 1 + x * 3
      raw[p] = (seed * 37 + x * 5) & 0xff
      raw[p + 1] = (seed * 11 + y * 7) & 0xff
      raw[p + 2] = (seed * 53 + x * y) & 0xff
    }
  }
  const ihdr = new Uint8Array([...be32(width), ...be32(height), 8, 2, 0, 0, 0])
  return new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk('IHDR', ihdr),
    ...chunk('IDAT', zlibStored(raw)),
    ...chunk('IEND', new Uint8Array()),
  ])
}

/**
 * Обработанное изображение для storeImage. `approxBytes` — примерный размер файла: подбирается
 * высота при ширине 16 пикселей (каждая строка — 49 байт).
 */
export async function testImage(seed: number, approxBytes = 0): Promise<ProcessedImage> {
  const width = approxBytes > 0 ? 16 : 8
  const height = approxBytes > 0 ? Math.max(1, Math.min(1600, Math.round((approxBytes - 70) / 49))) : 6
  const bytes = makePng(width, height, seed)
  const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  return { data, mimeType: 'image/png', width, height, contentHash: await sha256Hex(data) }
}

/**
 * Декодер для Node (в браузере — createImageBitmap). PNG проверяется по-настоящему: все CRC,
 * распаковка IDAT (DecompressionStream) и точная длина строк. Для JPEG и WebP в Node доступен
 * только разбор заголовка — их настоящее декодирование проверяют e2e-тесты в Chromium.
 */
export const nodeImageDecoder: ImageDecoder = async (data, mimeType) => {
  const bytes = new Uint8Array(data)
  const size = readImageDimensions(bytes, mimeType)
  if (!size) throw new Error('Заголовок не читается')
  if (mimeType !== 'image/png') return size
  const view = new DataView(data)
  let offset = 8
  const idat: number[] = []
  let ended = false
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset)
    const typed = bytes.subarray(offset + 4, offset + 8 + length)
    if (typed.length !== length + 4 || offset + 12 + length > bytes.length) throw new Error('Блок PNG обрезан')
    if (crc32(typed) !== view.getUint32(offset + 8 + length)) throw new Error('CRC блока PNG не совпадает')
    const type = String.fromCharCode(...typed.subarray(0, 4))
    if (type === 'IDAT') idat.push(...typed.subarray(4))
    offset += 12 + length
    if (type === 'IEND') {
      ended = true
      break
    }
  }
  if (!ended || idat.length === 0) throw new Error('PNG без данных или без конца')
  const compressed = new Uint8Array(idat)
  const source = new ReadableStream<BufferSource>({
    start(controller) {
      controller.enqueue(compressed)
      controller.close()
    },
  })
  const stream = source.pipeThrough(new DecompressionStream('deflate'))
  const raw = new Uint8Array(await new Response(stream).arrayBuffer())
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[bytes[25] ?? -1]
  const depth = bytes[24] ?? 0
  if (!channels || depth !== 8) throw new Error('Этот тестовый декодер понимает только PNG с 8 битами на канал')
  if (raw.length !== size.height * (1 + size.width * channels)) throw new Error('Размер данных PNG не совпадает с размерами')
  return size
}
