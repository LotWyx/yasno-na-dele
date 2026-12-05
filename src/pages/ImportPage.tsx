import { useRef, useState } from 'react'
import { navigate, paths } from '../app/router'
import { Page, PageHeader } from '../components/layout/Page'
import { Badge } from '../components/ui/Badge'
import { Button, ButtonLink } from '../components/ui/Button'
import { Callout } from '../components/ui/Callout'
import { db } from '../db/database'
import {
  commitImport,
  ImportChangedError,
  ImportConflictError,
  planHasChanges,
  planImport,
  planTouchesInstruction,
  type ImportPlan,
} from '../db/transfer'
import { nowIso } from '../domain/ids'
import { decodeTransferMedia, MediaFileError, type MediaAsset } from '../domain/media'
import { browserImageDecoder } from '../features/media/decodeImage'
import { parseBundle, TOO_BIG_MESSAGE, TransferFileError, TRANSFER_MAX_BYTES, TRANSFER_MAX_LABEL, type TransferBundle } from '../domain/transfer'
import { DemoBadge } from '../features/instructions/badges'
import { mutate } from '../stores/libraryStore'
import { toast } from '../stores/toastStore'

type State =
  | { status: 'idle' }
  | { status: 'reading' }
  | { status: 'error'; fileName: string; message: string; details?: string[] }
  | { status: 'preview'; fileName: string; bundle: TransferBundle; assets: MediaAsset[]; plan: ImportPlan }
  | { status: 'saving'; fileName: string; bundle: TransferBundle; assets: MediaAsset[]; plan: ImportPlan }

/**
 * Загрузка файла: сначала полная проверка и предпросмотр, запись — только по явному нажатию,
 * одной транзакцией. Совпадающие записи пропускаются, расходящиеся блокируют загрузку целиком.
 */
export function ImportPage() {
  const [state, setState] = useState<State>({ status: 'idle' })
  const inputRef = useRef<HTMLInputElement>(null)

  const read = async (file: File) => {
    if (file.size > TRANSFER_MAX_BYTES) {
      // Размер проверяется до чтения: чрезмерно большой файл не загружается в память.
      setState({ status: 'error', fileName: file.name, message: TOO_BIG_MESSAGE })
      return
    }
    setState({ status: 'reading' })
    try {
      const bundle = parseBundle(await file.text())
      // Каждое изображение файла раскодируется и сверяется по SHA-256 до предпросмотра.
      const assets = await decodeTransferMedia(bundle.media, nowIso(), browserImageDecoder)
      const plan = await planImport(db, bundle)
      setState({ status: 'preview', fileName: file.name, bundle, assets, plan })
    } catch (error) {
      setState({
        status: 'error',
        fileName: file.name,
        message:
          error instanceof TransferFileError || error instanceof MediaFileError
            ? error.message
            : 'Не удалось прочитать файл или данные браузера.',
      })
    }
  }

  const save = async () => {
    if (state.status !== 'preview') return
    const { bundle, plan, fileName, assets } = state
    setState({ status: 'saving', bundle, assets, plan, fileName })
    try {
      const result = await mutate(() => commitImport(db, bundle, plan, assets))
      if (!planTouchesInstruction(result)) {
        // Часть набора только с изображениями: инструкция появится с частью, где её версии будут полными.
        toast.success(
          bundle.part
            ? `Изображения из части ${bundle.part.index} из ${bundle.part.count} сохранены. Загрузите остальные части.`
            : 'Изображения из файла сохранены.',
        )
        chooseAnother()
        return
      }
      toast.success('Данные из файла загружены.')
      navigate(paths.instruction(plan.instructionId))
    } catch (error) {
      if (error instanceof ImportChangedError) {
        // Показываем свежую сверку вместо устаревшей.
        const fresh = await planImport(db, bundle).catch(() => null)
        if (fresh) {
          setState({ status: 'preview', fileName, bundle, assets, plan: fresh })
          toast.error(error.message)
          return
        }
      }
      setState({
        status: 'error',
        fileName,
        message:
          error instanceof ImportConflictError || error instanceof ImportChangedError
            ? error.message
            : 'Браузер не дал записать данные. Ничего не загружено — данные на устройстве не изменились.',
        details: error instanceof ImportConflictError ? error.conflicts : undefined,
      })
    }
  }

  const chooseAnother = () => {
    setState({ status: 'idle' })
    if (inputRef.current) inputRef.current.value = ''
    inputRef.current?.focus()
  }

  return (
    <Page>
      <PageHeader
        back={{ href: paths.library(), label: 'Инструкции' }}
        title="Загрузить файл"
        lead="Файл, сохранённый в «Ясно на деле» на другом устройстве: инструкция для наставника или результаты испытаний."
      />

      <div className="grid gap-6">
        {state.status === 'idle' && (
          <ol aria-label="Что произойдёт" className="grid gap-2 text-sm text-ink-soft sm:grid-cols-3 sm:gap-4">
            {[
              ['Выберите файл', 'Например, из загрузок или вложения письма.'],
              ['Проверьте, что добавится', 'Приложение сверит файл с данными на этом устройстве.'],
              ['Нажмите «Загрузить»', 'Добавится только новое. Ваши записи не перезаписываются.'],
            ].map(([title, text], index) => (
              <li key={title} className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-2.5">
                <span aria-hidden="true" className="margin-number bg-brand-tint text-brand-strong">
                  {index + 1}
                </span>
                <span>
                  <span className="block font-semibold text-ink">{title}</span>
                  {text}
                </span>
              </li>
            ))}
          </ol>
        )}
        <div className="grid gap-2">
          <label htmlFor="import-file" className="font-semibold">
            Файл JSON
          </label>
          <input
            id="import-file"
            ref={inputRef}
            type="file"
            accept=".json,application/json"
            aria-describedby="import-file-hint"
            disabled={state.status === 'reading' || state.status === 'saving'}
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void read(file)
            }}
            className="block w-full max-w-md cursor-pointer rounded-[var(--radius-md)] border border-line-strong bg-paper text-sm text-ink-soft file:mr-3 file:min-h-11 file:cursor-pointer file:border-0 file:border-r file:border-line-control file:bg-sunken file:px-4 file:font-semibold file:text-ink hover:file:bg-line"
          />
          <p id="import-file-hint" className="text-sm text-ink-muted">
            До {TRANSFER_MAX_LABEL}. Большой набор приложение сохраняет частями — загрузите их по порядку. Файл читается
            только в этом браузере и никуда не отправляется.
          </p>
        </div>

        {state.status === 'reading' && (
          <p role="status" className="text-ink-muted">
            Проверяем файл…
          </p>
        )}

        {state.status === 'error' && (
          <Callout
            tone="danger"
            role="alert"
            title={`Файл «${state.fileName}» не загружен`}
            actions={<Button onClick={chooseAnother}>Выбрать другой файл</Button>}
          >
            <p>{state.message}</p>
            {state.message.includes('«Данные и резервные копии»') && (
              <p>
                <a href={paths.data()} className="font-semibold underline underline-offset-2">
                  Перейти к резервным копиям
                </a>
              </p>
            )}
            {state.details && (
              <ul className="list-disc pl-5">
                {state.details.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            )}
          </Callout>
        )}

        {(state.status === 'preview' || state.status === 'saving') && (
          <Preview plan={state.plan} bundle={state.bundle} saving={state.status === 'saving'} onSave={() => void save()} onCancel={chooseAnother} />
        )}
      </div>
    </Page>
  )
}

function Preview({
  plan,
  bundle,
  saving,
  onSave,
  onCancel,
}: {
  plan: ImportPlan
  bundle: TransferBundle
  saving: boolean
  onSave: () => void
  onCancel: () => void
}) {
  const blocked = plan.conflicts.length > 0
  const changes = planHasChanges(plan)
  const rows: Array<[string, number, number]> = [
    ['Опубликованные версии', plan.add.versions.length, plan.same.versions],
    ['Завершённые испытания', plan.add.sessions.length, plan.same.sessions],
    ['Задачи редактору', plan.add.issues.length, plan.same.issues],
    ...(bundle.media.length > 0 ? [['Изображения', plan.add.media.length, plan.same.media] as [string, number, number]] : []),
  ]
  return (
    <section aria-labelledby="preview-heading" className="surface grid gap-5 p-4 sm:p-6">
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone="neutral">{plan.kind === 'instruction' ? 'Инструкция для наставника' : 'Результаты для редактора'}</Badge>
          {plan.origin === 'demo' && <DemoBadge />}
          {plan.part && (
            <Badge tone="brand">
              Часть {plan.part.index} из {plan.part.count}
            </Badge>
          )}
        </div>
        <h2 id="preview-heading" className="text-xl font-semibold wrap-anywhere">
          {plan.title}
        </h2>
        <p className="text-sm text-ink-soft">
          {plan.instructionExists
            ? 'Эта инструкция уже есть на устройстве: добавится только новое.'
            : 'Новая инструкция для этого устройства.'}{' '}
          Файл сохранён {new Date(bundle.exportedAt).toLocaleString('ru-RU')}.
        </p>
      </div>

      <table className="w-full text-left text-sm">
        <caption className="sr-only">Что изменится</caption>
        <thead className="text-ink-muted">
          <tr className="border-b border-line">
            <th scope="col" className="py-2 pr-3 font-semibold">
              Записи
            </th>
            <th scope="col" className="py-2 pr-3 text-right font-semibold">
              Добавится
            </th>
            <th scope="col" className="py-2 text-right font-semibold">
              Уже есть
            </th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {rows.map(([label, add, same]) => (
            <tr key={label} className="border-b border-line last:border-0">
              <th scope="row" className="py-2.5 pr-3 font-medium text-ink">
                {label}
              </th>
              <td className="py-2.5 pr-3 text-right font-semibold">{add}</td>
              <td className="py-2.5 text-right text-ink-soft">{same}</td>
            </tr>
          ))}
          {bundle.draft && (
            <tr>
              <th scope="row" className="py-2.5 pr-3 font-medium text-ink">
                Черновик
              </th>
              <td className="py-2.5 pr-3 text-right font-semibold">{plan.add.draft ? 1 : 0}</td>
              <td className="py-2.5 text-right text-ink-soft">{plan.same.draft ? 1 : 0}</td>
            </tr>
          )}
        </tbody>
      </table>

      {plan.part && (
        <Callout>
          <p>
            Это часть {plan.part.index} из {plan.part.count} одного набора. Загрузите все части по порядку номеров; повторная
            загрузка части ничего не дублирует.
          </p>
        </Callout>
      )}

      {plan.repair.media.length > 0 && (
        <Callout tone="warning" title="Изображения на этом устройстве повреждены" data-media-repair>
          <p>
            {plan.repair.media.length === 1
              ? 'Одно изображение на этом устройстве повреждено.'
              : `Повреждённых изображений на этом устройстве: ${plan.repair.media.length}.`}{' '}
            В файле есть их исправная копия. После загрузки изображения восстановятся. Тексты и опубликованные версии не
            изменятся.
          </p>
        </Callout>
      )}

      {plan.notices.map((notice) => (
        <Callout key={notice}>
          <p>{notice}</p>
        </Callout>
      ))}

      {plan.staleDraft && (
        <details className="grid gap-2 rounded-[var(--radius-lg)] border border-line bg-sunken px-4 py-3">
          <summary className="min-h-11 cursor-pointer content-center font-semibold">
            Текст черновика из файла (действий: {plan.staleDraft.draft.steps.length})
          </summary>
          <p className="font-semibold wrap-anywhere">{plan.staleDraft.draft.title || 'Без названия'}</p>
          {plan.staleDraft.draft.description && <p className="text-sm wrap-anywhere">{plan.staleDraft.draft.description}</p>}
          <ol className="grid list-decimal gap-1 pl-6 text-sm">
            {plan.staleDraft.draft.steps.map((step, i) => (
              <li key={i} className="wrap-anywhere">
                {step.text || '—'}
              </li>
            ))}
          </ol>
        </details>
      )}

      {blocked ? (
        <Callout tone="danger" role="alert" title="Файл расходится с данными на этом устройстве. Ничего не будет загружено.">
          <ul className="list-disc pl-5">
            {plan.conflicts.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <p>Данные на устройстве не перезаписываются. Сохраните на другом устройстве файл заново или разберитесь, какая версия верная.</p>
        </Callout>
      ) : (
        !changes && (
          <Callout role="status" title="Всё из этого файла уже есть на устройстве">
            <p>Повторная загрузка ничего не добавит и ничего не изменит.</p>
          </Callout>
        )
      )}

      <div className="flex flex-col gap-2 sm:flex-row">
        {!blocked && changes && (
          <Button variant="primary" size="lg" onClick={onSave} disabled={saving}>
            {saving ? 'Загружаем…' : 'Загрузить'}
          </Button>
        )}
        {!blocked && !changes && planTouchesInstruction(plan) && (
          <ButtonLink href={paths.instruction(plan.instructionId)} variant="primary" size="lg">
            Открыть инструкцию
          </ButtonLink>
        )}
        <Button size="lg" onClick={onCancel} disabled={saving} variant="quiet">
          Выбрать другой файл
        </Button>
      </div>
    </section>
  )
}
