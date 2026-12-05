import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { setLeaveGuard } from '../app/leaveGuard'
import { paths } from '../app/router'
import { Page } from '../components/layout/Page'
import { Badge } from '../components/ui/Badge'
import { Button, ButtonLink } from '../components/ui/Button'
import { Callout } from '../components/ui/Callout'
import { cx } from '../components/ui/cx'
import { IconCheck, IconFlag, IconInfo, IconNote, IconPencil, IconPlay, IconPrinter } from '../components/ui/icons'
import { db } from '../db/database'
import { createIssue, IssueConflictError, IssueReferenceError, updateIssue } from '../db/issues'
import {
  buildProblemCards,
  ISSUE_LIMITS,
  ISSUE_STATUSES,
  issueStatusLabel,
  newObservationIds,
  stepFate,
  issueSchema,
  type Issue,
  type IssueStatus,
  type ProblemCard,
  type StepFate,
} from '../domain/issues'
import { OUTCOMES, reasonLabel } from '../domain/trial'
import { InstructionFrame } from '../features/instructions/InstructionFrame'
import { useInstructionContext } from '../features/instructions/useInstructionContext'
import { formatDateTime, plural } from '../features/instructions/format'
import { OutcomeTag } from '../features/trials/outcomes'
import { mutate, useLibrary } from '../stores/libraryStore'
import { toast } from '../stores/toastStore'
import { StepImage } from '../features/media/StepImage'
import { NotFoundPage } from './NotFoundPage'

const countTrials = (n: number) => `${n} ${plural(n, ['испытание', 'испытания', 'испытаний'])}`
const countTrialsGenitive = (n: number) => `${n} ${plural(n, ['испытания', 'испытаний', 'испытаний'])}`

/**
 * Открытый для правки текст задачи. Одновременно редактируется одна карточка.
 * `base` фиксируется при открытии формы: сохранение сверяется именно с этой ревизией,
 * а не с карточкой, которую фоновое обновление могло заменить свежими данными другой вкладки.
 */
type TaskEditor = {
  key: string
  /** Задача на момент открытия формы; null — задачи ещё не было. */
  base: { id: string; revision: number; task: string } | null
  text: string
  /** Сохранение отклонено: задачу изменили (или создали) в другой вкладке. `stored` — что сейчас в базе. */
  conflict: { stored: Issue | null } | null
}

function describeError(error: unknown): string {
  if (error instanceof IssueConflictError) return `${error.message} На экране — актуальное состояние, проверьте его.`
  if (error instanceof IssueReferenceError) return error.message
  return 'Не удалось сохранить задачу: браузер не дал записать данные.'
}

const baseOf = (issue: Issue | null): TaskEditor['base'] =>
  issue ? { id: issue.id, revision: issue.revision, task: issue.task } : null

/**
 * Замечания по шагам: что затрудняло в завершённых испытаниях и что с этим делает редактор.
 * Наблюдения здесь только читаются; меняются лишь задачи редактору.
 */
export function IssuesPage({ id }: { id: string }) {
  const snapshot = useLibrary((s) => s.snapshot)
  const [editor, setEditor] = useState<TaskEditor | null>(null)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  /** Ошибка действия показывается в самой карточке, рядом с кнопкой, а не во всплывающем сообщении. */
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null)
  const context = useInstructionContext(id)

  const data = useMemo(() => {
    const instruction = snapshot?.instructions.find((i) => i.id === id)
    if (!snapshot || !instruction) return null
    const versions = snapshot.versions.filter((v) => v.instructionId === id).sort((a, b) => a.number - b.number)
    const sessions = snapshot.sessions.filter((s) => s.instructionId === id)
    const issues = snapshot.issues.filter((i) => i.instructionId === id)
    const corrupt = sessions.filter((s) => snapshot.corruptSessionIds.has(s.id))
    const finished = sessions.filter((s) => s.status === 'finished' && !snapshot.corruptSessionIds.has(s.id))
    return {
      instruction,
      versions,
      draft: snapshot.drafts.find((d) => d.instructionId === id) ?? null,
      cards: buildProblemCards(versions, sessions, issues, snapshot.corruptSessionIds),
      finished,
      running: sessions.filter((s) => s.status === 'in_progress' && !snapshot.corruptSessionIds.has(s.id)).length,
      corrupt: corrupt.length,
    }
  }, [snapshot, id])

  // Несохранённый текст задачи не теряется при уходе со страницы.
  const saveRef = useRef<() => Promise<boolean>>(async () => true)
  const dirtyRef = useRef(false)
  const discardRef = useRef(() => {})
  const conflictRef = useRef(false)
  // Текст формы, который уже лежит в базе, не считается несохранённым: снимок библиотеки после
  // записи обновляется раньше, чем закрывается форма, и мгновенное обновление страницы в этот момент
  // не должно предупреждать о потере уже сохранённого текста.
  const storedTask = editor ? (data?.cards.find((c) => c.key === editor.key)?.issue?.task ?? null) : null
  const dirty =
    editor !== null &&
    (editor.conflict !== null ||
      (editor.text.trim() !== (editor.base?.task ?? '').trim() && editor.text.trim() !== (storedTask ?? '').trim()))
  const run = async (key: string, action: () => Promise<unknown>, success?: string): Promise<boolean> => {
    setBusyKey(key)
    setFailure(null)
    try {
      await mutate(action)
      if (success) toast.success(success)
      return true
    } catch (error) {
      setFailure({ key, message: describeError(error) })
      return false
    } finally {
      setBusyKey(null)
    }
  }

  /**
   * Сохраняет текст формы относительно ревизии, от которой начата правка. Если задачу изменили
   * в другой вкладке, ничего не записывается: форма показывает конфликт и сохраняет локальный текст.
   * Исключение — другая вкладка меняла только состояние или источники, а текст тот же: тогда
   * правка текста ничего чужого не затирает и записывается поверх новой ревизии.
   */
  // Идущее сохранение. Уход со страницы в этот момент дожидается его, а не запускает второе:
  // повторная запись от старой ревизии приняла бы только что сохранённый текст за чужое изменение.
  const savingRef = useRef<Promise<boolean> | null>(null)
  const saveTask = (current: TaskEditor, card: ProblemCard): Promise<boolean> => {
    if (savingRef.current) return savingRef.current
    const saving = saveTaskNow(current, card).finally(() => {
      savingRef.current = null
    })
    savingRef.current = saving
    return saving
  }

  const saveTaskNow = async (current: TaskEditor, card: ProblemCard): Promise<boolean> => {
    setBusyKey(card.key)
    setFailure(null)
    const write = (base: TaskEditor['base']) =>
      mutate(() =>
        base
          ? updateIssue(db, base, { task: current.text })
          : createIssue(db, {
              instructionVersionId: card.version.id,
              stepId: card.stepId,
              task: current.text,
              sourceObservationIds: card.observations.map((o) => o.observationId),
            }),
      )
    try {
      try {
        await write(current.base)
      } catch (error) {
        const stored = error instanceof IssueConflictError ? error.stored : undefined
        if (stored === undefined) throw error
        const textUntouched = stored !== null && current.base !== null && stored.task === current.base.task
        if (!textUntouched) {
          setEditor({ ...current, conflict: { stored } })
          return false
        }
        await write(baseOf(stored))
      }
      setEditor(null)
      toast.success(current.base ? 'Текст задачи сохранён.' : `Задача по действию ${card.stepIndex + 1} создана.`)
      return true
    } catch (error) {
      if (error instanceof IssueConflictError) {
        setEditor({ ...current, conflict: { stored: error.stored } })
      } else {
        setFailure({ key: card.key, message: describeError(error) })
      }
      return false
    } finally {
      setBusyKey(null)
    }
  }

  /** «Сохранить мой текст» после конфликта: сначала повторная сверка с базой, затем запись. */
  const keepMine = async (current: TaskEditor, card: ProblemCard) => {
    const issueId = current.conflict?.stored?.id ?? current.base?.id
    let fresh: Issue | null = null
    try {
      const raw = issueId ? await db.issues.get(issueId) : await db.issues.where('[instructionVersionId+stepId]').equals([card.version.id, card.stepId]).first()
      fresh = raw ? issueSchema.parse(raw) : null
    } catch {
      setFailure({ key: card.key, message: 'Не удалось прочитать задачу из браузера. Повторите попытку.' })
      return
    }
    const seen = current.conflict?.stored ?? null
    if ((fresh?.revision ?? null) !== (seen?.revision ?? null) || fresh?.id !== seen?.id) {
      // Пока пользователь решал, задачу изменили ещё раз: показываем новое состояние, ничего не записывая.
      setEditor({ ...current, conflict: { stored: fresh } })
      return
    }
    await saveTask({ ...current, base: baseOf(fresh), conflict: null }, card)
  }

  const takeTheirs = (current: TaskEditor) => {
    const stored = current.conflict?.stored ?? null
    setEditor({ ...current, base: baseOf(stored), text: stored?.task ?? '', conflict: null })
  }

  // useLayoutEffect, а не useEffect: ссылки для охранника ухода обновляются в том же коммите, что и
  // экран. После сохранения форма закрывается вне обработчика нажатия, и пассивный эффект ждал бы
  // отрисовки; переход в это окно видел бы ещё открытую форму и сохранял бы её второй раз.
  useLayoutEffect(() => {
    dirtyRef.current = dirty
    conflictRef.current = editor?.conflict != null
    discardRef.current = () => setEditor(null)
    saveRef.current = async () => {
      if (savingRef.current) return savingRef.current
      if (!editor) return true
      // Пока конфликт не разрешён, уход не сохраняет молча ни одну из версий текста.
      if (editor.conflict) return false
      const card = data?.cards.find((c) => c.key === editor.key)
      return card ? saveTask(editor, card) : true
    }
  })
  useEffect(
    () =>
      setLeaveGuard({
        isBlocking: () => dirtyRef.current,
        trySave: () => saveRef.current(),
        canRetry: () => !conflictRef.current,
        discard: () => discardRef.current(),
        describe: () =>
          conflictRef.current
            ? 'Текст задачи не сохранён: задачу изменили в другой вкладке, выберите, какой текст оставить.'
            : 'Текст задачи редактору не сохранён.',
      }),
    [],
  )

  // Обновление или закрытие вкладки с несохранённым текстом (в том числе при конфликте) —
  // стандартное предупреждение браузера. Текст при этом не записывается: при конфликте
  // запись затёрла бы чужие изменения. Обработчик есть, только пока форма отличается от сохранённого.
  // useLayoutEffect: обработчик снимается в том же коммите, где форма закрылась после сохранения.
  // С useEffect он снимался бы уже после отрисовки, и мгновенное обновление страницы успевало бы
  // показать лишнее предупреждение при уже сохранённом тексте.
  useLayoutEffect(() => {
    if (!dirty) return
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [dirty])

  if (!data || !context) return <NotFoundPage what="instruction" />
  const { versions, draft, cards, finished } = data
  const latest = versions.at(-1)

  const totalDifficult = cards.filter((c) => c.observations.length > 0).length
  const byVersion = versions
    .slice()
    .reverse()
    .map((version) => ({
      version,
      cards: cards.filter((c) => c.version.id === version.id),
      finished: finished.filter((s) => s.instructionVersionId === version.id).length,
    }))
    .filter((group) => group.cards.length > 0 || group.finished > 0)

  return (
    <Page wide>
      <InstructionFrame
        id={id}
        section="issues"
        context={context}
        title="Замечания по действиям"
        lead="Действия, в которых во время завершённых испытаний понадобилась подсказка или помощь. Решите, что уточнить, и внесите исправление в следующую версию."
        actions={
          <ButtonLink href={paths.report(id)} icon={<IconPrinter size={18} />}>
            Отчёт для печати
          </ButtonLink>
        }
      />

      <div className="grid gap-6">
        <IssuesGlossary />
        {(data.corrupt > 0 || data.running > 0) && (
          <div className="grid gap-3">
            {data.corrupt > 0 && (
              <Callout tone="warning" title={`Не учтено ${countTrials(data.corrupt)}: запись повреждена.`}>
                <p>Такие записи не удаляются, но в замечаниях и сравнении не используются.</p>
              </Callout>
            )}
            {data.running > 0 && (
              <p className="text-sm text-ink-muted">
                Незавершённые испытания ({data.running}) появятся здесь после завершения.
              </p>
            )}
          </div>
        )}

        {byVersion.length === 0 ? (
          <EmptyIssues id={id} />
        ) : (
          <>
            <p className="text-ink-soft" role="status">
              {totalDifficult === 0
                ? `В ${countTrialsGenitive(finished.length)} затруднений не отмечено. Это не значит, что инструкция понятна всем: испытаний может быть мало.`
                : `Действий с затруднениями: ${totalDifficult}. Учтены только завершённые испытания (${finished.length}).`}
            </p>
            {byVersion.map((group) => (
              <section key={group.version.id} aria-labelledby={`issues-v${group.version.number}`} className="grid gap-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <h2 id={`issues-v${group.version.number}`} className="text-lg font-semibold">
                    Версия {group.version.number}
                    {group.version.id === latest?.id && <span className="font-normal text-ink-muted"> (последняя)</span>}
                  </h2>
                  <p className="text-sm text-ink-muted">Завершено {countTrials(group.finished)}</p>
                </div>
                {group.cards.length === 0 ? (
                  <p className="rounded-[var(--radius-lg)] border border-dashed border-line-control px-4 py-3.5 text-sm text-ink-muted">
                    Затруднений не отмечено.
                  </p>
                ) : (
                  // Один лист на версию: проблемные шаги — строками с разделителями, а не отдельными карточками.
                  <ul className="surface divide-y divide-line">
                    {group.cards.map((card) => (
                      <li key={card.key}>
                        <ProblemCardView
                          card={card}
                          fate={stepFate(card, versions, draft)}
                          instructionId={id}
                          editor={editor?.key === card.key ? editor : null}
                          busy={busyKey === card.key}
                          locked={editor !== null && editor.key !== card.key}
                          failure={failure?.key === card.key ? failure.message : null}
                          onOpen={() => {
                            setFailure(null)
                            setEditor({ key: card.key, base: baseOf(card.issue), text: card.issue?.task ?? '', conflict: null })
                          }}
                          onChange={(text) => setEditor((current) => (current ? { ...current, text } : current))}
                          onCancel={() => setEditor(null)}
                          onSave={() => editor && void saveTask(editor, card)}
                          onKeepMine={() => editor && void keepMine(editor, card)}
                          onTakeTheirs={() => editor && takeTheirs(editor)}
                          onStatus={(status) =>
                            card.issue &&
                            void run(card.key, () => updateIssue(db, card.issue!, { status }), `Состояние задачи: «${issueStatusLabel(status)}».`)
                          }
                          onAddObservations={(ids) =>
                            card.issue &&
                            void run(
                              card.key,
                              () =>
                                updateIssue(db, card.issue!, {
                                  sourceObservationIds: [...card.issue!.sourceObservationIds, ...ids],
                                }),
                              'Новые наблюдения добавлены к задаче.',
                            )
                          }
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </>
        )}
      </div>
    </Page>
  )
}

/** Короткая справка по словам этого экрана — раскрывается по желанию, не занимает место. */
function IssuesGlossary() {
  return (
    <details className="group rounded-[var(--radius-lg)] border border-line bg-paper px-4 [&[open]]:pb-4">
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold text-ink-soft hover:text-ink">
        <IconInfo size={16} className="shrink-0 text-brand-strong" />
        Как читать замечания
      </summary>
      <dl className="grid gap-x-6 gap-y-3 pt-1 text-sm text-ink-soft sm:grid-cols-2">
        <div>
          <dt className="font-semibold text-ink">Наблюдение</dt>
          <dd>Отметка наставника по одному действию в одном испытании: что он увидел, причины и заметка.</dd>
        </div>
        <div>
          <dt className="font-semibold text-ink">Затруднение</dt>
          <dd>«С подсказкой», «С помощью» или «Не получилось». «Не проверялось» затруднением не считается.</dd>
        </div>
        <div>
          <dt className="font-semibold text-ink">Задача редактору</dt>
          <dd>Ваша запись о том, что уточнить в действии. Хранит ссылки на наблюдения, из которых возникла.</dd>
        </div>
        <div>
          <dt className="font-semibold text-ink">Исправление</dt>
          <dd>Новая формулировка в следующей версии. Помогла ли она, покажет повторное испытание.</dd>
        </div>
      </dl>
    </details>
  )
}

function EmptyIssues({ id }: { id: string }) {
  return (
    <div className="surface grid justify-items-start gap-3 p-5 sm:p-7">
      <h2 className="text-lg font-semibold">Замечаний пока нет</h2>
      <p className="max-w-[60ch] text-ink-soft">
        Они появятся после завершённых испытаний. Здесь соберутся действия, для которых понадобилась подсказка или
        помощь, и действия, которые во время испытания не удалось выполнить.
      </p>
      <ButtonLink href={paths.trials(id)} variant="primary" icon={<IconPlay size={18} />}>
        К испытаниям
      </ButtonLink>
    </div>
  )
}

function fateText(fate: StepFate): string | null {
  switch (fate.kind) {
    case 'current':
      if (fate.draft === 'changed') return 'В черновике формулировка уже изменена. После публикации проведите испытание новой версии.'
      if (fate.draft === 'removed') return 'В черновике это действие удалено.'
      return null
    case 'reworded':
      return `В версии ${fate.versionNumber} формулировка другая. Повторное испытание покажет, помогла ли правка.`
    case 'same':
      return `В версии ${fate.versionNumber} это действие не менялось.`
    case 'removed':
      return `В версии ${fate.versionNumber} этого действия нет.`
  }
}

function ProblemCardView({
  card,
  fate,
  instructionId,
  editor,
  busy,
  locked,
  failure,
  onOpen,
  onChange,
  onCancel,
  onSave,
  onKeepMine,
  onTakeTheirs,
  onStatus,
  onAddObservations,
}: {
  card: ProblemCard
  fate: StepFate
  instructionId: string
  editor: TaskEditor | null
  busy: boolean
  locked: boolean
  failure: string | null
  onOpen: () => void
  onChange: (text: string) => void
  onCancel: () => void
  onSave: () => void
  onKeepMine: () => void
  onTakeTheirs: () => void
  onStatus: (status: IssueStatus) => void
  onAddObservations: (ids: string[]) => void
}) {
  const headingId = `card-${card.key}`
  const stepImage = card.version.steps.find((st) => st.stepId === card.stepId)?.image
  const notes = card.observations.filter((o) => o.note.trim() !== '')
  const fresh = card.issue ? newObservationIds(card) : []
  const note = fateText(fate)
  // Править можно шаг, который есть в последней версии; удалённый шаг уже не исправить правкой.
  const editable = fate.kind !== 'removed'
  const outcomes = OUTCOMES.filter((o) => card.outcomes[o.id] > 0)

  return (
    <article
      aria-labelledby={headingId}
      className="grid gap-5 p-4 sm:p-6 lg:grid-cols-[minmax(0,1fr)_21rem] lg:gap-x-10"
      data-problem-card={card.stepId}
      data-tour="issue-card"
      data-step-id={card.stepId}
      data-version-id={card.version.id}
      data-version-number={card.version.number}
      data-step-number={card.stepIndex + 1}
    >
      <div className="grid min-w-0 content-start gap-5">
      <header
        data-tour="issue-evidence"
        className="grid grid-cols-[2.25rem_minmax(0,1fr)] gap-x-3 sm:grid-cols-[2.75rem_minmax(0,1fr)] sm:gap-x-4"
      >
        <span aria-hidden="true" className="margin-number mt-0.5" data-mark="true">
          {card.stepIndex + 1}
        </span>
        <div className="grid min-w-0 gap-2">
          <h3 id={headingId} className="text-lg leading-snug font-normal wrap-anywhere sm:text-xl sm:leading-snug">
            <span className="sr-only">
              Действие {card.stepIndex + 1} версии {card.version.number}:{' '}
            </span>
            {card.stepText}
          </h3>
          {/* Миниатюра изображения шага той версии, по которой шли испытания: затруднение могло быть в картинке. */}
          {stepImage && <StepImage image={stepImage} stepNumber={card.stepIndex + 1} size="thumb" />}
          <p className="font-semibold text-ink">
            {card.observations.length > 0
              ? `Затруднение в ${card.sessionsWithDifficulty} из ${countTrialsGenitive(card.sessionsMarked)}, где действие отмечено`
              : 'Наблюдений с затруднением больше нет: испытания удалены'}
          </p>
          {outcomes.length > 0 && (
            <ul className="flex flex-wrap gap-1.5" aria-label="Результаты по этому действию">
              {outcomes.map((o) => (
                <li key={o.id} className="flex items-center gap-1">
                  <OutcomeTag outcome={o.id} />
                  <span className="text-sm text-ink-soft tabular-nums">× {card.outcomes[o.id]}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </header>

      {(card.reasons.length > 0 || notes.length > 0 || card.observations.length > 0) && (
        <div className="grid gap-4 border-t border-line pt-4">
          {card.reasons.length > 0 && (
            <div className="grid gap-1.5">
              <h4 className="text-sm font-semibold text-ink-muted">Причины, отмеченные наставником</h4>
              <ul className="flex flex-wrap gap-1.5">
                {card.reasons.map(({ reason, count }) => (
                  <li key={reason}>
                    <Badge tone="neutral">
                      {reasonLabel(reason)}: {count}
                    </Badge>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <details className="group grid gap-2" open={notes.length > 0 && notes.length <= 3}>
            <summary className="flex min-h-11 w-fit cursor-pointer items-center gap-2 rounded-[var(--radius-md)] text-sm font-semibold text-ink-soft hover:text-ink">
              <IconNote size={16} />
              Наблюдения ({card.observations.length}){notes.length > 0 && `, с заметками: ${notes.length}`}
            </summary>
            <ol className="grid gap-2">
              {card.observations.map((o) => (
                <li key={o.observationId} className="grid gap-1.5 rounded-[var(--radius-md)] bg-sunken px-3.5 py-3">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <OutcomeTag outcome={o.outcome} />
                    {o.reasons.map((r) => (
                      <span key={r} className="text-sm text-ink-soft">
                        {reasonLabel(r)}
                      </span>
                    ))}
                  </div>
                  {o.note && <p className="text-sm wrap-anywhere text-ink">«{o.note}»</p>}
                  <a
                    href={paths.trial(o.sessionId)}
                    className="inline-flex min-h-11 w-fit items-center text-sm font-semibold text-brand-strong underline underline-offset-2 hover:text-ink sm:min-h-0"
                  >
                    Испытание от {formatDateTime(o.finishedAt)}
                  </a>
                </li>
              ))}
            </ol>
          </details>
        </div>
      )}
      </div>

      <section
        aria-label={`Задача редактору по действию ${card.stepIndex + 1}`}
        data-task
        data-tour="issue-task"
        className="grid content-start gap-4 border-t border-line pt-4 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-8"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="font-semibold">Задача редактору</h4>
          {card.issue ? (
            <Badge tone={card.issue.status === 'fixed' ? 'success' : 'brand'} icon={card.issue.status === 'fixed' ? <IconCheck size={12} /> : <IconFlag size={12} />}>
              {issueStatusLabel(card.issue.status)}
            </Badge>
          ) : (
            <Badge tone="draft">Не создана</Badge>
          )}
        </div>

        {editor ? (
          <TaskForm
            value={editor.text}
            onChange={onChange}
            onCancel={onCancel}
            onSave={onSave}
            busy={busy}
            isNew={!editor.base}
            conflict={editor.conflict}
            onKeepMine={onKeepMine}
            onTakeTheirs={onTakeTheirs}
          />
        ) : card.issue ? (
          <div className="grid gap-3">
            {card.issue.task ? (
              <p className="wrap-anywhere text-ink">{card.issue.task}</p>
            ) : (
              <p className="text-sm text-ink-muted">Что исправить, не записано.</p>
            )}
            <StatusPicker value={card.issue.status} disabled={busy || locked} onChange={onStatus} name={card.key} />
            {fresh.length > 0 && (
              <Callout
                title={`После создания задачи — ещё ${fresh.length} ${plural(fresh.length, ['наблюдение', 'наблюдения', 'наблюдений'])} с затруднением`}
                actions={
                  <Button onClick={() => onAddObservations(fresh)} disabled={busy || locked}>
                    Добавить к задаче
                  </Button>
                }
              >
                <p>Задача основана на {card.issue.sourceObservationIds.length} из {card.observations.length}.</p>
              </Callout>
            )}
          </div>
        ) : (
          <p className="text-sm text-ink-muted">
            Запишите, что уточнить в действии. Задача сохранит ссылки на эти наблюдения.
          </p>
        )}

        {failure && (
          <Callout tone="danger" role="alert" title="Изменение не сохранено">
            <p>{failure}</p>
          </Callout>
        )}

        {note && <p className="text-sm text-ink-soft">{note}</p>}

        {!editor && (
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            {editable && (
              <ButtonLink
                href={paths.editor(instructionId, card.stepId)}
                // Главное действие — только там, где правка ещё не сделана; иначе — второй уровень.
                variant={card.issue?.status === 'fixed' || card.issue?.status === 'retest' ? 'secondary' : 'primary'}
                icon={<IconPencil size={18} />}
                aria-disabled={locked || undefined}
                className={cx(locked && 'pointer-events-none opacity-60')}
                tabIndex={locked ? -1 : undefined}
              >
                Внести правку
                <span className="sr-only"> в действие {card.stepIndex + 1}</span>
              </ButtonLink>
            )}
            <Button onClick={onOpen} disabled={busy || locked}>
              {card.issue ? 'Изменить текст задачи' : 'Создать задачу'}
            </Button>
          </div>
        )}
      </section>
    </article>
  )
}

function TaskForm({
  value,
  onChange,
  onCancel,
  onSave,
  busy,
  isNew,
  conflict,
  onKeepMine,
  onTakeTheirs,
}: {
  value: string
  onChange: (text: string) => void
  onCancel: () => void
  onSave: () => void
  busy: boolean
  isNew: boolean
  conflict: TaskEditor['conflict']
  onKeepMine: () => void
  onTakeTheirs: () => void
}) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => ref.current?.focus(), [])
  const over = value.length > ISSUE_LIMITS.taskMax
  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (!over) onSave()
      }}
    >
      <div className="grid gap-1.5">
        <div className="flex items-baseline justify-between gap-3">
          <label htmlFor="task-text" className="font-semibold">
            Что исправить <span className="font-normal text-ink-muted">— необязательно</span>
          </label>
          <span className={cx('text-xs tabular-nums', over ? 'font-medium text-red-ink' : 'text-ink-muted')}>
            {value.length} / {ISSUE_LIMITS.taskMax}
          </span>
        </div>
        <textarea
          id="task-text"
          ref={ref}
          value={value}
          rows={3}
          aria-describedby="task-hint"
          aria-invalid={over || undefined}
          onChange={(e) => onChange(e.target.value)}
          className="block w-full rounded-[var(--radius-md)] border border-line-strong bg-paper px-3.5 py-2.5 text-base text-ink placeholder:text-ink-muted hover:border-ink-muted focus-visible:border-brand"
          placeholder="Например: указать размер кусочков"
        />
        <p id="task-hint" className="text-sm text-ink-muted">
          Опишите правку текста. Не записывайте имена и сведения о здоровье участников.
        </p>
      </div>
      {conflict && (
        <Callout
          tone="warning"
          role="alert"
          title={conflict.stored ? 'Задачу изменили в другой вкладке' : 'Задачу удалили в другой вкладке'}
          actions={
            <>
              <Button onClick={onKeepMine} disabled={busy || over}>
                Сохранить мой текст
              </Button>
              {conflict.stored && (
                <Button onClick={onTakeTheirs} disabled={busy} variant="quiet">
                  Взять текст из другой вкладки
                </Button>
              )}
            </>
          }
        >
          {conflict.stored ? (
            <p>
              Сейчас сохранено: {conflict.stored.task ? `«${conflict.stored.task}»` : 'текст пуст'} (состояние «
              {issueStatusLabel(conflict.stored.status)}»). Ваш текст в поле выше не записан. Выберите, какой оставить.
            </p>
          ) : (
            <p>Ваш текст в поле выше не записан. Его можно сохранить как новую задачу.</p>
          )}
        </Callout>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button type="submit" variant="primary" disabled={busy || over || conflict !== null}>
          {isNew ? 'Сохранить задачу' : 'Сохранить текст'}
        </Button>
        <Button onClick={onCancel} disabled={busy} variant="quiet">
          Отмена
        </Button>
      </div>
    </form>
  )
}

function StatusPicker({
  value,
  onChange,
  disabled,
  name,
}: {
  value: IssueStatus
  onChange: (status: IssueStatus) => void
  disabled: boolean
  name: string
}) {
  return (
    <fieldset className="grid min-w-0 gap-2" disabled={disabled}>
      <legend className="mb-2 text-sm font-semibold text-ink-muted">Состояние задачи</legend>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2 min-[400px]:grid-cols-2">
        {ISSUE_STATUSES.map((status) => {
          const checked = status.id === value
          return (
            <label
              key={status.id}
              className={cx(
                'flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[var(--radius-md)] border px-3 py-2 text-sm font-semibold transition-colors',
                'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand',
                checked ? 'border-brand bg-brand-tint text-brand-strong' : 'border-line-control bg-paper text-ink-soft hover:bg-sunken',
                disabled && 'cursor-not-allowed opacity-70',
              )}
            >
              <input
                type="radio"
                name={`status-${name}`}
                value={status.id}
                checked={checked}
                onChange={() => onChange(status.id)}
                className="size-[1.125rem] shrink-0 accent-brand"
              />
              <span>{status.label}</span>
            </label>
          )
        })}
      </div>
      <p className="text-sm text-ink-muted">{ISSUE_STATUSES.find((s) => s.id === value)?.hint}</p>
    </fieldset>
  )
}
