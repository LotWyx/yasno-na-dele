import { paths } from '../app/router'
import { Page, PageHeader } from '../components/layout/Page'
import { ButtonLink } from '../components/ui/Button'

export function NotFoundPage({ what = 'page' }: { what?: 'page' | 'instruction' }) {
  return (
    <Page>
      <PageHeader
        title={what === 'instruction' ? 'Инструкция не найдена' : 'Страница не найдена'}
        lead={
          what === 'instruction'
            ? 'Возможно, её удалили или она хранится в другом браузере. Данные не передаются между устройствами автоматически.'
            : 'Проверьте адрес или вернитесь к списку инструкций.'
        }
      />
      <ButtonLink href={paths.library()} variant="primary">
        К инструкциям
      </ButtonLink>
    </Page>
  )
}
