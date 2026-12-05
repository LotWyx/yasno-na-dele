import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import type { Plugin } from 'vite'

/**
 * Сервис-воркер без зависимостей: после первой загрузки приложение открывается без сети.
 *
 * - Список файлов берётся из сборки (index.html, JS, CSS, шрифты, иконки, манифест).
 * - Имя кэша зависит от содержимого списка: новая сборка — новый кэш, старый удаляется при активации.
 * - Новый воркер не активируется сам: он ждёт, пока пользователь нажмёт «Обновить»
 *   (страница сначала сохраняет несохранённое через охранник ухода).
 * - Только запросы к своему адресу; внешних запросов приложение не делает.
 * - В режиме разработки воркер не создаётся и не регистрируется.
 */
export function serviceWorker(): Plugin {
  return {
    name: 'yasno-service-worker',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const files = Object.keys(bundle)
        .filter((name) => !name.endsWith('.map') && name !== 'sw.js')
        .concat(publicFiles())
      const unique = [...new Set(files)].sort()
      const hash = createHash('sha256')
      for (const name of unique) {
        const item = bundle[name]
        hash.update(name)
        if (item?.type === 'chunk') hash.update(item.code)
        else if (item?.type === 'asset') hash.update(typeof item.source === 'string' ? item.source : Buffer.from(item.source))
        else {
          // Файлы из public/ в бандл не попадают — учитываем их содержимое с диска.
          const path = resolve('public', name)
          if (existsSync(path)) hash.update(readFileSync(path))
        }
      }
      const version = hash.digest('hex').slice(0, 12)
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: workerSource(version, ['./', ...unique.map((f) => `./${f}`)]) })
    },
  }
}

/** Все файлы из public/ (знак, иконки, манифест, картинка примера) — для работы без сети. */
function publicFiles(): string[] {
  const dir = resolve('public')
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, resolve(entry.parentPath, entry.name)).split('\\').join('/'))
}

function workerSource(version: string, files: string[]): string {
  return `// Создаётся при сборке (build/serviceWorker.ts). Не редактировать вручную.
const CACHE = 'yasno-na-dele-${version}'
const FILES = ${JSON.stringify(files)}

self.addEventListener('install', (event) => {
  // Без skipWaiting: новая версия ждёт явного «Обновить», открытые страницы не перезагружаются.
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('yasno-na-dele-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting()
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  if (request.mode === 'navigate') {
    // Страница: сначала сеть (чтобы видеть свежую сборку), без сети — сохранённая.
    event.respondWith(
      fetch(request).catch(() =>
        caches.open(CACHE).then((cache) => cache.match('./index.html', { ignoreVary: true }).then((hit) => hit || cache.match('./', { ignoreVary: true }))),
      ),
    )
    return
  }
  // Файлы сборки неизменяемы (в имени хеш): сначала кэш. ignoreVary — модульные скрипты
  // запрашиваются с заголовком Origin, а сервер может ответить «Vary: Origin».
  event.respondWith(
    caches.open(CACHE).then((cache) => cache.match(request, { ignoreVary: true }).then((hit) => hit || fetch(request))),
  )
})
`
}
