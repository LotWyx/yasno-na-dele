import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { navigate, normalizeHash, useCommittedPath } from '../../app/router'
import { trackBottomBar } from '../../components/layout/bottomBar'
import { Button } from '../../components/ui/Button'
import { IconAlert, IconChevronLeft, IconChevronRight } from '../../components/ui/icons'
import { useLibrary } from '../../stores/libraryStore'
import { toast } from '../../stores/toastStore'
import { restoreFocus } from './focusReturn'
import { SpotlightOverlay } from './SpotlightOverlay'
import { TourPopover } from './TourPopover'
import { TOUR_STEPS, tourDataOf } from './tourSteps'
import { useTour } from './tourStore'
import { findVisibleTarget, useSpotlightTarget, type TargetSelector } from './useSpotlightTarget'
import { useStartTour } from './useStartTour'
import { useTourPosition } from './useTourPosition'

/** Если переход на экран этапа не состоялся (адрес не сменился), через это время знакомство встаёт на паузу. */
const NAVIGATION_TIMEOUT_MS = 3000
const SKIPPED_MESSAGE = 'Знакомство закрыто. Пройти его снова можно в примере или в разделе «Как это работает».'

/**
 * Spotlight-знакомство. Модальный слой (нативный <dialog>, top layer): всё, кроме карточки, затемнено
 * и недоступно — случайное нажатие по фону ничего не запускает, фокус не уходит под затемнение.
 * Элемент этапа остаётся на своём месте в странице — над ним в затемнении «отверстие», копий нет.
 *
 * Пользователь сам ушёл на другой экран (адрес, «Назад» браузера) — знакомство встаёт на паузу:
 * вместо затемнения небольшая плашка «Продолжить / Закончить». Обратно силой не возвращает.
 */
export function SpotlightTour() {
  const { step, go, finish, pending, setPending } = useTour()
  const libraryStatus = useLibrary((s) => s.status)
  const snapshot = useLibrary((s) => s.snapshot)
  const data = useMemo(() => tourDataOf(snapshot), [snapshot])
  const path = useCommittedPath()

  const index = Math.min(step, TOUR_STEPS.length - 1)
  const current = TOUR_STEPS[index]!
  const href = data ? normalizeHash(current.href(data)) : null
  const onScreen = href !== null && path === href
  const transitioning = !onScreen && href !== null && pending !== null && normalizeHash(pending) === href

  // Переход состоялся — или не состоялся за разумное время (охранник ухода, ошибка): не держим экран затемнённым.
  useEffect(() => {
    if (pending === null) return
    if (onScreen) {
      setPending(null)
      return
    }
    const timer = window.setTimeout(() => setPending(null), NAVIGATION_TIMEOUT_MS)
    return () => window.clearTimeout(timer)
  }, [pending, onScreen, setPending])

  const skipped = useRef(false)
  const skip = () => {
    if (skipped.current) return
    skipped.current = true
    finish()
    toast.info(SKIPPED_MESSAGE)
    restoreFocus()
  }
  const complete = () => {
    skipped.current = true
    finish()
    // Фокус — на кнопку, о которой рассказывал последний этап: создать свою инструкцию можно сразу.
    restoreFocus(() => findVisibleTarget(['main [data-tour="create-instruction"]', '[data-tour="create-instruction"]']))
  }
  const goTo = (next: number) => {
    if (!data) return
    go(next)
    const target = normalizeHash(TOUR_STEPS[next]!.href(data))
    if (target !== path) {
      setPending(target)
      navigate(`#${target}`)
    }
  }

  if (libraryStatus === 'loading') return null
  if (libraryStatus === 'error' || !data || !data.complete) {
    const demoExists = snapshot?.instructions.some((i) => i.origin === 'demo') ?? false
    const kind = libraryStatus === 'error' ? 'error' : demoExists ? 'incomplete' : 'missing'
    return <DemoProblem kind={kind} onClose={skip} />
  }
  if (!onScreen && !transitioning) {
    return <PausedNotice index={index} onResume={() => goTo(index)} onClose={skip} />
  }

  return (
    <TourDialog
      index={index}
      onScreen={onScreen}
      href={href}
      selector={current.target(data)}
      title={current.title}
      body={current.body(data)}
      onBack={() => goTo(index - 1)}
      onNext={() => goTo(index + 1)}
      onSkip={skip}
      onComplete={complete}
    />
  )
}

function TourDialog({
  index,
  onScreen,
  href,
  selector,
  title,
  body,
  onBack,
  onNext,
  onSkip,
  onComplete,
}: {
  index: number
  onScreen: boolean
  href: string
  selector: TargetSelector | null
  title: string
  body: ReactNode
  onBack: () => void
  onNext: () => void
  onSkip: () => void
  onComplete: () => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const cardRef = useRef<HTMLElement>(null)
  const safeAreaRef = useRef<HTMLDivElement>(null)
  const primaryRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const bodyId = useId()
  const [attempt, setAttempt] = useState(0)
  const total = TOUR_STEPS.length
  const last = index === total - 1

  // Новый этап на другой странице — прежнее отверстие к ней не относится.
  const [stepInfo, setStepInfo] = useState({ index, href, resetHole: true })
  if (stepInfo.index !== index || stepInfo.href !== href) {
    setStepInfo({ index, href, resetHole: stepInfo.href !== href })
  }
  const resetHole = stepInfo.resetHole

  const target = useSpotlightTarget(selector, onScreen, attempt)
  const located = target.status === 'found' || target.status === 'none' || target.status === 'missing'
  const layout = useTourPosition({
    rootRef: dialogRef,
    cardRef,
    safeAreaRef,
    element: target.status === 'found' ? target.element : null,
    enabled: located,
    stepKey: `${index}:${attempt}:${target.status}`,
    resetHole,
  })
  const visible = located && layout.ready

  // Модальный слой: открыть один раз. Удаление элемента из документа закрывает его само.
  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.open) dialog.showModal()
    primaryRef.current?.focus()
  }, [])

  // После смены этапа фокус остаётся в карточке (например, если исчезла нажатая кнопка «Назад»).
  useEffect(() => {
    if (!dialogRef.current?.contains(document.activeElement)) primaryRef.current?.focus()
  }, [index, visible])

  const announcement = visible ? `Этап ${index + 1} из ${total}. ${title}` : ''

  return (
    <dialog
      ref={dialogRef}
      data-spotlight
      data-keep-focus
      data-tour-step={index + 1}
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      onCancel={(event) => {
        // Escape — то же, что «Пропустить»: закрывает знакомство, данные не трогает.
        event.preventDefault()
        onSkip()
      }}
      onClose={onSkip}
      onKeyDown={trapTab}
      className="no-print spotlight-layer fixed inset-0 m-0 h-full max-h-none w-full max-w-none overflow-hidden border-0 bg-transparent p-0 text-ink backdrop:bg-transparent"
    >
      <div
        ref={safeAreaRef}
        aria-hidden="true"
        className="pointer-events-none invisible absolute inset-0 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
      />
      <SpotlightOverlay layout={layout} />
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <TourPopover
        cardRef={cardRef}
        titleId={titleId}
        bodyId={bodyId}
        progress={{ index, total }}
        title={title}
        visible={visible}
        style={layout.card ? { transform: `translate(${layout.card.left}px, ${layout.card.top}px)` } : undefined}
        headerAction={
          !last && (
            <Button variant="quiet" onClick={onSkip} className="px-2.5!">
              Пропустить
            </Button>
          )
        }
        notice={
          target.status === 'missing' && (
            <div role="status" className="grid gap-2 rounded-[var(--radius-md)] bg-amber-tint p-3 text-sm text-amber-ink">
              <p className="flex gap-2">
                <IconAlert size={16} className="mt-0.5 shrink-0" />
                Не удалось найти этот элемент на экране — возможно, страница ещё загружается.
              </p>
              <Button onClick={() => setAttempt((n) => n + 1)} className="justify-self-start">
                Повторить
              </Button>
            </div>
          )
        }
        actions={
          <>
            {index > 0 ? (
              <Button onClick={onBack} icon={<IconChevronLeft size={18} />}>
                Назад
              </Button>
            ) : (
              <span />
            )}
            <Button
              ref={primaryRef}
              variant="primary"
              onClick={last ? onComplete : onNext}
              iconEnd={last ? undefined : <IconChevronRight size={18} />}
            >
              {last ? 'Завершить' : 'Далее'}
            </Button>
          </>
        }
      >
        {body}
      </TourPopover>
    </dialog>
  )
}

/**
 * Tab и Shift+Tab ходят по кругу внутри карточки. Нативный модальный диалог иначе выпускает фокус
 * в интерфейс браузера, а затем возвращает — для карточки из трёх кнопок это лишняя остановка.
 */
function trapTab(event: KeyboardEvent<HTMLDialogElement>) {
  if (event.key !== 'Tab') return
  const focusable = [
    ...event.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'),
  ].filter((el) => el.getClientRects().length > 0)
  const first = focusable[0]
  const last = focusable[focusable.length - 1]
  if (!first || !last) return
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

type DemoProblemKind = 'error' | 'missing' | 'incomplete'

const DEMO_PROBLEMS: Record<DemoProblemKind, { title: string; text: string }> = {
  error: {
    title: 'Не удалось прочитать данные',
    text: 'Браузер не дал прочитать данные этого устройства. Знакомство можно пройти позже. Ваши инструкции не затронуты.',
  },
  missing: {
    title: 'Пример не найден',
    text: 'Знакомство идёт на вымышленном примере, а на этом устройстве его сейчас нет — возможно, его удалили. Ваши инструкции не затронуты.',
  },
  incomplete: {
    title: 'В примере не хватает испытаний',
    text: 'Знакомство показывает итоги вымышленных испытаний, а в примере на этом устройстве их нет: их удалили или пример загружен старой версией приложения. Можно восстановить исходный пример — текущий пример со всеми изменениями в нём будет заменён. Ваши инструкции не затронуты.',
  },
}

/**
 * Знакомству не на чем строиться: пример удалён (в том числе в другой вкладке), в нём не хватает
 * испытаний или база недоступна. Объясняем и даём выход; ничего не делаем без нажатия.
 */
function DemoProblem({ kind, onClose }: { kind: DemoProblemKind; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const primaryRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const bodyId = useId()
  const { start, restore, busy } = useStartTour()
  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.open) dialog.showModal()
    primaryRef.current?.focus()
  }, [])
  const { title, text } = DEMO_PROBLEMS[kind]
  return (
    <dialog
      ref={dialogRef}
      data-spotlight
      data-keep-focus
      data-demo-problem={kind}
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClose={onClose}
      onKeyDown={trapTab}
      className="no-print spotlight-layer fixed inset-0 m-0 grid h-full max-h-none w-full max-w-none place-items-center overflow-hidden border-0 bg-transparent p-0 text-ink backdrop:bg-transparent"
    >
      <div className="spotlight-dim" />
      <TourPopover
        cardRef={() => {}}
        titleId={titleId}
        bodyId={bodyId}
        title={title}
        visible
        style={{ position: 'relative' }}
        actions={
          kind === 'error' ? (
            <Button ref={primaryRef} variant="primary" onClick={onClose} className="ml-auto">
              Закончить знакомство
            </Button>
          ) : (
            <>
              <Button onClick={onClose}>Закончить</Button>
              <Button
                ref={primaryRef}
                variant="primary"
                onClick={() => void (kind === 'missing' ? start() : restore())}
                disabled={busy}
              >
                {kind === 'missing' ? 'Загрузить пример заново' : 'Восстановить пример'}
              </Button>
            </>
          )
        }
      >
        <p>{text}</p>
      </TourPopover>
    </dialog>
  )
}

/** Пользователь ушёл на другой экран: знакомство ждёт, ничего не затемняет и ничего не перекрывает насовсем. */
function PausedNotice({ index, onResume, onClose }: { index: number; onResume: () => void; onClose: () => void }) {
  return (
    <section
      ref={trackBottomBar}
      aria-label="Знакомство на паузе"
      data-keep-focus
      className="no-print fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-30 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[14px] border border-line bg-paper py-2 pr-2 pl-4 shadow-[var(--shadow-float)] sm:right-6 sm:left-auto sm:max-w-md"
    >
      <p className="min-w-[10rem] flex-1 text-sm text-ink-soft">
        <span className="font-semibold text-ink">Знакомство на паузе</span>, этап {index + 1} из {TOUR_STEPS.length}
      </p>
      <div className="flex gap-1">
        <Button variant="quiet" onClick={onClose}>
          Закончить
        </Button>
        <Button variant="primary" onClick={onResume}>
          Продолжить
        </Button>
      </div>
    </section>
  )
}
