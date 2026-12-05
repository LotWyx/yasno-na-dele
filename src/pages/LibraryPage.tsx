import { useMemo, useState } from 'react'
import { navigate, paths } from '../app/router'
import { Page, PageHeader, SectionHeading } from '../components/layout/Page'
import { Button } from '../components/ui/Button'
import { ConfirmDialog } from '../components/ui/ConfirmDialog'
import { cx } from '../components/ui/cx'
import { IconImage, IconPlus, IconRoute, IconSearch } from '../components/ui/icons'
import { db } from '../db/database'
import { sortSummaries, summarize, type InstructionSummary } from '../domain/summary'
import { loadDemo, removeDemo } from '../features/demo/demo'
import { DemoBadge } from '../features/instructions/badges'
import { InstructionList } from '../features/instructions/InstructionList'
import { useCreateInstruction } from '../features/instructions/useCreateInstruction'
import { useTour } from '../features/onboarding/tourStore'
import { useStartTour } from '../features/onboarding/useStartTour'
import { mutate, useLibrary } from '../stores/libraryStore'
import { toast } from '../stores/toastStore'

type Filter = 'all' | 'attention'

export function LibraryPage() {
  const snapshot = useLibrary((s) => s.snapshot)
  const { create, busy } = useCreateInstruction()
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [confirmRemoveDemo, setConfirmRemoveDemo] = useState(false)
  const { start: startTour, busy: touring } = useStartTour()

  const { mine, demo } = useMemo(() => {
    if (!snapshot) return { mine: [], demo: [] }
    const all = snapshot.instructions.map((i) =>
      summarize(i, snapshot.versions, snapshot.drafts, snapshot.tamperedVersionIds, snapshot.mediaMissingVersionIds),
    )
    return {
      mine: sortSummaries(all.filter((s) => s.instruction.origin === 'user')),
      demo: all.filter((s) => s.instruction.origin === 'demo'),
    }
  }, [snapshot])

  const running = useMemo(
    () =>
      new Map(
        (snapshot?.sessions ?? [])
          .filter((s) => s.status === 'in_progress' && !snapshot?.corruptSessionIds.has(s.id))
          .map((s) => [s.instructionId, s.versionNumber] as const),
      ),
    [snapshot],
  )
  const attentionCount = mine.filter((s) => s.needsAttention).length
  const effectiveFilter = attentionCount === 0 ? 'all' : filter
  const normalizedQuery = query.trim().toLocaleLowerCase('ru')
  const visible = mine.filter(
    (s) =>
      (effectiveFilter === 'all' || s.needsAttention) &&
      (normalizedQuery === '' ||
        `${s.instruction.title} ${s.instruction.description}`.toLocaleLowerCase('ru').includes(normalizedQuery)),
  )

  const openDemo = async () => {
    try {
      const id = await mutate(() => loadDemo(db))
      toast.info('Пример загружен. Все данные в нём вымышленные.')
      navigate(paths.instruction(id))
    } catch {
      toast.error('Не удалось загрузить пример: браузер не дал записать данные.')
    }
  }

  const deleteDemo = async () => {
    setConfirmRemoveDemo(false)
    try {
      await mutate(() => removeDemo(db))
      toast.success('Пример удалён. Ваши инструкции не затронуты.')
    } catch {
      toast.error('Не удалось удалить пример.')
    }
  }

  return (
    <Page wide>
      {mine.length > 0 && (
        <PageHeader
          title="Инструкции"
          lead="Пишите инструкции, проверяйте их на деле и уточняйте там, где возникли затруднения."
          actions={
            // На широком экране это действие всегда под рукой в верхней строке.
            <Button
              variant="primary"
              icon={<IconPlus size={18} />}
              onClick={create}
              disabled={busy}
              className="md:hidden"
              data-tour="create-instruction"
            >
              Новая инструкция
            </Button>
          }
        />
      )}

      {mine.length === 0 ? (
        <Welcome onCreate={create} creating={busy} onDemo={demo.length ? undefined : openDemo} />
      ) : (
        <section aria-labelledby="mine-heading" className="grid gap-3">
          <SectionHeading
            id="mine-heading"
            aside={
              (mine.length > 5 || attentionCount > 0) && (
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  {mine.length > 5 && (
                    <label className="relative flex items-center">
                      <IconSearch size={17} className="pointer-events-none absolute left-3 text-ink-muted" />
                      <input
                        type="search"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Найти по названию"
                        aria-label="Найти инструкцию по названию или описанию"
                        className="min-h-11 w-full rounded-[var(--radius-md)] border border-line-strong bg-paper pr-3 pl-9 text-[0.9375rem] placeholder:text-ink-muted hover:border-ink sm:w-60"
                      />
                    </label>
                  )}
                  {attentionCount > 0 && (
                    <FilterSwitch value={effectiveFilter} onChange={setFilter} total={mine.length} attention={attentionCount} />
                  )}
                </div>
              )
            }
          >
            Мои инструкции <span className="font-medium text-ink-muted tabular-nums">{mine.length}</span>
          </SectionHeading>
          {visible.length > 0 ? (
            <InstructionList items={visible} label="Мои инструкции" running={running} />
          ) : (
            <p className="rounded-[var(--radius-surface)] border border-dashed border-line-control px-5 py-10 text-center text-ink-soft">
              Ничего не найдено. Измените запрос или покажите все инструкции.
            </p>
          )}
        </section>
      )}

      {demo.length > 0 ? (
        <DemoSection items={demo} running={running} onRemove={() => setConfirmRemoveDemo(true)} />
      ) : (
        mine.length > 0 && (
          <p className="mt-10 flex flex-wrap items-center gap-x-1 text-sm text-ink-muted">
            Хотите посмотреть, как это работает, на готовой инструкции с двумя версиями?
            <TextButton onClick={() => void startTour()} disabled={touring}>
              Пройти знакомство на примере
            </TextButton>
          </p>
        )
      )}

      {mine.length > 0 && (
        <p className="mt-6 flex flex-wrap items-center gap-x-1 text-sm text-ink-muted">
          Получили файл инструкции или результатов испытаний?
          <a href={paths.importData()} className={textLink}>
            Загрузить файл
          </a>
        </p>
      )}

      <ConfirmDialog
        open={confirmRemoveDemo}
        title="Удалить пример?"
        confirmLabel="Удалить пример"
        confirmVariant="danger"
        onConfirm={deleteDemo}
        onCancel={() => setConfirmRemoveDemo(false)}
      >
        <p>Будут удалены только вымышленные демонстрационные записи. Ваши инструкции останутся.</p>
      </ConfirmDialog>
    </Page>
  )
}

function FilterSwitch({
  value,
  onChange,
  total,
  attention,
}: {
  value: Filter
  onChange: (value: Filter) => void
  total: number
  attention: number
}) {
  const options: Array<{ id: Filter; label: string; count: number }> = [
    { id: 'all', label: 'Все', count: total },
    { id: 'attention', label: 'Требуют внимания', count: attention },
  ]
  return (
    <div role="group" aria-label="Показать" className="inline-flex rounded-[var(--radius-md)] bg-sunken p-0.5">
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-pressed={value === option.id}
          onClick={() => onChange(option.id)}
          className={cx(
            'min-h-11 flex-1 rounded-[9px] px-3.5 text-sm font-semibold whitespace-nowrap transition-[background-color,color,box-shadow] duration-150',
            value === option.id
              ? 'bg-paper text-ink shadow-[0_0_0_1px_var(--color-line-control),0_1px_2px_rgb(16_24_39/0.08)]'
              : 'text-ink-muted hover:text-ink',
          )}
        >
          {option.label} <span className="ml-0.5 tabular-nums opacity-70">{option.count}</span>
        </button>
      ))}
    </div>
  )
}

const textLink =
  'inline-flex min-h-11 items-center rounded-sm font-semibold text-brand-strong underline decoration-1 underline-offset-4 hover:text-brand-strong hover:decoration-2'

function TextButton({ onClick, disabled, children }: { onClick: () => void; disabled?: boolean; children: string }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={textLink}>
      {children}
    </button>
  )
}

function DemoSection({
  items,
  running,
  onRemove,
}: {
  items: InstructionSummary[]
  running: ReadonlyMap<string, number>
  onRemove: () => void
}) {
  const { start, busy } = useStartTour()
  const done = useTour((s) => s.status === 'done')
  return (
    <section aria-labelledby="demo-heading" className="mt-12 grid gap-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div className="grid gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="demo-heading" className="text-lg font-semibold">
              Пример
            </h2>
            <DemoBadge />
          </div>
          <p className="max-w-[62ch] text-sm text-ink-muted">
            Хранится отдельно от ваших инструкций. Его можно менять и удалить в любой момент.
          </p>
        </div>
        <div className="-ml-3 flex flex-wrap gap-1 self-start sm:ml-0 sm:self-auto">
          <Button variant="quiet" icon={<IconRoute size={18} />} onClick={() => void start()} disabled={busy}>
            {done ? 'Пройти знакомство ещё раз' : 'Пройти знакомство'}
          </Button>
          <Button variant="danger-quiet" onClick={onRemove}>
            Удалить пример
          </Button>
        </div>
      </div>
      <InstructionList items={items} label="Пример" running={running} />
    </section>
  )
}

/**
 * Первый экран для нового человека: что это, зачем и что сделать прямо сейчас.
 * Главное действие одно — создать инструкцию; знакомство на примере — второе; остальное — ссылки.
 * Пример не загружается сам: только по нажатию.
 */
function Welcome({
  onCreate,
  creating,
  onDemo,
}: {
  onCreate: () => void
  creating: boolean
  onDemo?: () => void
}) {
  const { start, busy } = useStartTour()
  const cycle = [
    ['Запишите действия', 'По одному действию в строке. Можно вставить готовый список.'],
    ['Опубликуйте версию', 'Текст фиксируется. По нему проводят испытание.'],
    ['Проведите испытание', 'Наставник на телефоне отмечает, как прошло каждое действие.'],
    ['Уточните и проверьте снова', 'Правки выходят новой версией, её снова испытывают.'],
  ] as const
  return (
    <section aria-labelledby="page-title" className="grid gap-12 pt-2 lg:gap-16 lg:pt-10">
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,27rem)] lg:items-start lg:gap-16">
        <div className="grid min-w-0 content-start gap-6">
          <h1
            id="page-title"
            tabIndex={-1}
            className="max-w-[19ch] text-[2.125rem] leading-[1.04] font-bold tracking-[-0.04em] outline-none sm:text-5xl sm:leading-[1.02]"
          >
            Проверяйте инструкции на деле — и делайте их понятнее
          </h1>
          <p className="max-w-[52ch] text-[1.0625rem] text-ink-soft sm:text-lg">
            Наставник отмечает, в каком действии человеку понадобилась подсказка. Вы видите, какую формулировку уточнить,
            выпускаете новую версию и проверяете снова. Проверяется текст инструкции, а не человек.
          </p>
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start">
            <Button
              variant="primary"
              size="lg"
              icon={<IconPlus size={18} />}
              onClick={onCreate}
              disabled={creating}
              data-tour="create-instruction"
            >
              Создать инструкцию
            </Button>
            <div className="grid gap-1">
              <Button size="lg" icon={<IconRoute size={18} />} onClick={() => void start()} disabled={busy}>
                Пройти знакомство
              </Button>
              <p className="text-center text-xs text-ink-muted sm:text-left">3 минуты, на вымышленном примере</p>
            </div>
          </div>
          <p className="flex flex-wrap items-center gap-x-5 gap-y-0 text-sm">
            {onDemo && <TextButton onClick={onDemo}>Посмотреть пример</TextButton>}
            <a href={paths.importData()} className={textLink}>
              Загрузить файл
            </a>
            <a href={paths.about()} className={textLink}>
              Как это работает
            </a>
          </p>
        </div>
        <Specimen />
      </div>

      <div className="grid gap-4 border-t border-line pt-8">
        <h2 className="text-sm font-semibold text-ink-muted">Цикл проверки</h2>
        <ol className="grid gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-4">
          {cycle.map(([title, text], index) => (
            <li key={title} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 lg:grid-cols-1 lg:gap-y-3">
              <span aria-hidden="true" className="flex items-center gap-3 self-start">
                <span className="inline-flex size-7 items-center justify-center rounded-full border border-line-control bg-paper text-sm font-semibold tabular-nums">
                  {index + 1}
                </span>
                {/* На широком экране этапы соединены линией — это последовательность. */}
                {index < cycle.length - 1 && <span className="hidden h-px flex-1 bg-line-control lg:block" />}
              </span>
              <div className="grid gap-0.5">
                <h3 className="font-semibold">{title}</h3>
                <p className="text-sm text-ink-muted">{text}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}

/**
 * Образец — самое характерное в продукте: один шаг до и после уточнения, с отметками испытаний.
 * Иллюстрация на вымышленных данных (те же, что в примере), подписана как пример.
 */
function Specimen() {
  return (
    <figure className="grid gap-3">
      <div className="surface grid gap-0 overflow-hidden">
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3 text-xs text-ink-muted">
          <span className="font-semibold text-ink">Фруктовый десерт</span>
          <span>действие 3 из 5</span>
        </div>
        <ol className="step-rail grid gap-0 px-5 py-4 [--rail-start:1.5rem]">
          <li className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-3.5 pb-5">
            <span className="margin-number mt-0.5" data-mark="true">
              <span className="sr-only">Версия 1, действие </span>3
            </span>
            <div className="grid gap-1.5">
              <p className="text-xs font-semibold text-ink-muted">Версия 1</p>
              <p className="text-[1.0625rem] leading-snug text-ink-soft">
                <del className="decoration-ink-muted/60">Разделите банан на небольшие кусочки.</del>
              </p>
              <p className="flex flex-wrap items-center gap-x-2 text-sm">
                <span className="font-semibold text-marker-ink">Затруднение в 3 из 3 испытаний</span>
                <span className="text-ink-muted">«Спросил, какого размера кусочки»</span>
              </p>
            </div>
          </li>
          <li className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-3.5">
            <span className="margin-number mt-0.5" data-mark="change">
              <span className="sr-only">Версия 2, действие </span>3
            </span>
            <div className="grid gap-1.5">
              <p className="text-xs font-semibold text-brand-strong">Версия 2 — уточнено</p>
              <p className="text-[1.0625rem] leading-snug">Нарежьте банан кружочками толщиной примерно 1 сантиметр.</p>
              <p className="flex items-center gap-1.5 text-sm text-ink-soft">
                <IconImage size={16} className="shrink-0 text-brand-strong" />
                Добавлено изображение
              </p>
              <p className="text-sm font-semibold text-ink-soft">Затруднение в 0 из 3 испытаний</p>
            </div>
          </li>
        </ol>
      </div>
      <figcaption className="text-xs text-ink-muted">
        Вымышленный пример. Несколько испытаний — наблюдение, а не доказательство.
      </figcaption>
    </figure>
  )
}
