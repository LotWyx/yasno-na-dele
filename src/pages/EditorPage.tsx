import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { navigate, paths } from '../app/router'
import { Page, PageHeader } from '../components/layout/Page'
import { Button } from '../components/ui/Button'
import { ConfirmDialog } from '../components/ui/ConfirmDialog'
import { AutoTextArea, FieldShell, TextInput } from '../components/ui/Field'
import { IconAlert, IconList, IconLock, IconPlus, IconRestore } from '../components/ui/icons'
import { db } from '../db/database'
import { discardDraft, publishDraft } from '../db/repository'
import { diffContent } from '../domain/diff'
import { createDraftStep, insertStepsAt, moveStep, removeStep, updateStepText } from '../domain/draft'
import { validateDraftForPublish, type PublishProblem } from '../domain/publish'
import { LIMITS, type Draft } from '../domain/types'
import { DemoBadge, VersionMark } from '../features/instructions/badges'
import { describeDiff } from '../features/instructions/describeDiff'
import { countSteps } from '../features/instructions/format'
import { BulkAddSteps } from '../features/instructions/editor/BulkAddSteps'
import { PublishPanel } from '../features/instructions/editor/PublishPanel'
import { SaveIndicator } from '../features/instructions/editor/SaveIndicator'
import { StepEditorRow, type StepRowHandlers } from '../features/instructions/editor/StepEditorRow'
import { useDraftEditor } from '../features/instructions/editor/useDraftEditor'
import { mutate, useLibrary } from '../stores/libraryStore'
import { toast } from '../stores/toastStore'
import { NotFoundPage } from './NotFoundPage'

type FocusRequest = { stepId: string; part: 'text' | 'up' | 'down'; caret?: number | 'end' }

export function EditorPage({ id }: { id: string }) {
  const snapshot = useLibrary((s) => s.snapshot)
  const { draft, loadError, saveState, update, flush, abandon } = useDraftEditor(id)

  const [showProblems, setShowProblems] = useState(false)
  const [bulkOpen, setBulkOpen] = useState(false)
  const [confirmPublish, setConfirmPublish] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [announcement, setAnnouncement] = useState('')

  const nodes = useRef(new Map<string, HTMLElement>())
  const pendingFocus = useRef<FocusRequest | null>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  const descriptionRef = useRef<HTMLTextAreaElement | null>(null)
  const addButtonRef = useRef<HTMLButtonElement>(null)
  const stepsHeadingRef = useRef<HTMLHeadingElement>(null)

  const instruction = snapshot?.instructions.find((i) => i.id === id)
  const versions = useMemo(() => snapshot?.versions.filter((v) => v.instructionId === id) ?? [], [snapshot, id])
  const base = draft?.baseVersionId ? (versions.find((v) => v.id === draft.baseVersionId) ?? null) : null
  const latestNumber = versions.at(-1)?.number ?? 0
  const nextNumber = latestNumber + 1
  const stale = draft !== null && draft.baseVersionId !== (versions.at(-1)?.id ?? null)

  const problems = useMemo(() => (draft ? validateDraftForPublish(draft, base) : []), [draft, base])
  const diff = useMemo(() => (draft && base ? diffContent(base, draft) : null), [draft, base])

  // После перестановки или добавления возвращаем фокус туда, где его ждёт пользователь.
  useLayoutEffect(() => {
    const request = pendingFocus.current
    if (!request) return
    pendingFocus.current = null
    let node = nodes.current.get(`${request.stepId}:${request.part}`)
    if (node instanceof HTMLButtonElement && node.disabled) {
      node = nodes.current.get(`${request.stepId}:${request.part === 'up' ? 'down' : 'up'}`)
    }
    if (node instanceof HTMLButtonElement && node.disabled) node = nodes.current.get(`${request.stepId}:text`)
    node?.focus()
    if (node instanceof HTMLTextAreaElement && request.caret !== undefined) {
      const at = request.caret === 'end' ? node.value.length : request.caret
      node.setSelectionRange(at, at)
    }
  })

  if (loadError === 'missing') return <NotFoundPage what="instruction" />
  if (loadError === 'failed') {
    return (
      <Page>
        <PageHeader
          title="Не удалось открыть черновик"
          lead="Браузер не дал прочитать локальные данные. Обновите страницу; если не поможет — проверьте, не включён ли приватный режим."
          back={{ href: paths.library(), label: 'Инструкции' }}
        />
      </Page>
    )
  }
  if (!draft) {
    return (
      <Page>
        <p className="text-ink-muted" role="status">
          Открываем черновик…
        </p>
      </Page>
    )
  }

  const register = (stepId: string, part: FocusRequest['part'], node: HTMLElement | null) => {
    const key = `${stepId}:${part}`
    if (node) nodes.current.set(key, node)
    else nodes.current.delete(key)
  }

  const setSteps = (change: (steps: Draft['steps']) => Draft['steps'], immediate = true) =>
    update((d) => ({ ...d, steps: change(d.steps) }), { immediate })

  const hasRoomFor = (count: number) => {
    if (draft.steps.length + count <= LIMITS.stepsMax) return true
    setAnnouncement(`В инструкции может быть не больше ${LIMITS.stepsMax} шагов.`)
    toast.error(`В инструкции может быть не больше ${LIMITS.stepsMax} шагов. Разделите её на две.`)
    return false
  }

  const handlers: StepRowHandlers = {
    onChange: (stepId, text) => setSteps((steps) => updateStepText(steps, stepId, text), false),
    onSplit: (stepId, before, after) => {
      if (!hasRoomFor(1)) return
      const created = createDraftStep(after.trimStart())
      setSteps((steps) => {
        const index = steps.findIndex((s) => s.stepId === stepId)
        return insertStepsAt(updateStepText(steps, stepId, before.trimEnd()), index + 1, [created])
      })
      pendingFocus.current = { stepId: created.stepId, part: 'text', caret: 0 }
    },
    onPasteLines: (stepId, before, lines, after) => {
      if (!hasRoomFor(lines.length - 1)) return
      const [first = '', ...rest] = lines
      const created = rest.map((text) => createDraftStep(text))
      const last = created.at(-1)
      if (last) last.text = `${last.text}${after}`
      setSteps((steps) => {
        const index = steps.findIndex((s) => s.stepId === stepId)
        return insertStepsAt(updateStepText(steps, stepId, `${before}${first}`), index + 1, created)
      })
      pendingFocus.current = { stepId: last?.stepId ?? stepId, part: 'text', caret: 'end' }
      setAnnouncement(`Добавлено шагов: ${lines.length}.`)
    },
    onRemoveEmpty: (stepId) => {
      const index = draft.steps.findIndex((s) => s.stepId === stepId)
      const neighbour = draft.steps[index - 1] ?? draft.steps[index + 1]
      setSteps((steps) => removeStep(steps, stepId))
      if (neighbour) pendingFocus.current = { stepId: neighbour.stepId, part: 'text', caret: 'end' }
    },
    onMove: (stepId, delta, from) => {
      const index = draft.steps.findIndex((s) => s.stepId === stepId)
      const target = Math.max(0, Math.min(draft.steps.length - 1, index + delta))
      if (target === index) return
      setSteps((steps) => moveStep(steps, stepId, delta))
      pendingFocus.current = { stepId, part: from === 'button' ? (delta < 0 ? 'up' : 'down') : 'text' }
      setAnnouncement(`Шаг перемещён на позицию ${target + 1} из ${draft.steps.length}.`)
    },
    onRemove: (stepId) => {
      const index = draft.steps.findIndex((s) => s.stepId === stepId)
      const removed = draft.steps[index]
      if (!removed) return
      const neighbour = draft.steps[index + 1] ?? draft.steps[index - 1]
      setSteps((steps) => removeStep(steps, stepId))
      if (neighbour) pendingFocus.current = { stepId: neighbour.stepId, part: 'text', caret: 'end' }
      else addButtonRef.current?.focus()
      toast.info(`Шаг ${index + 1} удалён.`, {
        label: 'Вернуть',
        run: () => setSteps((steps) => (steps.some((s) => s.stepId === removed.stepId) ? steps : insertStepsAt(steps, index, [removed]))),
      })
    },
  }

  const addStep = () => {
    if (!hasRoomFor(1)) return
    const created = createDraftStep()
    setSteps((steps) => [...steps, created])
    pendingFocus.current = { stepId: created.stepId, part: 'text' }
  }

  const addLines = (lines: string[]) => {
    const onlyBlank = draft.steps.length === 1 && draft.steps[0]?.text.trim() === ''
    if (!onlyBlank && !hasRoomFor(lines.length)) return
    const created = lines.map((text) => createDraftStep(text))
    setSteps((steps) => (onlyBlank ? created : [...steps, ...created]))
    setBulkOpen(false)
    setAnnouncement(`Добавлено шагов: ${lines.length}.`)
    stepsHeadingRef.current?.focus()
  }

  const restoreStep = (step: { stepId: string; text: string; position: number }) => {
    if (!hasRoomFor(1)) return
    setSteps((steps) => insertStepsAt(steps, step.position, [{ stepId: step.stepId, text: step.text }]))
    pendingFocus.current = { stepId: step.stepId, part: 'text', caret: 'end' }
  }

  const focusProblem = (problem: PublishProblem) => {
    const target = problem.target
    if (target.kind === 'title') titleRef.current?.focus()
    else if (target.kind === 'description') descriptionRef.current?.focus()
    else if (target.kind === 'step') nodes.current.get(`${target.stepId}:text`)?.focus()
    else stepsHeadingRef.current?.focus()
  }

  const requestPublish = () => {
    if (problems.length > 0) {
      setShowProblems(true)
      setAnnouncement(`Публикация невозможна: ${problems.map((p) => p.message).join(' ')}`)
      const first = problems[0]
      if (first) focusProblem(first)
      return
    }
    setConfirmPublish(true)
  }

  const publish = async () => {
    setPublishing(true)
    try {
      await flush()
      const version = await mutate(() => publishDraft(db, id))
      abandon()
      setConfirmPublish(false)
      toast.success(`Версия ${version.number} опубликована. Её текст больше не меняется.`)
      navigate(paths.instruction(id, version.number))
    } catch (error) {
      setConfirmPublish(false)
      setShowProblems(true)
      toast.error(error instanceof Error ? error.message : 'Не удалось опубликовать версию.')
    } finally {
      setPublishing(false)
    }
  }

  const discard = async () => {
    setConfirmDiscard(false)
    abandon()
    try {
      const result = await mutate(() => discardDraft(db, id))
      if (result === 'instruction') {
        toast.success('Инструкция удалена.')
        navigate(paths.library())
      } else {
        toast.success(`Черновик удалён. Версия ${latestNumber} не изменилась.`)
        navigate(paths.instruction(id))
      }
    } catch {
      toast.error('Не удалось удалить черновик.')
    }
  }

  const fieldError = (kind: 'title' | 'description') =>
    showProblems ? problems.find((p) => p.target.kind === kind)?.message : undefined
  const stepError = (stepId: string) =>
    showProblems
      ? problems.find((p) => p.target.kind === 'step' && p.target.stepId === stepId)?.message
      : undefined
  const listError = showProblems ? problems.find((p) => p.target.kind === 'steps')?.message : undefined

  return (
    <Page wide>
      <PageHeader
        back={
          base
            ? { href: paths.instruction(id), label: 'К инструкции' }
            : { href: paths.library(), label: 'Инструкции' }
        }
        meta={
          <>
            <VersionMark kind="draft" number={nextNumber} />
            {instruction?.origin === 'demo' && <DemoBadge />}
          </>
        }
        title={base ? `Черновик версии ${nextNumber}` : 'Новая инструкция'}
        actions={
          <div className="hidden sm:block">
            <SaveIndicator state={saveState} onRetry={() => void flush()} />
          </div>
        }
      />

      {base && (
        <p className="mb-6 flex gap-3 rounded-md border border-line bg-paper px-4 py-3 text-sm text-ink-soft">
          <IconLock size={18} className="mt-0.5 shrink-0 text-brand" />
          <span>
            Черновик начат от версии {base.number}. Правки её не меняют: версия {base.number} остаётся такой, какой её
            видели участники испытаний.
          </span>
        </p>
      )}
      {stale && (
        <div role="alert" className="mb-6 flex gap-3 rounded-md border border-amber-line bg-amber-tint px-4 py-3 text-amber-ink">
          <IconAlert className="mt-0.5 shrink-0" />
          <p>
            После начала этого черновика вышла версия {latestNumber}. Опубликовать его нельзя — удалите черновик и
            начните правки от последней версии.
          </p>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-8">
        <div className="grid gap-6 rounded-lg border border-line bg-paper p-4 sm:p-6">
          <div className="grid gap-5">
            <FieldShell
              label="Название"
              error={fieldError('title')}
              counter={{ value: draft.title.trim().length, max: LIMITS.titleMax }}
            >
              {({ inputId, describedBy, invalid }) => (
                <TextInput
                  id={inputId}
                  inputRef={titleRef}
                  value={draft.title}
                  invalid={invalid}
                  aria-describedby={describedBy}
                  autoFocus={!base && draft.title === ''}
                  placeholder="Например: Фруктовый десерт"
                  onChange={(e) => update((d) => ({ ...d, title: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      descriptionRef.current?.focus()
                    }
                  }}
                  className="text-lg font-medium"
                />
              )}
            </FieldShell>
            <FieldShell
              label="Для чего эта инструкция"
              optional
              hint="Одно предложение: что получится в итоге. Наставник увидит его перед испытанием."
              error={fieldError('description')}
              counter={{ value: draft.description.trim().length, max: LIMITS.descriptionMax }}
            >
              {({ inputId, describedBy, invalid }) => (
                <AutoTextArea
                  id={inputId}
                  textareaRef={(node) => {
                    descriptionRef.current = node
                  }}
                  value={draft.description}
                  invalid={invalid}
                  aria-describedby={describedBy}
                  placeholder="Например: простой десерт без плиты"
                  onChange={(e) => update((d) => ({ ...d, description: e.target.value }))}
                />
              )}
            </FieldShell>
          </div>

          <section aria-labelledby="steps-heading" className="grid gap-4 border-t border-line pt-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="steps-heading" ref={stepsHeadingRef} tabIndex={-1} className="text-lg font-semibold outline-none">
                Шаги
              </h2>
              <span className="text-sm text-ink-muted tabular-nums">
                {draft.steps.length} из {LIMITS.stepsMax}
              </span>
            </div>
            <p className="-mt-2 text-sm text-ink-muted">
              Одно действие — один шаг.
              <span className="hidden sm:inline">
                {' '}
                <kbd className="font-sans font-medium text-ink-soft">Enter</kbd> создаёт следующий шаг,{' '}
                <kbd className="font-sans font-medium text-ink-soft">Alt + ↑ ↓</kbd> переставляют шаг.
              </span>
            </p>
            {listError && (
              <p className="text-sm font-medium text-red-ink" role="alert">
                {listError}
              </p>
            )}

            {draft.steps.length > 0 ? (
              <ol className="step-rail grid [--rail-dot:2.375rem] [--rail-x:1rem]">
                {draft.steps.map((step, index) => (
                  <StepEditorRow
                    key={step.stepId}
                    step={step}
                    index={index}
                    total={draft.steps.length}
                    previousText={diff?.changed.get(step.stepId)}
                    isNew={diff?.added.has(step.stepId) ?? false}
                    baseNumber={base?.number ?? null}
                    error={stepError(step.stepId)}
                    handlers={handlers}
                    register={register}
                  />
                ))}
              </ol>
            ) : (
              <p className="rounded-md border border-dashed border-line-strong px-4 py-6 text-center text-ink-soft">
                Шагов пока нет. Добавьте первый или вставьте готовый список.
              </p>
            )}

            {bulkOpen ? (
              <BulkAddSteps currentCount={draft.steps.length} onAdd={addLines} onClose={() => setBulkOpen(false)} />
            ) : (
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button ref={addButtonRef} icon={<IconPlus size={18} />} onClick={addStep}>
                  Добавить шаг
                </Button>
                <Button variant="quiet" icon={<IconList size={18} />} onClick={() => setBulkOpen(true)}>
                  Вставить списком
                </Button>
              </div>
            )}

            {diff && diff.removed.length > 0 && (
              <div className="grid gap-2 rounded-md bg-sunken p-4">
                <h3 className="text-sm font-semibold text-ink-soft">Удалены из версии {base?.number}</h3>
                <ul className="grid gap-1">
                  {diff.removed.map((step) => (
                    <li key={step.stepId} className="flex items-center justify-between gap-3 text-sm text-ink-muted">
                      <del className="min-w-0 break-words">{step.text}</del>
                      <Button
                        variant="quiet"
                        icon={<IconRestore size={16} />}
                        onClick={() => restoreStep(step)}
                        className="shrink-0 text-sm"
                        aria-label={`Вернуть шаг «${step.text}»`}
                      >
                        Вернуть
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        </div>

        <aside className="lg:sticky lg:top-6">
          <PublishPanel
            nextNumber={nextNumber}
            baseNumber={base?.number ?? null}
            diff={diff}
            problems={problems}
            showProblems={showProblems}
            publishing={publishing}
            onPublish={requestPublish}
            onFocusProblem={focusProblem}
            onDiscard={() => setConfirmDiscard(true)}
          />
        </aside>
      </div>

      {/* Панель действий на смартфоне */}
      <div className="no-print fixed inset-x-0 bottom-0 z-30 flex items-center justify-between gap-3 border-t border-line bg-paper px-4 py-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] sm:hidden">
        <SaveIndicator state={saveState} onRetry={() => void flush()} />
        <Button variant="primary" icon={<IconLock size={18} />} onClick={requestPublish} disabled={publishing}>
          Опубликовать
        </Button>
      </div>

      <p className="sr-only" aria-live="assertive">
        {announcement}
      </p>

      <ConfirmDialog
        open={confirmPublish}
        title={`Опубликовать версию ${nextNumber}?`}
        confirmLabel={`Опубликовать версию ${nextNumber}`}
        busy={publishing}
        onConfirm={() => void publish()}
        onCancel={() => setConfirmPublish(false)}
      >
        <p>
          «{draft.title.trim()}», {countSteps(draft.steps.length)}.
          {diff && ` По сравнению с версией ${base?.number}: ${describeDiff(diff).join(', ')}.`}
        </p>
        <p>
          После публикации текст и порядок шагов нельзя изменить. Испытания будут привязаны именно к этой версии.
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmDiscard}
        title={base ? 'Удалить черновик?' : 'Удалить инструкцию?'}
        confirmLabel={base ? 'Удалить черновик' : 'Удалить инструкцию'}
        confirmVariant="danger"
        onConfirm={() => void discard()}
        onCancel={() => setConfirmDiscard(false)}
      >
        <p>
          {base
            ? `Все неопубликованные правки пропадут. Версия ${latestNumber} останется без изменений.`
            : 'У инструкции ещё нет опубликованных версий, поэтому она будет удалена целиком.'}
        </p>
      </ConfirmDialog>
    </Page>
  )
}
