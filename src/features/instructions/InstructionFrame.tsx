import { useEffect, useRef, type ReactNode } from 'react'
import { paths } from '../../app/router'
import { BackLink } from '../../components/layout/Page'
import { cx } from '../../components/ui/cx'
import { IconDownload } from '../../components/ui/icons'
import { DemoBadge, StateBadge } from './badges'
import type { InstructionContext, InstructionSection } from './useInstructionContext'

/**
 * Контекст инструкции — одинаковый на всех её разделах: где я (название, состояние), куда можно
 * перейти (вкладки по циклу работы: текст → испытания → замечания → сравнение) и как передать файлом.
 * На обзоре название — заголовок страницы (h1), в разделах — ссылка над заголовком раздела.
 */
export function InstructionFrame({
  id,
  section,
  context,
  title,
  lead,
  actions,
  children,
}: {
  id: string
  section: InstructionSection
  context: InstructionContext
  /** Только для обзора: заголовок выбранной версии. */
  title?: ReactNode
  lead?: ReactNode
  actions?: ReactNode
  children?: ReactNode
}) {
  const { summary, sessions, problemSteps, openTasks } = context
  const { instruction, versions } = summary
  const name = summary.latest?.title || instruction.title || 'Без названия'
  const overview = section === 'overview'

  return (
    <>
      <header className={cx('grid grid-cols-[minmax(0,1fr)] gap-2', overview ? 'mb-6 sm:mb-8' : 'mb-6')}>
        <BackLink href={paths.library()} label="Инструкции" />
        {overview ? (
          <div className="flex flex-col gap-5 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2.5 sm:flex-[1_1_22rem]">
              <div className="flex flex-wrap items-center gap-1.5">
                {instruction.origin === 'demo' && <DemoBadge />}
                <StateBadge summary={summary} />
              </div>
              <h1
                id="page-title"
                tabIndex={-1}
                className="text-2xl font-semibold tracking-[-0.03em] wrap-anywhere outline-none sm:text-3xl"
              >
                {title}
              </h1>
              {lead && <p className="max-w-[62ch] text-ink-soft wrap-anywhere sm:text-lg">{lead}</p>}
            </div>
            {actions && <div className="flex min-w-0 max-w-full flex-col gap-2 sm:flex-row sm:flex-wrap">{actions}</div>}
          </div>
        ) : (
          <p className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            <a
              href={paths.instruction(id)}
              className="inline-flex min-h-11 min-w-0 items-center rounded-sm text-[1.0625rem] font-semibold tracking-[-0.015em] wrap-anywhere text-ink underline-offset-4 hover:underline"
            >
              {name}
            </a>
            {instruction.origin === 'demo' && <DemoBadge />}
          </p>
        )}

        <SectionTabs
          id={id}
          section={section}
          counts={{ trials: sessions.length, issues: problemSteps, openTasks, versions: versions.length }}
        />
      </header>

      {!overview && (title || lead || actions) && (
        <div className="mb-6 flex flex-col gap-4 sm:mb-8 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
          <div className="grid min-w-0 gap-2 sm:flex-[1_1_22rem]">
            <h1 id="page-title" tabIndex={-1} className="text-2xl font-semibold tracking-[-0.025em] wrap-anywhere outline-none sm:text-[1.75rem]">
              {title}
            </h1>
            {lead && <p className="max-w-[62ch] text-ink-soft">{lead}</p>}
          </div>
          {actions && <div className="flex min-w-0 max-w-full flex-col gap-2 sm:flex-row sm:flex-wrap">{actions}</div>}
        </div>
      )}
      {children}
    </>
  )
}

function SectionTabs({
  id,
  section,
  counts,
}: {
  id: string
  section: InstructionSection
  counts: { trials: number; issues: number; openTasks: number; versions: number }
}) {
  const listRef = useRef<HTMLUListElement>(null)
  // На узком экране вкладки прокручиваются вбок: текущая всегда в поле зрения.
  useEffect(() => {
    const list = listRef.current
    const active = list?.querySelector<HTMLElement>('[aria-current="page"]')
    if (list && active) list.scrollLeft = Math.max(0, active.offsetLeft - 16)
  }, [section])

  const tabs: Array<{ key: InstructionSection; href: string; label: string; count?: number; hint?: string }> = [
    { key: 'overview', href: paths.instruction(id), label: 'Текст и версии', count: counts.versions, hint: 'версий' },
    { key: 'trials', href: paths.trials(id), label: 'Испытания', count: counts.trials, hint: 'испытаний' },
    { key: 'issues', href: paths.issues(id), label: 'Замечания', count: counts.issues, hint: 'шагов с затруднениями' },
    { key: 'compare', href: paths.compare(id), label: 'Сравнение' },
  ]
  return (
    <nav aria-label="Разделы инструкции" className="-mx-4 mt-3 min-w-0 border-b border-line sm:mx-0">
      <ul ref={listRef} className="flex items-stretch gap-1 overflow-x-auto px-4 [scrollbar-width:thin] sm:px-0">
        {tabs.map((tab) => (
          <li key={tab.key} className="shrink-0">
            <TabLink href={tab.href} active={section === tab.key}>
              {tab.label}
              {tab.count !== undefined && tab.count > 0 && (
                <span
                  className={cx(
                    'rounded-[var(--radius-xs)] px-1.5 text-xs font-semibold tabular-nums',
                    // Есть открытые задачи редактору — счётчик кобальтом: здесь ждёт действие; число задач — в тексте для дикторов.
                    tab.key === 'issues' && counts.openTasks > 0 ? 'bg-brand text-white' : 'bg-sunken text-ink-soft',
                  )}
                >
                  <span className="sr-only">, </span>
                  {tab.count}
                  <span className="sr-only">
                    {' '}
                    {tab.hint}
                    {tab.key === 'issues' && counts.openTasks > 0 ? `, открытых задач: ${counts.openTasks}` : ''}
                  </span>
                </span>
              )}
            </TabLink>
          </li>
        ))}
        <li className="ml-auto shrink-0 pl-2">
          <TabLink href={paths.exportData(id)} active={section === 'export'}>
            <IconDownload size={17} className="shrink-0" />
            Сохранить в файл
          </TabLink>
        </li>
      </ul>
    </nav>
  )
}

function TabLink({ href, active, children }: { href: string; active: boolean; children: ReactNode }) {
  return (
    <a
      href={href}
      aria-current={active ? 'page' : undefined}
      className={cx(
        'relative flex min-h-11 items-center gap-2 rounded-t-[var(--radius-sm)] px-3 text-[0.9375rem] font-semibold whitespace-nowrap transition-colors',
        'after:absolute after:inset-x-2 after:-bottom-px after:h-[3px] after:rounded-t-full after:content-[""]',
        active ? 'text-ink after:bg-brand' : 'text-ink-muted after:bg-transparent hover:bg-sunken hover:text-ink',
      )}
    >
      {children}
    </a>
  )
}
