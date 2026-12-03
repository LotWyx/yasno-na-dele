import type { ReactNode } from 'react'
import { paths, type Route } from '../../app/router'
import { useCreateInstruction } from '../../features/instructions/useCreateInstruction'
import { cx } from '../ui/cx'
import { IconInfo, IconLibrary, IconPlus } from '../ui/icons'
import { Logo } from './Logo'

type Section = 'library' | 'about' | null

function sectionOf(route: Route): Section {
  if (route.name === 'about') return 'about'
  if (route.name === 'library' || route.name === 'instruction' || route.name === 'editor') return 'library'
  return null
}

/**
 * Каркас: на широком экране — боковая панель, на смартфоне — верхняя строка
 * и нижняя навигация. Редактор на смартфоне прячет нижнюю навигацию,
 * чтобы освободить место для собственной панели действий.
 */
export function AppShell({ route, children }: { route: Route; children: ReactNode }) {
  const section = sectionOf(route)
  const { create, busy } = useCreateInstruction()
  const hideMobileNav = route.name === 'editor'

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[15.5rem_minmax(0,1fr)]">
      <a
        href="#main"
        onClick={(event) => {
          event.preventDefault()
          document.getElementById('main')?.focus()
        }}
        className="sr-only z-50 rounded-md bg-ink px-4 py-3 text-white focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Перейти к содержимому
      </a>

      {/* Боковая панель */}
      <aside className="no-print hidden border-r border-line md:sticky md:top-0 md:flex md:h-dvh md:flex-col md:gap-8 md:px-4 md:py-6">
        <a href={paths.library()} className="rounded-md px-2 py-1" aria-label="Ясно на деле — к библиотеке инструкций">
          <Logo />
        </a>
        <nav aria-label="Основная навигация" className="grid gap-1">
          <SideLink href={paths.library()} active={section === 'library'} icon={<IconLibrary />}>
            Инструкции
          </SideLink>
          <button
            type="button"
            onClick={create}
            disabled={busy}
            className="flex min-h-11 items-center gap-3 rounded-md px-3 text-left text-ink-soft transition-colors hover:bg-paper hover:text-ink"
          >
            <IconPlus />
            Новая инструкция
          </button>
          <SideLink href={paths.about()} active={section === 'about'} icon={<IconInfo />}>
            О методе
          </SideLink>
        </nav>
        <div className="mt-auto grid gap-2 border-t border-line pt-5 text-sm text-ink-muted">
          <p>
            <strong className="font-medium text-ink-soft">Данные хранятся только в этом браузере.</strong> Без
            аккаунта и сервера. Очистка данных сайта удалит записи.
          </p>
          <p>Не записывайте имена, диагнозы и другие личные сведения участников.</p>
        </div>
      </aside>

      {/* Верхняя строка на смартфоне */}
      <header className="no-print sticky top-0 z-30 flex h-14 items-center border-b border-line bg-canvas/95 px-4 backdrop-blur md:hidden">
        <a href={paths.library()} className="rounded-md" aria-label="Ясно на деле — к библиотеке инструкций">
          <Logo />
        </a>
      </header>

      <main
        id="main"
        tabIndex={-1}
        className={cx('min-w-0 outline-none', hideMobileNav ? 'pb-28 md:pb-0' : 'pb-24 md:pb-0')}
      >
        {children}
      </main>

      {/* Нижняя навигация на смартфоне */}
      {!hideMobileNav && (
        <nav
          aria-label="Основная навигация"
          className="no-print fixed inset-x-0 bottom-0 z-30 grid grid-cols-3 border-t border-line bg-paper pb-[env(safe-area-inset-bottom)] md:hidden"
        >
          <BottomLink href={paths.library()} active={section === 'library'} icon={<IconLibrary />}>
            Инструкции
          </BottomLink>
          <button
            type="button"
            onClick={create}
            disabled={busy}
            className="flex min-h-16 flex-col items-center justify-center gap-0.5 text-xs font-medium text-ink-soft"
          >
            <span className="flex size-8 items-center justify-center rounded-full bg-brand text-white">
              <IconPlus size={18} />
            </span>
            Новая
          </button>
          <BottomLink href={paths.about()} active={section === 'about'} icon={<IconInfo />}>
            О методе
          </BottomLink>
        </nav>
      )}
    </div>
  )
}

function SideLink({ href, active, icon, children }: { href: string; active: boolean; icon: ReactNode; children: ReactNode }) {
  return (
    <a
      href={href}
      aria-current={active ? 'page' : undefined}
      className={cx(
        'flex min-h-11 items-center gap-3 rounded-md px-3 transition-colors',
        active ? 'bg-paper font-medium text-ink shadow-[inset_3px_0_0_var(--color-brand)]' : 'text-ink-soft hover:bg-paper hover:text-ink',
      )}
    >
      {icon}
      {children}
    </a>
  )
}

function BottomLink({ href, active, icon, children }: { href: string; active: boolean; icon: ReactNode; children: ReactNode }) {
  return (
    <a
      href={href}
      aria-current={active ? 'page' : undefined}
      className={cx(
        'flex min-h-16 flex-col items-center justify-center gap-1 text-xs font-medium',
        active ? 'text-brand' : 'text-ink-soft',
      )}
    >
      <span className={cx('flex h-8 w-14 items-center justify-center rounded-full', active && 'bg-brand-tint')}>{icon}</span>
      {children}
    </a>
  )
}
