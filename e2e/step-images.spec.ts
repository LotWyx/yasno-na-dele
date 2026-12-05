import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { breakMediaWrites, checkConsole, publishButton, repairMediaWrites, runTrial, saved, stepFields } from './helpers'
import { makeImageFixtures, type ImageFixtures } from './images'

/** Изображения шагов: добавление в редакторе, проверка файла, описание, публикация, показ и неизменяемость. */
checkConsole()

let images: ImageFixtures
test.beforeAll(async ({ browser }, info) => {
  const dir = join(info.project.outputDir, `image-fixtures-${info.project.name}-${info.workerIndex}`)
  await mkdir(dir, { recursive: true })
  images = await makeImageFixtures(browser, dir)
})

type StoredAsset = { id: string; mimeType: string; width: number; height: number; byteSize: number; contentHash: string; text: string }
async function storedMedia(page: Page): Promise<StoredAsset[]> {
  return page.evaluate(
    () =>
      new Promise<StoredAsset[]>((resolve) => {
        const open = indexedDB.open('yasno-na-dele')
        open.onsuccess = () => {
          const req = open.result.transaction('media').objectStore('media').getAll()
          req.onsuccess = () => {
            open.result.close()
            resolve(
              (req.result as Array<StoredAsset & { data: ArrayBuffer }>).map(({ data, ...rest }) => ({
                ...rest,
                // Латиница из байтов — чтобы найти следы EXIF.
                text: String.fromCharCode(...new Uint8Array(data).slice(0, 4096)),
              })),
            )
          }
        }
      }),
  )
}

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

const fileInput = (page: Page, step: number) => page.getByLabel(`Файл изображения к действию ${step}`)
const altField = (page: Page) => page.getByRole('textbox', { name: /Описание изображения/ })

test('изображение добавляется, обрабатывается в браузере, требует описания и попадает в версию', async ({ page }) => {
  const id = await newDraft(page, 'Банановый десерт', ['Очистите банан.', 'Нарежьте банан кружочками.', 'Положите в миску.'])

  // Предупреждение о личных данных видно до выбора файла.
  await expect(page.getByText('Не добавляйте фотографии с личными данными участников или другой конфиденциальной информацией.').first()).toBeVisible()

  await fileInput(page, 2).setInputFiles(images.jpegWithExif)
  await expect(page.getByRole('button', { name: /^Увеличить изображение к действию 2/ })).toBeVisible()
  await expect(altField(page)).toBeFocused()
  await expect(saved(page)).toBeVisible()

  // Обработка: поворот из EXIF учтён (2400 × 1200 → портрет), длинная сторона ≤ 1600, метаданных нет.
  const [asset] = await storedMedia(page)
  expect(asset).toBeTruthy()
  expect(asset!.mimeType).toBe('image/jpeg')
  expect(asset!.height).toBe(1600)
  expect(asset!.width).toBe(800)
  expect(asset!.text).not.toContain('Exif')
  expect(asset!.text).not.toContain('SecretCam')
  expect(asset!.contentHash).toMatch(/^[0-9a-f]{64}$/)

  // Без описания публикация не начинается: фокус — на поле описания.
  await publishButton(page).click()
  await expect(altField(page)).toBeFocused()
  await expect(page.getByText(/У изображения в действии 2 нет описания/).first()).toBeVisible()

  await altField(page).fill('Банан нарезан кружочками толщиной около сантиметра')
  await expect(saved(page)).toBeVisible()
  await publishButton(page).click()
  await page.getByRole('dialog', { name: 'Опубликовать версию 1?' }).getByRole('button', { name: 'Опубликовать версию 1' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Банановый десерт' })).toBeVisible()

  // В документе версии: изображение с описанием, увеличение и возврат по Esc.
  const img = page.getByRole('img', { name: 'Банан нарезан кружочками толщиной около сантиметра' })
  await expect(img).toBeVisible()
  await page.getByRole('button', { name: /^Увеличить изображение к действию 2/ }).click()
  const zoom = page.getByRole('dialog', { name: 'Изображение к действию 2' })
  await expect(zoom).toBeVisible()
  await expect(zoom.getByRole('button', { name: 'Закрыть' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(zoom).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Увеличить изображение к действию 2/ })).toBeFocused()

  // Версия неизменяема: замена изображения в черновике не трогает версию 1.
  await page.goto(`/#/instructions/${id}/edit`)
  await fileInput(page, 2).setInputFiles(images.png)
  await expect(altField(page)).toHaveValue('')
  await expect(page.getByText('Изображение заменено')).toBeVisible()
  await altField(page).fill('Кружочки банана на доске')
  await expect(saved(page)).toBeVisible()
  await publishButton(page).click()
  await page.getByRole('dialog', { name: 'Опубликовать версию 2?' }).getByRole('button', { name: 'Опубликовать версию 2' }).click()
  await expect(page.getByRole('img', { name: 'Кружочки банана на доске' })).toBeVisible()
  await expect(page.getByText('Изображение заменено')).toBeVisible()
  await page.goto(`/#/instructions/${id}/v/1`)
  await expect(page.getByRole('img', { name: 'Банан нарезан кружочками толщиной около сантиметра' })).toBeVisible()
  expect(await storedMedia(page)).toHaveLength(2)
})

test('неподходящие файлы отклоняются с понятной причиной и ничего не сохраняют', async ({ page }) => {
  await newDraft(page, 'Проверка файлов', ['Первый шаг.', 'Второй шаг.'])
  const cases: Array<[string, RegExp]> = [
    [images.svg, /SVG не поддерживается/],
    [images.fakeJpg, /Это не изображение JPEG, PNG или WebP/],
    [images.brokenJpg, /Изображение повреждено или не открывается/],
  ]
  for (const [path, message] of cases) {
    await fileInput(page, 1).setInputFiles(path)
    await expect(page.getByRole('alert').filter({ hasText: message })).toBeVisible()
  }
  expect(await storedMedia(page)).toHaveLength(0)
  await expect(page.getByRole('button', { name: /^Увеличить изображение/ })).toHaveCount(0)

  // WebP принимается.
  await fileInput(page, 1).setInputFiles(images.webp)
  await expect(page.getByRole('button', { name: /^Увеличить изображение к действию 1/ })).toBeVisible()
  const [asset] = await storedMedia(page)
  expect(['image/jpeg', 'image/png']).toContain(asset!.mimeType)
  expect(asset!.width).toBe(900)
})

test('изображение можно убрать и вернуть; одинаковый файл хранится один раз', async ({ page }) => {
  const id = await newDraft(page, 'Убрать и вернуть', ['Первый шаг.', 'Второй шаг.'])
  await fileInput(page, 1).setInputFiles(images.png)
  await altField(page).fill('Схема')
  await fileInput(page, 2).setInputFiles(images.png)
  await expect(altField(page)).toHaveCount(2)
  expect(await storedMedia(page)).toHaveLength(1)

  await page.getByRole('button', { name: 'Убрать изображение из действия 1' }).click()
  await expect(page.getByRole('button', { name: /^Увеличить изображение к действию 1/ })).toHaveCount(0)
  await page.getByRole('button', { name: 'Вернуть' }).click()
  await expect(page.getByRole('button', { name: /^Увеличить изображение к действию 1/ })).toBeVisible()
  await expect(altField(page).first()).toHaveValue('Схема')
  await expect(saved(page)).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: /^Увеличить изображение к действию 1/ })).toBeVisible()
  expect(page.url()).toContain(id)
})

async function publishWithImage(page: Page, title: string) {
  const id = await newDraft(page, title, ['Очистите банан.', 'Нарежьте банан кружочками.', 'Положите в миску.'])
  await fileInput(page, 2).setInputFiles(images.png)
  await altField(page).fill('Кружочки банана на разделочной доске')
  await expect(saved(page)).toBeVisible()
  await publishButton(page).click()
  await page.getByRole('dialog', { name: 'Опубликовать версию 1?' }).getByRole('button', { name: 'Опубликовать версию 1' }).click()
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
  return id
}

test('испытание показывает изображение шага; причины про изображение — только у шагов с изображением', async ({ page }) => {
  const id = await publishWithImage(page, 'Десерт для испытания')
  await page.getByRole('button', { name: 'Начать испытание версии 1' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Действие 1 из 3' })).toBeVisible()
  await page.locator('label', { has: page.getByRole('radio', { name: 'С подсказкой', exact: true }) }).click()
  await expect(page.getByRole('checkbox', { name: 'Неясен порядок' })).toBeAttached()
  await expect(page.getByRole('checkbox', { name: 'По изображению непонятно, что делать' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Дальше' }).click()

  await expect(page.getByRole('heading', { level: 1, name: 'Действие 2 из 3' })).toBeVisible()
  await expect(page.getByRole('img', { name: 'Кружочки банана на разделочной доске' })).toBeVisible()
  await page.locator('label', { has: page.getByRole('radio', { name: 'С помощью', exact: true }) }).click()
  await page.locator('label', { has: page.getByRole('checkbox', { name: 'Текст и изображение расходятся' }) }).click()
  await expect(saved(page)).toBeVisible()
  await page.getByRole('button', { name: 'Дальше' }).click()
  await page.locator('label', { has: page.getByRole('radio', { name: 'Самостоятельно', exact: true }) }).click()
  await page.getByRole('button', { name: 'К проверке' }).click()
  await page.getByRole('button', { name: 'Завершить испытание' }).click()
  const dialog = page.getByRole('dialog')
  if (await dialog.isVisible().catch(() => false)) await dialog.getByRole('button', { name: 'Завершить испытание' }).click()
  await expect(page.getByRole('heading', { level: 1, name: /Итоги испытания/ })).toBeVisible()

  // Карточка замечаний: миниатюра изображения и причина.
  await page.goto(`/#/instructions/${id}/issues`)
  const card = page.locator('article', { has: page.getByRole('heading', { name: 'Нарежьте банан кружочками.' }) })
  await expect(card.getByRole('img', { name: 'Кружочки банана на разделочной доске' })).toBeVisible()
  await expect(card.getByText('Текст и изображение расходятся').first()).toBeVisible()
})

test('сравнение версий показывает замену изображения и изменение описания: было и стало', async ({ page }) => {
  const id = await publishWithImage(page, 'Десерт для сравнения')
  await page.goto(`/#/instructions/${id}/edit`)
  await expect(altField(page)).toHaveValue('Кружочки банана на разделочной доске')
  await fileInput(page, 2).setInputFiles(images.pngOther)
  // Новое изображение — новое описание: поле очищается, когда замена обработана.
  await expect(altField(page)).toHaveValue('')
  await altField(page).fill('Кружочки банана толщиной около сантиметра')
  await fileInput(page, 3).setInputFiles(images.webp)
  await expect(altField(page)).toHaveCount(2)
  await altField(page).nth(1).fill('Миска с кружочками банана')
  await expect(saved(page)).toBeVisible()
  await publishButton(page).click()
  const confirm = page.getByRole('dialog', { name: 'Опубликовать версию 2?' })
  await expect(confirm).toContainText('изменены изображения в 2 действиях')
  await confirm.getByRole('button', { name: 'Опубликовать версию 2' }).click()
  await expect(page.getByRole('region', { name: 'Версия 2' })).toBeVisible()

  await page.goto(`/#/instructions/${id}/compare/1/2`)
  const replaced = page.locator('[data-image-compare="replaced"]')
  await expect(replaced).toContainText('Изображение в версии 1')
  await expect(replaced).toContainText('Кружочки банана на разделочной доске')
  await expect(replaced).toContainText('Кружочки банана толщиной около сантиметра')
  const added = page.locator('[data-image-compare="added"]')
  await expect(added).toContainText('Без изображения')
  await expect(added.getByRole('img', { name: 'Миска с кружочками банана' })).toBeVisible()
  await expect(page.getByText('Изображение заменено').first()).toBeVisible()
  await expect(page.getByText('Добавлено изображение').first()).toBeVisible()
})

test('версия без своих изображений не готова: испытание не начинается, место изображения отмечено', async ({ page }) => {
  const id = await publishWithImage(page, 'Без изображений')
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('yasno-na-dele')
        open.onsuccess = () => {
          const tx = open.result.transaction('media', 'readwrite')
          tx.objectStore('media').clear()
          tx.oncomplete = () => {
            open.result.close()
            resolve()
          }
        }
      }),
  )
  await page.reload()
  await expect(page.getByRole('alert').filter({ hasText: 'В этом браузере нет изображений этой версии.' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Начать испытание версии 1' })).toHaveCount(0)
  await expect(page.getByText('Изображения к действию 2 нет в этом браузере.')).toBeVisible()
  expect(page.url()).toContain(id)
})

test('перенос файлом и резервная копия: изображение приходит на другое устройство и сверяется', async ({ browser, page }) => {
  const id = await publishWithImage(page, 'Десерт для переноса')
  await page.goto(`/#/instructions/${id}/export`)
  const [transfer] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Сохранить файл' }).click()])
  const transferText = await (await import('node:fs/promises')).readFile(await transfer.path(), 'utf8')
  const parsed = JSON.parse(transferText) as { formatVersion: number; media: Array<{ id: string; data: string }> }
  expect(parsed.formatVersion).toBe(2)
  expect(parsed.media).toHaveLength(1)

  await page.goto('/#/data')
  const [backup] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Создать резервную копию' }).click(),
  ])

  // Другое устройство — новый профиль браузера.
  const other = await browser.newContext()
  const mentor = await other.newPage()
  await mentor.goto('/#/import')
  await mentor.getByLabel('Файл JSON').setInputFiles(await transfer.path())
  const preview = mentor.locator('section', { has: mentor.getByRole('heading', { name: 'Десерт для переноса' }) })
  await expect(preview.getByRole('row', { name: /^Изображения/ })).toContainText('1')
  await mentor.getByRole('button', { name: 'Загрузить' }).click()
  await expect(mentor.getByRole('heading', { level: 1, name: 'Десерт для переноса' })).toBeVisible()
  await expect(mentor.getByRole('img', { name: 'Кружочки банана на разделочной доске' })).toBeVisible()
  await expect(mentor.getByRole('button', { name: 'Начать испытание версии 1' })).toBeVisible()

  // Подменённое изображение в файле не загружается.
  const tampered = { ...parsed, media: [{ ...parsed.media[0]!, data: parsed.media[0]!.data.replace(/^(.{20})./, (_, head: string) => `${head}${parsed.media[0]!.data[20] === 'A' ? 'B' : 'A'}`) }] }
  await mentor.goto('/#/import')
  await mentor.getByLabel('Файл JSON').setInputFiles({ name: 'tampered.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(tampered)) })
  await expect(mentor.getByRole('alert')).toContainText('изменено или повреждено после сохранения')
  await other.close()

  // Резервная копия в чистый браузер.
  const fresh = await browser.newContext()
  const restored = await fresh.newPage()
  await restored.goto('/#/data')
  await restored.getByLabel('Файл резервной копии').setInputFiles(await backup.path())
  await expect(restored.locator('[data-restore-preview]').getByRole('row', { name: /^Изображения/ })).toContainText('1')
  await restored.getByRole('button', { name: 'Восстановить' }).click()
  await expect(restored.getByRole('status').filter({ hasText: 'Восстановлено' })).toBeVisible()
  await restored.goto(`/#/instructions/${id}`)
  await expect(restored.getByRole('img', { name: 'Кружочки банана на разделочной доске' })).toBeVisible()
  await fresh.close()
})

test('печать: изображения на листе по умолчанию, их можно выключить', async ({ page }) => {
  const id = await publishWithImage(page, 'Десерт для печати')
  await page.goto(`/#/instructions/${id}/v/1/print`)
  const option = page.getByRole('checkbox', { name: 'Печатать с изображениями' })
  await expect(option).toBeChecked()
  const sheet = page.locator('.print-sheet')
  await expect(sheet.getByRole('img', { name: 'Кружочки банана на разделочной доске' })).toBeVisible()
  await page.emulateMedia({ media: 'print' })
  await expect(sheet.locator('[data-print-image]')).toBeVisible()
  const box = await sheet.locator('[data-print-image]').boundingBox()
  // Не выше 8 см (≈ 302 CSS px): шаг с изображением не разрывается между страницами.
  expect(box!.height).toBeLessThanOrEqual(303)
  await page.emulateMedia({ media: 'screen' })
  await page.locator('label', { has: option }).click()
  await expect(sheet.locator('[data-print-image]')).toHaveCount(0)
  await expect(sheet).toContainText('Нарежьте банан кружочками.')
})

test('отказ записи изображения: понятная ошибка, шаг без изображения, ложного «Сохранено» нет', async ({ page }) => {
  const id = await newDraft(page, 'Отказ записи', ['Очистите банан.', 'Нарежьте банан кружочками.'])
  await breakMediaWrites(page)
  await fileInput(page, 2).setInputFiles(images.png)
  await expect(page.getByRole('alert').filter({ hasText: 'Не удалось сохранить изображение в браузере' })).toBeVisible()
  await expect(altField(page)).toHaveCount(0)
  expect(await storedMedia(page)).toHaveLength(0)
  // В черновике изображения нет: перезагрузка не показывает «битую» ссылку.
  await page.reload()
  await expect(page.getByRole('button', { name: 'Добавить изображение к действию 2' })).toBeVisible()
  await expect(page.locator('[data-step-image="missing"]')).toHaveCount(0)
  // После восстановления хранилища добавление проходит.
  await repairMediaWrites(page)
  await fileInput(page, 2).setInputFiles(images.png)
  await expect(altField(page)).toBeVisible()
  expect(await storedMedia(page)).toHaveLength(1)
  expect(page.url()).toContain(id)
})

test('A → B → A: инструкция с изображением, испытание на B, результаты обратно на A без дублей', async ({ browser, page }) => {
  const fs = await import('node:fs/promises')
  const id = await publishWithImage(page, 'Десерт туда и обратно')
  await page.goto(`/#/instructions/${id}/export`)
  const [forMentor] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Сохранить файл' }).click()])

  const other = await browser.newContext()
  const b = await other.newPage()
  await b.goto('/#/import')
  await b.getByLabel('Файл JSON').setInputFiles(await forMentor.path())
  await b.getByRole('button', { name: 'Загрузить' }).click()
  await expect(b.getByRole('img', { name: 'Кружочки банана на разделочной доске' })).toBeVisible()
  await runTrial(b, 1, ['Самостоятельно', 'С помощью', 'Самостоятельно'], {
    1: { reasons: ['Текст и изображение расходятся'], note: 'Не понял, насколько тонко резать.' },
  })
  await b.goto(`/#/instructions/${id}/export`)
  await b.locator('label', { has: b.getByRole('radio', { name: /Результаты для редактора/ }) }).click()
  const [results] = await Promise.all([b.waitForEvent('download'), b.getByRole('button', { name: 'Сохранить файл' }).click()])
  // Файл B копируется до закрытия контекста B: загрузки контекста удаляются вместе с ним.
  const resultsPath = join(test.info().outputDir, 'results-from-b.json')
  await results.saveAs(resultsPath)
  const resultsText = await fs.readFile(resultsPath, 'utf8')
  const resultsFile = JSON.parse(resultsText) as { media: unknown[]; sessions: Array<{ id: string }> }
  expect(resultsFile.media).toHaveLength(1)
  await other.close()

  for (const round of [1, 2]) {
    await page.goto('/#/import')
    await page.getByLabel('Файл JSON').setInputFiles(resultsPath)
    if (round === 1) {
      await page.getByRole('button', { name: 'Загрузить' }).click()
      await expect(page.getByRole('heading', { level: 1, name: 'Десерт туда и обратно' })).toBeVisible()
    } else {
      await expect(page.getByRole('status').filter({ hasText: 'Всё из этого файла уже есть на устройстве' })).toBeVisible()
    }
  }
  expect(await storedMedia(page)).toHaveLength(1)
  await page.goto(`/#/instructions/${id}/issues`)
  const card = page.locator('article', { has: page.getByRole('heading', { name: 'Нарежьте банан кружочками.' }) })
  await expect(card.getByRole('img', { name: 'Кружочки банана на разделочной доске' })).toBeVisible()
  await expect(card.getByText('Текст и изображение расходятся').first()).toBeVisible()
  await expect(card).toContainText('Не понял, насколько тонко резать.')
  const sessions = await page.evaluate(
    () =>
      new Promise<string[]>((resolve) => {
        const open = indexedDB.open('yasno-na-dele')
        open.onsuccess = () => {
          const req = open.result.transaction('sessions').objectStore('sessions').getAllKeys()
          req.onsuccess = () => {
            open.result.close()
            resolve(req.result as string[])
          }
        }
      }),
  )
  expect(sessions).toEqual(resultsFile.sessions.map((s) => s.id))
})

for (const [width, height] of [[320, 700], [375, 812], [390, 844], [768, 1024], [1440, 900]] as const) {
  test(`изображения на ширине ${width}: увеличение, испытание, редактор и сравнение работают без горизонтальной прокрутки`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    const noOverflow = async () =>
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    await page.goto('/')
    await page.getByRole('button', { name: 'Посмотреть пример' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Фруктовый десерт' })).toBeVisible()
    const id = /#\/instructions\/([0-9a-f-]+)/.exec(page.url())![1]!

    // Опубликованная версия: изображение помещается в ширину, увеличение открывается и закрывается.
    await page.goto(`/#/instructions/${id}/v/2`)
    const zoom = page.getByRole('button', { name: /Увеличить изображение к действию 3/ })
    await zoom.scrollIntoViewIfNeeded()
    const box = (await zoom.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(width)
    await noOverflow()
    await zoom.click()
    const dialog = page.getByRole('dialog', { name: 'Изображение к действию 3' })
    await expect(dialog).toBeVisible()
    const zoomed = (await dialog.getByRole('img').boundingBox())!
    expect(zoomed.width).toBeLessThanOrEqual(width)
    await dialog.getByRole('button', { name: 'Закрыть' }).click()
    await expect(zoom).toBeFocused()

    // Испытание: изображение и варианты результата; причина про изображение отмечается.
    await page.getByRole('button', { name: 'Начать испытание версии 2' }).click()
    for (let i = 0; i < 2; i += 1) await page.getByRole('button', { name: 'Дальше' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Действие 3 из 5' })).toBeVisible()
    await expect(page.getByRole('img', { name: /кружочки банана/ })).toBeVisible()
    await page.locator('label', { has: page.getByRole('radio', { name: 'С подсказкой', exact: true }) }).click()
    const reason = page.locator('label', { has: page.getByRole('checkbox', { name: 'По изображению непонятно, что делать' }) })
    await reason.scrollIntoViewIfNeeded()
    expect((await reason.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await reason.click()
    await expect(page.getByRole('checkbox', { name: 'По изображению непонятно, что делать' })).toBeChecked()
    await expect(saved(page)).toBeVisible()
    await noOverflow()

    // Редактор с изображением и сравнение версий.
    await page.goto(`/#/instructions/${id}/edit`)
    await expect(page.getByRole('textbox', { name: /Описание изображения/ })).toBeVisible()
    await noOverflow()
    await page.goto(`/#/instructions/${id}/compare/1/2`)
    await expect(page.locator('[data-image-compare="added"]')).toBeVisible()
    await noOverflow()
  })
}

test('испытание с фото переживает перезагрузку: отметка, причина про изображение и заметка на месте, затем замечания', async ({ page }) => {
  const id = await publishWithImage(page, 'Десерт: перезагрузка')
  await page.getByRole('button', { name: 'Начать испытание версии 1' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Действие 1 из 3' })).toBeVisible()
  await page.locator('label', { has: page.getByRole('radio', { name: 'Самостоятельно', exact: true }) }).click()
  await page.getByRole('button', { name: 'Дальше' }).click()

  await expect(page.getByRole('heading', { level: 1, name: 'Действие 2 из 3' })).toBeVisible()
  await expect(page.getByRole('img', { name: 'Кружочки банана на разделочной доске' })).toBeVisible()
  await page.locator('label', { has: page.getByRole('radio', { name: 'С подсказкой', exact: true }) }).click()
  await page.locator('label', { has: page.getByRole('checkbox', { name: 'По изображению непонятно, что делать' }) }).click()
  await page.getByRole('button', { name: 'Добавить заметку' }).click()
  await page.getByRole('textbox', { name: /Заметка/ }).fill('Не понял, какой толщины кружочки на рисунке.')
  await expect(saved(page)).toBeVisible()

  // Перезагрузка посреди испытания: ничего не теряется, изображение снова на месте.
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Действие 2 из 3' })).toBeVisible()
  await expect(page.getByRole('img', { name: 'Кружочки банана на разделочной доске' })).toBeVisible()
  await expect(page.getByRole('radio', { name: 'С подсказкой', exact: true })).toBeChecked()
  await expect(page.getByRole('checkbox', { name: 'По изображению непонятно, что делать' })).toBeChecked()
  await expect(page.getByRole('textbox', { name: /Заметка/ })).toHaveValue('Не понял, какой толщины кружочки на рисунке.')

  await page.getByRole('button', { name: 'Дальше' }).click()
  await page.locator('label', { has: page.getByRole('radio', { name: 'Самостоятельно', exact: true }) }).click()
  await page.getByRole('button', { name: 'К проверке' }).click()
  await page.getByRole('button', { name: 'Завершить испытание' }).click()
  const dialog = page.getByRole('dialog')
  if (await dialog.isVisible().catch(() => false)) await dialog.getByRole('button', { name: 'Завершить испытание' }).click()
  await expect(page.getByRole('heading', { level: 1, name: /Итоги испытания/ })).toBeVisible()

  await page.goto(`/#/instructions/${id}/issues`)
  const card = page.locator('article', { has: page.getByRole('heading', { name: 'Нарежьте банан кружочками.' }) })
  await expect(card.getByRole('img', { name: 'Кружочки банана на разделочной доске' })).toBeVisible()
  await expect(card.getByText('По изображению непонятно, что делать').first()).toBeVisible()
  // Список наблюдений свёрнут в <details>: раскрываем явно, не переключая.
  await card.locator('details', { hasText: /Наблюдения \(1\)/ }).evaluate((d) => ((d as HTMLDetailsElement).open = true))
  await expect(card.getByText('Не понял, какой толщины кружочки на рисунке.')).toBeVisible()
})
