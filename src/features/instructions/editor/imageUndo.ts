import { db } from '../../../db/database'
import { readImage, restoreImageRecord } from '../../../db/media'
import type { MediaAsset } from '../../../domain/media'

type Ref = { assetId: string; contentHash: string }

/**
 * Готовит кнопку «Вернуть» для изображения, убранного из действия (или вместе с действием).
 *
 * Байты изображения читаются и сверяются по SHA-256 сразу, пока запись точно на месте, и хранятся
 * в памяти, пока доступна кнопка. Нажатие сначала возвращает в базу саму запись (если её за это
 * время удалили — например, явной очисткой в другой вкладке) и только потом ссылку в черновик.
 * Так «Вернуть» никогда не восстанавливает ссылку на изображение, которого нет.
 *
 * Возвращает функцию: `true` — изображение на месте, ссылку можно вернуть; `false` — не удалось.
 */
export function keepImageForUndo(ref: Ref): () => Promise<boolean> {
  const saved: Promise<MediaAsset | null> = readImage(db, ref)
    .then((state) => (state.status === 'ok' ? state.asset : null))
    .catch(() => null)
  return async () => {
    const asset = await saved
    try {
      if (asset) {
        await restoreImageRecord(db, asset)
        return true
      }
      // Изображение было недоступно уже в момент удаления: возвращаем ровно то состояние, что было.
      const state = await readImage(db, ref)
      return state.status !== 'missing'
    } catch {
      return false
    }
  }
}
