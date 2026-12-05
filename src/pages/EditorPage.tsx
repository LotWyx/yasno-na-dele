import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { navigate, paths } from '../app/router'
import { trackBottomBar } from '../components/layout/bottomBar'
import { fitStickyTop } from '../components/layout/stickyTop'
import { Page, PageHeader } from '../components/layout/Page'
import { Callout } from '../components/ui/Callout'
import { Hint } from '../components/ui/Hint'
import { Button } from '../components/ui/Button'
import { ConfirmDialog } from '../components/ui/ConfirmDialog'
import { AutoTextArea, FieldShell, TextInput } from '../components/ui/Field'
import { IconCheck, IconImage, IconList, IconLock, IconPlus, IconRestore, IconSearch } from '../components/ui/icons'
import { db } from '../db/database'
import { MediaUnavailableError } from '../db/media'
import {
  checkAfterFailedPublish,
  DraftConflictError,
  DraftNotSavedError,
  StaleDraftError,
  type PublishFailureState,
} from '../db/repository'
import type { ClarityHint } from '../domain/clarity'
import { diffContent } from '../domain/diff'
import {
  appendStepLines,
  createDraftStep,
  duplicateStepPositions,
  separateDuplicateSteps,
  insertStepsAt,
  isOnlyBlankStep,
  moveStep,
  removeStep,
  roomForStepList,
  updateStepImage,
  updateStepText,
} from '../domain/draft'
import { PublishValidationError, validateDraftForPublish, type PublishProblem } from '../domain/publish'
import { LIMITS, type Draft } from '../domain/types'
import { ClarityPanel } from '../features/clarity/ClarityPanel'
import { StepClarityHints } from '../features/clarity/StepClarityHints'
import { hintCountLabel } from '../features/clarity/format'
import { useClarity } from '../features/clarity/useClarity'
import { DemoBadge, DraftBadge } from '../features/instructions/badges'
import { describeDiff } from '../features/instructions/describeDiff'
import { countSteps } from '../features/instructions/format'
import { BulkAddSteps } from '../features/instructions/editor/BulkAddSteps'
import { ConflictNotice } from '../features/instructions/editor/ConflictNotice'
import { PublishPanel } from '../features/instructions/editor/PublishPanel'
import { SaveIndicator } from '../features/instructions/editor/SaveIndicator'
import { StepEditorRow, type StepRowHandlers } from '../features/instructions/editor/StepEditorRow'
import { keepImageForUndo } from '../features/instructions/editor/imageUndo'
import { IMAGE_PRIVACY_NOTE } from '../features/instructions/editor/StepImageEditor'
import { SaveFailedError, useDraftEditor } from '../features/instructions/editor/useDraftEditor'
import { useLibrary } from '../stores/libraryStore'
import { toast } from '../stores/toastStore'
import { NotFoundPage } from './NotFoundPage'

const NO_HINTS: ReadonlyArray<ClarityHint> = []

const UNDO_IMAGE_FAILED = 'Не удалось вернуть изображение: браузер не дал его записать. Добавьте изображение заново.'

type FocusRequest = { stepId: string; part: 'text' | 'up' | 'down' | 'alt'; caret?: number | 'end' }

export function EditorPage({ id, focusStepId }: { id: string; focusStepId?: string }) {
  const snapshot = useLibrary((s) => s.snapshot)
  const editor = useDraftEditor(id)
  const { draft, loadError, saveState, conflict, update, flush } = editor

  const [showProblems, setShowProblems] = useState(false)
  const [bulkOpen, setBulkOpen] = useState(false)
  const [confirmPublish, setConfirmPublish] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [announcement, setAnnouncement] = useState('')
  const [clarityOpen, setClarityOpen] = useState(false)
  /** Действия, у которых подсказки раскрыты под полем. */
  const [openHintSteps, setOpenHintSteps] = useState<ReadonlySet<string>>(() => new Set())

  const nodes = useRef(new Map<string, HTMLElement>())
  const pendingFocus = useRef<FocusRequest | null>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  const descriptionRef = useRef<HTMLTextAreaElement | null>(null)
  const addButtonRef = useRef<HTMLButtonElement>(null)
  const stepsHeadingRef = useRef<HTMLHeadingElement>(null)
  const clarityHeadingRef = useRef<HTMLHeadingElement>(null)

  const instruction = snapshot?.instructions.find((i) => i.id === id)
  const versions = useMemo(() => snapshot?.versions.filter((v) => v.instructionId === id) ?? [], [snapshot, id])
  const base = draft?.baseVersionId ? (versions.find((v) => v.id === draft.baseVersionId) ?? null) : null
  const latestNumber = versions.at(-1)?.number ?? 0
  const nextNumber = latestNumber + 1
  const stale = draft !== null && draft.baseVersionId !== (versions.at(-1)?.id ?? null)

  const problems = useMemo(() => (draft ? validateDraftForPublish(draft, base) : []), [draft, base])
  const diff = useMemo(() => (draft && base ? diffContent(base, draft) : null), [draft, base])
  const clarity = useClarity(draft?.steps)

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

  // Переход из замечаний: шаг, который нужно поправить, сразу в фокусе и на виду.
  const focusedOnce = useRef(false)
  const draftLoaded = draft !== null
  useEffect(() => {
    if (!focusStepId || !draftLoaded || focusedOnce.current) return
    focusedOnce.current = true
    requestAnimationFrame(() => {
      const node = nodes.current.get(`${focusStepId}:text`)
      if (!(node instanceof HTMLTextAreaElement)) return
      node.scrollIntoView({ block: 'center' })
      node.focus({ preventScroll: true })
      node.setSelectionRange(node.value.length, node.value.length)
    })
  }, [focusStepId, draftLoaded])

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

  // Повреждённый черновик (повторяющиеся идентификаторы шагов) не редактируется как обычный:
  // правки и перестановки по stepId задели бы оба шага. Текст показывается целиком, восстановление — явное.
  const repeatedSteps = duplicateStepPositions(draft.steps)
  if (repeatedSteps.length > 0) {
    return (
      <Page>
        <PageHeader
          back={base ? { href: paths.instruction(id), label: 'К инструкции' } : { href: paths.library(), label: 'Инструкции' }}
          meta={<DraftBadge number={nextNumber} />}
          title={base ? `Черновик версии ${nextNumber}` : 'Новая инструкция'}
        />
        <Callout
          tone="danger"
          role="alert"
          title="Черновик повреждён: у нескольких действий одинаковый идентификатор"
          actions={
            <Button
              variant="primary"
              onClick={() =>
                update((d) => ({ ...d, steps: separateDuplicateSteps(d.steps) }), { immediate: true })
              }
            >
              Разделить повторяющиеся действия
            </Button>
          }
        >
          <p>
            Действия {repeatedSteps.map((i) => i + 1).join(', ')} записаны под тем же внутренним идентификатором, что и
            действие выше. Такой черновик нельзя опубликовать: испытание не сможет однозначно сослаться на действие.
            Опубликованные версии не затронуты.
          </p>
          <p>
            Кнопка «Разделить» даст повторяющимся действиям собственные идентификаторы. Текст всех действий сохранится.
            После этого их можно править и публиковать как обычно.
          </p>
        </Callout>
        <ol className="surface mt-6 grid divide-y divide-line" aria-label="Действия черновика">
          {draft.steps.map((step, index) => (
            <li key={index} className="grid grid-cols-[2.25rem_minmax(0,1fr)] gap-x-3 px-4 py-3">
              <span aria-hidden="true" className="margin-number" data-mark={repeatedSteps.includes(index)}>
                {index + 1}
              </span>
              <p className="wrap-anywhere">
                <span className="sr-only">Действие {index + 1}. </span>
                {step.text || <span className="text-ink-muted">Пустое действие</span>}
              </p>
            </li>
          ))}
        </ol>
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

  const retrySave = () => void flush().catch(() => {})

  const announceFull = () => {
    setAnnouncement(`В инструкции может быть не больше ${LIMITS.stepsMax} действий.`)
    toast.error(`В инструкции может быть не больше ${LIMITS.stepsMax} действий. Разделите её на две.`)
  }
  const hasRoomFor = (count: number) => {
    if (draft.steps.length + count <= LIMITS.stepsMax) return true
    announceFull()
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
      setAnnouncement(`Добавлено действий: ${lines.length}.`)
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
      setAnnouncement(`Действие перемещено на позицию ${target + 1} из ${draft.steps.length}.`)
    },
    onRemove: (stepId) => {
      const index = draft.steps.findIndex((s) => s.stepId === stepId)
      const removed = draft.steps[index]
      if (!removed) return
      const neighbour = draft.steps[index + 1] ?? draft.steps[index - 1]
      setSteps((steps) => removeStep(steps, stepId))
      if (neighbour) pendingFocus.current = { stepId: neighbour.stepId, part: 'text', caret: 'end' }
      else addButtonRef.current?.focus()
      const ensureImage = removed.image ? keepImageForUndo(removed.image) : null
      const putBack = () =>
        setSteps((steps) => (steps.some((s) => s.stepId === removed.stepId) ? steps : insertStepsAt(steps, index, [removed])))
      toast.info(`Действие ${index + 1} удалено.`, {
        label: 'Вернуть',
        run: () => {
          if (!ensureImage) return putBack()
          void ensureImage().then((ok) => {
            if (ok) putBack()
            else toast.error(UNDO_IMAGE_FAILED)
          })
        },
      })
    },
    onImage: (stepId, image) => {
      const index = draft.steps.findIndex((s) => s.stepId === stepId)
      const previous = draft.steps[index]?.image
      setSteps((steps) => updateStepImage(steps, stepId, image))
      if (image) {
        pendingFocus.current = { stepId, part: 'alt' }
        setAnnouncement(`Изображение добавлено к действию ${index + 1}. Опишите, что на нём видно.`)
      } else if (previous) {
        pendingFocus.current = { stepId, part: 'text', caret: 'end' }
        const ensureImage = keepImageForUndo(previous)
        toast.info(`Изображение убрано из действия ${index + 1}.`, {
          label: 'Вернуть',
          run: () =>
            void ensureImage().then((ok) => {
              if (ok) setSteps((steps) => updateStepImage(steps, stepId, previous))
              else toast.error(UNDO_IMAGE_FAILED)
            }),
        })
      }
    },
    onImageAlt: (stepId, alt) =>
      setSteps(
        (steps) => steps.map((s) => (s.stepId === stepId && s.image ? { ...s, image: { ...s.image, alt } } : s)),
        false,
      ),
  }

  const addStep = () => {
    if (!hasRoomFor(1)) return
    const created = createDraftStep()
    setSteps((steps) => [...steps, created])
    pendingFocus.current = { stepId: created.stepId, part: 'text' }
  }

  const addLines = (lines: string[]) => {
    if (!appendStepLines(draft.steps, lines, LIMITS.stepsMax)) return announceFull()
    // Единственный пустой шаг-заготовка заменяется списком.
    setSteps((steps) => appendStepLines(steps, lines, LIMITS.stepsMax) ?? steps)
    setBulkOpen(false)
    setAnnouncement(`Добавлено действий: ${lines.length}.`)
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
    else if (target.kind === 'image-alt') nodes.current.get(`${target.stepId}:alt`)?.focus()
    else stepsHeadingRef.current?.focus()
  }

  const setHintsOpen = (stepId: string, open: boolean) =>
    setOpenHintSteps((prev) => {
      if (prev.has(stepId) === open) return prev
      const next = new Set(prev)
      if (open) next.add(stepId)
      else next.delete(stepId)
      return next
    })

  /** «Понятно» под действием: подсказка скрыта; если она была последней — фокус возвращается в поле. */
  const dismissHint = (hint: ClarityHint, last: boolean) => {
    if (last) pendingFocus.current = { stepId: hint.stepId, part: 'text', caret: 'end' }
    clarity.dismiss(hint.key)
    setAnnouncement(`Подсказка «${hint.quote}» скрыта.`)
  }

  /** Переход от подсказки к шагу: поле в фокусе, фрагмент выделен обычным выделением — текст не меняется. */
  const goToHint = (hint: ClarityHint, number: number) => {
    setHintsOpen(hint.stepId, true)
    const node = nodes.current.get(`${hint.stepId}:text`)
    if (!(node instanceof HTMLTextAreaElement)) return
    const value = node.value
    let range: [number, number] = [value.length, value.length]
    const exact = value.slice(hint.start, hint.end)
    if (exact.toLowerCase() === hint.quote.toLowerCase()) range = [hint.start, hint.end]
    else if (hint.category === 'complexity' && hint.end <= value.length) range = [hint.start, hint.end]
    else {
      // Текст успел измениться после анализа — ищем ту же формулировку.
      const at = value.toLowerCase().indexOf(hint.quote.toLowerCase())
      if (at >= 0) range = [at, at + hint.quote.length]
    }
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    node.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' })
    node.focus({ preventScroll: true })
    node.setSelectionRange(range[0], range[1])
    setAnnouncement(
      range[0] === range[1] ? `Действие ${number}.` : `Действие ${number}: выделено «${value.slice(range[0], range[1])}».`,
    )
  }

  const showClarityHints = () => {
    setConfirmPublish(false)
    setClarityOpen(true)
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const heading = clarityHeadingRef.current
        heading?.scrollIntoView({ block: 'start' })
        heading?.focus({ preventScroll: true })
      }),
    )
  }

  const requestPublish = () => {
    if (conflict) {
      setAnnouncement('Публикация недоступна, пока не выбран текст черновика.')
      document.getElementById('draft-conflict')?.focus()
      return
    }
    if (problems.length > 0) {
      setShowProblems(true)
      setAnnouncement(`Публикация невозможна: ${problems.map((p) => p.message).join(' ')}`)
      const first = problems[0]
      if (first) focusProblem(first)
      return
    }
    setConfirmPublish(true)
  }

  /** Публикуется ровно тот текст, что показан в окне подтверждения. */
  const publish = async () => {
    setPublishing(true)
    try {
      const version = await editor.publish(draft)
      setConfirmPublish(false)
      toast.success(`Версия ${version.number} опубликована. Её текст больше не меняется.`)
      navigate(paths.instruction(id, version.number))
    } catch (error) {
      setConfirmPublish(false)
      setShowProblems(true)
      if (isKnownPublishError(error)) toast.error(publishErrorMessage(error))
      else {
        // Техническая причина — для диагностики; пользователю — что произошло и что делать.
        // Диагностика для разработчика: имя и текст ошибки строкой (объект Dexie в консоли виден только как «DexieError»).
        console.error('Публикация не выполнена:', error instanceof Error ? `${error.name}: ${error.message}` : String(error), error)
        const state = await checkAfterFailedPublish(db, draft)
        toast.error(unexpectedPublishMessage(state))
        if (state.kind === 'published') {
          navigate(paths.instruction(id, state.number))
          return
        }
      }
      if (error instanceof DraftConflictError) {
        requestAnimationFrame(() => document.getElementById('draft-conflict')?.focus())
      }
    } finally {
      setPublishing(false)
    }
  }

  const recreate = async () => {
    const newId = await editor.resolve.recreate()
    if (!newId) return
    toast.success('Текст сохранён как новая инструкция.')
    navigate(paths.editor(newId), { replace: true })
  }

  const discard = async () => {
    setConfirmDiscard(false)
    try {
      const result = await editor.discard()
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
  const imageError = (stepId: string) =>
    showProblems
      ? problems.find((p) => p.target.kind === 'image-alt' && p.target.stepId === stepId)?.message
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
            <DraftBadge number={nextNumber} />
            {instruction?.origin === 'demo' && <DemoBadge />}
          </>
        }
        title={base ? `Черновик версии ${nextNumber}` : 'Новая инструкция'}
        actions={
          <div className="hidden sm:block">
            <SaveIndicator compact state={saveState} onRetry={retrySave} />
          </div>
        }
      />

      {focusStepId && (
        <IssueContext
          instructionId={id}
          stepId={focusStepId}
          inDraft={draft.steps.findIndex((s) => s.stepId === focusStepId)}
        />
      )}

      {saveState.status === 'error' && !conflict && (
        <Callout
          tone="danger"
          role="alert"
          className="mb-6"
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
        <ConflictNotice
          conflict={conflict}
          instructionId={id}
          onTakeTheirs={editor.resolve.takeTheirs}
          onKeepMine={editor.resolve.keepMine}
          onReopenWithMine={editor.resolve.reopenWithMine}
          onRecreate={recreate}
        />
      )}
      {base && (
        <p className="-mt-3 mb-6 flex max-w-[72ch] gap-2 text-sm text-ink-muted sm:-mt-5">
          <IconLock size={16} className="mt-0.5 shrink-0 text-brand-strong" />
          <span>
            Черновик начат от версии {base.number}. Правки её не меняют: версия {base.number} остаётся такой, какой её
            видели участники испытаний.
          </span>
        </p>
      )}
      {!base && (
        <Hint id="first-draft" title="Как писать действия" className="mb-6 max-w-[72ch]">
          <ul className="grid list-disc gap-0.5 pl-4">
            <li>Одно действие — одна операция, которую можно увидеть: «Налейте воду в чайник».</li>
            <li>Называйте предметы и количество так, как их назовёт тот, кто выполняет.</li>
            <li>Текст сохраняется сам. Публикация фиксирует версию: по ней проводят испытание, менять её уже нельзя.</li>
          </ul>
        </Hint>
      )}
      {stale && (
        <Callout tone="warning" role="alert" className="mb-6">
          <p className="text-base">
            После начала этого черновика вышла версия {latestNumber}. Опубликовать его нельзя: удалите черновик и
            начните правки от последней версии.
          </p>
        </Callout>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_19.5rem] lg:items-start lg:gap-8">
        <div className="surface grid gap-7 p-4 sm:p-8">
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
                  className="min-h-13 text-xl font-semibold tracking-[-0.015em]"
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

          <section aria-labelledby="steps-heading" className="grid gap-3 border-t border-line pt-7">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="steps-heading" ref={stepsHeadingRef} tabIndex={-1} className="text-lg font-semibold outline-none">
                Действия
              </h2>
              <span className="text-sm text-ink-muted tabular-nums">
                {draft.steps.length} из {LIMITS.stepsMax}
              </span>
            </div>
            <p className="-mt-1 mb-1 text-sm text-ink-muted">
              Одна операция — одно действие.
              <span className="hidden sm:inline">
                {' '}
                <Kbd>Enter</Kbd> создаёт следующее действие,{' '}
                <Kbd>Alt + ↑ ↓</Kbd> переставляют действие.
              </span>
            </p>
            <p className="-mt-1 mb-1 flex gap-2 text-sm text-ink-muted" data-image-privacy>
              <IconImage size={16} className="mt-0.5 shrink-0" />
              <span>
                К действию можно добавить одно изображение. Оно хранится только в этом браузере. {IMAGE_PRIVACY_NOTE}
              </span>
            </p>
            {listError && (
              <p className="text-sm font-medium text-red-ink" role="alert">
                {listError}
              </p>
            )}

            {draft.steps.length > 0 ? (
              <ol className="-mx-2 grid sm:-mx-3">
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
                    imageError={imageError(step.stepId)}
                    imageChanged={diff?.imageChanged.get(step.stepId)}
                    handlers={handlers}
                    register={register}
                    hints={
                      <StepClarityHints
                        stepId={step.stepId}
                        number={index + 1}
                        hints={clarity.byStep.get(step.stepId) ?? NO_HINTS}
                        open={openHintSteps.has(step.stepId)}
                        onOpenChange={(open) => setHintsOpen(step.stepId, open)}
                        onSelect={(hint) => goToHint(hint, index + 1)}
                        onDismiss={dismissHint}
                      />
                    }
                  />
                ))}
              </ol>
            ) : (
              <p className="rounded-[var(--radius-lg)] border border-dashed border-line-control px-4 py-8 text-center text-ink-soft">
                Действий пока нет. Добавьте первое или вставьте готовый список.
              </p>
            )}

            {bulkOpen ? (
              <BulkAddSteps
                room={roomForStepList(draft.steps, LIMITS.stepsMax)}
                replacesBlank={isOnlyBlankStep(draft.steps)}
                onAdd={addLines}
                onClose={() => setBulkOpen(false)}
              />
            ) : (
              <div className="mt-1 flex flex-col gap-2 sm:flex-row">
                <Button ref={addButtonRef} icon={<IconPlus size={18} />} onClick={addStep}>
                  Добавить действие
                </Button>
                <Button variant="quiet" icon={<IconList size={18} />} onClick={() => setBulkOpen(true)}>
                  Вставить списком
                </Button>
              </div>
            )}

            {diff && diff.removed.length > 0 && (
              <div className="grid gap-2 rounded-[var(--radius-lg)] bg-sunken p-4">
                <h3 className="text-sm font-semibold text-ink-soft">Удалены из версии {base?.number}</h3>
                <ul className="grid gap-1">
                  {diff.removed.map((step) => (
                    <li key={step.stepId} className="flex items-center justify-between gap-3 text-sm text-ink-muted">
                      <del className="min-w-0 wrap-anywhere">{step.text}</del>
                      <Button
                        variant="quiet"
                        icon={<IconRestore size={16} />}
                        onClick={() => restoreStep(step)}
                        className="shrink-0 text-sm"
                        aria-label={`Вернуть действие «${step.text}»`}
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

        {/* Одна прокрутка — у страницы. Колонка растянута на высоту редактора; сводка подсказок уходит
            вверх вместе со страницей, а панель публикации закреплена и остаётся на виду. */}
        <aside className="grid content-start gap-6 lg:self-stretch">
          <ClarityPanel
            clarity={clarity}
            expanded={clarityOpen}
            onExpandedChange={setClarityOpen}
            onGoTo={goToHint}
            headingRef={clarityHeadingRef}
          />
          <div
            ref={fitStickyTop}
            className="[--sticky-top:1.5rem] lg:sticky lg:top-(--sticky-top)"
            data-publish-sticky
          >
            <PublishPanel
              nextNumber={nextNumber}
              baseNumber={base?.number ?? null}
              diff={diff}
              problems={problems}
              showProblems={showProblems}
              publishing={publishing || conflict !== null}
              onPublish={requestPublish}
              onFocusProblem={focusProblem}
              onDiscard={() => setConfirmDiscard(true)}
            />
          </div>
        </aside>
      </div>

      {/* Панель действий на смартфоне и планшете: на узком экране боковая колонка уходит под действия. */}
      <div
        ref={trackBottomBar}
        className="no-print fixed inset-x-0 bottom-0 z-30 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-paper px-4 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] shadow-[var(--shadow-bar)] lg:hidden"
      >
        {/* На планшете состояние сохранения уже показано в шапке страницы. */}
        <div className="sm:hidden">
          <SaveIndicator compact state={saveState} onRetry={retrySave} />
        </div>
        <Button
          variant="primary"
          icon={<IconLock size={18} />}
          onClick={requestPublish}
          disabled={publishing || conflict !== null}
          className="ml-auto"
        >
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
        <p className="wrap-anywhere">
          «{draft.title.trim()}», {countSteps(draft.steps.length)}.
          {diff && ` По сравнению с версией ${base?.number}: ${describeDiff(diff).join(', ')}.`}
        </p>
        <ul className="grid gap-2 rounded-[var(--radius-lg)] bg-sunken p-3 text-sm" aria-label="Перед публикацией">
          <li className="flex gap-2">
            <IconCheck size={18} className="mt-px shrink-0 text-success" />
            <span>Все действия заполнены.</span>
          </li>
          <li className="flex gap-2">
            <IconList size={18} className="mt-px shrink-0 text-ink-muted" />
            <span>Перечитайте действия сверху вниз: порядок совпадает с тем, как их выполняют?</span>
          </li>
          <li className="flex gap-2" data-publish-clarity>
            <IconSearch size={18} className="mt-px shrink-0 text-brand-strong" />
            <span>
              {!clarity.hasText
                ? 'Подсказки по формулировкам: текста для проверки нет.'
                : clarity.count > 0
                  ? `Подсказки по формулировкам: ${hintCountLabel(clarity.count)} стоит перечитать. Публиковать можно и так.`
                  : 'Подсказки по формулировкам: замечаний по известным правилам нет. Это не гарантирует понятность — её покажет испытание.'}
              {clarity.count > 0 && (
                <>
                  {' '}
                  <button
                    type="button"
                    onClick={showClarityHints}
                    className="min-h-11 font-semibold text-brand-strong underline underline-offset-2"
                  >
                    Посмотреть подсказки
                  </button>
                </>
              )}
            </span>
          </li>
        </ul>
        <p>
          После публикации текст и порядок действий нельзя изменить. Испытания будут привязаны именно к этой версии.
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

/** Ошибки с понятным русским текстом: их сообщение можно показать как есть. */
function isKnownPublishError(error: unknown): boolean {
  return (
    error instanceof SaveFailedError ||
    error instanceof DraftNotSavedError ||
    error instanceof DraftConflictError ||
    error instanceof StaleDraftError ||
    error instanceof MediaUnavailableError ||
    error instanceof PublishValidationError
  )
}

function publishErrorMessage(error: unknown): string {
  if (error instanceof SaveFailedError) {
    return 'Версия не опубликована: последние правки не сохранились в браузере. Они остались на экране. Сохраните их и опубликуйте снова.'
  }
  if (error instanceof DraftNotSavedError) {
    return 'Версия не опубликована: текст черновика изменился. Проверьте его и опубликуйте снова.'
  }
  if (error instanceof DraftConflictError) return `Версия не опубликована. ${error.message}`
  if (error instanceof MediaUnavailableError) return `Версия не опубликована. ${error.message}`
  return error instanceof Error ? error.message : 'Версия не опубликована.'
}

/** Непредвиденный отказ браузера: сообщение опирается на проверку базы после ошибки, а не на догадку. */
function unexpectedPublishMessage(state: PublishFailureState): string {
  if (state.kind === 'draft-kept') {
    return 'Не удалось опубликовать версию: браузер не дал записать данные. Версия не опубликована. Черновик сохранён. Попробуйте опубликовать ещё раз.'
  }
  if (state.kind === 'published') return `Версия ${state.number} опубликована, но страница не обновилась. Открываем версию.`
  return 'Не удалось опубликовать версию: браузер не дал записать данные. Проверить, сохранён ли черновик, не удалось. Не закрывайте страницу: текст остался на экране. Попробуйте опубликовать ещё раз.'
}

function Kbd({ children }: { children: string }) {
  return (
    <kbd className="rounded-[5px] border border-line-control bg-canvas px-1.5 py-px font-sans text-xs font-semibold text-ink-soft">
      {children}
    </kbd>
  )
}

/** Пояснение при переходе из замечаний: к какому шагу и задаче относится правка. */
function IssueContext({ instructionId, stepId, inDraft }: { instructionId: string; stepId: string; inDraft: number }) {
  const issue = useLibrary((s) =>
    s.snapshot?.issues
      .filter((i) => i.instructionId === instructionId && i.stepId === stepId)
      .sort((a, b) => b.versionNumber - a.versionNumber)[0],
  )
  const back = (
    <a href={paths.issues(instructionId)} className="font-semibold underline underline-offset-2">
      Вернуться к замечаниям
    </a>
  )
  if (inDraft < 0) {
    return (
      <Callout tone="warning" className="mb-6" title="Действия из замечания нет в черновике">
        <p>Его удалили в черновике. Если удаление случайное, верните действие из списка удалённых ниже. {back}</p>
      </Callout>
    )
  }
  return (
    <Callout className="mb-6" title={`Правка по замечанию: действие ${inDraft + 1}`} id="issue-context">
      {issue?.task && <p className="text-ink">Задача: {issue.task}</p>}
      <p>
        Опубликованные версии не меняются: правка войдёт в следующую версию. Состояние задачи меняется только вручную на
        странице замечаний. {back}
      </p>
    </Callout>
  )
}
