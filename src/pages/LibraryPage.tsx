import { useMemo, useState } from 'react'
import { navigate, paths } from '../app/router'
import { Page, PageHeader } from '../components/layout/Page'
import { Button } from '../components/ui/Button'
import { ConfirmDialog } from '../components/ui/ConfirmDialog'
import { cx } from '../components/ui/cx'
import { IconPlus } from '../components/ui/icons'
import { db } from '../db/database'
import { sortSummaries, summarize, type InstructionSummary } from '../domain/summary'
import { loadDemo, removeDemo } from '../features/demo/demo'
import { DemoBadge } from '../features/instructions/badges'
import { InstructionList } from '../features/instructions/InstructionList'
import { useCreateInstruction } from '../features/instructions/useCreateInstruction'
import { mutate, useLibrary } from '../stores/libraryStore'
import { toast } from '../stores/toastStore'

type Filter = 'all' | 'attention'

export function LibraryPage() {
  const snapshot = useLibrary((s) => s.snapshot)
  const { create, busy } = useCreateInstruction()
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [confirmRemoveDemo, setConfirmRemoveDemo] = useState(false)

  const { mine, demo } = useMemo(() => {
    if (!snapshot) return { mine: [], demo: [] }
    const all = snapshot.instructions.map((i) =>
      summarize(i, snapshot.versions, snapshot.drafts, snapshot.tamperedVersionIds),
    )
    return {
      mine: sortSummaries(all.filter((s) => s.instruction.origin === 'user')),
      demo: all.filter((s) => s.instruction.origin === 'demo'),
    }
  }, [snapshot])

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
    <Page>
      <PageHeader
        title="Инструкции"
        lead="Опубликованная версия не меняется: правки выходят следующей версией, и наблюдения всегда относятся к тексту, по которому шло испытание."
        actions={
          mine.length > 0 && (
            <Button variant="primary" icon={<IconPlus />} onClick={create} disabled={busy}>
              Новая инструкция
            </Button>
          )
        }
      />

      {mine.length === 0 ? (
        <EmptyLibrary onCreate={create} creating={busy} onDemo={demo.length ? undefined : openDemo} />
      ) : (
        <section aria-labelledby="mine-heading" className="grid gap-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h2 id="mine-heading" className="text-lg font-semibold">
              Мои инструкции <span className="font-normal text-ink-muted tabular-nums">{mine.length}</span>
            </h2>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              {mine.length > 5 && (
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Найти по названию"
                  aria-label="Найти инструкцию по названию или описанию"
                  className="min-h-11 rounded-md border border-line-strong bg-paper px-3.5 hover:border-ink-muted"
                />
              )}
              {attentionCount > 0 && (
                <FilterSwitch
                  value={effectiveFilter}
                  onChange={setFilter}
                  total={mine.length}
                  attention={attentionCount}
                />
              )}
            </div>
          </div>
          {visible.length > 0 ? (
            <InstructionList items={visible} label="Мои инструкции" />
          ) : (
            <p className="rounded-lg border border-dashed border-line-strong px-5 py-8 text-center text-ink-soft">
              Ничего не найдено. Измените запрос или покажите все инструкции.
            </p>
          )}
        </section>
      )}

      {demo.length > 0 ? (
        <DemoSection items={demo} onRemove={() => setConfirmRemoveDemo(true)} />
      ) : (
        mine.length > 0 && (
          <p className="mt-10 text-sm text-ink-muted">
            Хотите посмотреть готовую инструкцию с двумя версиями?{' '}
            <button type="button" onClick={openDemo} className="min-h-11 font-medium text-brand underline underline-offset-4 hover:text-brand-strong">
              Загрузить вымышленный пример
            </button>
          </p>
        )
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
    <div role="group" aria-label="Показать" className="inline-flex rounded-md border border-line-strong bg-paper p-0.5">
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-pressed={value === option.id}
          onClick={() => onChange(option.id)}
          className={cx(
            'min-h-10 flex-1 rounded-[5px] px-3 text-sm font-medium whitespace-nowrap transition-colors',
            value === option.id ? 'bg-ink text-white' : 'text-ink-soft hover:bg-sunken',
          )}
        >
          {option.label} <span className="tabular-nums opacity-75">{option.count}</span>
        </button>
      ))}
    </div>
  )
}

function DemoSection({ items, onRemove }: { items: InstructionSummary[]; onRemove: () => void }) {
  return (
    <section aria-labelledby="demo-heading" className="mt-12 grid gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="grid gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="demo-heading" className="text-lg font-semibold">
              Пример
            </h2>
            <DemoBadge />
          </div>
          <p className="max-w-[62ch] text-sm text-ink-soft">
            Хранится отдельно от ваших инструкций и не смешивается с ними. Его можно менять и удалить в любой момент.
          </p>
        </div>
        <Button variant="quiet" onClick={onRemove} className="self-start sm:self-auto">
          Удалить пример
        </Button>
      </div>
      <InstructionList items={items} label="Пример" />
    </section>
  )
}

/** Пустая библиотека объясняет цикл работы и сразу предлагает первое действие. */
function EmptyLibrary({
  onCreate,
  creating,
  onDemo,
}: {
  onCreate: () => void
  creating: boolean
  onDemo?: () => void
}) {
  const cycle = [
    ['Напишите шаги', 'По одному действию в строке. Можно вставить готовый список.'],
    ['Опубликуйте версию', 'Текст фиксируется: по нему проводят испытание.'],
    ['Проведите испытание', 'Наставник отмечает на телефоне, как прошёл каждый шаг.'],
    ['Уточните формулировки', 'Правки выходят новой версией, которую снова проверяют.'],
  ] as const
  return (
    <section aria-labelledby="empty-heading" className="rounded-lg border border-line bg-paper">
      <div className="grid gap-6 p-5 sm:p-8">
        <div className="grid gap-2">
          <h2 id="empty-heading" className="text-xl font-semibold">
            Начните с первой инструкции
          </h2>
          <p className="max-w-[58ch] text-ink-soft">
            Проверяем понятность текста, а не человека. Если шаг вызвал затруднение — это повод уточнить
            формулировку.
          </p>
        </div>
        <ol className="step-rail grid [--rail-dot:1.75rem] [--rail-x:0.875rem]">
          {cycle.map(([title, text], index) => (
            <li key={title} className="flex gap-4 pb-5 last:pb-0">
              <span
                aria-hidden="true"
                className={cx(
                  'flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold tabular-nums',
                  index === 0 ? 'bg-brand text-white' : 'border-2 border-line bg-paper text-ink-muted',
                )}
              >
                {index + 1}
              </span>
              <div className="grid gap-0.5 pt-0.5">
                <h3 className="font-semibold">{title}</h3>
                <p className="text-sm text-ink-soft">{text}</p>
              </div>
            </li>
          ))}
        </ol>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button variant="primary" icon={<IconPlus />} onClick={onCreate} disabled={creating}>
            Создать инструкцию
          </Button>
          {onDemo && <Button onClick={onDemo}>Посмотреть пример</Button>}
        </div>
      </div>
      <p className="border-t border-line bg-sunken px-5 py-3 text-sm text-ink-muted sm:px-8">
        Всё хранится только в этом браузере. Регистрация не нужна.
      </p>
    </section>
  )
}
