import { useMemo } from 'react'
import { navigate, paths } from '../app/router'
import { Page } from '../components/layout/Page'
import { ButtonLink } from '../components/ui/Button'
import { Badge } from '../components/ui/Badge'
import { IconAlert, IconPrinter } from '../components/ui/icons'
import { cx } from '../components/ui/cx'
import { COMPARE_CAVEAT, COMPARE_MIN_TESTED, compareVersions, type CompareRow, type StepChange, type StepStats } from '../domain/compare'
import { OUTCOMES } from '../domain/trial'
import { InstructionFrame } from '../features/instructions/InstructionFrame'
import { useInstructionContext } from '../features/instructions/useInstructionContext'
import { statsText, verdictText } from '../features/instructions/compareText'
import { useLibrary } from '../stores/libraryStore'
import { IMAGE_CHANGE_LABEL } from '../domain/media'
import { StepImage } from '../features/media/StepImage'
import { NotFoundPage } from './NotFoundPage'

const changeLabel: Record<StepChange, string> = {
  unchanged: 'Без изменений',
  reworded: 'Формулировка изменена',
  added: 'Новое действие',
  removed: 'Действие удалено',
}


export function ComparePage({ id, from, to }: { id: string; from?: number; to?: number }) {
  const snapshot = useLibrary((s) => s.snapshot)
  const context = useInstructionContext(id)

  const data = useMemo(() => {
    const instruction = snapshot?.instructions.find((i) => i.id === id)
    if (!snapshot || !instruction) return null
    const versions = snapshot.versions.filter((v) => v.instructionId === id).sort((a, b) => a.number - b.number)
    const sessions = snapshot.sessions.filter(
      (s) => s.instructionId === id && s.status === 'finished' && !snapshot.corruptSessionIds.has(s.id),
    )
    return { instruction, versions, sessions }
  }, [snapshot, id])

  if (!data || !context) return <NotFoundPage what="instruction" />
  const { instruction, versions, sessions } = data

  if (versions.length < 2) {
    return (
      <Page wide>
        <InstructionFrame
          id={id}
          section="compare"
          context={context}
          title="Сравнение версий"
          lead="Сравнивать пока не с чем: у инструкции одна опубликованная версия. Уточните формулировки по замечаниям, опубликуйте версию 2 и проведите повторные испытания."
          actions={
            <ButtonLink href={paths.issues(id)} variant="primary">
              К замечаниям
            </ButtonLink>
          }
        />
      </Page>
    )
  }

  const latest = versions.at(-1)!
  const toVersion = versions.find((v) => v.number === to) ?? latest
  const fromVersion =
    versions.find((v) => v.number === from && v.number !== toVersion.number) ??
    versions.find((v) => v.number === toVersion.number - 1) ??
    versions[0]!
  const result = compareVersions(fromVersion, toVersion, sessions)
  const select = (nextFrom: number, nextTo: number) => navigate(paths.compare(id, nextFrom, nextTo), { replace: true })
  const changed = result.rows.filter((r) => r.change !== 'unchanged').length

  return (
    <Page wide>
      <InstructionFrame
        id={id}
        section="compare"
        context={context}
        title="Сравнение версий"
        lead="Как прошли одни и те же действия в старой и новой версии. Все числа абсолютные: сколько раз действие проверяли и сколько раз было затруднение."
        actions={
          <ButtonLink href={paths.report(id, fromVersion.number, toVersion.number)} icon={<IconPrinter size={18} />}>
            Отчёт для печати
          </ButtonLink>
        }
      />

      <div className="grid gap-6">
        {/* Панель выбора — строка над листом, без отдельной карточки. */}
        <div className="grid gap-4 border-y border-line py-4 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-end sm:gap-6">
          <div className="flex flex-wrap items-end gap-3">
            <VersionSelect
              label="Было"
              value={fromVersion.number}
              options={versions.map((v) => v.number).filter((n) => n !== toVersion.number)}
              onChange={(n) => select(n, toVersion.number)}
            />
            <span aria-hidden="true" className="pb-3 text-ink-muted">
              →
            </span>
            <VersionSelect
              label="Стало"
              value={toVersion.number}
              options={versions.map((v) => v.number).filter((n) => n !== fromVersion.number)}
              onChange={(n) => select(fromVersion.number, n)}
            />
          </div>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:justify-self-end sm:text-right">
            <dt className="text-ink-muted">Испытаний версии {fromVersion.number}</dt>
            <dt className="text-ink-muted">Испытаний версии {toVersion.number}</dt>
            <dd className="row-start-2 text-xl font-semibold tabular-nums">{result.trials.from}</dd>
            <dd className="row-start-2 text-xl font-semibold tabular-nums">{result.trials.to}</dd>
          </dl>
        </div>

        {/* Оговорка — компактной заметкой на поле, а не тревожным блоком: это условие чтения, не ошибка. */}
        <aside aria-label="Как читать сравнение" className="grid max-w-[72ch] gap-1 border-l-2 border-amber-line pl-4 text-sm text-ink-soft">
          <p className="flex items-center gap-2 font-semibold text-ink">
            <IconAlert size={16} className="shrink-0 text-marker-ink" />
            Это наблюдения, а не доказательство
          </p>
          <p>
            {COMPARE_CAVEAT} Направление («меньше», «больше») показывается, только если действие проверено хотя бы в{' '}
            {COMPARE_MIN_TESTED} испытаниях каждой версии.
          </p>
        </aside>

        {!result.enoughTrials && (
          <p className="text-ink-soft" role="status">
            Недостаточно данных для выводов: нужно хотя бы {COMPARE_MIN_TESTED} завершённых испытания каждой версии.
          </p>
        )}

        <div className="grid gap-3">
          <h2 className="text-lg font-semibold">
            Действия версии {toVersion.number}
            <span className="ml-2 text-sm font-normal text-ink-muted">
              изменено: {changed} из {result.rows.length}
            </span>
          </h2>
          <div className="surface">
          <div
            aria-hidden="true"
            className="hidden border-b border-line bg-sunken/60 px-6 py-2 text-xs font-semibold text-ink-muted lg:grid lg:grid-cols-[2.75rem_minmax(0,1fr)_16rem] lg:gap-x-8"
          >
            <span>Действие</span>
            <span>Формулировка</span>
            <span>Затруднения</span>
          </div>
          <ol className="divide-y divide-line" aria-label="Действия по версиям">
            {result.rows.map((row) => (
              <CompareRowView key={row.stepId} row={row} fromNumber={fromVersion.number} toNumber={toVersion.number} />
            ))}
          </ol>
          </div>
        </div>
        {instruction.origin === 'demo' && (
          <p className="text-sm text-ink-muted">Все испытания в примере вымышленные.</p>
        )}
      </div>
    </Page>
  )
}

function VersionSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: number
  options: number[]
  onChange: (n: number) => void
}) {
  return (
    <label className="grid gap-1.5 font-semibold">
      {label}
      <select
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="min-h-11 rounded-[var(--radius-md)] border border-line-strong bg-paper px-3 text-base font-normal sm:w-48"
      >
        {options.map((n) => (
          <option key={n} value={n}>
            Версия {n}
          </option>
        ))}
      </select>
    </label>
  )
}

function CompareRowView({ row, fromNumber, toNumber }: { row: CompareRow; fromNumber: number; toNumber: number }) {
  const number = row.toIndex !== null ? row.toIndex + 1 : row.fromIndex !== null ? row.fromIndex + 1 : null
  const marked = row.change !== 'unchanged' || row.imageChange !== null
  return (
    <li
      // Строка сравнения: номер на поле · текст (было/стало) · затруднения в обеих версиях — в одну линию на широком экране.
      className={cx(
        'grid grid-cols-[2.25rem_minmax(0,1fr)] gap-x-3 gap-y-4 px-4 py-5 sm:grid-cols-[2.75rem_minmax(0,1fr)] sm:gap-x-4 sm:px-6 lg:grid-cols-[2.75rem_minmax(0,1fr)_16rem] lg:gap-x-8',
        row.change === 'removed' && 'bg-sunken/70',
      )}
      data-compare-step={row.stepId}
      data-tour="comparison-step"
      data-step-id={row.stepId}
      data-step-number={row.toIndex !== null ? row.toIndex + 1 : undefined}
    >
      <span aria-hidden="true" className="margin-number mt-0.5 lg:row-span-2" data-mark={marked ? 'change' : undefined}>
        {number ?? '—'}
      </span>
      <div className="grid min-w-0 content-start gap-3">
        <h3 className="sr-only">{row.change === 'removed' ? `Удалённое действие ${number}` : `Действие ${number}`}</h3>
        <div className="flex flex-wrap gap-1.5">
          {(row.change !== 'unchanged' || row.imageChange === null) && (
            <Badge tone={row.change !== 'unchanged' ? 'brand' : 'neutral'}>{changeLabel[row.change]}</Badge>
          )}
          {row.imageChange && <Badge tone="brand">{IMAGE_CHANGE_LABEL[row.imageChange]}</Badge>}
        </div>
        {row.change === 'reworded' ? (
          <div className="grid gap-3 md:grid-cols-2">
            <StepText label={`Было в версии ${fromNumber}`} text={row.fromText} tone="before" />
            <StepText label={`Стало в версии ${toNumber}`} text={row.toText} tone="after" />
          </div>
        ) : row.change === 'removed' ? (
          <StepText label={`Был в версии ${fromNumber}, в версии ${toNumber} удалён`} text={row.fromText} tone="before" />
        ) : row.change === 'added' ? (
          <StepText label={`Новый в версии ${toNumber}`} text={row.toText} tone="after" />
        ) : (
          <p className="text-lg leading-snug wrap-anywhere">{row.toText}</p>
        )}
        <ImageCompare row={row} number={number ?? 0} fromNumber={fromNumber} toNumber={toNumber} />
      </div>
      {/* Затруднения: на узком экране — сразу под текстом, на широком — отдельной колонкой справа. */}
      <div className="col-start-2 grid content-start gap-3 sm:grid-cols-2 sm:gap-6 lg:col-start-3 lg:row-span-2 lg:row-start-1 lg:grid-cols-1 lg:gap-4 lg:border-l lg:border-line lg:pt-0.5 lg:pl-6">
        <DifficultyStrip label={`Версия ${fromNumber}`} stats={row.from} />
        <DifficultyStrip label={`Версия ${toNumber}`} stats={row.to} />
      </div>
      <div className="col-start-2 grid min-w-0 content-start gap-1 lg:row-start-2">
        <p className="text-sm text-ink-soft">{verdictText(row, fromNumber, toNumber)}</p>
        <OutcomeBreakdown row={row} fromNumber={fromNumber} toNumber={toNumber} />
      </div>
    </li>
  )
}

/**
 * Изображение шага в сравнении. Изменилось — «Было / Стало» рядом (или «без изображения»);
 * не изменилось — одна миниатюра; у нового и удалённого шага — его изображение.
 */
function ImageCompare({ row, number, fromNumber, toNumber }: { row: CompareRow; number: number; fromNumber: number; toNumber: number }) {
  if (!row.fromImage && !row.toImage) return null
  if (!row.imageChange) {
    const image = row.toImage ?? row.fromImage
    return image ? <StepImage image={image} stepNumber={number} size="thumb" /> : null
  }
  const side = (label: string, image: CompareRow['fromImage'], tone: 'before' | 'after') => (
    <div
      className={cx(
        'grid content-start gap-2 rounded-r-[var(--radius-md)] border-l-2 px-4 py-3',
        tone === 'before' ? 'border-line-control bg-sunken' : 'border-brand bg-brand-tint',
      )}
    >
      <p className={cx('text-xs font-semibold', tone === 'before' ? 'text-ink-muted' : 'text-brand-strong')}>{label}</p>
      {image ? (
        <>
          <StepImage image={image} stepNumber={number} size="thumb" />
          <p className="text-sm text-ink-soft wrap-anywhere">
            <span className="font-semibold">Описание:</span> {image.alt}
          </p>
        </>
      ) : (
        <p className="text-sm text-ink-muted">Без изображения</p>
      )}
    </div>
  )
  return (
    <div className="grid gap-3 md:grid-cols-2" data-image-compare={row.imageChange}>
      {side(`Изображение в версии ${fromNumber}`, row.fromImage, 'before')}
      {side(`Изображение в версии ${toNumber}`, row.toImage, 'after')}
    </div>
  )
}

/** Текст шага в одной из версий. Прежний — зачёркнут на сером, новый — на зелёной подложке с линией слева. */
function StepText({ label, text, tone }: { label: string; text: string | null; tone: 'before' | 'after' }) {
  return (
    <div
      className={cx(
        'grid content-start gap-1.5 rounded-r-[var(--radius-md)] border-l-2 px-4 py-3',
        tone === 'before' ? 'border-line-control bg-sunken' : 'border-brand bg-brand-tint',
      )}
    >
      <p className={cx('text-xs font-semibold', tone === 'before' ? 'text-ink-muted' : 'text-brand-strong')}>{label}</p>
      <p className={cx('leading-snug wrap-anywhere', tone === 'before' ? 'text-ink-soft' : 'text-lg text-ink')}>
        {tone === 'before' ? <del className="decoration-ink-muted/50">{text}</del> : text}
      </p>
    </div>
  )
}

/**
 * Затруднения на шаге в одной версии: текстом и полосой из отметок (одна отметка — одна проверка).
 * Затруднение отмечено и цветом, и формой (заполненный квадрат с рамкой против пустого), но смысл несёт текст.
 */
function DifficultyStrip({ label, stats }: { label: string; stats: StepStats | null }) {
  const showMarks = stats !== null && stats.tested > 0 && stats.tested <= 24
  return (
    <div className="grid content-start gap-1.5">
      <p className="grid gap-0.5 text-sm">
        <span className="text-xs font-semibold text-ink-muted">{label}</span>
        <span className="font-semibold tabular-nums">{statsText(stats)}</span>
      </p>
      {showMarks && (
        <span aria-hidden="true" className="flex flex-wrap gap-1">
          {Array.from({ length: stats.tested }, (_, i) => (
            <span
              key={i}
              className={cx(
                'size-3.5 rounded-[3px] border',
                i < stats.difficulty ? 'border-marker-ink/50 bg-marker' : 'border-line-control bg-paper',
              )}
            />
          ))}
        </span>
      )}
    </div>
  )
}

/** Раскрываемая разбивка: абсолютные числа по всем пяти исходам, без отметки и всего испытаний. */
function OutcomeBreakdown({ row, fromNumber, toNumber }: { row: CompareRow; fromNumber: number; toNumber: number }) {
  const cell = (stats: StepStats | null, value: (s: StepStats) => number) => (stats ? value(stats) : '—')
  const lines: Array<[string, (s: StepStats) => number]> = [
    ...OUTCOMES.map((o): [string, (s: StepStats) => number] => [o.label, (s) => s.outcomes[o.id]]),
    ['Без отметки', (s) => s.unmarked],
  ]
  return (
    <details className="group" data-breakdown>
      <summary className="flex min-h-11 w-fit cursor-pointer items-center font-semibold text-ink-soft hover:text-ink">
        Все результаты
      </summary>
      <table className="mt-1 w-full text-left tabular-nums">
        <caption className="sr-only">Результаты действия по версиям, число испытаний</caption>
        <thead className="text-ink-muted">
          <tr>
            <th scope="col" className="py-1 pr-2 font-medium">
              Результат
            </th>
            <th scope="col" className="py-1 pr-2 text-right font-medium">
              В{fromNumber}
              <span className="sr-only">ерсия {fromNumber}</span>
            </th>
            <th scope="col" className="py-1 text-right font-medium">
              В{toNumber}
              <span className="sr-only">ерсия {toNumber}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map(([label, value]) => (
            <tr key={label} className="border-t border-line">
              <th scope="row" className="py-1 pr-2 font-normal">
                {label}
              </th>
              <td className="py-1 pr-2 text-right">{cell(row.from, value)}</td>
              <td className="py-1 text-right">{cell(row.to, value)}</td>
            </tr>
          ))}
          <tr className="border-t border-line-strong font-semibold">
            <th scope="row" className="py-1 pr-2">
              Завершённых испытаний
            </th>
            <td className="py-1 pr-2 text-right">{cell(row.from, (s) => s.trials)}</td>
            <td className="py-1 text-right">{cell(row.to, (s) => s.trials)}</td>
          </tr>
          <tr className="font-semibold">
            <th scope="row" className="py-1 pr-2">
              Действие проверено
            </th>
            <td className="py-1 pr-2 text-right">{cell(row.from, (s) => s.tested)}</td>
            <td className="py-1 text-right">{cell(row.to, (s) => s.tested)}</td>
          </tr>
        </tbody>
      </table>
    </details>
  )
}
