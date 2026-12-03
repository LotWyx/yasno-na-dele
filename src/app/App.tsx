import { useEffect, useRef } from 'react'
import { AppShell } from '../components/layout/AppShell'
import { Button } from '../components/ui/Button'
import { Toasts } from '../components/ui/Toasts'
import { AboutPage } from '../pages/AboutPage'
import { EditorPage } from '../pages/EditorPage'
import { InstructionPage } from '../pages/InstructionPage'
import { LibraryPage } from '../pages/LibraryPage'
import { NotFoundPage } from '../pages/NotFoundPage'
import { useLibrary } from '../stores/libraryStore'
import { useRoute, type Route } from './router'

const titles: Record<Route['name'], string> = {
  library: 'Инструкции',
  about: 'О методе',
  instruction: 'Инструкция',
  editor: 'Редактор инструкции',
  'not-found': 'Страница не найдена',
}

export function App() {
  const route = useRoute()
  const { status, error, init } = useLibrary()
  const routeKey = JSON.stringify(route)
  const firstRender = useRef(true)

  useEffect(() => {
    void init()
  }, [init])

  // Смена страницы: заголовок вкладки, прокрутка наверх и фокус на h1 для экранных дикторов.
  useEffect(() => {
    document.title = `${titles[route.name]} — Ясно на деле`
    if (firstRender.current) {
      firstRender.current = false
      return
    }
    window.scrollTo({ top: 0 })
    requestAnimationFrame(() => {
      const editorFocused = document.activeElement instanceof HTMLInputElement
      if (!editorFocused) document.getElementById('page-title')?.focus({ preventScroll: true })
    })
    // routeKey покрывает все параметры маршрута
  }, [routeKey, route.name])

  return (
    <AppShell route={route}>
      {status === 'loading' && (
        <p role="status" className="px-10 py-10 text-ink-muted">
          Загружаем инструкции…
        </p>
      )}
      {status === 'error' && (
        <div role="alert" className="mx-auto grid max-w-xl gap-4 px-6 py-12">
          <h1 className="text-2xl font-semibold">Не удалось открыть локальное хранилище</h1>
          <p className="text-ink-soft">
            Браузер не дал доступ к IndexedDB. Так бывает в приватном режиме или при запрете хранения данных для
            сайтов. Подробности: {error}
          </p>
          <div>
            <Button variant="primary" onClick={() => void init()}>
              Попробовать снова
            </Button>
          </div>
        </div>
      )}
      {status === 'ready' && <RouteView route={route} />}
      <Toasts />
    </AppShell>
  )
}

function RouteView({ route }: { route: Route }) {
  switch (route.name) {
    case 'library':
      return <LibraryPage />
    case 'about':
      return <AboutPage />
    case 'instruction':
      return <InstructionPage key={route.id} id={route.id} versionNumber={route.version} />
    case 'editor':
      return <EditorPage key={route.id} id={route.id} />
    case 'not-found':
      return <NotFoundPage />
  }
}
