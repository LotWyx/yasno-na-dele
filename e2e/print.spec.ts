import { expect, test, type Page } from '@playwright/test'
import { checkConsole, createPublished, loadDemo, runTrial } from './helpers'
import { pausedNotice, startTour } from './tourHelpers'

/**
 * Печать инструкции и отчёта. Проверяется настоящий PDF Chromium (A4) и печатные стили:
 * без навигации и кнопок, шаги не разрываются, данные не меняются.
 */

checkConsole()
test.skip(({ isMobile }) => isMobile, 'PDF Chromium — на настольном профиле')

/** A4 в пунктах PDF (210 × 297 мм); Chromium округляет размер до целых пикселей. */
const A4 = { width: 595.28, height: 841.89 }
const expectA4 = (p: { width: number; height: number }) => {
  expect(Math.abs(p.width - A4.width)).toBeLessThan(2)
  expect(Math.abs(p.height - A4.height)).toBeLessThan(2)
}

/** Страницы PDF и размеры их MediaBox (в пунктах). */
function pdfPages(pdf: Buffer): Array<{ width: number; height: number }> {
  const text = pdf.toString('latin1')
  const pages = text.match(/\/Type\s*\/Page(?!s)[\s\S]*?\/MediaBox\s*\[([^\]]+)\]/g) ?? []
  return pages.map((page) => {
    const box = /\/MediaBox\s*\[([^\]]+)\]/.exec(page)![1]!.trim().split(/\s+/).map(Number)
    return { width: box[2]! - box[0]!, height: box[3]! - box[1]! }
  })
}

async function dumpStores(page: Page) {
  return page.evaluate(
    () =>
      new Promise<Record<string, unknown[]>>((resolve) => {
        const open = indexedDB.open('yasno-na-dele')
        open.onsuccess = () => {
          const db = open.result
          const names = [...db.objectStoreNames]
          const tx = db.transaction(names)
          const out: Record<string, unknown[]> = {}
          for (const name of names) {
            const request = tx.objectStore(name).getAll()
            request.onsuccess = () => (out[name] = request.result)
          }
          tx.oncomplete = () => {
            db.close()
            resolve(out)
          }
        }
      }),
  )
}

async function stubPrint(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __printed: number }
    w.__printed = 0
    window.print = () => {
      w.__printed += 1
    }
  })
}

test('инструкция для выполнения: настройки, A4 без служебных элементов, данные не меняются', async ({ page }) => {
  const id = await createPublished(page, 'Чай с лимоном', [
    'Налейте 200 мл воды в чайник.',
    'Включите чайник.',
    'Положите пакетик чая в чашку.',
  ])
  const before = await dumpStores(page)

  await page.getByRole('link', { name: 'Распечатать' }).click()
  await expect(page).toHaveURL(new RegExp(`#/instructions/${id}/v/1/print$`))
  await expect(page.getByRole('heading', { level: 1, name: 'Распечатать инструкцию' })).toBeVisible()
  const sheet = page.getByRole('article', { name: 'Лист для печати: Чай с лимоном, версия 1' })
  await expect(sheet.getByRole('heading', { name: 'Чай с лимоном' })).toBeVisible()
  await expect(sheet).toContainText('Версия 1, опубликована')
  await expect(sheet.locator('[data-print-step]')).toHaveText([
    '1.Налейте 200 мл воды в чайник.',
    '2.Включите чайник.',
    '3.Положите пакетик чая в чашку.',
  ])

  // Настройки: крупный текст по умолчанию, обычный — по выбору; место для заметок — по выбору.
  await expect(sheet).toHaveAttribute('data-size', 'large')
  await page.getByRole('radio', { name: 'Обычный' }).check()
  await expect(sheet).toHaveAttribute('data-size', 'normal')
  await expect(sheet.locator('.print-line')).toHaveCount(0)
  await page.getByRole('checkbox', { name: /Место для отметок и заметок/ }).check()
  await expect(sheet.locator('.print-line')).toHaveCount(6)

  // «Распечатать» вызывает стандартную печать браузера.
  await stubPrint(page)
  await page.getByRole('button', { name: 'Распечатать' }).click()
  expect(await page.evaluate(() => (window as unknown as { __printed: number }).__printed)).toBe(1)

  // В печати: только лист, без навигации, кнопок и подвала.
  await page.emulateMedia({ media: 'print' })
  await expect(page.getByRole('banner')).toBeHidden()
  await expect(page.getByRole('contentinfo')).toBeHidden()
  await expect(page.getByRole('navigation')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Распечатать' })).toBeHidden()
  await expect(page.locator('[data-print-controls]')).toBeHidden()
  await expect(sheet).toBeVisible()
  const style = await sheet.locator('[data-print-step]').first().evaluate((el) => getComputedStyle(el).breakInside)
  expect(style).toBe('avoid')
  // Лист занимает всю ширину страницы, а не узкую колонку экрана.
  const sheetBox = await sheet.boundingBox()
  expect(sheetBox!.width).toBeGreaterThan(600)
  // Минимум чернил: фон листа белый, текст чёрный.
  const colors = await sheet.evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color])
  expect(colors).toEqual(['rgb(255, 255, 255)', 'rgb(0, 0, 0)'])

  const pages = pdfPages(await page.pdf({ preferCSSPageSize: true }))
  expect(pages).toHaveLength(1)
  expectA4(pages[0]!)

  await page.emulateMedia({ media: 'screen' })
  expect(await dumpStores(page)).toEqual(before)
})

test('30 длинных шагов крупным текстом: несколько страниц A4 без пустых и без разорванных шагов', async ({ page }) => {
  const long =
    'Возьмите чистую сухую миску среднего размера, поставьте её на середину стола и проверьте, что рядом лежат ложка, нож и разделочная доска'
  const steps = Array.from({ length: 30 }, (_, i) => `${long} — шаг ${i + 1}.`)
  const id = await createPublished(page, 'Длинная инструкция', steps)
  await page.goto(`/#/instructions/${id}/v/1/print`)
  await page.getByRole('checkbox', { name: /Место для отметок и заметок/ }).check()
  await page.emulateMedia({ media: 'print' })

  const sheet = page.locator('.print-sheet')
  await expect(sheet.locator('[data-print-step]')).toHaveCount(30)
  const pages = pdfPages(await page.pdf({ preferCSSPageSize: true }))
  expect(pages.length).toBeGreaterThan(1)
  for (const p of pages) expectA4(p)
  // Пустых страниц нет: страниц не больше, чем нужно для высоты листа (с запасом на переносы целых шагов).
  // Высота меряется при ширине печатной области A4 (210 − 2 × 15 мм).
  await page.setViewportSize({ width: Math.round((180 / 25.4) * 96), height: 1000 })
  const height = await sheet.evaluate((el) => el.getBoundingClientRect().height)
  const printable = ((297 - 16 - 18) / 25.4) * 96
  const largestStep = await sheet
    .locator('[data-print-step]')
    .evaluateAll((els) => Math.max(...els.map((el) => el.getBoundingClientRect().height)))
  const maxPages = Math.ceil(height / (printable - largestStep))
  expect(pages.length).toBeLessThanOrEqual(maxPages)
  expect(pages.length).toBeGreaterThanOrEqual(Math.ceil(height / printable))
})

test('отчёт специалиста: разделы, без процентов; заметки — только по явному выбору', async ({ page }) => {
  const id = await createPublished(page, 'Бутерброд', [
    'Возьмите кусок хлеба.',
    'Намажьте немного масла.',
    'Положите сыр сверху.',
  ])
  await runTrial(page, 1, ['Самостоятельно', 'С подсказкой', 'Самостоятельно'], {
    1: { reasons: ['Неясное количество'], note: 'Спросил, сколько масла класть' },
  })
  await page.goto(`/#/instructions/${id}/issues`)
  const before = await dumpStores(page)
  await page.getByRole('link', { name: 'Отчёт для печати' }).click()
  await expect(page).toHaveURL(new RegExp(`#/instructions/${id}/report$`))

  const report = page.locator('[data-report]')
  await expect(report.getByRole('heading', { name: 'Отчёт по инструкции «Бутерброд»' })).toBeVisible()
  await expect(report).toContainText('Сформирован')
  await expect(report.locator('[data-report-trials="1"]')).toHaveText('1')
  const card = report.locator('[data-report-card="1:2"]')
  await expect(card).toContainText('Действие 2: «Намажьте немного масла.»')
  await expect(card).toContainText('Затруднение в 1 из 1 испытания, где действие отмечено (с подсказкой — 1).')
  await expect(card).toContainText('Причины: неясное количество — 1.')
  await expect(card).toContainText('Задача редактору: не поставлена.')
  await expect(report.getByRole('heading', { name: 'Ограничения' })).toBeVisible()
  await expect(report).toContainText('Заметки наставников в отчёт не включены.')
  await expect(report).not.toContainText('%')

  // Заметки по умолчанию не входят — ни на экране, ни в печати.
  await expect(report).not.toContainText('Спросил, сколько масла класть')
  await page.getByRole('checkbox', { name: /Включить заметки наставников/ }).check()
  await expect(page.getByText('Прочитайте заметки перед передачей')).toBeVisible()
  await expect(report.locator('[data-report-notes]')).toContainText('Спросил, сколько масла класть')
  await expect(report).toContainText('Заметки наставников включены по выбору редактора')

  await page.emulateMedia({ media: 'print' })
  await expect(page.getByText('Прочитайте заметки перед передачей')).toBeHidden()
  await expect(page.getByRole('banner')).toBeHidden()
  const pages = pdfPages(await page.pdf({ preferCSSPageSize: true }))
  expect(pages.length).toBeGreaterThanOrEqual(1)
  expectA4(pages[0]!)

  await page.emulateMedia({ media: 'screen' })
  expect(await dumpStores(page)).toEqual(before)
})

test('отчёт по двум версиям примера: изменённые формулировки и повторная проверка', async ({ page }) => {
  const id = await loadDemo(page)
  await page.goto(`/#/instructions/${id}/compare`)
  await page.getByRole('link', { name: 'Отчёт для печати' }).click()
  await expect(page).toHaveURL(new RegExp(`#/instructions/${id}/report/1/2$`))
  const report = page.locator('[data-report]')
  await expect(report).toContainText('Версии 1 и 2.')
  await expect(report).toContainText('Демонстрационный пример: испытания вымышленные.')
  await expect(report.getByRole('heading', { name: 'Изменения в версии 2' })).toBeVisible()
  await expect(report.locator('[data-report-change="reworded"]').first()).toContainText(
    'Было: «Разделите банан на небольшие кусочки.»',
  )
  const retest = report.locator('[data-report-retest="3"]')
  await expect(retest).toContainText('Версия 1: затруднение в 3 из 3. Версия 2: затруднение в 0 из 3.')
  await expect(retest).toContainText('В этих испытаниях версии 2 затруднений с этим действием меньше.')
  // Выбор пары версий — на экране, не на бумаге.
  await page.emulateMedia({ media: 'print' })
  await expect(page.getByRole('combobox', { name: 'Было' })).toBeHidden()
})

test('знакомство на паузе не попадает в печать', async ({ page }) => {
  await startTour(page)
  const id = /#\/instructions\/([0-9a-f-]+)/.exec(page.url())![1]!
  await page.goto(`/#/instructions/${id}/v/2/print`)
  await expect(pausedNotice(page)).toBeVisible()
  await page.emulateMedia({ media: 'print' })
  await expect(pausedNotice(page)).toBeHidden()
  await expect(page.locator('[data-spotlight]')).toHaveCount(0)
  await expect(page.locator('.print-sheet')).toBeVisible()
})
