import { useMemo, useState, type ReactNode } from 'react'
import { navigate, paths } from '../app/router'
import { Callout } from '../components/ui/Callout'
import { COMPARE_CAVEAT, COMPARE_MIN_TESTED, compareVersions, type CompareRow } from '../domain/compare'
import { buildProblemCards, issueStatusLabel, type ProblemCard } from '../domain/issues'
import { OUTCOMES, reasonLabel } from '../domain/trial'
import type { InstructionVersion } from '../domain/types'
import { statsText, verdictText } from '../features/instructions/compareText'
import { formatDateTime, plural } from '../features/instructions/format'
import { PrintLayout, PrintOption } from '../features/print/PrintLayout'
import { useLibrary } from '../stores/libraryStore'
import { NotFoundPage } from './NotFoundPage'

const countTrials = (n: number) => `${n} ${plural(n, ['испытание', 'испытания', 'испытаний'])}`

/**
 * Печатный отчёт для редактора или специалиста: какие шаги вызывали затруднения, что решили
 * исправить и что показала повторная проверка. Только абсолютные числа, без процентов и без
 * сведений об участниках. Свободные заметки наставников — только по явному выбору.
 */
export function ReportPage({ id, from, to }: { id: string; from?: number; to?: number }) {
  const snapshot = useLibrary((s) => s.snapshot)
  const [includeNotes, setIncludeNotes] = useState(false)
  // Время формирования фиксируется при открытии отчёта, а не при каждой перерисовке.
  const [createdAt] = useState(() => new Date().toISOString())

  const data = useMemo(() => {
    const instruction = snapshot?.instructions.find((i) => i.id === id)
    if (!snapshot || !instruction) return null
    const versions = snapshot.versions.filter((v) => v.instructionId === id).sort((a, b) => a.number - b.number)
    const sessions = snapshot.sessions.filter(
      (s) => s.instructionId === id && s.status === 'finished' && !snapshot.corruptSessionIds.has(s.id),
    )
    const issues = snapshot.issues.filter((i) => i.instructionId === id)
    const cards = buildProblemCards(versions, sessions, issues, snapshot.corruptSessionIds)
    return { instruction, versions, sessions, cards }
  }, [snapshot, id])

  if (!data) return <NotFoundPage what="instruction" />
  const { instruction, versions, sessions, cards } = data
  if (versions.length === 0) return <NotFoundPage what="instruction" />

  const trialsOf = (version: InstructionVersion) => sessions.filter((s) => s.instructionVersionId === version.id).length
  const tested = versions.filter((v) => trialsOf(v) > 0)
  const byNumber = (n: number | undefined) => versions.find((v) => v.number === n)

  // По умолчанию — две последние версии, у которых есть испытания.
  const toVersion = byNumber(to) ?? tested.at(-1) ?? versions.at(-1)!
  const fromVersion =
    (byNumber(from)?.number !== toVersion.number ? byNumber(from) : undefined) ??
    [...tested].reverse().find((v) => v.number < toVersion.number) ??
    [...versions].reverse().find((v) => v.number < toVersion.number) ??
    null
  const reported = fromVersion ? [fromVersion, toVersion] : [toVersion]
  const comparison = fromVersion ? compareVersions(fromVersion, toVersion, sessions) : null
  const select = (nextFrom: number, nextTo: number) => navigate(paths.report(id, nextFrom, nextTo), { replace: true })
  const title = toVersion.title

  return (
    <PrintLayout
      back={{ href: paths.issues(id), label: 'К замечаниям' }}
      title="Отчёт для печати"
      lead="Краткий отчёт о затруднениях и правках — для редактора или специалиста."
      controls={
        <>
          {versions.length > 1 && (
            <fieldset className="grid gap-2">
              <legend className="mb-1 text-sm font-semibold text-ink-soft">Версии в отчёте</legend>
              <div className="flex flex-wrap items-end gap-3">
                <VersionSelect
                  label="Было"
                  value={fromVersion?.number ?? versions[0]!.number}
                  options={versions.map((v) => v.number).filter((n) => n !== toVersion.number)}
                  onChange={(n) => select(n, toVersion.number)}
                />
                <VersionSelect
                  label="Стало"
                  value={toVersion.number}
                  options={versions.map((v) => v.number).filter((n) => n !== fromVersion?.number)}
                  onChange={(n) => select(fromVersion?.number ?? versions[0]!.number, n)}
                />
              </div>
            </fieldset>
          )}
          <PrintOption
            type="checkbox"
            name="report-notes"
            checked={includeNotes}
            onChange={setIncludeNotes}
            hint="По умолчанию заметки в отчёт не входят."
          >
            Включить заметки наставников
          </PrintOption>
          {includeNotes && (
            <Callout tone="warning" title="Прочитайте заметки перед передачей">
              <p>
                Заметки — свободный текст. Убедитесь, что в них нет имён, диагнозов и других личных сведений. Приложение
                этого не проверяет и не гарантирует.
              </p>
            </Callout>
          )}
          <p className="text-sm text-ink-soft">
            Перед тем как передать отчёт, просмотрите его целиком: он уходит из приложения на бумаге или в файле.
          </p>
        </>
      }
    >
      <article className="print-sheet" data-size="normal" aria-label={`Отчёт для печати: ${title}`} data-report>
        <header className="print-block grid gap-1.5 pb-4">
          <h2 className="print-title wrap-anywhere">Отчёт по инструкции «{title}»</h2>
          <p className="print-meta">
            Сформирован {formatDateTime(createdAt)}.{' '}
            {fromVersion ? `Версии ${fromVersion.number} и ${toVersion.number}.` : `Версия ${toVersion.number}.`}
            {instruction.origin === 'demo' && ' Демонстрационный пример: испытания вымышленные.'}
          </p>
        </header>

        <ReportSection title="Испытания">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-[#6b7280]">
                <th className="py-1 pr-4 font-semibold">Версия</th>
                <th className="py-1 pr-4 font-semibold">Опубликована</th>
                <th className="py-1 pr-4 font-semibold">Действий</th>
                <th className="py-1 font-semibold">Завершённых испытаний</th>
              </tr>
            </thead>
            <tbody>
              {reported.map((version) => (
                <tr key={version.id} className="border-b border-[#d1d5db]">
                  <td className="py-1 pr-4">{version.number}</td>
                  <td className="py-1 pr-4">{formatDateTime(version.createdAt)}</td>
                  <td className="py-1 pr-4 tabular-nums">{version.steps.length}</td>
                  <td className="py-1 tabular-nums" data-report-trials={version.number}>
                    {trialsOf(version)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ReportSection>

        {reported.map((version) => (
          <ProblemSteps
            key={version.id}
            version={version}
            cards={cards.filter((c) => c.version.id === version.id)}
            trials={trialsOf(version)}
            includeNotes={includeNotes}
          />
        ))}

        {comparison && (
          <>
            <ChangedWording rows={comparison.rows} fromNumber={comparison.from.number} toNumber={comparison.to.number} />
            <Retest
              rows={comparison.rows}
              problemStepIds={new Set(cards.filter((c) => c.version.id === comparison.from.id).map((c) => c.stepId))}
              fromNumber={comparison.from.number}
              toNumber={comparison.to.number}
            />
          </>
        )}

        <ReportSection title="Ограничения">
          <ul className="grid list-disc gap-1 pl-5">
            <li>{COMPARE_CAVEAT}</li>
            <li>
              Числа абсолютные, без процентов: испытаний мало. Направление («меньше», «больше») указано, только если
              действие проверено хотя бы в {COMPARE_MIN_TESTED} испытаниях каждой версии.
            </li>
            <li>Отчёт описывает выполнение инструкции, а не способности людей. Сведений об участниках в нём нет.</li>
            <li>
              {includeNotes
                ? 'Заметки наставников включены по выбору редактора — это свободный текст без проверки приложением.'
                : 'Заметки наставников в отчёт не включены.'}
            </li>
          </ul>
        </ReportSection>
      </article>
    </PrintLayout>
  )
}

function ReportSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-2 border-t border-[#9aa3af] py-4">
      <h3 className="print-heading">{title}</h3>
      {children}
    </section>
  )
}

function outcomeSummary(card: ProblemCard): string {
  return OUTCOMES.filter((o) => card.outcomes[o.id] > 0)
    .map((o) => `${o.short} — ${card.outcomes[o.id]}`)
    .join(', ')
}

function ProblemSteps({
  version,
  cards,
  trials,
  includeNotes,
}: {
  version: InstructionVersion
  cards: ProblemCard[]
  trials: number
  includeNotes: boolean
}) {
  return (
    <ReportSection title={`Действия с затруднениями, версия ${version.number}`}>
      {trials === 0 ? (
        <p>Завершённых испытаний этой версии нет.</p>
      ) : cards.length === 0 ? (
        <p>В {countTrials(trials)} затруднений не отмечено.</p>
      ) : (
        <ol className="grid gap-3">
          {cards.map((card) => {
            const notes = card.observations.map((o) => o.note.trim()).filter((note) => note !== '')
            return (
              <li key={card.key} className="print-block grid gap-1" data-report-card={`${version.number}:${card.stepIndex + 1}`}>
                <p className="font-semibold wrap-anywhere">
                  Действие {card.stepIndex + 1}: «{card.stepText}»
                </p>
                <p>
                  Затруднение в {card.sessionsWithDifficulty} из {card.sessionsMarked}{' '}
                  {plural(card.sessionsMarked, ['испытания', 'испытаний', 'испытаний'])}, где действие отмечено
                  {outcomeSummary(card) && ` (${outcomeSummary(card)})`}.
                </p>
                <p>
                  Причины:{' '}
                  {card.reasons.length > 0
                    ? card.reasons.map((r) => `${reasonLabel(r.reason).toLowerCase()} — ${r.count}`).join(', ')
                    : 'не отмечены'}
                  .
                </p>
                <p className="wrap-anywhere">
                  Задача редактору:{' '}
                  {card.issue
                    ? `${card.issue.task.trim() || 'без описания'} Статус: ${issueStatusLabel(card.issue.status).toLowerCase()}.`
                    : 'не поставлена.'}
                </p>
                {includeNotes && notes.length > 0 && (
                  <div className="grid gap-0.5" data-report-notes>
                    <p>Заметки наставников:</p>
                    <ul className="grid list-disc gap-0.5 pl-5">
                      {notes.map((note, index) => (
                        <li key={index} className="wrap-anywhere">
                          {note}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </li>
            )
          })}
        </ol>
      )}
    </ReportSection>
  )
}

const stepNumber = (row: CompareRow) =>
  row.toIndex !== null ? row.toIndex + 1 : row.fromIndex !== null ? row.fromIndex + 1 : 0

function ChangedWording({ rows, fromNumber, toNumber }: { rows: CompareRow[]; fromNumber: number; toNumber: number }) {
  const changed = rows.filter((r) => r.change !== 'unchanged')
  return (
    <ReportSection title={`Изменения в версии ${toNumber}`}>
      {changed.length === 0 ? (
        <p>Текст действий совпадает с версией {fromNumber}.</p>
      ) : (
        <ul className="grid gap-2">
          {changed.map((row) => (
            <li key={row.stepId} className="print-block grid gap-0.5 wrap-anywhere" data-report-change={row.change}>
              {row.change === 'reworded' && (
                <>
                  <p className="font-semibold">Действие {stepNumber(row)}: формулировка изменена</p>
                  <p>Было: «{row.fromText}»</p>
                  <p>Стало: «{row.toText}»</p>
                </>
              )}
              {row.change === 'added' && (
                <>
                  <p className="font-semibold">Действие {stepNumber(row)}: новое действие</p>
                  <p>«{row.toText}»</p>
                </>
              )}
              {row.change === 'removed' && (
                <>
                  <p className="font-semibold">Действие {stepNumber(row)} версии {fromNumber}: удалено</p>
                  <p>«{row.fromText}»</p>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </ReportSection>
  )
}

function Retest({
  rows,
  problemStepIds,
  fromNumber,
  toNumber,
}: {
  rows: CompareRow[]
  problemStepIds: ReadonlySet<string>
  fromNumber: number
  toNumber: number
}) {
  // Повторная проверка интересна там, где было затруднение или менялся текст.
  const relevant = rows.filter((r) => r.from && r.to && (problemStepIds.has(r.stepId) || r.change === 'reworded'))
  return (
    <ReportSection title="Повторная проверка">
      {relevant.length === 0 ? (
        <p>Действий с затруднениями или изменённой формулировкой, которые есть в обеих версиях, нет.</p>
      ) : (
        <ul className="grid gap-2">
          {relevant.map((row) => (
            <li key={row.stepId} className="print-block grid gap-0.5" data-report-retest={stepNumber(row)}>
              <p className="font-semibold">Действие {stepNumber(row)}</p>
              <p>
                Версия {fromNumber}: {statsText(row.from).toLowerCase()}. Версия {toNumber}: {statsText(row.to).toLowerCase()}.
              </p>
              <p>{verdictText(row, fromNumber, toNumber)}</p>
            </li>
          ))}
        </ul>
      )}
    </ReportSection>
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
    <label className="grid gap-1 text-sm font-semibold text-ink-soft">
      {label}
      <select
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="min-h-11 rounded-[var(--radius-md)] border border-line-control bg-paper px-3 text-base font-medium text-ink"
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
