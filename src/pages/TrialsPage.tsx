import { useState } from 'react'
import { navigate, paths } from '../app/router'
import { Page } from '../components/layout/Page'
import { Badge } from '../components/ui/Badge'
import { Button, ButtonLink } from '../components/ui/Button'
import { IconAlert, IconChevronRight, IconPlay } from '../components/ui/icons'
import { db } from '../db/database'
import { startTrial, TrialVersionError } from '../db/trials'
import { summarizeTrial } from '../domain/trial'
import { formatRelativeDay, plural } from '../features/instructions/format'
import { InstructionFrame } from '../features/instructions/InstructionFrame'
import { useInstructionContext } from '../features/instructions/useInstructionContext'
import { mutate, useLibrary } from '../stores/libraryStore'
import { toast } from '../stores/toastStore'
import { NotFoundPage } from './NotFoundPage'

/**
 * Испытания инструкции: начать новое (по последней опубликованной версии), продолжить идущее,
 * открыть итоги завершённых. Испытания сгруппированы по версиям: отметки всегда относятся
 * к тексту той версии, по которой их делали.
 */
export function TrialsPage({ id }: { id: string }) {
  const context = useInstructionContext(id)
  const corruptIds = useLibrary((s) => s.snapshot?.corruptSessionIds)
  const [starting, setStarting] = useState(false)
  if (!context) return <NotFoundPage what="instruction" />
  const { summary, sessions, running } = context
  const { latest, versions } = summary
  if (!latest) {
    return (
      <Page wide>
        <InstructionFrame id={id} section="trials" context={context} title="Испытания">
          <p className="text-ink-soft">Испытание проводится по опубликованной версии. Сначала опубликуйте первую версию.</p>
          <ButtonLink href={paths.editor(id)} variant="primary" className="mt-4">
            Открыть черновик
          </ButtonLink>
        </InstructionFrame>
      </Page>
    )
  }
  const tampered = summary.tampered

  const begin = async () => {
    setStarting(true)
    try {
      const session = await mutate(() => startTrial(db, latest.id))
      navigate(paths.trial(session.id))
    } catch (error) {
      toast.error(error instanceof TrialVersionError ? error.message : 'Не удалось начать испытание: браузер не дал записать данные.')
    } finally {
      setStarting(false)
    }
  }

  const groups = [...versions]
    .reverse()
    .map((version) => ({ version, items: sessions.filter((s) => s.instructionVersionId === version.id) }))
    .filter((g) => g.items.length > 0)

  return (
    <Page wide>
      <InstructionFrame
        id={id}
        section="trials"
        context={context}
        title="Испытания"
        lead="Наставник проходит инструкцию вместе с участником и после каждого действия отмечает, что увидел. Проверяется текст инструкции, а не человек."
        actions={
          running ? (
            <ButtonLink href={paths.trial(running.id)} variant="primary" icon={<IconPlay size={18} />}>
              Продолжить испытание
            </ButtonLink>
          ) : (
            !tampered && (
              <Button variant="primary" icon={<IconPlay size={18} />} onClick={() => void begin()} disabled={starting}>
                Начать испытание версии {latest.number}
              </Button>
            )
          )
        }
      />

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_19rem] lg:items-start lg:gap-x-8">
        <div className="grid min-w-0 gap-8">
          {groups.length === 0 ? (
            <div className="grid gap-2 rounded-[var(--radius-surface)] border border-dashed border-line-control px-5 py-8 text-center">
              <p className="font-semibold">Испытаний пока нет</p>
              <p className="mx-auto max-w-[52ch] text-sm text-ink-soft">
                Начните испытание версии {latest.number} на этом устройстве — или передайте инструкцию наставнику файлом,
                а потом загрузите его результаты.
              </p>
            </div>
          ) : (
            groups.map(({ version, items }) => (
              <section key={version.id} aria-labelledby={`trials-v${version.number}`} className="grid gap-2">
                <h2 id={`trials-v${version.number}`} className="flex flex-wrap items-baseline gap-x-2 text-lg font-semibold">
                  Версия {version.number}
                  {version.id === latest.id && <span className="font-normal text-ink-muted">(последняя)</span>}
                  <span className="text-sm font-normal text-ink-muted">
                    {items.length} {plural(items.length, ['испытание', 'испытания', 'испытаний'])}
                  </span>
                </h2>
                <ul className="surface divide-y divide-line overflow-hidden">
                  {items.map((session) => {
                    const corrupt = corruptIds?.has(session.id) ?? false
                    const isRunning = session.status === 'in_progress' && !corrupt
                    const trialSummary = summarizeTrial(session, version)
                    const difficult = trialSummary.difficultSteps.length
                    return (
                      <li key={session.id}>
                        <a
                          href={paths.trial(session.id)}
                          className="group grid gap-1 px-4 py-3.5 transition-colors hover:bg-canvas sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4 sm:px-5"
                        >
                          <span className="grid gap-1">
                            <span className="font-semibold">
                              {session.origin === 'demo' ? 'Пример: испытание' : 'Испытание'} версии {session.versionNumber}
                              <span className="sr-only">, {corrupt ? 'запись повреждена' : isRunning ? 'идёт' : 'завершено'}</span>
                            </span>
                            <span className="text-sm text-ink-muted">
                              {isRunning
                                ? `Отмечено ${trialSummary.marked} из ${trialSummary.total} · ${formatRelativeDay(session.updatedAt)}`
                                : `Завершено ${formatRelativeDay(session.finishedAt ?? session.updatedAt)}`}
                            </span>
                          </span>
                          <span className="flex items-center gap-2">
                            {corrupt ? (
                              <Badge tone="danger" icon={<IconAlert size={12} />}>
                                Запись повреждена
                              </Badge>
                            ) : isRunning ? (
                              <Badge tone="brand" icon={<IconPlay size={12} />}>
                                Идёт
                              </Badge>
                            ) : difficult > 0 ? (
                              <Badge tone="marker">
                                Затруднения в {difficult} {plural(difficult, ['действии', 'действиях', 'действиях'])}
                              </Badge>
                            ) : (
                              <Badge>Без затруднений</Badge>
                            )}
                            <IconChevronRight
                              size={16}
                              className="ml-auto shrink-0 text-ink-muted transition-transform group-hover:translate-x-0.5"
                            />
                          </span>
                        </a>
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))
          )}
        </div>

        <aside aria-labelledby="how-heading" className="grid gap-3 rounded-[var(--radius-lg)] bg-sunken px-4 py-4 text-sm text-ink-soft">
          <h2 id="how-heading" className="font-semibold text-ink">
            Как проходит испытание
          </h2>
          <ol className="grid list-decimal gap-1.5 pl-5">
            <li>Наставник открывает инструкцию на телефоне — на этом устройстве или загрузив файл на своём.</li>
            <li>Участник выполняет действия по порядку. Наставник после каждого отмечает, что увидел.</li>
            <li>Причины и заметки — по желанию. Имена, диагнозы и другие личные сведения не записывайте.</li>
            <li>После завершения отметки попадают в замечания. С другого устройства их передают файлом.</li>
          </ol>
          <a
            href={paths.exportData(id)}
            className="inline-flex min-h-11 w-fit items-center gap-1 font-semibold text-brand-strong underline-offset-4 hover:underline"
          >
            Передать наставнику файлом
            <IconChevronRight size={16} />
          </a>
        </aside>
      </div>
    </Page>
  )
}
