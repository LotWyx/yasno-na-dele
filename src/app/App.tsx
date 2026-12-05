import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { AppShell } from '../components/layout/AppShell'
import { LeaveDialog } from '../components/LeaveDialog'
import { Button } from '../components/ui/Button'
import { Callout } from '../components/ui/Callout'
import { LoadingState } from '../components/ui/LoadingState'
import { LibraryPage } from '../pages/LibraryPage'
import { NotFoundPage } from '../pages/NotFoundPage'
import { useLibrary } from '../stores/libraryStore'
import { useRoute, type Route } from './router'

// Всё, кроме библиотеки, грузится отдельно: первый экран открывается быстрее.
const InstructionPage = lazy(() => import('../pages/InstructionPage').then((m) => ({ default: m.InstructionPage })))
const AboutPage = lazy(() => import('../pages/AboutPage').then((m) => ({ default: m.AboutPage })))
const EditorPage = lazy(() => import('../pages/EditorPage').then((m) => ({ default: m.EditorPage })))
const TrialPage = lazy(() => import('../pages/TrialPage').then((m) => ({ default: m.TrialPage })))
const IssuesPage = lazy(() => import('../pages/IssuesPage').then((m) => ({ default: m.IssuesPage })))
const ComparePage = lazy(() => import('../pages/ComparePage').then((m) => ({ default: m.ComparePage })))
const ExportPage = lazy(() => import('../pages/ExportPage').then((m) => ({ default: m.ExportPage })))
const TrialsPage = lazy(() => import('../pages/TrialsPage').then((m) => ({ default: m.TrialsPage })))
const ImportPage = lazy(() => import('../pages/ImportPage').then((m) => ({ default: m.ImportPage })))
const PrintInstructionPage = lazy(() =>
  import('../pages/PrintInstructionPage').then((m) => ({ default: m.PrintInstructionPage })),
)
const ReportPage = lazy(() => import('../pages/ReportPage').then((m) => ({ default: m.ReportPage })))
const DataPage = lazy(() => import('../pages/DataPage').then((m) => ({ default: m.DataPage })))

const titles: Record<Route['name'], string> = {
  library: 'Инструкции',
  about: 'Как это работает',
  instruction: 'Инструкция',
  editor: 'Редактор инструкции',
  issues: 'Замечания',
  trials: 'Испытания',
  compare: 'Сравнение версий',
  export: 'Сохранить в файл',
  print: 'Распечатать инструкцию',
  report: 'Отчёт для печати',
  data: 'Данные и резервные копии',
  import: 'Загрузить файл',
  trial: 'Испытание',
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
      const active = document.activeElement
      const editorFocused = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement
      // Переход из карточки знакомства оставляет фокус на её кнопке: «Далее» можно нажимать подряд.
      const keepFocus = active instanceof HTMLElement && active.closest('[data-keep-focus]') !== null
      if (!editorFocused && !keepFocus) document.getElementById('page-title')?.focus({ preventScroll: true })
    })
    // routeKey покрывает все параметры маршрута
  }, [routeKey, route.name])

  return (
    <AppShell route={route}>
      {status === 'loading' && (
        <div className="mx-auto max-w-[76rem] px-4 sm:px-6 lg:px-10">
          <LoadingState>Загружаем инструкции…</LoadingState>
        </div>
      )}
      {status === 'error' && (
        <div role="alert" className="mx-auto grid max-w-xl gap-4 px-4 py-12 sm:px-6">
          <h1 className="text-2xl font-semibold">Не удалось открыть данные в этом браузере</h1>
          <p className="text-ink-soft">
            Браузер не дал доступ к хранилищу данных. Так бывает в приватном режиме или если сайтам запрещено хранить
            данные. Проверьте настройки браузера и нажмите «Попробовать снова».
          </p>
          {error && (
            <details className="text-sm text-ink-muted">
              <summary className="min-h-11 cursor-pointer content-center">Технические сведения</summary>
              <p className="wrap-anywhere">{error}</p>
            </details>
          )}
          <div>
            <Button variant="primary" onClick={() => void init()}>
              Попробовать снова
            </Button>
          </div>
        </div>
      )}
      {status === 'ready' && <RefreshFailure />}
      {status === 'ready' && (
        <Suspense
          fallback={
            <div className="mx-auto max-w-[76rem] px-4 sm:px-6 lg:px-10">
              <LoadingState>Открываем…</LoadingState>
            </div>
          }
        >
          <RouteView route={route} />
        </Suspense>
      )}
      <LeaveDialog />
    </AppShell>
  )
}

/**
 * Фоновое обновление данных не удалось. Открытый экран не размонтируется: несохранённые правки
 * и отметки остаются на нём, а сохранение повторяется на самом экране. Здесь — только повтор чтения.
 */
function RefreshFailure() {
  const refreshError = useLibrary((s) => s.refreshError)
  const refresh = useLibrary((s) => s.refresh)
  const [busy, setBusy] = useState(false)
  if (!refreshError) return null
  return (
    <div className="mx-auto w-full max-w-[76rem] px-4 pt-4 sm:px-6 lg:px-10">
      <Callout
        tone="warning"
        role="alert"
        title="Не удалось обновить данные из хранилища браузера"
        actions={
          <Button
            disabled={busy}
            onClick={() => {
              setBusy(true)
              void refresh().finally(() => setBusy(false))
            }}
          >
            Повторить чтение
          </Button>
        }
      >
        <p>Открытый экран и данные на нём не тронуты. Списки инструкций и испытаний могут быть устаревшими.</p>
      </Callout>
    </div>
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
      return <EditorPage key={route.id} id={route.id} focusStepId={route.stepId} />
    case 'issues':
      return <IssuesPage key={route.id} id={route.id} />
    case 'trials':
      return <TrialsPage key={route.id} id={route.id} />
    case 'compare':
      return <ComparePage key={route.id} id={route.id} from={route.from} to={route.to} />
    case 'export':
      return <ExportPage key={route.id} id={route.id} />
    case 'print':
      return <PrintInstructionPage key={route.id} id={route.id} versionNumber={route.version} />
    case 'report':
      return <ReportPage key={route.id} id={route.id} from={route.from} to={route.to} />
    case 'data':
      return <DataPage />
    case 'import':
      return <ImportPage />
    case 'trial':
      return <TrialPage key={route.id} id={route.id} />
    case 'not-found':
      return <NotFoundPage />
  }
}
