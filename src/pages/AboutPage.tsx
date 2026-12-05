import type { ReactNode } from 'react'
import { paths } from '../app/router'
import { Page, PageHeader } from '../components/layout/Page'
import { Button } from '../components/ui/Button'
import { IconRoute } from '../components/ui/icons'
import { useTour } from '../features/onboarding/tourStore'
import { useStartTour } from '../features/onboarding/useStartTour'

/**
 * «Как это работает» — ответы на вопросы, которые задаёт новый человек, коротко и без обещаний.
 * Слева на широком экране — оглавление по вопросам.
 */
const SECTIONS: Array<{ id: string; question: string; body: ReactNode }> = [
  {
    id: 'why',
    question: 'Зачем это нужно?',
    body: (
      <>
        <p>
          Инструкция может казаться понятной тому, кто её написал, и вызывать вопросы у того, кто по ней действует.
          «Ясно на деле» помогает найти такие места на практике: в каком действии понадобилась подсказка и почему.
        </p>
        <p>
          <strong className="font-semibold text-ink">Проверяется инструкция, а не человек.</strong> Приложение не ставит участникам оценок,
          не считает баллов и не делает выводов о способностях.
        </p>
      </>
    ),
  },
  {
    id: 'who',
    question: 'Для кого?',
    body: (
      <>
        <p>
          Для тех, кто пишет инструкции для других: рецепты, бытовые задачи, покупки, работа с техникой. Ролей
          две, и это может быть один человек.
        </p>
        <ul className="grid list-disc gap-1.5 pl-5">
          <li>
            <strong className="font-semibold text-ink">Редактор</strong> пишет действия, публикует версии и уточняет
            формулировки по замечаниям.
          </li>
          <li>
            <strong className="font-semibold text-ink">Наставник</strong> во время выполнения отмечает на телефоне, как
            прошло каждое действие. Участнику испытания приложение не нужно.
          </li>
        </ul>
      </>
    ),
  },
  {
    id: 'how',
    question: 'Как проходит проверка?',
    body: (
      <ol className="grid list-decimal gap-1.5 pl-5 marker:font-semibold marker:text-brand-strong">
        <li>Редактор записывает действия и публикует версию. Опубликованный текст больше не меняется.</li>
        <li>
          Наставник проводит испытание: после каждого действия выбирает «Самостоятельно», «С подсказкой», «С помощью», «Не
          получилось» или «Не проверялось». Причины и заметка необязательны.
        </li>
        <li>Из завершённых испытаний собираются замечания: в каких действиях были затруднения и почему.</li>
        <li>Редактор записывает задачу, уточняет действие и публикует следующую версию.</li>
        <li>Новую версию снова испытывают, а сравнение показывает, как прошли те же действия.</li>
      </ol>
    ),
  },
  {
    id: 'results',
    question: 'Что означают результаты?',
    body: (
      <>
        <p>
          Затруднение — это «С подсказкой», «С помощью» или «Не получилось». «Не проверялось» затруднением не считается:
          это действие просто не выполняли.
        </p>
        <p>
          Числа всегда абсолютные: «затруднение в 2 из 3 испытаний». Несколько испытаний — это наблюдения, а не
          доказательство: результат зависит от участников, условий и того, знакома ли им задача. Поэтому сравнение
          показывает направление только при достаточном числе проверок и никогда не называет версию «эффективной».
        </p>
      </>
    ),
  },
  {
    id: 'fix',
    question: 'Как исправляют инструкцию?',
    body: (
      <p>
        В замечаниях у каждого действия с затруднениями есть кнопка «Внести правку». Она открывает черновик следующей
        версии на этом действии. Черновик сохраняется сам. Когда правки готовы, черновик публикуется новой версией.
        Прежние версии и испытания по ним остаются как были.
      </p>
    ),
  },
  {
    id: 'data',
    question: 'Где хранятся данные?',
    body: (
      <>
        <ul className="grid list-disc gap-1.5 pl-5">
          <li>Только в этом браузере на этом устройстве. Нет регистрации, сервера и внешних сервисов.</li>
          <li>
            Очистка данных сайта или приватный режим могут удалить записи. Сохраняйте важное в файл: все ваши инструкции
            сразу сохраняет резервная копия. Хранение в браузере не защищает данные от других людей с доступом к
            устройству.
          </li>
          <li>Не записывайте в заметки имена, диагнозы и другие личные сведения участников.</li>
          <li>Демонстрационный пример вымышлен и хранится отдельно от ваших инструкций.</li>
        </ul>
        <a
          href={paths.data()}
          className="inline-flex min-h-11 items-center font-semibold text-brand-strong underline underline-offset-2"
        >
          Данные и резервные копии
        </a>
      </>
    ),
  },
  {
    id: 'transfer',
    question: 'Как передать инструкцию и результаты?',
    body: (
      <>
        <ol className="grid list-decimal gap-1.5 pl-5 marker:font-semibold marker:text-brand-strong">
          <li>Редактор открывает инструкцию → «Сохранить в файл» → «Инструкция для наставника».</li>
          <li>Передаёт файл наставнику любым способом: почтой, в мессенджере, на флешке.</li>
          <li>Наставник открывает это приложение у себя → «Загрузить файл».</li>
          <li>После испытания наставник сохраняет «Результаты для редактора» и отправляет файл обратно.</li>
          <li>Редактор загружает результаты — отметки появляются в замечаниях.</li>
        </ol>
        <p>
          Автоматической синхронизации нет. Файл до 4 МБ; большой набор сохраняется частями, их загружают по порядку.
          Перед загрузкой видно, что добавится, а повторная загрузка ничего не дублирует.
        </p>
      </>
    ),
  },
  {
    id: 'not',
    question: 'Чего приложение не делает?',
    body: (
      <ul className="grid list-disc gap-1.5 pl-5">
        <li>Не оценивает людей и не ставит диагнозов.</li>
        <li>Не доказывает, что инструкция стала лучше, — оно показывает наблюдения.</li>
        <li>Не отправляет данные в интернет и не синхронизирует устройства.</li>
        <li>
          Не является продуктом какой-либо организации: это проект для конкурса, его польза — гипотеза, которая
          проверяется на практике.
        </li>
      </ul>
    ),
  },
]

export function AboutPage() {
  const { start, busy } = useStartTour()
  const done = useTour((s) => s.status === 'done')
  return (
    <Page wide>
      <PageHeader
        title="Как это работает"
        lead="«Ясно на деле» помогает проверить, можно ли выполнить инструкцию по написанному тексту, и аккуратно её улучшить."
        actions={
          <Button variant="primary" icon={<IconRoute size={18} />} onClick={() => void start()} disabled={busy}>
            {done ? 'Пройти знакомство ещё раз' : 'Пройти знакомство на примере'}
          </Button>
        }
      />
      <div className="grid gap-10 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-14">
        <nav aria-label="Вопросы на странице" className="hidden lg:block">
          <ul className="sticky top-6 grid gap-0.5 border-l border-line">
            {SECTIONS.map((section) => (
              <li key={section.id}>
                <a
                  href={`${paths.about()}`}
                  onClick={(event) => {
                    event.preventDefault()
                    document.getElementById(section.id)?.scrollIntoView({ block: 'start' })
                  }}
                  className="-ml-px flex min-h-9 items-center border-l-2 border-transparent pl-4 text-sm text-ink-muted hover:border-line-strong hover:text-ink"
                >
                  {section.question}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="grid max-w-[66ch] gap-10 text-ink-soft sm:text-[1.0625rem]">
          {SECTIONS.map((section) => (
            <section key={section.id} id={section.id} aria-labelledby={`${section.id}-q`} className="grid scroll-mt-6 gap-3">
              <h2 id={`${section.id}-q`} className="text-xl font-semibold text-ink">
                {section.question}
              </h2>
              {section.body}
            </section>
          ))}
        </div>
      </div>
    </Page>
  )
}
