import { useState, type ReactNode } from 'react'
import { cx } from './cx'
import { IconClose, IconInfo } from './icons'

const STORAGE_KEY = 'yasno-na-dele:hints'

function readDismissed(): Set<string> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    const list = raw ? (JSON.parse(raw) as unknown) : []
    return new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [])
  } catch {
    return new Set()
  }
}

function remember(id: string) {
  try {
    const next = readDismissed()
    next.add(id)
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]))
  } catch {
    // Без localStorage подсказка просто появится снова после перезагрузки.
  }
}

/**
 * Подсказка там, где она помогает сделать действие. Скрывается насовсем одной кнопкой —
 * отметка хранится в localStorage, отдельно от инструкций и наблюдений.
 */
export function Hint({
  id,
  title,
  children,
  className,
}: {
  id: string
  title: string
  children: ReactNode
  className?: string
}) {
  const [hidden, setHidden] = useState(() => readDismissed().has(id))
  if (hidden) return null
  return (
    <aside
      aria-label={title}
      data-hint={id}
      className={cx(
        'grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 sm:grid-cols-[1.25rem_minmax(0,1fr)_auto] sm:gap-x-3 rounded-[var(--radius-lg)] border border-brand-tint-strong bg-brand-tint py-2 pr-1 pl-4 text-sm text-ink-soft',
        className,
      )}
    >
      <IconInfo size={18} className="mt-2.5 hidden text-brand-strong sm:block" />
      <div className="grid min-w-0 gap-1 py-2 wrap-anywhere">
        <p className="font-semibold text-brand-strong">{title}</p>
        {children}
      </div>
      <button
        type="button"
        onClick={() => {
          remember(id)
          setHidden(true)
        }}
        aria-label={`Скрыть подсказку «${title}»`}
        title="Скрыть подсказку"
        className="inline-flex size-11 items-center justify-center rounded-[var(--radius-sm)] text-ink-muted hover:bg-paper hover:text-ink"
      >
        <IconClose size={16} />
      </button>
    </aside>
  )
}
