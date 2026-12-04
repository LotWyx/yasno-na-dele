import { create } from 'zustand'

/**
 * Состояние знакомства с приложением. Хранится в localStorage — отдельно от инструкций и наблюдений
 * (IndexedDB): сброс или повреждение этой записи никак не задевает пользовательские данные.
 */
export const TOUR_STORAGE_KEY = 'yasno-na-dele:tour'

export type TourStatus = 'idle' | 'active' | 'done'
export type TourState = {
  status: TourStatus
  /** Номер текущего этапа, с нуля. */
  step: number
}

const initial: TourState = { status: 'idle', step: 0 }

function read(): TourState {
  try {
    const raw = window.localStorage.getItem(TOUR_STORAGE_KEY)
    if (!raw) return initial
    const parsed = JSON.parse(raw) as Partial<TourState>
    const status = parsed.status === 'active' || parsed.status === 'done' ? parsed.status : 'idle'
    const step = Number.isInteger(parsed.step) && (parsed.step as number) >= 0 ? (parsed.step as number) : 0
    return { status, step }
  } catch {
    // Недоступное или испорченное хранилище — знакомство просто начинается заново.
    return initial
  }
}

function write(state: TourState) {
  try {
    window.localStorage.setItem(TOUR_STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Без localStorage знакомство работает до перезагрузки страницы.
  }
}

type TourStore = TourState & {
  /**
   * Адрес, на который знакомство само переводит страницу (не сохраняется). Пока адрес меняется,
   * несовпадение с экраном этапа — это переход, а не уход пользователя на другой экран.
   */
  pending: string | null
  start: () => void
  go: (step: number) => void
  finish: () => void
  setPending: (href: string | null) => void
}

export const useTour = create<TourStore>((set, get) => {
  const update = (patch: Partial<TourState>) => {
    const { status, step } = { ...get(), ...patch }
    write({ status, step })
    set(patch)
  }
  return {
    ...(typeof window === 'undefined' ? initial : read()),
    pending: null,
    start: () => update({ status: 'active', step: 0 }),
    go: (step) => update({ step: Math.max(0, step) }),
    finish: () => {
      update({ status: 'done', step: 0 })
      set({ pending: null })
    },
    setPending: (pending) => set({ pending }),
  }
})

// Знакомство, начатое или законченное в другой вкладке, отражается и здесь.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === TOUR_STORAGE_KEY) useTour.setState(read())
  })
}
