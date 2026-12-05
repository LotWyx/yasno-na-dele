import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { expect, test, type Browser, type Page } from '@playwright/test'
import { computeVersionChecksum } from '../src/domain/checksum'
import { makePng } from '../src/test/images'
import { createPublished, publishButton, saved, stepFields } from './helpers'

/**
 * Регрессии V5.1 по аудиту Codex — в настоящем Chromium, каждый сценарий в своём чистом профиле браузера
 * (своя тестовая IndexedDB). Изображения — нарисованные узоры, не фотографии; данные вымышленные.
 */

// Ошибки консоли собираются по каждой вкладке; ожидаемая диагностика проверяется явно в своём тесте.
const consoleErrors: string[] = []
test.beforeEach(({ page }) => {
  consoleErrors.length = 0
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()))
  page.on('pageerror', (e) => consoleErrors.push(e.message))
})

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const png = (w: number, h: number, seed = 1) => Buffer.from(makePng(w, h, seed))

async function newDraft(page: Page, title: string, steps: string[]) {
  await page.goto('/')
  await page.getByRole('button', { name: /^(Новая инструкция|Создать инструкцию)$/ }).filter({ visible: true }).first().click()
  await page.getByLabel('Название').fill(title)
  await page.getByRole('button', { name: 'Вставить списком' }).click()
  await page.getByLabel('Вставьте список действий').fill(steps.join('\n'))
  await page.getByRole('button', { name: /^Добавить \d+ действи/ }).click()
  await expect(stepFields(page)).toHaveCount(steps.length)
  await expect(saved(page)).toBeVisible()
  return /#\/instructions\/([0-9a-f-]+)/.exec(page.url())![1]!
}

async function addImage(page: Page, step: number, alt: string, seed = 1) {
  await page.getByLabel(`Файл изображения к действию ${step}`).setInputFiles({ name: `pattern-${seed}.png`, mimeType: 'image/png', buffer: png(64, 48, seed) })
  await page.getByRole('textbox', { name: /Описание изображения/ }).fill(alt)
  await expect(page.getByRole('button', { name: new RegExp(`^Увеличить изображение к действию ${step}`) })).toBeVisible()
  await expect(saved(page)).toBeVisible()
}

async function publish(page: Page, number = 1) {
  await publishButton(page).click()
  await page.getByRole('dialog', { name: `Опубликовать версию ${number}?` }).getByRole('button', { name: `Опубликовать версию ${number}` }).click()
}

/** Публикация завершена: приложение само перешло из редактора на страницу версии. */
async function published(page: Page, number = 1) {
  await publish(page, number)
  await expect(page).not.toHaveURL(/\/edit/)
  await expect(page.getByRole('heading', { level: 2, name: `Версия ${number}` })).toBeVisible()
}

type MediaRow = { id: string; contentHash: string; createdAt: string; sha: string }
/** Записи изображений прямо из IndexedDB, с SHA-256 фактических байтов (а не поля contentHash). */
async function mediaRows(page: Page): Promise<MediaRow[]> {
  return page.evaluate(
    () =>
      new Promise<MediaRow[]>((resolve, reject) => {
        const open = indexedDB.open('yasno-na-dele')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const req = open.result.transaction('media').objectStore('media').getAll()
          req.onsuccess = async () => {
            open.result.close()
            const rows = req.result as Array<{ id: string; contentHash: string; createdAt: string; data: ArrayBuffer }>
            const out: MediaRow[] = []
            for (const r of rows) {
              const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', r.data))
              out.push({ id: r.id, contentHash: r.contentHash, createdAt: r.createdAt, sha: [...digest].map((b) => b.toString(16).padStart(2, '0')).join('') })
            }
            resolve(out)
          }
        }
      }),
  )
}

/** Меняет запись изображения в обход приложения (как сбой диска или другая вкладка): только в тестовой базе. */
async function editMedia(page: Page, change: 'age' | 'corrupt' | 'delete', id?: string) {
  await page.evaluate(
    ([kind, target]) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('yasno-na-dele')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const tx = open.result.transaction('media', 'readwrite')
          const store = tx.objectStore('media')
          const req = store.getAll()
          req.onsuccess = () => {
            for (const rec of req.result as Array<{ id: string; createdAt: string; data: ArrayBuffer }>) {
              if (target && rec.id !== target) continue
              if (kind === 'delete') store.delete(rec.id)
              else if (kind === 'age') store.put({ ...rec, createdAt: '2020-01-01T00:00:00.000Z' })
              else {
                const bytes = new Uint8Array(rec.data.slice(0))
                bytes[bytes.length >> 1] ^= 0xff
                store.put({ ...rec, data: bytes.buffer })
              }
            }
          }
          tx.oncomplete = () => {
            open.result.close()
            resolve()
          }
          tx.onerror = () => reject(tx.error)
        }
      }),
    [change, id ?? null] as const,
  )
}

async function storeCount(page: Page, store: string): Promise<number> {
  return page.evaluate(
    (name) =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('yasno-na-dele')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const req = open.result.transaction(name).objectStore(name).count()
          req.onsuccess = () => {
            open.result.close()
            resolve(req.result)
          }
        }
      }),
    store,
  )
}

test.describe('V5-01: изображение не исчезает, пока нужно кнопке «Вернуть»', () => {
  test('старое изображение убрано, запись пропала — «Вернуть» восстанавливает его по сохранённым байтам, и после перезагрузки оно на месте', async ({ page }) => {
    await newDraft(page, 'Чай с картинкой', ['Положите пакетик в кружку.', 'Залейте кипяток.'])
    await addImage(page, 1, 'Пакетик в пустой кружке')
    const [original] = await mediaRows(page)
    expect(original!.sha).toBe(original!.contentHash)
    await editMedia(page, 'age') // запись «старше недели»: прежде её удаляла автоматическая уборка

    await page.getByRole('button', { name: 'Убрать изображение из действия 1' }).click()
    const undo = page.getByRole('button', { name: 'Вернуть' })
    await expect(undo).toBeVisible()
    // Пока сообщение открыто, запись удаляется в обход (как явная уборка в другой вкладке).
    await editMedia(page, 'delete')
    expect(await storeCount(page, 'media')).toBe(0)
    await undo.click()

    const zoom = page.getByRole('button', { name: /^Увеличить изображение к действию 1/ })
    await expect(zoom).toBeVisible()
    await expect(saved(page)).toBeVisible()
    await page.reload()
    await expect(page.getByRole('button', { name: /^Увеличить изображение к действию 1/ })).toBeVisible()
    const img = page.getByRole('img', { name: 'Пакетик в пустой кружке' }).first()
    await expect(img).toBeVisible()
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true)
    const after = await mediaRows(page)
    expect(after).toHaveLength(1)
    expect(after[0]!.sha).toBe(original!.sha)
    expect(consoleErrors).toEqual([])
  })

  test('публикация, отказ от черновика и удаление другой инструкции не удаляют убранное изображение; явная уборка удаляет только неиспользуемое', async ({ page }) => {
    // Опубликованная версия со своим изображением — её изображение никакая уборка не трогает.
    await newDraft(page, 'Опубликованная', ['Возьмите чашку.', 'Налейте воду.'])
    await addImage(page, 1, 'Чашка на столе', 2)
    await published(page)
    await expect(page.getByRole('heading', { level: 1, name: 'Опубликованная' })).toBeVisible()

    // Черновик: изображение добавлено и убрано, «Вернуть» не нажимали.
    await newDraft(page, 'Черновик с убранным', ['Возьмите ложку.', 'Помешайте.'])
    await addImage(page, 2, 'Ложка в стакане', 3)
    await editMedia(page, 'age')
    await page.getByRole('button', { name: 'Убрать изображение из действия 2' }).click()
    await expect(saved(page)).toBeVisible()

    // Посторонние действия, которые раньше запускали уборку.
    const other = await createPublished(page, 'Посторонняя', ['Первое.', 'Второе.'])
    await page.goto(`/#/instructions/${other}`)
    expect(await storeCount(page, 'media')).toBe(2)

    // Явная уборка: видно количество, есть подтверждение, удаляется только неиспользуемое.
    await page.goto('/#/data')
    const unused = page.locator('[data-unused-images]')
    await expect(unused).toContainText('Неиспользуемые изображения: 1')
    await unused.getByRole('button', { name: 'Удалить неиспользуемые изображения' }).click()
    const dialog = page.getByRole('dialog', { name: 'Удалить неиспользуемые изображения?' })
    await expect(dialog).toContainText('Опубликованные версии и черновики не изменятся.')
    await dialog.getByRole('button', { name: 'Удалить изображения' }).click()
    await expect(page.getByText('Удалено неиспользуемых изображений: 1.')).toBeVisible()
    await expect(unused).toHaveCount(0)
    const left = await mediaRows(page)
    expect(left).toHaveLength(1)
    expect(left[0]!.sha).toBe(left[0]!.contentHash)
    expect(consoleErrors).toEqual([])
  })
})

test.describe('V5-03: неполная резервная копия не выдаётся за полную', () => {
  test('порча изображения после предпросмотра: обычный файл не скачивается; неполная копия — только отдельной кнопкой и с пометкой в файле', async ({ page, browser }) => {
    await createPublished(page, 'Чай', ['Налейте воду.', 'Включите чайник.'])
    await newDraft(page, 'Десерт', ['Очистите банан.', 'Нарежьте кружочками.'])
    await addImage(page, 2, 'Кружочки банана', 4)
    await published(page)
    await expect(page.getByRole('heading', { level: 1, name: 'Десерт' })).toBeVisible()

    await page.goto('/#/data')
    await expect(page.locator('[data-backup-summary]')).toContainText('В копию войдут')
    await expect(page.locator('[data-backup-losses]')).toHaveCount(0)

    // Предпросмотр уже показал полную копию — и только теперь байты изображения портятся.
    await editMedia(page, 'corrupt')
    const downloads: string[] = []
    page.on('download', (d) => downloads.push(d.suggestedFilename()))
    await page.getByRole('button', { name: 'Создать резервную копию' }).click()
    const incomplete = page.locator('[data-backup-result="incomplete"]')
    await expect(incomplete).toBeVisible()
    await expect(incomplete).toContainText('Файл не сохранён.')
    await expect(incomplete).toContainText('Десерт')
    await expect(page.locator('[data-backup-result="saved"]')).toHaveCount(0)
    await expect(page.getByText(/^Резервная копия сохранена/)).toHaveCount(0)
    expect(downloads).toEqual([])

    const [partial] = await Promise.all([
      page.waitForEvent('download'),
      incomplete.getByRole('button', { name: 'Сохранить неполную копию' }).click(),
    ])
    expect(partial.suggestedFilename()).toMatch(/^yasno-backup-incomplete-/)
    await expect(page.locator('[data-backup-result="partial"]')).toContainText('Это не полная резервная копия.')
    const json = JSON.parse(await readFile((await partial.path())!, 'utf8')) as {
      entries: Array<{ instruction: { title: string } }>
      media: unknown[]
      omitted?: Array<{ title: string; reason: string }>
    }
    expect(json.entries.map((e) => e.instruction.title)).toEqual(['Чай'])
    expect(json.media).toEqual([])
    expect(json.omitted?.map((o) => o.title)).toEqual(['Десерт'])

    // В чистом браузере неполная копия честно названа неполной.
    const fresh = await browser.newContext()
    const other = await fresh.newPage()
    await other.goto('/#/data')
    await other.getByLabel('Файл резервной копии').setInputFiles((await partial.path())!)
    await expect(other.locator('[data-backup-omitted]')).toContainText('Это неполная копия')
    await expect(other.locator('[data-backup-omitted]')).toContainText('Десерт')
    await fresh.close()
    expect(consoleErrors).toEqual([])
  })
})

type TransferJson = {
  versions: Array<{ checksum: string; steps: Array<{ image?: { assetId: string; contentHash: string } }> } & Record<string, unknown>>
  media: Array<{ id: string; mimeType: string; width: number; height: number; byteSize: number; contentHash: string; data: string }>
}

/**
 * Подменяет изображение в файле переноса так, как это сделал бы злоумышленник или сбойный редактор:
 * согласованы SHA-256, размер, ссылка в шаге и контрольная сумма версии. Отсечь такой файл может
 * только настоящая проверка содержимого.
 */
function forge(file: TransferJson, bytes: Buffer, meta: { mimeType: string; width: number; height: number }): Buffer {
  const copy = structuredClone(file)
  const item = copy.media[0]!
  const hash = sha256(bytes)
  Object.assign(item, meta, { byteSize: bytes.length, contentHash: hash, data: bytes.toString('base64') })
  for (const version of copy.versions) {
    if (!version.steps.some((s) => s.image?.assetId === item.id)) continue
    for (const step of version.steps) if (step.image?.assetId === item.id) step.image.contentHash = hash
    const { checksum: _old, ...content } = version
    version.checksum = computeVersionChecksum(content as unknown as Parameters<typeof computeVersionChecksum>[0])
  }
  return Buffer.from(JSON.stringify(copy))
}

async function drawImage(page: Page, type: 'image/jpeg' | 'image/webp', width: number, height: number) {
  const base64 = await page.evaluate(
    ({ type, width, height }) => {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const c = canvas.getContext('2d')!
      c.fillStyle = 'hsl(40 70% 80%)'
      c.fillRect(0, 0, width, height)
      c.fillStyle = 'hsl(40 70% 35%)'
      c.fillRect(width / 4, height / 4, width / 2, height / 2)
      return canvas.toDataURL(type, 0.9).split(',')[1]!
    },
    { type, width, height },
  )
  return Buffer.from(base64, 'base64')
}

async function tryImport(browser: Browser, file: Buffer) {
  const context = await browser.newContext()
  const page = await context.newPage()
  await page.goto('/#/import')
  await page.getByLabel('Файл JSON').setInputFiles({ name: 'transfer.json', mimeType: 'application/json', buffer: file })
  return { context, page }
}

test.describe('V5-04: изображения из файла проверяются настоящим декодированием', () => {
  test('подделки отклоняются до записи; настоящие PNG, JPEG и WebP загружаются и показываются', async ({ page, browser }) => {
    const id = await newDraft(page, 'Перенос с изображением', ['Возьмите миску.', 'Положите фрукты.'])
    await addImage(page, 2, 'Фрукты в миске', 5)
    await published(page)
    await page.goto(`/#/instructions/${id}/export`)
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Сохранить файл' }).click()])
    const file = JSON.parse(await readFile((await download.path())!, 'utf8')) as TransferJson

    const realPng = png(8, 6, 9)
    const pngHeaderOnly = Buffer.concat([realPng.subarray(0, 33), Buffer.alloc(realPng.length - 33, 0x5a)])
    const rejected: Array<[string, Buffer, string]> = [
      ['только сигнатура PNG', forge(file, Buffer.concat([realPng.subarray(0, 8), Buffer.alloc(120, 7)]), { mimeType: 'image/png', width: 8, height: 6 }), 'не удалось прочитать его размеры'],
      ['верный заголовок, мусор вместо данных', forge(file, pngHeaderOnly, { mimeType: 'image/png', width: 8, height: 6 }), 'браузер не смог его открыть'],
      ['ложные размеры', forge(file, realPng, { mimeType: 'image/png', width: 9, height: 6 }), 'размеры не совпадают с записанными'],
      ['слишком высокое', forge(file, png(4, 1700, 3), { mimeType: 'image/png', width: 4, height: 1600 }), 'Изображение в файле'],
    ]
    for (const [label, forged, message] of rejected) {
      await test.step(label, async () => {
        const { context, page: other } = await tryImport(browser, forged)
        await expect(other.getByRole('alert')).toContainText(message)
        await expect(other.getByRole('button', { name: 'Загрузить', exact: true })).toHaveCount(0)
        expect(await storeCount(other, 'media')).toBe(0)
        expect(await storeCount(other, 'instructions')).toBe(0)
        await context.close()
      })
    }

    const accepted: Array<[string, Buffer, { mimeType: string; width: number; height: number }]> = [
      ['PNG', realPng, { mimeType: 'image/png', width: 8, height: 6 }],
      ['JPEG', await drawImage(page, 'image/jpeg', 320, 200), { mimeType: 'image/jpeg', width: 320, height: 200 }],
      ['WebP', await drawImage(page, 'image/webp', 300, 180), { mimeType: 'image/webp', width: 300, height: 180 }],
    ]
    for (const [label, bytes, meta] of accepted) {
      await test.step(`настоящий ${label}`, async () => {
        const { context, page: other } = await tryImport(browser, forge(file, bytes, meta))
        await expect(other.getByRole('row', { name: /^Изображения/ })).toContainText('1')
        await other.getByRole('button', { name: 'Загрузить', exact: true }).click()
        await expect(other.getByRole('heading', { level: 1, name: 'Перенос с изображением' })).toBeVisible()
        const img = other.getByRole('img', { name: 'Фрукты в миске' }).first()
        await expect(img).toBeVisible()
        await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(meta.width)
        const [row] = await mediaRows(other)
        expect(row!.sha).toBe(sha256(bytes))
        await context.close()
      })
    }
    expect(consoleErrors).toEqual([])
  })
})

test.describe('V5-05: сбой публикации объяснён понятно', () => {
  test('браузер не дал записать версию: сообщение без технических терминов, черновик на месте, повтор публикует', async ({ page }) => {
    const id = await newDraft(page, 'Публикация со сбоем', ['Возьмите чашку.', 'Налейте воду.'])
    await page.evaluate(() => {
      const w = window as unknown as { __put?: IDBObjectStore['put']; __add?: IDBObjectStore['add'] }
      w.__put = IDBObjectStore.prototype.put
      w.__add = IDBObjectStore.prototype.add
      const fail = (name: string) => {
        if (name === 'versions') throw new DOMException('Simulated abort', 'AbortError')
      }
      IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
        fail(this.name)
        return w.__put!.apply(this, args)
      }
      IDBObjectStore.prototype.add = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['add']>) {
        fail(this.name)
        return w.__add!.apply(this, args)
      }
    })
    await publish(page)
    const message = page.getByText('Не удалось опубликовать версию: браузер не дал записать данные. Версия не опубликована. Черновик сохранён. Попробуйте опубликовать ещё раз.')
    await expect(message).toBeVisible()
    await expect(page.getByText(/AbortError|DOMException|Transaction|IndexedDB/)).toHaveCount(0)
    expect(await storeCount(page, 'versions')).toBe(0)
    expect(await storeCount(page, 'drafts')).toBe(1)
    // Диагностика сохранена для разработчика — в консоли, не на экране.
    expect(consoleErrors.some((e) => /AbortError|Simulated abort/.test(e))).toBe(true)
    consoleErrors.length = 0

    await page.evaluate(() => {
      const w = window as unknown as { __put?: IDBObjectStore['put']; __add?: IDBObjectStore['add'] }
      IDBObjectStore.prototype.put = w.__put!
      IDBObjectStore.prototype.add = w.__add!
    })
    await expect(stepFields(page).first()).toHaveValue('Возьмите чашку.')
    await publish(page)
    await expect(page).toHaveURL(new RegExp(`#/instructions/${id}`))
    await expect(page.getByRole('heading', { level: 1, name: 'Публикация со сбоем' })).toBeVisible()
    expect(await storeCount(page, 'versions')).toBe(1)
    expect(consoleErrors).toEqual([])
  })
})

test.describe('V5-06: на узком экране выбор результата доступен рядом с изображением', () => {
  test('320 × 700: кнопка ведёт к выбору результата и переводит на него фокус', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 })
    await newDraft(page, 'Узкий экран', ['Положите фрукты в миску.', 'Перемешайте.'])
    await addImage(page, 1, 'Фрукты в миске', 6)
    await published(page)
    await page.getByRole('button', { name: 'Начать испытание версии 1' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Действие 1 из 2' })).toBeVisible()

    const jump = page.getByRole('button', { name: 'Выбрать, как прошло действие' })
    await expect(jump).toBeVisible()
    const box = await jump.boundingBox()
    expect(box!.height).toBeGreaterThanOrEqual(44)
    expect(box!.y + box!.height).toBeLessThanOrEqual(700)
    // Кнопку не закрывает нижняя панель: в её центре — она сама.
    const covered = await jump.evaluate((el) => {
      const r = el.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return !el.contains(hit)
    })
    expect(covered, 'кнопку перехода к выбору закрывает другой элемент').toBe(false)
    await jump.click()
    const group = page.getByRole('group', { name: 'Как прошло действие?' })
    await expect(group).toBeFocused()
    await expect(group).toBeInViewport()
    await page.locator('label', { has: page.getByRole('radio', { name: 'Самостоятельно', exact: true }) }).click()
    await expect(jump).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
    expect(consoleErrors).toEqual([])
  })
})

test.describe('V5-04: изображение, которое браузер не может открыть, показано как повреждённое', () => {
  test('байты совпадают с записанным SHA-256, но не декодируются: вместо пустой рамки — понятная пометка', async ({ page }) => {
    const id = await newDraft(page, 'Нечитаемое изображение', ['Возьмите миску.', 'Положите фрукты.'])
    await addImage(page, 1, 'Миска на столе', 7)
    const [row] = await mediaRows(page)
    // В обход приложения: данные заменены мусором, а SHA-256 в записи и в черновике пересчитан под него.
    const garbage = Buffer.concat([png(4, 4).subarray(0, 33), Buffer.alloc(200, 0x33)])
    const hash = sha256(garbage)
    await page.evaluate(
      ([assetId, instructionId, bytes, contentHash]) =>
        new Promise<void>((resolve, reject) => {
          const open = indexedDB.open('yasno-na-dele')
          open.onerror = () => reject(open.error)
          open.onsuccess = () => {
            const tx = open.result.transaction(['media', 'drafts'], 'readwrite')
            const media = tx.objectStore('media')
            const drafts = tx.objectStore('drafts')
            media.get(assetId).onsuccess = (e) => {
              const rec = (e.target as IDBRequest).result
              media.put({ ...rec, contentHash, byteSize: bytes.length, data: new Uint8Array(bytes).buffer })
            }
            drafts.get(instructionId).onsuccess = (e) => {
              const draft = (e.target as IDBRequest).result
              draft.steps[0].image.contentHash = contentHash
              drafts.put(draft)
            }
            tx.oncomplete = () => {
              open.result.close()
              resolve()
            }
            tx.onerror = () => reject(tx.error)
          }
        }),
      [row!.id, id, [...garbage], hash] as const,
    )
    await page.reload()
    const broken = page.locator('[data-step-image="corrupt"]').first()
    await expect(broken).toBeVisible()
    await expect(broken).toHaveAccessibleName('Изображение к действию 1 повреждено')
    await expect(page.locator('[data-step-image="ok"]')).toHaveCount(0)
    expect(consoleErrors.filter((e) => !/Failed to load resource|blob:/.test(e))).toEqual([])
  })
})
