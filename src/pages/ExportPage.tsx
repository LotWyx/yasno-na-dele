import { useMemo, useState } from 'react'
import { Page } from '../components/layout/Page'
import { Button } from '../components/ui/Button'
import { Callout } from '../components/ui/Callout'
import { cx } from '../components/ui/cx'
import { db } from '../db/database'
import { exportFiles } from '../db/transfer'
import { TRANSFER_MAX_LABEL, TransferFileError, type TransferFile, type TransferKind } from '../domain/transfer'
import { InstructionFrame } from '../features/instructions/InstructionFrame'
import { useInstructionContext } from '../features/instructions/useInstructionContext'
import { plural } from '../features/instructions/format'
import { IconImage } from '../components/ui/icons'
import { useLibrary } from '../stores/libraryStore'
import { toast } from '../stores/toastStore'
import { download } from '../features/persistence/download'
import { NotFoundPage } from './NotFoundPage'

export function ExportPage({ id }: { id: string }) {
  const snapshot = useLibrary((s) => s.snapshot)
  const context = useInstructionContext(id)
  const [kind, setKind] = useState<TransferKind>('instruction')
  const [includeDraft, setIncludeDraft] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** Большой набор: части сохраняются по одной, каждая — отдельным нажатием (браузер не блокирует загрузку). */
  const [parts, setParts] = useState<TransferFile[] | null>(null)
  const [savedParts, setSavedParts] = useState<Set<number>>(new Set())

  const data = useMemo(() => {
    const instruction = snapshot?.instructions.find((i) => i.id === id)
    if (!snapshot || !instruction) return null
    const sessions = snapshot.sessions.filter((s) => s.instructionId === id)
    const valid = sessions.filter((s) => !snapshot.corruptSessionIds.has(s.id))
    return {
      instruction,
      versions: snapshot.versions.filter((v) => v.instructionId === id).length,
      finished: valid.filter((s) => s.status === 'finished').length,
      running: valid.filter((s) => s.status === 'in_progress').length,
      corrupt: sessions.length - valid.length,
      issues: snapshot.issues.filter((i) => i.instructionId === id).length,
      draft: snapshot.drafts.some((d) => d.instructionId === id),
      tampered: snapshot.versions.some((v) => v.instructionId === id && snapshot.tamperedVersionIds.has(v.id)),
      // Изображения шагов всех версий: каждое попадает в файл один раз.
      images: new Set(
        snapshot.versions
          .filter((v) => v.instructionId === id)
          .flatMap((v) => v.steps.flatMap((step) => (step.image ? [step.image.assetId] : []))),
      ).size,
      mediaMissing: snapshot.versions.some((v) => v.instructionId === id && snapshot.mediaMissingVersionIds.has(v.id)),
    }
  }, [snapshot, id])

  if (!data || !context) return <NotFoundPage what="instruction" />

  const save = async () => {
    setBusy(true)
    setError(null)
    setParts(null)
    try {
      const { files } = await exportFiles(db, id, kind, kind === 'results' && includeDraft)
      if (files.length === 1) {
        const [file] = files
        download(file!.name, file!.text)
        toast.success(`Файл ${file!.name} сохранён на этом устройстве.`)
      } else {
        setParts(files)
        setSavedParts(new Set())
      }
    } catch (e) {
      setError(
        e instanceof TransferFileError ? e.message : 'Не удалось собрать файл: браузер не дал прочитать данные.',
      )
    } finally {
      setBusy(false)
    }
  }

  const options: Array<{ id: TransferKind; title: string; text: string }> = [
    {
      id: 'instruction',
      title: 'Инструкция для наставника',
      text: `Опубликованные версии (${data.versions}). Без испытаний, задач и черновика.`,
    },
    {
      id: 'results',
      title: 'Результаты для редактора',
      text: `Версии (${data.versions}), завершённые испытания (${data.finished}) и задачи редактору (${data.issues}).`,
    },
  ]

  return (
    <Page wide>
      <InstructionFrame
        id={id}
        section="export"
        context={context}
        title="Сохранить в файл"
        lead="Так инструкцию и результаты переносят между устройствами: приложение работает без сервера, данные хранятся только в браузере."
      />

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start lg:gap-x-10">
      <form
        className="grid min-w-0 gap-6"
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <fieldset className="grid min-w-0 gap-3">
          <legend className="mb-3 font-semibold">Что сохранить</legend>
          {options.map((option) => (
            <label
              key={option.id}
              className={cx(
                'grid cursor-pointer grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-[var(--radius-lg)] border bg-paper px-4 py-4 transition-colors',
                'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand',
                kind === option.id ? 'border-brand bg-brand-tint' : 'border-line-control hover:bg-sunken',
              )}
            >
              <input
                type="radio"
                name="kind"
                value={option.id}
                checked={kind === option.id}
                onChange={() => setKind(option.id)}
                className="mt-0.5 size-[1.125rem] accent-brand"
              />
              <span className="font-semibold">{option.title}</span>
              <span className="col-start-2 text-sm text-ink-soft">{option.text}</span>
            </label>
          ))}
        </fieldset>

        {kind === 'results' && (
          <div className="grid gap-3">
            {data.draft && (
              <label className="flex min-h-11 cursor-pointer items-center gap-2.5 font-medium">
                <input
                  type="checkbox"
                  checked={includeDraft}
                  onChange={(e) => setIncludeDraft(e.target.checked)}
                  className="size-[1.125rem] accent-brand"
                />
                Добавить неопубликованный черновик
              </label>
            )}
            {(data.running > 0 || data.corrupt > 0) && (
              <Callout>
                {data.running > 0 && (
                  <p>
                    Незавершённые испытания ({data.running}) в файл не попадут: завершите их, чтобы перенести отметки.
                  </p>
                )}
                {data.corrupt > 0 && (
                  <p>
                    {data.corrupt} {plural(data.corrupt, ['запись', 'записи', 'записей'])} испытаний повреждены и в
                    файл не попадут.
                  </p>
                )}
              </Callout>
            )}
            <Callout tone="warning" title="Проверьте заметки перед отправкой">
              <p>В файле будут заметки наставника. В них не должно быть имён, диагнозов и других личных сведений.</p>
            </Callout>
          </div>
        )}

        {data.images > 0 && (
          <p className="flex items-start gap-2 text-sm text-ink-soft" data-export-images>
            <IconImage size={18} className="mt-0.5 shrink-0 text-brand-strong" />
            <span>
              {data.images} {plural(data.images, ['изображение', 'изображения', 'изображений'])} войдут в файл вместе с
              текстом. На другом устройстве действия будут выглядеть так же. Если файл превысит {TRANSFER_MAX_LABEL}, приложение
              разделит его на части: сначала части с изображениями.
            </span>
          </p>
        )}
        {data.mediaMissing && (
          <Callout tone="danger" role="alert" title="В этом браузере нет изображений одной из версий">
            <p>Без них файл был бы неполным, поэтому он не сохранится. Загрузите недостающие части файла или опубликуйте новую версию с изображениями.</p>
          </Callout>
        )}
        {data.tampered && (
          <Callout tone="danger" role="alert" title="Текст одной из версий изменён в обход приложения">
            <p>Такой файл другое устройство не примет. Опубликуйте новую версию и сохраните файл заново.</p>
          </Callout>
        )}
        {error && (
          <Callout tone="danger" role="alert" title="Файл не сохранён">
            <p>{error}</p>
          </Callout>
        )}

        {parts && (
          <section aria-labelledby="parts-heading" className="surface grid gap-4 p-4 sm:p-6">
            <h2 id="parts-heading" className="text-lg font-semibold">
              Набор большой: частей — {parts.length}
            </h2>
            <p className="text-ink-soft">
              Каждая часть не больше {TRANSFER_MAX_LABEL}; испытания и изображения в ней целиком, ничего не обрезано. Сохраните
              все части. На другом устройстве загрузите их по порядку: часть 1, затем 2 и так далее. Версии появятся, когда
              загружены все части с изображениями.
            </p>
            <ol className="grid gap-2">
              {parts.map((file, i) => (
                <li key={file.name} className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <span className="text-sm text-ink-soft">
                    {file.bundle.media.length > 0
                      ? `Изображений: ${file.bundle.media.length}`
                      : `Испытаний: ${file.bundle.sessions.length}`}
                    , {(file.bytes / 1024 / 1024).toFixed(1).replace('.', ',')} МБ
                    {savedParts.has(i) && ' — сохранена'}
                  </span>
                  <Button
                    variant={savedParts.has(i) ? 'secondary' : 'primary'}
                    onClick={() => {
                      download(file.name, file.text)
                      setSavedParts((done) => new Set(done).add(i))
                    }}
                  >
                    Сохранить часть {i + 1} из {parts.length}
                  </Button>
                </li>
              ))}
            </ol>
          </section>
        )}

        <div className="flex flex-col gap-2 sm:flex-row">
          <Button type="submit" variant="primary" size="lg" disabled={busy || data.tampered}>
            Сохранить файл
          </Button>
        </div>
      </form>
      <TransferSteps kind={kind} />
      </div>
    </Page>
  )
}

/**
 * Как передать файл — конкретными действиями, без слов «схема» и «идентификатор».
 * Честно о границах: файл не открывается сам по себе, синхронизации нет.
 */
function TransferSteps({ kind }: { kind: TransferKind }) {
  const steps =
    kind === 'instruction'
      ? [
          'Сохраните файл — он появится в загрузках этого устройства.',
          'Передайте его наставнику: почтой, в мессенджере или на флешке.',
          'Наставник открывает «Ясно на деле» в браузере своего телефона и выбирает «Загрузить файл».',
          'После испытания он сохраняет «Результаты для редактора» и передаёт файл вам.',
          'Вы загружаете результаты у себя — отметки появятся в замечаниях.',
        ]
      : [
          'Сохраните файл с результатами — он появится в загрузках этого устройства.',
          'Передайте его редактору: почтой, в мессенджере или на флешке.',
          'Редактор открывает «Ясно на деле» у себя и выбирает «Загрузить файл».',
          'Перед загрузкой он увидит, что добавится. Повторная загрузка ничего не дублирует.',
        ]
  return (
    <aside aria-labelledby="transfer-heading" className="grid gap-3 rounded-[var(--radius-lg)] bg-sunken px-4 py-4 text-sm text-ink-soft sm:px-5">
      <h2 id="transfer-heading" className="font-semibold text-ink">
        Как передать
      </h2>
      <ol className="grid list-decimal gap-2 pl-5 marker:font-semibold marker:text-brand-strong">
        {steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <p className="border-t border-line pt-3">
        Файл — это данные, а не ссылка: открыть его прямо в мессенджере нельзя, только загрузить в приложение.
        Автоматической синхронизации между устройствами нет. Файл до {TRANSFER_MAX_LABEL}; большой набор сохраняется
        частями.
      </p>
    </aside>
  )
}
