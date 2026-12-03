import { useEffect, useMemo, useState } from 'react'
import { navigate, paths } from '../app/router'
import { Page, PageHeader } from '../components/layout/Page'
import { Button, ButtonLink } from '../components/ui/Button'
import { ConfirmDialog } from '../components/ui/ConfirmDialog'
import { cx } from '../components/ui/cx'
import { IconAlert, IconLock, IconPencil } from '../components/ui/icons'
import { db } from '../db/database'
import { deleteInstruction } from '../db/repository'
import { diffContent } from '../domain/diff'
import { summarize } from '../domain/summary'
import { DemoBadge, StateBadge } from '../features/instructions/badges'
import { describeDiff } from '../features/instructions/describeDiff'
import { countSteps, formatDateTime } from '../features/instructions/format'
import { StepList } from '../features/instructions/StepList'
import { mutate, useLibrary } from '../stores/libraryStore'
import { toast } from '../stores/toastStore'
import { NotFoundPage } from './NotFoundPage'

export function InstructionPage({ id, versionNumber }: { id: string; versionNumber?: number }) {
  const snapshot = useLibrary((s) => s.snapshot)
  const [showPrevious, setShowPrevious] = useState(true)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const summary = useMemo(() => {
    const instruction = snapshot?.instructions.find((i) => i.id === id)
    return instruction && snapshot
      ? summarize(instruction, snapshot.versions, snapshot.drafts, snapshot.tamperedVersionIds)
      : null
  }, [snapshot, id])

  // Без опубликованных версий смотреть нечего — сразу в редактор черновика.
  const unpublished = summary !== null && summary.latest === null
  useEffect(() => {
    if (unpublished) navigate(paths.editor(id), { replace: true })
  }, [unpublished, id])

  if (!summary) return <NotFoundPage what="instruction" />
  if (!summary.latest) return null

  const { instruction, versions, latest, draftDiff } = summary
  const version = versions.find((v) => v.number === versionNumber) ?? latest
  const previous = versions.find((v) => v.number === version.number - 1)
  const diff = previous ? diffContent(previous, version) : undefined
  const tampered = snapshot?.tamperedVersionIds.has(version.id) ?? false
  const hasDraftChanges = summary.state === 'pending-changes'
  const nextNumber = latest.number + 1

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

  return (
    <Page>
      <PageHeader
        back={{ href: paths.library(), label: 'Инструкции' }}
        meta={
          <>
            {instruction.origin === 'demo' && <DemoBadge />}
            <StateBadge summary={summary} />
          </>
        }
        title={instruction.title}
        lead={instruction.description || undefined}
        actions={
          <ButtonLink href={paths.editor(id)} variant={hasDraftChanges ? 'primary' : 'secondary'} icon={<IconPencil />}>
            {hasDraftChanges ? `Продолжить черновик версии ${nextNumber}` : 'Внести правки'}
          </ButtonLink>
        }
      />

      {hasDraftChanges && draftDiff && (
        <p className="mb-6 rounded-md border border-dashed border-ink-muted bg-paper px-4 py-3 text-sm text-ink-soft">
          В черновике версии {nextNumber}: {describeDiff(draftDiff).join(', ')}. Пока черновик не опубликован,
          испытания проводятся по версии {latest.number}.
        </p>
      )}

      <nav aria-label="Версии инструкции" className="-mx-4 mb-0 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <ul className="flex min-w-max gap-1 border-b border-line">
          {versions.map((v) => {
            const active = v.id === version.id
            return (
              <li key={v.id}>
                <a
                  href={paths.instruction(id, v.number)}
                  aria-current={active ? 'page' : undefined}
                  className={cx(
                    '-mb-px flex min-h-11 items-center gap-1.5 rounded-t-md border px-3.5 text-sm font-medium tabular-nums transition-colors',
                    active
                      ? 'border-line border-b-paper bg-paper text-ink'
                      : 'border-transparent text-ink-soft hover:text-ink',
                  )}
                >
                  <IconLock size={14} />
                  Версия {v.number}
                  {v.id === latest.id && <span className="font-normal text-ink-muted">(последняя)</span>}
                </a>
              </li>
            )
          })}
        </ul>
      </nav>

      <section
        aria-labelledby="version-heading"
        className="grid gap-6 rounded-b-lg border border-t-0 border-line bg-paper p-5 sm:p-7"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="grid gap-1">
            <h2 id="version-heading" className="text-xl font-semibold">
              Версия {version.number}
            </h2>
            <p className="flex items-center gap-1.5 text-sm text-ink-muted">
              <IconLock size={15} />
              Зафиксирована {formatDateTime(version.createdAt)}. {countSteps(version.steps.length)}.
            </p>
          </div>
          {diff?.hasChanges && (
            <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-ink-soft">
              <input
                type="checkbox"
                checked={showPrevious}
                onChange={(e) => setShowPrevious(e.target.checked)}
                className="size-5 accent-brand"
              />
              Показывать прежние формулировки
            </label>
          )}
        </div>

        {tampered && (
          <div role="alert" className="flex gap-3 rounded-md border border-red-line bg-red-tint p-4 text-red-ink">
            <IconAlert className="mt-0.5 shrink-0" />
            <p>
              <strong className="font-semibold">Запись этой версии изменена в обход приложения.</strong> Текст может не
              совпадать с опубликованным. Не проводите по ней испытания — внесите правки и опубликуйте новую версию.
            </p>
          </div>
        )}

        {previous && diff && (
          <p className="text-sm text-ink-soft">
            {diff.hasChanges
              ? `По сравнению с версией ${previous.number}: ${describeDiff(diff).join(', ')}.`
              : `Текст совпадает с версией ${previous.number}.`}
          </p>
        )}

        <StepList steps={version.steps} diff={diff} showPrevious={showPrevious} />

        {diff && diff.removed.length > 0 && (
          <div className="grid gap-2 border-t border-line pt-5">
            <h3 className="text-sm font-semibold text-ink-soft">Удалены после версии {previous?.number}</h3>
            <ul className="grid gap-1.5 text-sm text-ink-muted">
              {diff.removed.map((step) => (
                <li key={step.stepId}>
                  <del>{step.text}</del>
                </li>
              ))}
            </ul>
          </div>
        )}

        <p className="rounded-md bg-sunken px-4 py-3 text-sm text-ink-soft">
          Испытаний по версии {version.number} пока нет. Наблюдения будут привязаны к этому тексту и
          идентификаторам его шагов.
        </p>
      </section>

      <div className="mt-12 flex flex-col gap-3 border-t border-line pt-6 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-ink-muted">
          Удаление необратимо: пропадут все версии и черновик этой инструкции.
        </p>
        <Button variant="danger" onClick={() => setConfirmDelete(true)}>
          Удалить инструкцию
        </Button>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        title="Удалить инструкцию?"
        confirmLabel="Удалить навсегда"
        confirmVariant="danger"
        onConfirm={remove}
        onCancel={() => setConfirmDelete(false)}
      >
        <p>
          «{instruction.title}» будет удалена вместе со всеми версиями ({versions.length}) и черновиком. Восстановить
          её не получится.
        </p>
      </ConfirmDialog>
    </Page>
  )
}
