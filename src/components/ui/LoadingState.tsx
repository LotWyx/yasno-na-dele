import type { ReactNode } from 'react'
import { IconSpinner } from './icons'

/** Ожидание загрузки: тихая строка со значком, без скачков вёрстки. */
export function LoadingState({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="flex items-center gap-2.5 py-10 text-ink-muted">
      <IconSpinner size={18} className="motion-safe:animate-spin" />
      {children}
    </p>
  )
}
