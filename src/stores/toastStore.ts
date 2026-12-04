import { create } from 'zustand'

export type Toast = {
  id: number
  message: string
  tone: 'success' | 'info' | 'error'
  action?: { label: string; run: () => void }
}

type ToastState = {
  toasts: Toast[]
  show: (toast: Omit<Toast, 'id'>) => void
  dismiss: (id: number) => void
}

let nextId = 1
const TIMEOUT_MS = 6000
/** Сообщения показаны в потоке страницы (испытание): сами не исчезают, чтобы содержимое не прыгало под пальцем. */
let held = false

export const useToasts = create<ToastState>((set, get) => ({
  toasts: [],
  show: (toast) => {
    const id = nextId++
    // Держим не больше трёх сообщений, чтобы они не закрывали интерфейс.
    set({ toasts: [...get().toasts.slice(-2), { ...toast, id }] })
    window.setTimeout(() => {
      if (!held) get().dismiss(id)
    }, toast.tone === 'error' ? TIMEOUT_MS * 2 : TIMEOUT_MS)
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}))

/** Пока экран показывает сообщения в потоке страницы, они не исчезают по таймеру — только по нажатию «Закрыть». */
export function holdToasts(): () => void {
  held = true
  return () => {
    held = false
    // Оставшиеся сообщения дальше живут как обычные — и исчезают сами.
    for (const t of useToasts.getState().toasts) window.setTimeout(() => useToasts.getState().dismiss(t.id), TIMEOUT_MS)
  }
}

/** Убирает информационные сообщения (ошибки остаются) — при входе в режим, где они мешали бы работе. */
export function dismissNonErrorToasts() {
  const { toasts } = useToasts.getState()
  useToasts.setState({ toasts: toasts.filter((t) => t.tone === 'error') })
}

export const toast = {
  success: (message: string, action?: Toast['action']) => useToasts.getState().show({ message, tone: 'success', action }),
  info: (message: string, action?: Toast['action']) => useToasts.getState().show({ message, tone: 'info', action }),
  error: (message: string) => useToasts.getState().show({ message, tone: 'error' }),
}
