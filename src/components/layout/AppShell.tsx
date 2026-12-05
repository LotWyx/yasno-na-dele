import { lazy, Suspense, type ReactNode } from 'react'
import { paths, type Route } from '../../app/router'
import { useTour } from '../../features/onboarding/tourStore'
import { useCreateInstruction } from '../../features/instructions/useCreateInstruction'
import { AppUpdateNotice } from '../../features/pwa/OfflineStatus'
import { useLibrary } from '../../stores/libraryStore'
import { useToasts } from '../../stores/toastStore'
import { buttonClass } from '../ui/buttonStyles'
import { cx } from '../ui/cx'
import { IconDevice, IconPlus, IconUpload } from '../ui/icons'
import { InlineToasts } from '../ui/Toasts'
import { useAppChromeRequested } from './chrome'
import { LogoFull, LogoMark } from './Logo'

type Section = 'library' | 'about' | 'import' | null

function sectionOf(route: Route): Section {
  if (route.name === 'about') return 'about'
  if (route.name === 'import') return 'import'
  if (route.name === 'not-found' || route.name === 'data') return null
  return 'library'
}

// Знакомство нужно только пока оно идёт — его код грузится по требованию.
const SpotlightTour = lazy(() =>
  import('../../features/onboarding/SpotlightTour').then((m) => ({ default: m.SpotlightTour })),
)

/**
 * Каркас. Глобальных разделов три: «Инструкции» (вся работа с конкретной инструкцией — внутри неё,
 * во вкладках), «Как это работает» и «Загрузить файл». Создать инструкцию можно с любого экрана.
 * Испытание — режим сосредоточения: вместо общей строки у него своя, с выходом и прогрессом.
 *
 * Уведомления — в потоке под шапкой и не лежат поверх рабочего содержимого. Знакомство — модальный
 * spotlight-слой поверх страницы: он намеренно затемняет всё, кроме объясняемого элемента.
 */
export function AppShell({ route, children }: { route: Route; children: ReactNode }) {
  const section = sectionOf(route)
  const { create, busy } = useCreateInstruction()
  const chromeRequested = useAppChromeRequested()
  // Итоги завершённого испытания — обычный экран: решаем по данным сразу, без мигания общей навигации
  // (и без потери фокуса на панели знакомства, пока страница испытания загружается).
  const trialFinished = useLibrary(
    (s) => route.name === 'trial' && s.snapshot?.sessions.some((x) => x.id === route.id && x.status === 'finished') === true,
  )
  const immersive = route.name === 'trial' && !chromeRequested && !trialFinished
  const hasToasts = useToasts((s) => s.toasts.length > 0)
  const touring = useTour((s) => s.status === 'active')

  return (
    // Нижний отступ равен высоте закреплённой панели экрана (если она есть) — конец страницы не прячется под ней.
    <div className="flex min-h-dvh flex-col pb-[var(--bottom-bar,0px)]">
      <a
        href="#main"
        onClick={(event) => {
          event.preventDefault()
          document.getElementById('main')?.focus()
        }}
        className="sr-only z-50 rounded-[var(--radius-md)] bg-ink px-4 py-3 text-white focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Перейти к содержимому
      </a>

      {!immersive && (
        // Белая капсула на светлом фоне: навигация лежит над страницей, не сливаясь с содержимым.
        <header className="no-print px-2 pt-2 sm:px-4 sm:pt-4 lg:px-6">
          <div className="mx-auto flex min-h-14 w-full max-w-[76rem] flex-wrap items-center gap-1 rounded-[26px] bg-paper py-1 pr-1 pl-2 shadow-[var(--shadow-capsule)] sm:min-h-16 sm:gap-2 sm:rounded-full sm:py-1.5 sm:pr-2 sm:pl-5">
            <a
              href={paths.library()}
              className="flex min-h-11 shrink-0 items-center rounded-[var(--radius-md)] px-1"
              aria-label="Ясно на деле — к инструкциям"
            >
              <LogoMark size={28} className="lg:hidden" />
              <LogoFull height={36} className="hidden lg:block" />
            </a>
            <span aria-hidden="true" className="mx-1 hidden h-6 w-px bg-line sm:block md:mx-2" />
            <nav aria-label="Основная навигация" className="flex min-w-0 flex-wrap items-center gap-0.5 sm:gap-1">
              <TopLink href={paths.library()} active={section === 'library'}>
                Инструкции
              </TopLink>
              <TopLink href={paths.about()} active={section === 'about'}>
                Как это работает
              </TopLink>
              <TopLink href={paths.importData()} active={section === 'import'} className="hidden lg:flex">
                <IconUpload size={17} className="shrink-0" />
                Загрузить файл
              </TopLink>
            </nav>
            <div className="ml-auto hidden items-center md:flex">
              <button
                type="button"
                onClick={create}
                disabled={busy}
                className={buttonClass('primary', 'md', 'rounded-full px-5')}
                data-tour="create-instruction"
              >
                <IconPlus size={18} />
                <span>Новая инструкция</span>
              </button>
            </div>
          </div>
        </header>
      )}

      <main id="main" tabIndex={-1} className="min-w-0 flex-1 outline-none">
        {!immersive && hasToasts && (
          <div className="no-print mx-auto w-full max-w-[76rem] px-4 pt-4 sm:px-6 lg:px-10">
            {/* В редакторе сообщение с «Вернуть» не исчезает само, пока его не закроют. */}
            <InlineToasts hold={route.name === 'editor'} className="max-w-[60rem]" />
          </div>
        )}
        {children}
      </main>

      {!immersive && (
        // Обычный блок в конце страницы, не закреплён: рабочее содержимое не перекрывает.
        <footer className="no-print border-t border-line bg-paper">
          {route.name !== 'data' && (
            <div className="mx-auto w-full max-w-[76rem] px-4 pt-4 empty:hidden sm:px-6 lg:px-10">
              <AppUpdateNotice compact />
            </div>
          )}
          <div className="mx-auto flex w-full max-w-[76rem] flex-col items-center gap-x-3 gap-y-0.5 px-4 py-5 text-center text-[0.8125rem] text-ink-muted sm:flex-row sm:justify-center sm:px-6 lg:px-10">
            <p className="flex items-center gap-1.5 font-medium text-ink-soft">
              <IconDevice size={15} className="shrink-0" />
              Данные хранятся только в этом браузере
            </p>
            <p>
              Очистка данных сайта их удалит.{' '}
              <a href={paths.data()} className="font-semibold text-ink-soft underline underline-offset-2 hover:text-ink">
                Резервная копия
              </a>
            </p>
          </div>
        </footer>
      )}

      {/* На экранах со своей нижней панелью (редактор, испытание) знакомство ждёт возвращения. */}
      {touring && !immersive && route.name !== 'editor' && (
        <Suspense fallback={null}>
          <SpotlightTour />
        </Suspense>
      )}
    </div>
  )
}

/**
 * Пункт верхней навигации. Текущий раздел — зелёная «таблетка» и жирный тёмно-зелёный текст:
 * отмечен формой, а не только цветом.
 */
function TopLink({
  href,
  active,
  children,
  className,
}: {
  href: string
  active: boolean
  children: ReactNode
  className?: string
}) {
  return (
    <a
      href={href}
      aria-current={active ? 'page' : undefined}
      className={cx(
        'flex min-h-11 items-center gap-1.5 rounded-full px-2 text-sm font-semibold whitespace-nowrap transition-colors min-[360px]:px-3 min-[360px]:text-[0.9375rem] sm:px-4',
        active ? 'bg-brand-tint text-brand-strong' : 'text-ink-soft hover:bg-sunken hover:text-ink',
        className,
      )}
    >
      {children}
    </a>
  )
}
