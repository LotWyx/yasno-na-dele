import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '../../components/ui/Button'
import { cx } from '../../components/ui/cx'
import { IconAlert, IconClose, IconZoom } from '../../components/ui/icons'
import { useStepImage, type ImageRef } from './useStepImage'

type StepImageProps = {
  image: ImageRef & { alt: string }
  /** Номер действия — для названия кнопки увеличения. */
  stepNumber: number
  /** full — под текстом шага; thumb — миниатюра в карточках и сравнении. */
  size?: 'full' | 'thumb' | 'trial'
  className?: string
}

/**
 * Изображение шага. Отличает три случая, а не показывает пустое место:
 * изображение есть; ссылка есть, а изображения нет в этом браузере; содержимое не совпадает с хешем.
 * Нажатие увеличивает изображение во весь экран (Esc или «Закрыть» — назад).
 */
export function StepImage({ image, stepNumber, size = 'full', className }: StepImageProps) {
  const loaded = useStepImage(image)
  // Байты совпали с хешем, но браузер не смог их показать: файл не является исправным изображением.
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null)
  const state = loaded.status === 'ok' && loaded.url === brokenUrl ? ({ status: 'undecodable' } as const) : loaded
  const [zoomed, setZoomed] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const returnFocus = useRef(false)
  // Диалог удаляется из страницы при закрытии, поэтому фокус на кнопку возвращаем сами —
  // после закрытия: пока модальный диалог открыт, остальная страница недоступна для фокуса.
  useEffect(() => {
    if (zoomed || !returnFocus.current) return
    returnFocus.current = false
    triggerRef.current?.focus()
  }, [zoomed])
  const closeZoom = () => {
    returnFocus.current = true
    setZoomed(false)
  }
  const frame =
    size === 'thumb'
      ? 'h-20 w-28 sm:h-24 sm:w-32'
      : size === 'trial'
        ? 'max-h-[42vh] w-full sm:max-h-[26rem]'
        : 'max-h-[22rem] w-full'

  if (state.status === 'missing' || state.status === 'corrupt' || state.status === 'undecodable') {
    return (
      <div
        data-step-image={state.status === 'undecodable' ? 'corrupt' : state.status}
        role="img"
        aria-label={
          state.status === 'missing' ? `Изображения к действию ${stepNumber} нет` : `Изображение к действию ${stepNumber} повреждено`
        }
        className={cx(
          'flex items-start gap-2 rounded-[var(--radius-md)] border border-dashed border-red-line bg-red-tint px-3 py-2.5 text-sm text-red-ink',
          size === 'thumb' ? 'max-w-[16rem]' : 'w-full',
          className,
        )}
      >
        <IconAlert size={18} className="mt-0.5 shrink-0" />
        <p>
          {state.status === 'missing'
            ? `Изображения к действию ${stepNumber} нет в этом браузере.`
            : state.status === 'undecodable'
              ? `Изображение к действию ${stepNumber} не открывается: файл повреждён.`
              : `Изображение к действию ${stepNumber} повреждено: содержимое не совпадает с сохранённым.`}
          {size !== 'thumb' && (
            <span className="block text-red-ink/90">
              {state.status === 'missing'
                ? 'Загрузите все части файла переноса или добавьте изображение заново в черновике.'
                : 'Не опирайтесь на это изображение в испытании. Замените его в черновике или загрузите исправную копию файла.'}
            </span>
          )}
        </p>
      </div>
    )
  }

  if (state.status === 'loading') {
    return (
      <div
        data-step-image="loading"
        aria-busy="true"
        className={cx('rounded-[var(--radius-md)] bg-sunken', size === 'thumb' ? frame : 'aspect-[4/3] max-h-[22rem] w-full max-w-md', className)}
      >
        <span className="sr-only">Изображение загружается</span>
      </div>
    )
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-step-image="ok"
        onClick={() => setZoomed(true)}
        aria-label={`Увеличить изображение к действию ${stepNumber}: ${image.alt}`}
        className={cx(
          'group relative block w-fit max-w-full self-start overflow-hidden rounded-[var(--radius-md)] border border-line bg-sunken',
          size === 'thumb' && 'shrink-0',
          className,
        )}
      >
        <img
          src={state.url}
          alt={image.alt}
          width={state.width}
          height={state.height}
          className={cx('block object-contain', size === 'thumb' ? cx(frame, 'object-cover') : cx(frame, 'h-auto'))}
          draggable={false}
          onError={() => setBrokenUrl(state.url)}
        />
        <span
          aria-hidden="true"
          className="absolute right-2 bottom-2 inline-flex size-8 items-center justify-center rounded-full bg-paper/90 text-ink shadow-[var(--shadow-capsule)] transition-transform group-hover:scale-105"
        >
          <IconZoom size={18} />
        </span>
      </button>
      {zoomed && <ZoomDialog url={state.url} alt={image.alt} stepNumber={stepNumber} onClose={closeZoom} />}
    </>
  )
}

function ZoomDialog({ url, alt, stepNumber, onClose }: { url: string; alt: string; stepNumber: number; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        if (event.target === ref.current) onClose()
      }}
      className="m-auto max-h-[100dvh] max-w-[100vw] bg-transparent p-2 backdrop:bg-ink/80 sm:p-4"
    >
      <div className="grid justify-items-center gap-3">
        <div className="flex w-full items-center justify-between gap-3 rounded-full bg-paper py-1 pr-1 pl-4">
          <h2 id={titleId} className="text-sm font-semibold">
            Изображение к действию {stepNumber}
          </h2>
          <Button onClick={onClose} icon={<IconClose size={18} />} className="rounded-full" autoFocus>
            Закрыть
          </Button>
        </div>
        <img src={url} alt={alt} className="max-h-[calc(100dvh-9rem)] max-w-[calc(100vw-1rem)] rounded-[var(--radius-md)] bg-paper object-contain sm:max-w-[calc(100vw-2rem)]" />
        <p className="max-w-[60ch] rounded-[var(--radius-md)] bg-paper px-3 py-2 text-sm text-ink-soft">{alt}</p>
      </div>
    </dialog>
  )
}
