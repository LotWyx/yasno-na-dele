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

export const useToasts = create<ToastState>((set, get) => ({
  toasts: [],
  show: (toast) => {
    const id = nextId++
    // Держим не больше трёх сообщений, чтобы они не закрывали интерфейс.
    set({ toasts: [...get().toasts.slice(-2), { ...toast, id }] })
    window.setTimeout(() => get().dismiss(id), toast.tone === 'error' ? TIMEOUT_MS * 2 : TIMEOUT_MS)
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}))

export const toast = {
  success: (message: string, action?: Toast['action']) => useToasts.getState().show({ message, tone: 'success', action }),
  info: (message: string, action?: Toast['action']) => useToasts.getState().show({ message, tone: 'info', action }),
  error: (message: string) => useToasts.getState().show({ message, tone: 'error' }),
}
