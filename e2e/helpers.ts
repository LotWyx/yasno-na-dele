import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test'

/** Общие помощники браузерных регрессионных сценариев. */

const errors = new Map<Page, string[]>()

/** Ошибки консоли и необработанные исключения вкладки собираются и проверяются после теста. */
export function track(page: Page) {
  const list: string[] = []
  errors.set(page, list)
  page.on('console', (message) => {
    if (message.type() === 'error') list.push(message.text())
  })
  page.on('pageerror', (error) => list.push(error.message))
  return page
}

export async function openTab(context: BrowserContext) {
  return track(await context.newPage())
}

/** Подключает проверку консоли ко всем вкладкам теста. Вызывается в начале spec-файла. */
export function checkConsole() {
  test.beforeEach(({ page }) => {
    errors.clear()
    track(page)
  })
  test.afterEach(() => {
    for (const list of errors.values()) expect(list).toEqual([])
  })
}

export const stepFields = (page: Page) => page.getByRole('textbox', { name: /^Действие \d+ из \d+$/ })
export const saved = (page: Page) => page.getByText(/Сохранено в/).filter({ visible: true })

/**
 * Задача редактору записана: форма закрылась и текст показан в карточке. Одного getByText мало —
 * он находит и сам текст в поле формы (React дублирует value в содержимое textarea), то есть
 * проходит, пока запись ещё идёт.
 */
export async function expectTaskSaved(card: Locator, text: string) {
  await expect(card.getByLabel(/Что исправить/)).toHaveCount(0)
  await expect(card.locator('p', { hasText: text })).toBeVisible()
}
export const saveFailed = (page: Page) => page.getByText(/Не удалось сохранить в браузере/).filter({ visible: true }).first()
/** «Повторить» в статусе сохранения (в шапке на широком экране, в нижней панели на телефоне). */
export const retryButton = (page: Page) =>
  page.getByRole('button', { name: 'Повторить', exact: true }).filter({ visible: true })
export const publishButton = (page: Page) =>
  page.getByRole('button', { name: /^Опубликовать/ }).filter({ visible: true }).first()

/** Загружает пример и возвращает id инструкции. */
export async function loadDemo(page: Page): Promise<string> {
  await page.goto('/')
  await page.getByRole('button', { name: 'Посмотреть пример' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Фруктовый десерт' })).toBeVisible()
  const id = /#\/instructions\/([0-9a-f-]+)/.exec(page.url())?.[1]
  if (!id) throw new Error(`не удалось получить id из ${page.url()}`)
  return id
}

/** Имитация отказа IndexedDB: запись в таблицу падает, как при переполнении диска. */
export async function breakWrites(page: Page, store: 'drafts' | 'sessions') {
  await page.evaluate((storeName) => {
    const w = window as unknown as { __originalPut?: IDBObjectStore['put'] }
    w.__originalPut ??= IDBObjectStore.prototype.put
    const original = w.__originalPut
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      if (this.name === storeName) throw new DOMException('Simulated write failure', 'QuotaExceededError')
      return original.apply(this, args)
    }
  }, store)
}

export async function repairWrites(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __originalPut?: IDBObjectStore['put'] }
    if (w.__originalPut) IDBObjectStore.prototype.put = w.__originalPut
  })
}

/** Отказ записи изображения (таблица media пишется через add): как при переполнении хранилища. */
export async function breakMediaWrites(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __originalAdd?: IDBObjectStore['add'] }
    w.__originalAdd ??= IDBObjectStore.prototype.add
    const original = w.__originalAdd
    IDBObjectStore.prototype.add = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['add']>) {
      if (this.name === 'media') throw new DOMException('Simulated write failure', 'QuotaExceededError')
      return original.apply(this, args)
    }
  })
}

export async function repairMediaWrites(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __originalAdd?: IDBObjectStore['add'] }
    if (w.__originalAdd) IDBObjectStore.prototype.add = w.__originalAdd
  })
}

export const breakDraftWrites = (page: Page) => breakWrites(page, 'drafts')
export const repairDraftWrites = repairWrites

/** Читает запись прямо из IndexedDB (в обход приложения). */
export async function readStored<T>(page: Page, store: string, key: string): Promise<T | null> {
  return page.evaluate(
    ([storeName, id]) =>
      new Promise<T | null>((resolve, reject) => {
        const open = indexedDB.open('yasno-na-dele')
        open.onsuccess = () => {
          const request = open.result.transaction(storeName).objectStore(storeName).get(id)
          request.onsuccess = () => {
            resolve((request.result as T | undefined) ?? null)
            open.result.close()
          }
          request.onerror = () => reject(request.error)
        }
        open.onerror = () => reject(open.error)
      }),
    [store, key] as const,
  )
}

/** Читает черновик прямо из IndexedDB (в обход приложения). */
export async function readStoredDraft(page: Page, instructionId: string) {
  return page.evaluate(
    (id) =>
      new Promise<{ title: string; revision?: number } | null>((resolve, reject) => {
        const open = indexedDB.open('yasno-na-dele')
        open.onsuccess = () => {
          const request = open.result.transaction('drafts').objectStore('drafts').get(id)
          request.onsuccess = () => {
            resolve((request.result as { title: string; revision?: number } | undefined) ?? null)
            open.result.close()
          }
          request.onerror = () => reject(request.error)
        }
        open.onerror = () => reject(open.error)
      }),
    instructionId,
  )
}

/** Ширина документа минус ширина окна: больше нуля — есть горизонтальная прокрутка. */
export function horizontalOverflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
}

/**
 * Удерживает readwrite-транзакцию таблицы из отдельного соединения: записи приложения в эту
 * таблицу ждут, пока удержание не снято (`releaseStore`). Так задержка записи детерминирована.
 */
export async function holdStore(page: Page, store: 'drafts' | 'sessions') {
  await page.evaluate(
    (storeName) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('yasno-na-dele')
        open.onsuccess = () => {
          const database = open.result
          const transaction = database.transaction(storeName, 'readwrite')
          const hold = { active: true }
          ;(window as unknown as { __hold?: { active: boolean } }).__hold = hold
          transaction.oncomplete = () => database.close()
          const poll = () => {
            const request = transaction.objectStore(storeName).get('__hold__')
            request.onsuccess = () => {
              if (hold.active) poll()
            }
          }
          poll()
          resolve()
        }
        open.onerror = () => reject(open.error)
      }),
    store,
  )
}

export async function releaseStore(page: Page) {
  await page.evaluate(() => {
    const hold = (window as unknown as { __hold?: { active: boolean } }).__hold
    if (hold) hold.active = false
  })
}

/** Имитация отказа чтения: getAll по таблице падает (так библиотека читает все записи). */
export async function breakReads(page: Page, store: 'instructions') {
  await page.evaluate((storeName) => {
    const w = window as unknown as { __originalGetAll?: IDBObjectStore['getAll'] }
    w.__originalGetAll ??= IDBObjectStore.prototype.getAll
    const original = w.__originalGetAll
    IDBObjectStore.prototype.getAll = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['getAll']>) {
      if (this.name === storeName) throw new DOMException('Simulated read failure', 'UnknownError')
      return original.apply(this, args)
    }
  }, store)
}

export async function repairReads(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __originalGetAll?: IDBObjectStore['getAll'] }
    if (w.__originalGetAll) IDBObjectStore.prototype.getAll = w.__originalGetAll
  })
}

/** Перезаписывает запись прямо в IndexedDB (в обход приложения) — для проверок повреждённых данных. */
export async function writeStored(page: Page, store: string, value: unknown) {
  await page.evaluate(
    ([storeName, record]) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('yasno-na-dele')
        open.onsuccess = () => {
          const transaction = open.result.transaction(storeName, 'readwrite')
          transaction.objectStore(storeName).put(record)
          transaction.oncomplete = () => {
            open.result.close()
            resolve()
          }
          transaction.onerror = () => reject(transaction.error)
        }
        open.onerror = () => reject(open.error)
      }),
    [store, value] as const,
  )
}

/** Создаёт инструкцию из списка шагов, публикует версию 1 и возвращает id. Остаётся на странице инструкции. */
export async function createPublished(page: Page, title: string, steps: string[]): Promise<string> {
  await page.goto('/')
  await page.getByRole('button', { name: /^(Новая инструкция|Создать инструкцию)$/ }).filter({ visible: true }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'Новая инструкция' })).toBeVisible()
  await page.getByLabel('Название').fill(title)
  await page.getByRole('button', { name: 'Вставить списком' }).click()
  await page.getByLabel('Вставьте список действий').fill(steps.join('\n'))
  await page.getByRole('button', { name: /^Добавить \d+ действи/ }).click()
  await expect(stepFields(page)).toHaveCount(steps.length)
  await publishButton(page).click()
  await page.getByRole('dialog', { name: 'Опубликовать версию 1?' }).getByRole('button', { name: 'Опубликовать версию 1' }).click()
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
  const id = /#\/instructions\/([0-9a-f-]+)/.exec(page.url())?.[1]
  if (!id) throw new Error(`нет id инструкции в ${page.url()}`)
  return id
}

/**
 * Проводит испытание с открытой страницы инструкции: `marks[i]` — подпись результата шага i
 * (undefined — шаг пропущен), `reasons[i]` — причины. Завершает и возвращает id испытания.
 */
export async function runTrial(
  page: Page,
  versionNumber: number,
  marks: Array<string | undefined>,
  extra: Record<number, { reasons?: string[]; note?: string }> = {},
): Promise<string> {
  await page.getByRole('button', { name: `Начать испытание версии ${versionNumber}` }).click()
  const sessionId = /#\/trials\/([0-9a-f-]+)/.exec((await page.waitForURL(/#\/trials\//), page.url()))?.[1]
  for (const [i, mark] of marks.entries()) {
    await expect(page.getByRole('heading', { level: 1, name: `Действие ${i + 1} из ${marks.length}` })).toBeVisible()
    if (mark) {
      await page.locator('label', { has: page.getByRole('radio', { name: mark, exact: true }) }).click()
      for (const reason of extra[i]?.reasons ?? []) {
        await page.locator('label', { has: page.getByRole('checkbox', { name: reason }) }).click()
      }
      if (extra[i]?.note) {
        await page.getByRole('button', { name: 'Добавить заметку' }).click()
        await page.getByRole('textbox', { name: /Заметка/ }).fill(extra[i]!.note!)
      }
      await expect(page.getByText(/Сохранено в/).filter({ visible: true })).toBeVisible()
    }
    await page.getByRole('button', { name: /^(Дальше|К проверке)$/ }).click()
  }
  await page.getByRole('button', { name: 'Завершить испытание' }).click()
  const dialog = page.getByRole('dialog')
  if (await dialog.isVisible().catch(() => false)) await dialog.getByRole('button', { name: 'Завершить испытание' }).click()
  await expect(page.getByRole('heading', { level: 1, name: /Итоги испытания/ })).toBeVisible()
  if (!sessionId) throw new Error('нет id испытания')
  return sessionId
}
