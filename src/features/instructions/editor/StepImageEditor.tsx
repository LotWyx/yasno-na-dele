import { useId, useRef, useState } from 'react'
import { Button } from '../../../components/ui/Button'
import { AutoTextArea } from '../../../components/ui/Field'
import { cx } from '../../../components/ui/cx'
import { IconImage, IconSpinner, IconTrash } from '../../../components/ui/icons'
import { db } from '../../../db/database'
import { storeImage } from '../../../db/media'
import { MEDIA_LIMITS, type DraftStepImage } from '../../../domain/media'
import { ImageInputError, processImageFile } from '../../media/processImage'
import { StepImage } from '../../media/StepImage'

export const IMAGE_PRIVACY_NOTE =
  'Не добавляйте фотографии с личными данными участников или другой конфиденциальной информацией.'

type StepImageEditorProps = {
  stepId: string
  number: number
  image: DraftStepImage | undefined
  /** Ошибка публикации, относящаяся к описанию. */
  altError?: string
  onImage: (image: DraftStepImage | undefined) => void
  onAlt: (alt: string) => void
  registerAlt: (node: HTMLElement | null) => void
}

/**
 * Одно необязательное изображение шага. Файл обрабатывается в браузере (тип по содержимому,
 * поворот, уменьшение до 1600 px, без метаданных) и хранится только здесь. Описание обязательно.
 */
export function StepImageEditor({ stepId, number, image, altError, onImage, onAlt, registerAlt }: StepImageEditorProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ids = useId()
  const altId = `${ids}-alt`
  const hintId = `${ids}-hint`
  const errorId = `${ids}-error`
  const altLength = image?.alt.trim().length ?? 0
  const altTooLong = altLength > MEDIA_LIMITS.altMax

  const choose = () => {
    setError(null)
    inputRef.current?.click()
  }

  const onFile = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    setError(null)
    try {
      const processed = await processImageFile(file)
      const asset = await storeImage(db, processed)
      // Новое изображение — новое описание: прежнее могло описывать другую картинку.
      // Фокус на поле описания ставит редактор после отрисовки.
      onImage({ assetId: asset.id, contentHash: asset.contentHash, alt: '' })
    } catch (cause) {
      setError(
        cause instanceof ImageInputError
          ? cause.message
          : 'Не удалось сохранить изображение в браузере. Возможно, закончилось место. Попробуйте файл поменьше.',
      )
    } finally {
      setBusy(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  const input = (
    <input
      ref={inputRef}
      type="file"
      accept="image/jpeg,image/png,image/webp"
      className="sr-only"
      tabIndex={-1}
      aria-label={`Файл изображения к действию ${number}`}
      data-step-image-input={stepId}
      onChange={(e) => void onFile(e.target.files?.[0])}
    />
  )

  if (!image) {
    return (
      <div className="grid gap-1.5">
        {input}
        <Button
          variant="quiet"
          onClick={choose}
          disabled={busy}
          icon={busy ? <IconSpinner size={18} className="animate-spin" /> : <IconImage size={18} />}
          className="-ml-3 w-fit"
          aria-label={`Добавить изображение к действию ${number}`}
        >
          {busy ? 'Обрабатываем изображение…' : 'Добавить изображение'}
        </Button>
        {error && (
          <p role="alert" className="text-sm font-medium text-red-ink">
            {error}
          </p>
        )}
      </div>
    )
  }

  const shownError = altError ?? (altTooLong ? `Описание длиннее ${MEDIA_LIMITS.altMax} символов (${altLength}).` : null)
  return (
    <div className="grid gap-3 rounded-[var(--radius-lg)] border border-line bg-canvas p-3 sm:grid-cols-[auto_minmax(0,1fr)] sm:p-4">
      {input}
      <StepImage image={image} stepNumber={number} size="thumb" />
      <div className="grid min-w-0 gap-1.5">
        <div className="flex items-baseline justify-between gap-3">
          <label htmlFor={altId} className="text-sm font-semibold">
            Описание изображения <span className="font-normal text-ink-muted">— обязательно</span>
          </label>
          <span className={cx('text-xs tabular-nums', altTooLong ? 'font-medium text-red-ink' : 'text-ink-muted')}>
            {altLength} / {MEDIA_LIMITS.altMax}
          </span>
        </div>
        <AutoTextArea
          id={altId}
          value={image.alt}
          aria-required="true"
          aria-describedby={cx(hintId, shownError && errorId)}
          invalid={Boolean(shownError)}
          placeholder="Например: банан нарезан кружочками толщиной около сантиметра"
          textareaRef={registerAlt}
          onChange={(e) => onAlt(e.target.value)}
          className="text-sm"
        />
        {shownError && (
          <p id={errorId} className="text-sm font-medium text-red-ink">
            {shownError}
          </p>
        )}
        <p id={hintId} className="text-xs text-ink-muted">
          Опишите то, что важно для выполнения действия. Так его поймут и те, кто не видит изображение. {IMAGE_PRIVACY_NOTE}
        </p>
        <div className="-ml-3 flex flex-wrap gap-1">
          <Button variant="quiet" onClick={choose} disabled={busy} icon={busy ? <IconSpinner size={18} className="animate-spin" /> : <IconImage size={18} />}>
            {busy ? 'Обрабатываем…' : 'Заменить изображение'}
            <span className="sr-only"> к действию {number}</span>
          </Button>
          <Button variant="danger-quiet" onClick={() => onImage(undefined)} disabled={busy} icon={<IconTrash size={18} />}>
            Убрать изображение
            <span className="sr-only"> из действия {number}</span>
          </Button>
        </div>
        {error && (
          <p role="alert" className="text-sm font-medium text-red-ink">
            {error}
          </p>
        )}
      </div>
    </div>
  )
}
