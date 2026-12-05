import { useState } from 'react'
import { paths } from '../app/router'
import { Callout } from '../components/ui/Callout'
import { countSteps, formatDate } from '../features/instructions/format'
import { PrintLayout, PrintOption } from '../features/print/PrintLayout'
import { useLibrary } from '../stores/libraryStore'
import { useStepImage } from '../features/media/useStepImage'
import type { StepImage } from '../domain/media'
import { NotFoundPage } from './NotFoundPage'

type TextSize = 'normal' | 'large'

/** Инструкция для выполнения на бумаге: только текст опубликованной версии, без служебных элементов. */
export function PrintInstructionPage({ id, versionNumber }: { id: string; versionNumber: number }) {
  const snapshot = useLibrary((s) => s.snapshot)
  const [size, setSize] = useState<TextSize>('large')
  const [notes, setNotes] = useState(false)
  const [withImages, setWithImages] = useState(true)

  const instruction = snapshot?.instructions.find((i) => i.id === id)
  const version = snapshot?.versions.find((v) => v.instructionId === id && v.number === versionNumber)
  if (!snapshot || !instruction) return <NotFoundPage what="instruction" />
  if (!version) return <NotFoundPage />
  const tampered = snapshot.tamperedVersionIds.has(version.id)
  const hasImages = version.steps.some((s) => s.image)
  // Без своих изображений версию с изображениями не печатаем: на бумаге не хватало бы части инструкции.
  const imagesMissing = hasImages && withImages && snapshot.mediaMissingVersionIds.has(version.id)

  return (
    <PrintLayout
      back={{ href: paths.instruction(id, version.number), label: `К версии ${version.number}` }}
      title="Распечатать инструкцию"
      lead={`Версия ${version.number} для выполнения без телефона.`}
      printDisabled={tampered || imagesMissing}
      controls={
        <>
          <fieldset className="grid gap-1">
            <legend className="mb-1 text-sm font-semibold text-ink-soft">Размер текста</legend>
            <PrintOption type="radio" name="print-size" checked={size === 'normal'} onChange={() => setSize('normal')}>
              Обычный
            </PrintOption>
            <PrintOption
              type="radio"
              name="print-size"
              checked={size === 'large'}
              onChange={() => setSize('large')}
              hint="Легче читать на расстоянии вытянутой руки."
            >
              Крупный
            </PrintOption>
          </fieldset>
          <PrintOption
            type="checkbox"
            name="print-notes"
            checked={notes}
            onChange={setNotes}
            hint="Квадрат для отметки и строки для заметок у каждого действия."
          >
            Место для отметок и заметок
          </PrintOption>
          {hasImages && (
            <PrintOption
              type="checkbox"
              name="print-images"
              checked={withImages}
              onChange={setWithImages}
              hint="Без изображений лист короче и дешевле печатать в цвете."
            >
              Печатать с изображениями
            </PrintOption>
          )}
        </>
      }
    >
      {imagesMissing && !tampered && (
        <Callout tone="warning" title="В этом браузере нет изображений этой версии" className="no-print mb-4">
          <p>Загрузите файл переноса целиком (все части) или снимите отметку «Печатать с изображениями», чтобы распечатать только текст.</p>
        </Callout>
      )}
      {tampered ? (
        <Callout tone="danger" title="Текст версии не прошёл проверку целостности">
          <p>Запись версии изменилась вне приложения. Такую версию не печатаем: на бумаге оказался бы непроверенный текст.</p>
        </Callout>
      ) : (
        <article
          className="print-sheet"
          data-size={size}
          data-notes={notes}
          aria-label={`Лист для печати: ${version.title}, версия ${version.number}`}
        >
          <header className="print-block grid gap-1.5 pb-4">
            <h2 className="print-title wrap-anywhere">{version.title}</h2>
            <p className="print-meta">
              Версия {version.number}, опубликована {formatDate(version.createdAt)}, {countSteps(version.steps.length)}.
            </p>
            {version.description && <p className="wrap-anywhere">{version.description}</p>}
          </header>
          <ol className="grid">
            {version.steps.map((step, index) => (
              <li key={step.stepId} className="print-step" data-print-step={index + 1}>
                <span className="print-step-number">{index + 1}.</span>
                <div className="grid min-w-0 gap-1">
                  <p className="wrap-anywhere">{step.text}</p>
                  {withImages && step.image && <PrintStepImage image={step.image} />}
                  {notes && (
                    <div className="grid gap-0" aria-hidden="true">
                      <p className="print-meta flex items-center gap-2 pt-1">
                        <span className="print-box" /> Сделано
                      </p>
                      <div className="print-line" />
                      <div className="print-line" />
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ol>
          <footer className="print-meta print-block mt-2 border-t border-[#9aa3af] pt-3">
            «{version.title}», версия {version.number}. Распечатано из «Ясно на деле».
          </footer>
        </article>
      )}
    </PrintLayout>
  )
}

/** Изображение шага на листе: обычная картинка без кнопки увеличения; пока не загрузилось — ничего. */
function PrintStepImage({ image }: { image: StepImage }) {
  const state = useStepImage(image)
  if (state.status !== 'ok') return null
  return <img src={state.url} alt={image.alt} width={state.width} height={state.height} className="print-image" data-print-image />
}
