import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react'
import { useShowAppChrome } from '../components/layout/chrome'
import { navigate, paths } from '../app/router'
import { trackBottomBar, trackTopBar } from '../components/layout/bottomBar'
import { DangerZone, Page, PageHeader } from '../components/layout/Page'
import { Badge } from '../components/ui/Badge'
import { Callout } from '../components/ui/Callout'
import { LoadingState } from '../components/ui/LoadingState'
import { Button, ButtonLink } from '../components/ui/Button'
import { ConfirmDialog } from '../components/ui/ConfirmDialog'
import { Hint } from '../components/ui/Hint'
import { InlineToasts } from '../components/ui/Toasts'
import { cx } from '../components/ui/cx'
import { IconChevronLeft, IconChevronRight, IconClose, IconFlag, IconPencil, IconTrash } from '../components/ui/icons'
import { TrialConflictError, TrialCorruptError } from '../db/trials'
import { createId, nowIso } from '../domain/ids'
import {
  describeTrialProblem,
  observationFor,
  outcomeTone,
  setObservation,
  summarizeTrial,
  toggleReason,
  type TrialRecordProblem,
  type TrialSession,
} from '../domain/trial'
import type { InstructionVersion } from '../domain/types'
import { DemoBadge } from '../features/instructions/badges'
import { SaveIndicator } from '../features/instructions/editor/SaveIndicator'
import { countSteps, formatDateTime } from '../features/instructions/format'
import { TrialConflictNotice } from '../features/trials/TrialConflictNotice'
import { TrialResults } from '../features/trials/TrialResults'
import { TrialReview } from '../features/trials/TrialReview'
import { TrialStepView } from '../features/trials/TrialStepView'
import { TrialNotConfirmedError, useTrialSession } from '../features/trials/useTrialSession'
import { dismissNonErrorToasts, toast } from '../stores/toastStore'

/** Испытание: шаг за шагом → проверка → завершение. Завершённое — отчёт только для чтения. */
export function TrialPage({ id }: { id: string }) {
  const trial = useTrialSession(id)
  const { session, version, loadError } = trial

  if (loadError?.kind === 'missing') {
    return (
      <WithAppChrome>
        <Page>
          <PageHeader
            back={{ href: paths.library(), label: 'Инструкции' }}
            title="Испытание не найдено"
            lead="Возможно, его удалили или оно проводилось в другом браузере. Данные не передаются между устройствами автоматически."
          />
        </Page>
      </WithAppChrome>
    )
  }
  if (loadError?.kind === 'failed') {
    return (
      <WithAppChrome>
        <Page>
          <PageHeader
            back={{ href: paths.library(), label: 'Инструкции' }}
            title="Не удалось открыть испытание"
            lead="Браузер не дал прочитать локальные данные. Обновите страницу; если не поможет — проверьте, не включён ли приватный режим."
          />
        </Page>
      </WithAppChrome>
    )
  }
  if (loadError?.kind === 'corrupt') {
    return (
      <WithAppChrome>
        <CorruptTrial problems={loadError.problems} />
      </WithAppChrome>
    )
  }
  if (!session || !version) {
    return (
      <Page>
        <LoadingState>Открываем испытание…</LoadingState>
      </Page>
    )
  }
  if (session.status === 'finished') return <FinishedTrial trial={trial} session={session} version={version} />
  return <RunningTrial trial={trial} session={session} version={version} />
}

type Trial = ReturnType<typeof useTrialSession>

/**
 * Кнопки нижней панели: крупные, в одну строку; на самых узких экранах — без значка.
 * При увеличенном тексте подпись переносится, а не выходит за край кнопки.
 */
const navButton = 'min-w-0 flex-1 px-3 text-balance max-[359px]:[&>svg]:hidden'

function RunningTrial({ trial, session, version }: { trial: Trial; session: TrialSession; version: InstructionVersion }) {
  const { saveState, conflict, update, flush, finishing } = trial
  const [view, setView] = useState<'step' | 'review'>('step')
  const [confirmFinish, setConfirmFinish] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  // Уведомления с предыдущих экранов (например, «пример загружен») здесь уже не нужны
  // и не должны лежать поверх вариантов ответа и кнопок. Ошибки остаются.
  useEffect(() => dismissNonErrorToasts(), [])

  const steps = version.steps
  const index = Math.max(
    0,
    steps.findIndex((s) => s.stepId === session.currentStepId),
  )
  const step = steps[index]
  const summary = summarizeTrial(session, version)
  const exitHref = paths.instruction(session.instructionId, session.versionNumber)
  // Конфликт, повреждение записи или идущее завершение: отметки не меняются.
  const locked = conflict !== null || finishing

  // Новый шаг или экран проверки: прокрутка наверх и фокус на заголовке — экранный диктор назовёт шаг.
  const screenKey = view === 'review' ? 'review' : session.currentStepId
  useLayoutEffect(() => {
    window.scrollTo({ top: 0 })
    document.getElementById('page-title')?.focus({ preventScroll: true })
  }, [screenKey])

  const goTo = (stepId: string) => {
    setView('step')
    update((s) => (s.currentStepId === stepId ? s : { ...s, currentStepId: stepId }))
  }
  const next = () => {
    const following = steps[index + 1]
    if (following) goTo(following.stepId)
    else setView('review')
  }
  const back = () => {
    const previous = steps[index - 1]
    if (previous) goTo(previous.stepId)
  }

  const retrySave = () => void flush().catch(() => {})

  // Завершается ровно тот снимок, который наставник видит в момент подтверждения.
  const finish = async () => {
    const confirmed = session
    try {
      await trial.finish(confirmed)
      setConfirmFinish(false)
      toast.success('Испытание завершено. Отметки сохранены и больше не меняются.')
    } catch (error) {
      setConfirmFinish(false)
      if (error instanceof TrialNotConfirmedError) toast.error(error.message)
      else if (!(error instanceof TrialConflictError || error instanceof TrialCorruptError)) {
        toast.error('Не удалось завершить испытание. Отметки остались на экране — попробуйте ещё раз.')
      }
    }
  }

  const remove = async () => {
    setConfirmDelete(false)
    try {
      await trial.remove()
      toast.success('Испытание удалено. Версия инструкции не изменилась.')
      navigate(exitHref, { replace: true })
    } catch {
      toast.error('Не удалось удалить испытание.')
    }
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] content-start">
      {/* Своя верхняя строка: выход, что испытываем, сохранение, прогресс. Общая навигация скрыта — режим сосредоточения. */}
      <header ref={trackTopBar} className="sticky top-0 z-30 border-b border-line bg-paper">
        {/* Одна сетка, разная раскладка: на смартфоне статус сохранения — строкой ниже, чтобы название не обрезалось. */}
        <div className="mx-auto grid w-full max-w-[72rem] grid-cols-[2.75rem_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1.5 px-3 pt-1.5 pb-2.5 sm:gap-x-3 sm:px-6 md:pt-3 md:pb-3.5 lg:px-10">
          <a
            href={exitHref}
            aria-label="Выйти из испытания"
            title="Выйти из испытания"
            className="col-start-1 row-start-1 inline-flex size-11 items-center justify-center rounded-[var(--radius-md)] text-ink-soft transition-colors hover:bg-sunken hover:text-ink"
          >
            <IconClose size={22} />
          </a>
          <p className="col-span-2 col-start-2 row-start-1 grid min-w-0 leading-tight sm:col-span-1">
            <span className="text-xs font-medium text-ink-muted">Испытание</span>
            <span className="truncate text-[0.9375rem] font-semibold">
              {version.title}, версия {version.number}
            </span>
          </p>
          <div className="col-span-3 col-start-1 row-start-2 flex px-1 sm:col-span-1 sm:col-start-2 sm:px-0">
            <ProgressBar session={session} version={version} currentIndex={view === 'review' ? -1 : index} />
          </div>
          {/* Смартфон: «Отмечено» и статус сохранения — одной строкой с переносом (при крупном тексте не наезжают).
              Шире — обёртка исчезает (contents), и оба элемента встают в сетку шапки. */}
          <div className="col-span-3 col-start-1 row-start-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pl-1 sm:contents">
            <p className="text-sm text-ink-muted tabular-nums sm:col-start-3 sm:row-start-2 sm:justify-self-end">
              Отмечено {summary.marked} из {summary.total}
            </p>
            <div className="min-w-0 sm:col-start-3 sm:row-start-1 sm:justify-self-end">
              <SaveIndicator compact state={saveState} onRetry={retrySave} conflictMessage="Не сохранено: испытание изменено в другой вкладке." />
            </div>
          </div>
        </div>
      </header>

      <div
        className={cx(
          'mx-auto grid w-full grid-cols-[minmax(0,1fr)] gap-5 px-4 pt-5 pb-10 sm:px-6 md:pt-8 lg:px-10',
          // Проверка — один список: узкая колонка для чтения, вровень с нижней панелью.
          view === 'review' ? 'max-w-[52rem]' : 'max-w-[72rem]',
        )}
      >
        {session.origin === 'demo' && <DemoBadge />}
        <InlineToasts hold />
        {saveState.status === 'error' && !conflict && (
          <Callout
            tone="danger"
            role="alert"
            actions={
              <Button variant="danger" onClick={retrySave}>
                Повторить сохранение
              </Button>
            }
          >
            <p className="text-base">{saveState.message}</p>
          </Callout>
        )}
        {conflict && (
          <TrialConflictNotice
            conflict={conflict}
            exitHref={exitHref}
            onTakeTheirs={trial.resolve.takeTheirs}
            onKeepMine={trial.resolve.keepMine}
          />
        )}

        {view === 'step' && index === 0 && (
          <Hint id="first-trial" title="Как отмечать">
            <p>
              Выберите, что вы увидели. «Не проверялось» — не затруднение. Причины и заметка необязательны; имена и
              диагнозы не записывайте.
            </p>
          </Hint>
        )}
        {view === 'step' && step ? (
          <TrialStepView
            key={step.stepId}
            session={session}
            step={step}
            steps={steps}
            index={index}
            total={steps.length}
            disabled={locked}
            onOutcome={(outcome) =>
              update((s) => setObservation(s, step.stepId, { outcome }, nowIso(), createId))
            }
            onToggleReason={(reason) => update((s) => toggleReason(s, step.stepId, reason, nowIso(), createId))}
            onNote={(note) => update((s) => setObservation(s, step.stepId, { note }, nowIso(), createId), { delayed: true })}
          />
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
            <div className="grid gap-2">
              <h1
                id="page-title"
                tabIndex={-1}
                className="text-2xl font-semibold tracking-[-0.03em] hyphens-auto wrap-anywhere outline-none sm:text-3xl"
              >
                Проверка перед завершением
              </h1>
              <p className="text-ink-soft sm:text-lg">
                Отмечено {summary.marked} из {summary.total}.
                {summary.unmarked > 0 && ` Без отметки: ${countSteps(summary.unmarked)}.`} Нажмите на шаг, чтобы
                исправить отметку.
              </p>
            </div>
            <TrialReview session={session} version={version} onOpenStep={goTo} disabled={locked} />
            {finishing && (
              <LoadingState>Завершаем испытание… Отметки зафиксированы и не меняются.</LoadingState>
            )}
            <div className="border-t border-line pt-4">
              <Button
                variant="danger-quiet"
                icon={<IconTrash size={18} />}
                onClick={() => setConfirmDelete(true)}
                disabled={finishing}
                className="-ml-3"
              >
                Удалить испытание
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Нижняя панель: всегда два крупных действия. На широком экране — под колонкой выбора. */}
      <nav
        ref={trackBottomBar}
        aria-label="Шаги испытания"
        className="fixed inset-x-0 bottom-0 z-30 bg-paper px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] shadow-[var(--shadow-bar)] sm:px-6 lg:px-10"
      >
        <div className={cx('mx-auto flex max-w-[72rem]', view === 'step' ? 'lg:justify-end' : 'lg:justify-center')}>
          <div className={cx('flex w-full gap-3', view === 'step' ? 'lg:w-[25rem]' : 'lg:w-[48rem]')}>
            {view === 'step' ? (
              <>
                <Button size="lg" icon={<IconChevronLeft size={20} />} onClick={back} disabled={index === 0} className={navButton}>
                  Назад
                </Button>
                <Button
                  variant="primary"
                  size="lg"
                  iconEnd={<IconChevronRight size={20} />}
                  onClick={next}
                  className={cx(navButton, 'flex-[1.7]')}
                >
                  {index === steps.length - 1 ? 'К проверке' : 'Дальше'}
                </Button>
              </>
            ) : (
              <>
                <Button
                  size="lg"
                  icon={<IconChevronLeft size={20} />}
                  onClick={() => setView('step')}
                  disabled={finishing}
                  className={navButton}
                >
                  К шагам
                </Button>
                <Button
                  variant="primary"
                  size="lg"
                  icon={<IconFlag size={20} className="max-sm:hidden" />}
                  onClick={() => (summary.unmarked > 0 ? setConfirmFinish(true) : void finish())}
                  disabled={locked || finishing}
                  className={cx(navButton, 'flex-[1.7]')}
                >
                  Завершить<span className="max-sm:sr-only"> испытание</span>
                </Button>
              </>
            )}
          </div>
        </div>
      </nav>

      <ConfirmDialog
        open={confirmFinish}
        title="Завершить с неотмеченными шагами?"
        confirmLabel="Завершить испытание"
        busy={finishing}
        onConfirm={() => void finish()}
        onCancel={() => setConfirmFinish(false)}
      >
        <p>
          Без отметки: {countSteps(summary.unmarked)}. В отчёте они будут показаны как «Не отмечено». После завершения
          отметки нельзя изменить.
        </p>
      </ConfirmDialog>
      <ConfirmDialog
        open={confirmDelete}
        title="Удалить испытание?"
        confirmLabel="Удалить испытание"
        confirmVariant="danger"
        onConfirm={() => void remove()}
        onCancel={() => setConfirmDelete(false)}
      >
        <p>Все отметки и заметки этого испытания пропадут. Версия инструкции не изменится.</p>
      </ConfirmDialog>
    </div>
  )
}

/** Полоса прогресса: по сегменту на шаг. Смысл продублирован текстом «Отмечено N из M». */
function ProgressBar({
  session,
  version,
  currentIndex,
}: {
  session: TrialSession
  version: InstructionVersion
  currentIndex: number
}) {
  return (
    <ol aria-hidden="true" className="flex min-w-0 flex-1 gap-1">
      {version.steps.map((step, i) => {
        const tone = outcomeTone(observationFor(session, step.stepId)?.outcome)
        return (
          <li
            key={step.stepId}
            className={cx(
              'h-1.5 min-w-0 flex-1 rounded-full transition-[background-color,height] duration-200',
              tone === 'ok' && 'bg-brand',
              tone === 'difficulty' && 'bg-[#d9b23c]',
              tone === 'skipped' && 'bg-ink-muted/45',
              tone === 'none' && 'bg-ink/10',
              i === currentIndex && 'h-2.5 -my-0.5 shadow-[0_0_0_2px_var(--color-paper),0_0_0_3.5px_var(--color-ink)]',
            )}
          />
        )
      })}
    </ol>
  )
}

/**
 * Запись испытания повреждена (изменена в обход приложения или не согласуется с версией).
 * Испытание не открывается и не продолжается, чтобы не исказить наблюдения. Запись не удаляется.
 */
function CorruptTrial({ problems, backHref = paths.library() }: { problems: TrialRecordProblem[]; backHref?: string }) {
  const reasons = [...new Set(problems.map(describeTrialProblem))]
  return (
    <Page>
      <PageHeader
        back={{ href: backHref, label: backHref === paths.library() ? 'Инструкции' : 'К инструкции' }}
        title="Запись испытания повреждена"
        lead="Данные этого испытания в браузере не согласуются с опубликованной версией инструкции. Чтобы не исказить наблюдения, испытание не открывается и новые отметки в него не записываются."
      />
      <Callout tone="danger" title="Что не так">
        <ul className="list-disc pl-5">
          {reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      </Callout>
      <p className="mt-5 max-w-[62ch] text-ink-soft">
        Запись не удалена и хранится в браузере как есть. Новое испытание можно начать на странице инструкции, если её
        версия цела.
      </p>
    </Page>
  )
}

/** Экраны маршрута испытания, на которых шаги уже не отмечают, — с общей навигацией. */
function WithAppChrome({ children }: { children: ReactNode }) {
  useShowAppChrome()
  return children
}

function FinishedTrial({ trial, session, version }: { trial: Trial; session: TrialSession; version: InstructionVersion }) {
  useShowAppChrome()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const instructionHref = paths.instruction(session.instructionId, session.versionNumber)

  // Завершённое испытание не держит уход: отметки уже в базе.
  useEffect(() => {
    document.title = `Итоги испытания — Ясно на деле`
  }, [])

  // Итоги показываются, только пока запись существует и цела: устаревшие результаты не выдаются за текущие.
  if (trial.conflict?.reason === 'gone') {
    return (
      <Page>
        <PageHeader
          back={{ href: instructionHref, label: `К версии ${session.versionNumber}` }}
          title="Испытание удалили"
          lead="Его удалили в другой вкладке: отметок и итогов этого испытания больше нет. Версия инструкции не изменилась."
        />
      </Page>
    )
  }
  if (trial.conflict?.reason === 'corrupt') return <CorruptTrial problems={trial.conflict.problems} backHref={instructionHref} />

  const remove = async () => {
    setConfirmDelete(false)
    try {
      await trial.remove()
      toast.success('Испытание удалено. Версия инструкции не изменилась.')
      navigate(instructionHref, { replace: true })
    } catch {
      toast.error('Не удалось удалить испытание.')
    }
  }

  return (
    <Page wide>
      <PageHeader
        back={{ href: instructionHref, label: `К версии ${session.versionNumber}` }}
        meta={
          <>
            {session.origin === 'demo' && <DemoBadge />}
            <Badge tone="brand" icon={<IconFlag size={14} />}>
              Завершено {session.finishedAt ? formatDateTime(session.finishedAt) : ''}
            </Badge>
          </>
        }
        title={`Итоги испытания: ${version.title}`}
        lead={`Версия ${version.number}, ${countSteps(version.steps.length)}. Начато ${formatDateTime(session.startedAt)}.`}
        actions={
          <ButtonLink href={paths.editor(session.instructionId)} variant="primary" icon={<IconPencil size={18} />}>
            Уточнить формулировки
          </ButtonLink>
        }
      />
      <TrialResults session={session} version={version} />
      <DangerZone
        text="Удаление необратимо: пропадут все отметки и заметки этого испытания."
        label="Удалить испытание"
        onClick={() => setConfirmDelete(true)}
      />
      <ConfirmDialog
        open={confirmDelete}
        title="Удалить испытание?"
        confirmLabel="Удалить испытание"
        confirmVariant="danger"
        onConfirm={() => void remove()}
        onCancel={() => setConfirmDelete(false)}
      >
        <p>Все отметки и заметки этого испытания пропадут. Версия инструкции не изменится.</p>
      </ConfirmDialog>
    </Page>
  )
}
