import { useEffect, useState, type ReactNode } from 'react'
import { navigate, paths } from '../app/router'
import { DangerZone, Page, PageHeader } from '../components/layout/Page'
import { Callout } from '../components/ui/Callout'
import { Button, ButtonLink } from '../components/ui/Button'
import { ConfirmDialog } from '../components/ui/ConfirmDialog'
import { cx } from '../components/ui/cx'
import { IconChevronRight, IconLock, IconPencil, IconPlay, IconPrinter, IconRoute } from '../components/ui/icons'
import { db } from '../db/database'
import { deleteInstruction } from '../db/repository'
import { startTrial, TrialVersionError } from '../db/trials'
import { buildProblemCards } from '../domain/issues'
import { diffContent } from '../domain/diff'
import type { InstructionVersion } from '../domain/types'
import { InstructionFrame } from '../features/instructions/InstructionFrame'
import { useInstructionContext } from '../features/instructions/useInstructionContext'
import { useStartTour } from '../features/onboarding/useStartTour'
import { describeDiff } from '../features/instructions/describeDiff'
import { countSteps, formatDateTime, formatRelativeDay } from '../features/instructions/format'
import { StepList } from '../features/instructions/StepList'
import { mutate, useLibrary } from '../stores/libraryStore'
import { toast } from '../stores/toastStore'
import { NotFoundPage } from './NotFoundPage'

export function InstructionPage({ id, versionNumber }: { id: string; versionNumber?: number }) {
  const snapshot = useLibrary((s) => s.snapshot)
  const [showPrevious, setShowPrevious] = useState(true)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [starting, setStarting] = useState(false)

  const context = useInstructionContext(id)
  const summary = context?.summary ?? null

  // Без опубликованных версий смотреть нечего — сразу в редактор черновика.
  const unpublished = summary !== null && summary.latest === null
  useEffect(() => {
    if (unpublished) navigate(paths.editor(id), { replace: true })
  }, [unpublished, id])

  if (!summary || !context) return <NotFoundPage what="instruction" />
  if (!summary.latest) return null

  const { instruction, versions, latest, draftDiff } = summary
  // Явно запрошенная версия должна существовать: другую версию вместо неё не показываем.
  const version = versionNumber === undefined ? latest : versions.find((v) => v.number === versionNumber)
  if (!version) return <VersionNotFound id={id} requested={versionNumber} versions={versions} />
  const previous = versions.find((v) => v.number === version.number - 1)
  const diff = previous ? diffContent(previous, version) : undefined
  const tampered = snapshot?.tamperedVersionIds.has(version.id) ?? false
  // Версия без своих изображений (например, загружена не вся часть файла) не готова к испытанию.
  const mediaMissing = snapshot?.mediaMissingVersionIds.has(version.id) ?? false
  const hasDraftChanges = summary.state === 'pending-changes'
  const nextNumber = latest.number + 1
  const sessions = snapshot?.sessions.filter((s) => s.instructionId === id) ?? []
  const corruptIds = snapshot?.corruptSessionIds ?? new Set<string>()
  const problemCards = buildProblemCards(
    versions,
    sessions,
    snapshot?.issues.filter((i) => i.instructionId === id) ?? [],
    corruptIds,
  )
  const openTasks = problemCards.filter((c) => c.issue && c.issue.status !== 'fixed').length
  // Незавершённое испытание этой версии: продолжить его, а не начинать второе параллельно.
  const running = sessions.find(
    (s) => s.status === 'in_progress' && s.instructionVersionId === version.id && !corruptIds.has(s.id),
  )

  const begin = async () => {
    setStarting(true)
    try {
      const session = await mutate(() => startTrial(db, version.id))
      navigate(paths.trial(session.id))
    } catch (error) {
      toast.error(error instanceof TrialVersionError ? error.message : 'Не удалось начать испытание: браузер не дал записать данные.')
    } finally {
      setStarting(false)
    }
  }

  const remove = async () => {
    setConfirmDelete(false)
    try {
      await mutate(() => deleteInstruction(db, id))
      toast.success(`Инструкция «${instruction.title}» удалена.`)
      navigate(paths.library())
    } catch {
      toast.error('Не удалось удалить инструкцию.')
    }
  }

  const finishedLatest = sessions.filter(
    (s) => s.status === 'finished' && s.instructionVersionId === latest.id && !corruptIds.has(s.id),
  ).length
  const latestCards = problemCards.filter((c) => c.version.id === latest.id)

  return (
    <Page wide>
      <InstructionFrame
        id={id}
        section="overview"
        context={context}
        // Заголовок и описание — из выбранной версии, а не из текущего черновика.
        title={version.title}
        lead={version.description || undefined}
        actions={
          <>
            {running ? (
              <ButtonLink href={paths.trial(running.id)} variant="primary" icon={<IconPlay size={18} />}>
                Продолжить испытание
              </ButtonLink>
            ) : (
              !tampered &&
              !mediaMissing && (
                <Button variant="primary" icon={<IconPlay size={18} />} onClick={() => void begin()} disabled={starting}>
                  Начать испытание версии {version.number}
                </Button>
              )
            )}
            <ButtonLink href={paths.editor(id)} icon={<IconPencil size={18} />}>
              {hasDraftChanges ? `Продолжить черновик версии ${nextNumber}` : 'Внести правки'}
            </ButtonLink>
          </>
        }
      />

      {/* На телефоне: что дальше → текст версии → версии. На широком экране текст слева, остальное справа. */}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_19rem] lg:grid-rows-[auto_1fr] lg:items-start lg:gap-x-8">
        <div className="grid min-w-0 gap-5 lg:col-start-2 lg:row-start-1">
          {instruction.origin === 'demo' && <TourInvite />}
          <NextStep
            id={id}
            latestNumber={latest.number}
            hasDraftChanges={hasDraftChanges}
            draftChanges={
              draftDiff
                ? (draftDiff.titleChanged && summary.draft?.title.trim()
                    ? `рабочее название «${summary.draft.title.trim()}»; `
                    : '') + describeDiff(draftDiff).join(', ')
                : ''
            }
            running={running !== undefined}
            finishedLatest={finishedLatest}
            problemStepsLatest={latestCards.length}
            openTasks={openTasks}
            versionsCount={versions.length}
          />
        </div>


        <section
          aria-labelledby="version-heading"
          className="surface grid min-w-0 gap-6 p-4 sm:p-8 lg:col-start-1 lg:row-span-2 lg:row-start-1"
        >
          <div className="flex flex-col gap-3 border-b border-line pb-5 sm:flex-row sm:items-start sm:justify-between">
            <div className="grid gap-1">
              <h2 id="version-heading" className="text-xl font-semibold">
                Версия {version.number}
                {version.id !== latest.id && <span className="font-normal text-ink-muted"> — не последняя</span>}
              </h2>
              <p className="flex items-center gap-1.5 text-sm text-ink-muted">
                <IconLock size={14} className="shrink-0" />
                Опубликована {formatDateTime(version.createdAt)} и больше не меняется. {countSteps(version.steps.length)}.
              </p>
              {previous && diff && (
                <p className="mt-1 text-sm text-ink-soft">
                  {diff.hasChanges
                    ? `По сравнению с версией ${previous.number}: ${describeDiff(diff).join(', ')}.`
                    : `Текст совпадает с версией ${previous.number}.`}
                </p>
              )}
            </div>
            <div className="-ml-3 flex shrink-0 flex-col items-start sm:-mr-3 sm:ml-0 sm:items-end">
              {!tampered && !mediaMissing && (
                <ButtonLink href={paths.print(id, version.number)} variant="quiet" icon={<IconPrinter size={18} />}>
                  Распечатать
                </ButtonLink>
              )}
              {diff?.hasChanges && (
                <label className="flex min-h-11 shrink-0 cursor-pointer items-center gap-2.5 text-sm font-medium text-ink-soft">
                  <input
                    type="checkbox"
                    checked={showPrevious}
                    onChange={(e) => setShowPrevious(e.target.checked)}
                    className="size-[1.125rem] accent-brand"
                  />
                  Показывать прежние формулировки
                </label>
              )}
            </div>
          </div>

          {tampered && (
            <Callout tone="danger" role="alert" title="Запись этой версии изменена в обход приложения.">
              <p>
                Текст может не совпадать с опубликованным. Не проводите по ней испытания: внесите правки и опубликуйте
                новую версию.
              </p>
            </Callout>
          )}

          {mediaMissing && !tampered && (
            <Callout tone="warning" role="alert" title="В этом браузере нет изображений этой версии.">
              <p>
                Версия не готова к испытанию: без изображений действия могут понять иначе. Загрузите все части файла
                переноса по порядку.
              </p>
            </Callout>
          )}

          <StepList steps={version.steps} diff={diff} showPrevious={showPrevious} />

          {diff && diff.removed.length > 0 && (
            <div className="grid gap-2 rounded-[var(--radius-lg)] bg-sunken p-4">
              <h3 className="text-sm font-semibold text-ink-soft">Удалены после версии {previous?.number}</h3>
              <ul className="grid gap-1.5 text-sm text-ink-muted">
                {diff.removed.map((step) => (
                  <li key={step.stepId} className="wrap-anywhere">
                    <del>{step.text}</del>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

          <nav aria-label="Версии инструкции" className="grid min-w-0 content-start gap-2 lg:col-start-2 lg:row-start-2">
            <h2 className="text-sm font-semibold text-ink-muted">Версии</h2>
            <ul className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0 lg:grid lg:gap-0 lg:divide-y lg:divide-line lg:overflow-hidden lg:border-y lg:border-line lg:p-0">
              {[...versions].reverse().map((v) => {
                const active = v.id === version.id
                return (
                  <li key={v.id} className="shrink-0">
                    <a
                      href={paths.instruction(id, v.number)}
                      aria-current={active ? 'page' : undefined}
                      className={cx(
                        'relative flex min-h-11 items-center gap-2 rounded-[var(--radius-md)] border px-3.5 text-sm font-semibold whitespace-nowrap tabular-nums transition-colors',
                        'lg:flex-wrap lg:gap-y-0.5 lg:rounded-none lg:border-0 lg:bg-transparent lg:px-3 lg:py-2.5 lg:whitespace-normal',
                        active
                          ? 'border-brand bg-brand-tint text-brand-strong lg:before:absolute lg:before:inset-y-2 lg:before:left-0 lg:before:w-[2px] lg:before:bg-brand lg:before:content-[""]'
                          : 'border-line-control bg-paper text-ink-soft hover:bg-sunken hover:text-ink',
                      )}
                    >
                      <IconLock size={15} className="shrink-0" />
                      <span>
                        Версия {v.number}
                        {v.id === latest.id && <span className="font-normal opacity-80"> (последняя)</span>}
                      </span>
                      <span className="ml-auto hidden text-xs font-normal text-ink-muted lg:inline">
                        {formatRelativeDay(v.createdAt)}
                      </span>
                    </a>
                  </li>
                )
              })}
            </ul>
          </nav>
      </div>

      <DangerZone
        text="Удаление необратимо: пропадут все версии, черновик и испытания этой инструкции."
        label="Удалить инструкцию"
        onClick={() => setConfirmDelete(true)}
      />

      <ConfirmDialog
        open={confirmDelete}
        title="Удалить инструкцию?"
        confirmLabel="Удалить навсегда"
        confirmVariant="danger"
        onConfirm={remove}
        onCancel={() => setConfirmDelete(false)}
      >
        <p>
          «{instruction.title}» будет удалена вместе со всеми версиями ({versions.length}), черновиком и испытаниями
          ({sessions.length}). Восстановить её не получится.
        </p>
        <p>Изображения инструкции останутся в браузере. Удалить их можно на странице «Данные и резервные копии».</p>
      </ConfirmDialog>
    </Page>
  )
}

/** Приглашение пройти знакомство — только у вымышленного примера. */
function TourInvite() {
  const { start, busy } = useStartTour()
  return (
    <div className="grid gap-3 rounded-[var(--radius-lg)] border border-brand-tint-strong bg-brand-tint px-5 py-5 text-ink">
      <p className="flex items-center gap-2 font-semibold">
        <IconRoute size={18} className="shrink-0" />
        Знакомство на этом примере
      </p>
      <p className="text-sm text-ink-soft">
        Семь коротких этапов на настоящих экранах: от непонятного действия до повторной проверки. Около трёх минут.
      </p>
      <Button variant="primary" onClick={() => void start()} disabled={busy}>
        Начать знакомство
      </Button>
    </div>
  )
}

/**
 * Что сделать дальше — по состоянию инструкции, по циклу работы. Это подсказка, а не запрет:
 * все разделы доступны во вкладках в любой момент.
 */
function NextStep({
  id,
  latestNumber,
  hasDraftChanges,
  draftChanges,
  running,
  finishedLatest,
  problemStepsLatest,
  openTasks,
  versionsCount,
}: {
  id: string
  latestNumber: number
  hasDraftChanges: boolean
  draftChanges: string
  running: boolean
  finishedLatest: number
  problemStepsLatest: number
  openTasks: number
  versionsCount: number
}) {
  let title: string
  let text: ReactNode
  let link: { href: string; label: string } | null = null
  if (running) {
    title = 'Испытание идёт'
    text = 'Его можно продолжить с того же действия. Отметки сохранены.'
  } else if (hasDraftChanges) {
    title = `Опубликуйте версию ${latestNumber + 1}`
    text = `В черновике: ${draftChanges}. Пока он не опубликован, испытания проводятся по версии ${latestNumber}.`
    link = { href: paths.editor(id), label: 'Открыть черновик' }
  } else if (finishedLatest === 0) {
    title = `Проверьте версию ${latestNumber} на деле`
    text =
      versionsCount > 1
        ? 'Проведите повторное испытание: так станет видно, помогли ли правки. Наставник может работать на своём телефоне — передайте ему файл.'
        : 'Проведите испытание: наставник отмечает, как прошло каждое действие. Можно на этом устройстве или передать ему файл.'
    link = { href: paths.exportData(id), label: 'Передать наставнику файлом' }
  } else if (openTasks > 0 || problemStepsLatest > 0) {
    title = 'Разберите замечания'
    text =
      openTasks > 0
        ? `Открытых задач редактору: ${openTasks}. Уточните формулировки и опубликуйте новую версию.`
        : `Действий с затруднениями в испытаниях версии ${latestNumber}: ${problemStepsLatest}. Решите, что уточнить.`
    link = { href: paths.issues(id), label: 'Открыть замечания' }
  } else if (versionsCount > 1) {
    title = 'Сравните версии'
    text = `Испытаний версии ${latestNumber}: ${finishedLatest}. Посмотрите, как прошли действия в старой и новой версии.`
    link = { href: paths.compare(id), label: 'Открыть сравнение' }
  } else {
    title = 'Затруднений не отмечено'
    text = `Испытаний версии ${latestNumber}: ${finishedLatest}. Несколько попыток не доказывают, что текст понятен всем. Продолжайте проверять.`
    link = { href: paths.trials(id), label: 'Все испытания' }
  }
  return (
    <section aria-labelledby="next-heading" className="grid gap-2 border-l-2 border-brand py-1 pl-4">
      <p className="text-sm font-semibold text-ink-muted">Что дальше</p>
      <h2 id="next-heading" className="text-lg leading-snug font-semibold">
        {title}
      </h2>
      <p className="text-sm text-ink-soft wrap-anywhere">{text}</p>
      {link && (
        <a
          href={link.href}
          className="mt-1 inline-flex min-h-11 w-fit items-center gap-1 rounded-sm font-semibold text-brand-strong underline-offset-4 hover:underline"
        >
          {link.label}
          <IconChevronRight size={16} />
        </a>
      )}
    </section>
  )
}

/** Запрошен номер версии, которой у инструкции нет. */
function VersionNotFound({
  id,
  requested,
  versions,
}: {
  id: string
  requested: number | undefined
  versions: ReadonlyArray<Readonly<InstructionVersion>>
}) {
  const latest = versions.at(-1)
  return (
    <Page>
      <PageHeader
        back={{ href: paths.library(), label: 'Инструкции' }}
        title="Версия не найдена"
        lead={`У инструкции «${latest?.title ?? ''}» нет версии ${requested ?? ''}. Опубликованные версии: ${versions
          .map((v) => v.number)
          .join(', ')}.`}
      />
      <nav aria-label="Опубликованные версии" className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {[...versions].reverse().map((v) => (
          <ButtonLink
            key={v.id}
            href={paths.instruction(id, v.number)}
            variant={v.id === latest?.id ? 'primary' : 'secondary'}
            icon={<IconLock size={18} />}
          >
            Версия {v.number}
            {v.id === latest?.id ? ' (последняя)' : ''}
          </ButtonLink>
        ))}
      </nav>
    </Page>
  )
}
