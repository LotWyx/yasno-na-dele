import { paths } from '../app/router'
import { Page, PageHeader } from '../components/layout/Page'
import { ButtonLink } from '../components/ui/Button'

/** Что это за инструмент, для кого и как устроен цикл проверки. */
export function AboutPage() {
  return (
    <Page>
      <PageHeader
        title="О методе"
        lead="«Ясно на деле» помогает проверить, можно ли выполнить пошаговую инструкцию по написанному тексту, и аккуратно её улучшить."
      />
      <div className="grid max-w-[66ch] gap-10 text-ink-soft">
        <section aria-labelledby="who" className="grid gap-3">
          <h2 id="who" className="text-lg font-semibold text-ink">
            Для кого
          </h2>
          <p>
            Для некоммерческих организаций, наставников и редакторов доступных инструкций: рецептов, бытовых задач,
            покупок и других последовательностей действий.
          </p>
          <p>
            <strong className="font-semibold text-ink">Редактор</strong> пишет инструкцию и публикует версию.{' '}
            <strong className="font-semibold text-ink">Наставник</strong> во время выполнения отмечает на телефоне,
            как прошёл каждый шаг. Участнику испытания пользоваться приложением не нужно.
          </p>
        </section>

        <section aria-labelledby="principle" className="grid gap-3 border-l-4 border-brand pl-5">
          <h2 id="principle" className="text-lg font-semibold text-ink">
            Проверяем инструкцию, а не человека
          </h2>
          <p>
            Если на шаге понадобилась подсказка, это сигнал уточнить формулировку. Приложение не ставит участникам
            оценок, не составляет рейтингов и не делает выводов о способностях.
          </p>
        </section>

        <section aria-labelledby="cycle" className="grid gap-3">
          <h2 id="cycle" className="text-lg font-semibold text-ink">
            Цикл проверки
          </h2>
          <ol className="grid list-decimal gap-2 pl-5 marker:font-semibold marker:text-brand">
            <li>Редактор пишет шаги и публикует версию. Опубликованный текст больше не меняется.</li>
            <li>Наставник проводит испытание и отмечает результат каждого шага одним нажатием.</li>
            <li>Редактор видит, на каких шагах возникли затруднения и почему.</li>
            <li>Редактор уточняет формулировки и публикует следующую версию.</li>
            <li>Новую версию снова проверяют на практике.</li>
          </ol>
          <p>
            Исправление само по себе не делает инструкцию лучше. Сравнение нескольких испытаний показывает
            наблюдения, а не доказательство: результат зависит от участников, условий и знакомства с задачей.
          </p>
        </section>

        <section aria-labelledby="data" className="grid gap-3">
          <h2 id="data" className="text-lg font-semibold text-ink">
            Данные и приватность
          </h2>
          <ul className="grid list-disc gap-2 pl-5">
            <li>Всё хранится только в этом браузере. Нет регистрации, сервера и внешних сервисов.</li>
            <li>Очистка данных сайта в браузере удалит записи — позже появится перенос через файл.</li>
            <li>Не записывайте имена, диагнозы и другие личные сведения участников.</li>
            <li>Демонстрационный пример вымышлен и хранится отдельно от ваших инструкций.</li>
          </ul>
        </section>

        <p className="text-sm text-ink-muted">
          Польза такого инструмента — продуктовая гипотеза. Она проверяется на практике и не подтверждена
          исследованиями.
        </p>

        <div>
          <ButtonLink href={paths.library()} variant="primary">
            К инструкциям
          </ButtonLink>
        </div>
      </div>
    </Page>
  )
}
