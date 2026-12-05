import { useEffect, useState } from 'react'
import { db } from '../../db/database'
import { readImage, type MediaState } from '../../db/media'
import type { MediaAsset } from '../../domain/media'

export type ImageRef = { assetId: string; contentHash: string }

export type StepImageState =
  | { status: 'loading' }
  | { status: 'ok'; url: string; width: number; height: number }
  | { status: 'missing' }
  | { status: 'corrupt' }

/**
 * Проверенные изображения за время работы страницы. Записи media неизменяемы, поэтому
 * однажды проверенное содержимое не пересчитывается. «Нет» и «повреждено» не запоминаются:
 * изображение может появиться после загрузки следующей части файла.
 *
 * Кэш ограничен по объёму и числу записей (V5-07): самые давно открытые изображения вытесняются.
 * Вытеснение не ломает показ: у каждого показанного изображения свой адрес blob:, а при следующем
 * открытии изображение снова читается из базы и сверяется по SHA-256.
 */
export const IMAGE_CACHE_MAX_BYTES = 24 * 1024 * 1024
export const IMAGE_CACHE_MAX_ITEMS = 48
const verified = new Map<string, Promise<MediaState>>()
/** Размер уже проверенных записей кэша; ещё не завершённые чтения сюда не попадают. */
const cachedBytes = new Map<string, number>()

function trimCache() {
  let total = 0
  for (const bytes of cachedBytes.values()) total += bytes
  // Map хранит порядок вставки: первые ключи — давно не открывавшиеся.
  for (const key of [...verified.keys()]) {
    if (total <= IMAGE_CACHE_MAX_BYTES && verified.size <= IMAGE_CACHE_MAX_ITEMS) break
    const bytes = cachedBytes.get(key)
    if (bytes === undefined) continue
    total -= bytes
    cachedBytes.delete(key)
    verified.delete(key)
  }
}

export function loadStepImage(ref: ImageRef): Promise<MediaState> {
  const key = `${ref.assetId}:${ref.contentHash}`
  const cached = verified.get(key)
  if (cached) {
    // Недавно открытое — в конец очереди вытеснения.
    verified.delete(key)
    verified.set(key, cached)
    return cached
  }
  const pending = readImage(db, ref).then((state) => {
    if (state.status !== 'ok') verified.delete(key)
    else if (verified.get(key) === pending) {
      cachedBytes.set(key, state.asset.byteSize)
      trimCache()
    }
    return state
  })
  verified.set(key, pending)
  return pending
}

/** Для тестов и диагностики: сколько изображений и байтов сейчас в кэше. */
export function imageCacheStats() {
  let bytes = 0
  for (const size of cachedBytes.values()) bytes += size
  return { items: verified.size, bytes }
}

/** Изображение шага для показа: проверяется по хешу, отдаётся как временный адрес blob:. */
export function useStepImage(ref: ImageRef | null | undefined): StepImageState {
  const assetId = ref?.assetId
  const contentHash = ref?.contentHash
  const key = assetId && contentHash ? `${assetId}:${contentHash}` : null
  // Результат помнит, к какой ссылке относится: при смене изображения до загрузки показывается «загрузка».
  const [loaded, setLoaded] = useState<{ key: string; state: StepImageState } | null>(null)

  useEffect(() => {
    if (!assetId || !contentHash) return
    const current = `${assetId}:${contentHash}`
    let cancelled = false
    let url: string | null = null
    loadStepImage({ assetId, contentHash })
      .then((result) => {
        if (cancelled) return
        if (result.status !== 'ok') {
          setLoaded({ key: current, state: { status: result.status } })
          return
        }
        url = urlOf(result.asset)
        setLoaded({ key: current, state: { status: 'ok', url, width: result.asset.width, height: result.asset.height } })
      })
      .catch(() => !cancelled && setLoaded({ key: current, state: { status: 'missing' } }))
    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [assetId, contentHash])

  return loaded && loaded.key === key ? loaded.state : { status: 'loading' }
}

function urlOf(asset: MediaAsset): string {
  return URL.createObjectURL(new Blob([asset.data], { type: asset.mimeType }))
}
