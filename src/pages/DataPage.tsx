import { useEffect, useRef, useState } from 'react'
import { paths } from '../app/router'
import { Page, PageHeader } from '../components/layout/Page'
import { Badge } from '../components/ui/Badge'
import { Button, ButtonLink } from '../components/ui/Button'
import { Callout } from '../components/ui/Callout'
import { ConfirmDialog } from '../components/ui/ConfirmDialog'
import { IconArchive, IconUpload } from '../components/ui/icons'
import { db } from '../db/database'
import {
  BackupIncompleteError,
  collectBackup,
  commitRestore,
  exportBackup,
  planRestore,
  restoreHasChanges,
  type BackupPreview,
  type BackupSkipped,
  type RestorePlan,
} from '../db/backup'
import { deleteUnusedMedia, findUnusedMedia, type UnusedMedia } from '../db/media'
import { ImportChangedError } from '../db/transfer'
import { BACKUP_TOO_BIG, parseBackup, type BackupCounts, type BackupFile, type BackupFileOut, type BackupOmission } from '../domain/backup'
import { nowIso } from '../domain/ids'
import { decodeTransferMedia, MediaFileError, type MediaAsset } from '../domain/media'
import { browserImageDecoder } from '../features/media/decodeImage'
import { TRANSFER_MAX_BYTES, TRANSFER_MAX_LABEL, TransferFileError } from '../domain/transfer'
import { formatDateTime, plural } from '../features/instructions/format'
import { download } from '../features/persistence/download'
import { AppUpdateNotice, OfflineStatus } from '../features/pwa/OfflineStatus'
import { mutate, useLibrary } from '../stores/libraryStore'
import { toast } from '../stores/toastStore'

const n = (count: number, forms: readonly [string, string, string]) => `${count} ${plural(count, forms)}`

/** «2 инструкции, 3 опубликованные версии, …» — нулевые позиции не перечисляются. */
function describeCounts(c: BackupCounts): string {
  const trials = c.finished + c.running
  const parts = [
    c.instructions > 0 && n(c.instructions, ['инструкция', 'инструкции', 'инструкций']),
    c.versions > 0 && n(c.versions, ['опубликованная версия', 'опубликованные версии', 'опубликованных версий']),
    c.drafts > 0 && n(c.drafts, ['черновик', 'черновика', 'черновиков']),
    trials > 0 &&
      n(trials, ['испытание', 'испытания', 'испытаний']) + (c.running > 0 ? ` (незавершённых: ${c.running})` : ''),
    c.issues > 0 && n(c.issues, ['задача редактору', 'задачи редактору', 'задач редактору']),
    c.images > 0 && n(c.images, ['изображение', 'изображения', 'изображений']),
  ]
  return parts.filter(Boolean).join(', ') || 'ничего'
}

/**
 * «Данные и резервные копии»: где хранятся данные, резервная копия всех собственных инструкций
 * и восстановление из неё. Копия — файл на этом устройстве, а не облако: приложение её никуда не отправляет.
 */
export function DataPage() {
  return (
    <Page>
      <PageHeader
        back={{ href: paths.library(), label: 'Инструкции' }}
        title="Данные и резервные копии"
        lead="Данные хранятся в этом браузере. Резервная копия поможет перенести их на другое устройство или восстановить после очистки браузера."
      />
      <div className="grid gap-8">
        <AppUpdateNotice />
        <SaveBackup />
        <RestoreBackup />
        <section aria-labelledby="storage-heading" className="grid gap-2 text-ink-soft">
          <h2 id="storage-heading" className="text-lg font-semibold text-ink">
            Где хранятся данные
          </h2>
          <p>
            Инструкции, испытания, задачи и изображения лежат в хранилище этого браузера на этом устройстве. Очистка
            данных сайта, приватный режим или другой профиль браузера их не видят или удаляют. Автоматической
            синхронизации между устройствами нет: переносите данные файлами.
          </p>
          <OfflineStatus />
          <UnusedImages />
        </section>
      </div>
    </Page>
  )
}

type SaveResult =
  /** Полная копия сохранена (один файл) или подготовлена частями. */
  | { kind: 'saved'; counts: BackupCounts; fileName: string | null }
  /** Полную копию создать нельзя: перечень проблем — по свежей проверке в момент нажатия. */
  | { kind: 'incomplete'; skipped: BackupSkipped[] }
  /** Неполная копия сохранена отдельным явным действием. */
  | { kind: 'partial-saved'; counts: BackupCounts; fileName: string | null; omitted: number }

/** Повторяющиеся пояснения (одна и та же причина у одной инструкции) показываются один раз. */
const uniqueSkipped = (list: ReadonlyArray<BackupSkipped>) => [...new Map(list.map((s) => [`${s.title}|${s.reason}`, s])).values()]

function SaveBackup() {
  const snapshot = useLibrary((s) => s.snapshot)
  const [preview, setPreview] = useState<BackupPreview | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<SaveResult | null>(null)
  const [parts, setParts] = useState<BackupFileOut[] | null>(null)
  const [savedParts, setSavedParts] = useState<Set<number>>(new Set())
  const resultRef = useRef<HTMLDivElement>(null)

  // Что войдёт в копию — показывается до сохранения и обновляется вместе с данными.
  useEffect(() => {
    let alive = true
    collectBackup(db)
      .then((fresh) => {
        if (!alive) return
        setPreview(fresh)
        setFailed(false)
      })
      .catch(() => alive && setFailed(true))
    return () => {
      alive = false
    }
  }, [snapshot])

  useEffect(() => {
    if (result) resultRef.current?.focus()
  }, [result])

  /**
   * Состав копии определяется заново в момент нажатия — по актуальным данным, а не по сводке на экране.
   * Сводка на экране обновляется тем же результатом, поэтому числа всегда совпадают со скачанным файлом.
   */
  const save = async (allowIncomplete: boolean) => {
    setBusy(true)
    setError(null)
    setResult(null)
    setParts(null)
    setSavedParts(new Set())
    try {
      const fresh = await exportBackup(db, { allowIncomplete })
      setPreview(fresh)
      const omitted = fresh.skipped.filter((s) => s.scope !== 'note').length
      if (fresh.files.length === 0) {
        setResult({ kind: 'incomplete', skipped: uniqueSkipped(fresh.skipped.filter((s) => s.scope !== 'note')) })
        return
      }
      const single = fresh.files.length === 1 ? fresh.files[0]! : null
      if (single) download(single.name, single.text)
      else setParts(fresh.files)
      if (fresh.complete) {
        setResult({ kind: 'saved', counts: fresh.counts, fileName: single?.name ?? null })
        if (single) toast.success(`Резервная копия сохранена: ${single.name}`)
      } else {
        setResult({ kind: 'partial-saved', counts: fresh.counts, fileName: single?.name ?? null, omitted })
      }
    } catch (e) {
      if (e instanceof BackupIncompleteError) {
        setPreview(e.preview)
        setResult({ kind: 'incomplete', skipped: uniqueSkipped(e.preview.skipped.filter((s) => s.scope !== 'note')) })
      } else {
        setError(e instanceof TransferFileError ? e.message : 'Браузер не дал прочитать данные. Ничего не сохранено. Обновите страницу и попробуйте снова.')
      }
    } finally {
      setBusy(false)
    }
  }

  const nothingOwn = preview !== null && preview.ownInstructions === 0
  const skipped = preview ? uniqueSkipped(preview.skipped) : []
  const losses = skipped.filter((s) => s.scope !== 'note')
  const notes = skipped.filter((s) => s.scope === 'note')

  return (
    <section aria-labelledby="backup-heading" className="surface grid gap-4 p-4 sm:p-6">
      <div className="flex items-start gap-3">
        <IconArchive size={22} className="mt-0.5 shrink-0 text-brand-strong" />
        <div className="grid gap-1">
          <h2 id="backup-heading" className="text-lg font-semibold">
            Создать резервную копию
          </h2>
          <p className="text-ink-soft">
            Все ваши инструкции одним файлом: опубликованные версии, черновики, испытания (в том числе незавершённые),
            задачи редактору и изображения.
          </p>
        </div>
      </div>

      {failed && (
        <Callout tone="danger" role="alert">
          <p>Браузер не дал прочитать данные. Обновите страницу. Если не поможет, проверьте, не включён ли приватный режим.</p>
        </Callout>
      )}
      {!preview && !failed && (
        <p role="status" className="text-ink-muted">
          Проверяем данные…
        </p>
      )}
      {preview && (
        <p data-backup-summary className="font-medium text-ink">
          {nothingOwn
            ? 'Собственных инструкций пока нет. Сохранять нечего.'
            : preview.entries.length === 0
              ? 'Ни одну инструкцию сейчас нельзя сохранить полностью.'
              : `В копию войдут: ${describeCounts(preview.counts)}.`}
        </p>
      )}
      {preview?.demoExcluded && (
        <p className="text-sm text-ink-soft">
          Вымышленный пример в копию не входит. Он не смешивается с вашими данными и загружается заново одной кнопкой.
        </p>
      )}
      {losses.length > 0 && !result && (
        <Callout tone="warning" title="Полную копию сейчас создать нельзя" data-backup-losses>
          <SkippedList items={losses} />
          <BackupFixHint />
        </Callout>
      )}
      {notes.length > 0 && (
        <Callout title="Обратите внимание">
          <SkippedList items={notes} />
        </Callout>
      )}

      {!nothingOwn && preview && (
        <Callout tone="warning" title="Файл не зашифрован">
          <p>
            В нём тексты инструкций, изображения и заметки наставников. Храните и передавайте его осмотрительно, как
            распечатку с теми же сведениями. Пароля на файле нет.
          </p>
        </Callout>
      )}

      {error && (
        <Callout tone="danger" role="alert" title="Копия не сохранена">
          <p>{error}</p>
        </Callout>
      )}

      <div ref={resultRef} tabIndex={-1} className="grid gap-4 outline-none">
        {result?.kind === 'saved' && (
          <Callout role="status" title={result.fileName ? 'Резервная копия сохранена' : 'Резервная копия готова'} data-backup-result="saved">
            <p>
              В файле: {describeCounts(result.counts)}.
              {result.fileName ? ` Имя файла: ${result.fileName}.` : ' Сохраните все части ниже.'}
            </p>
          </Callout>
        )}
        {result?.kind === 'incomplete' && (
          <Callout tone="danger" role="alert" title="Не удалось создать полную резервную копию" data-backup-result="incomplete">
            <p>Файл не сохранён. Данные в браузере не изменились.</p>
            <SkippedList items={result.skipped} />
            <BackupFixHint />
            {preview && preview.entries.length > 0 && (
              <p>
                Если нужно срочно сохранить то, что можно, создайте неполную копию. Она не заменяет полную: в ней не будет
                перечисленного выше.
              </p>
            )}
            {preview && preview.entries.length > 0 && (
              <div>
                <Button onClick={() => void save(true)} disabled={busy}>
                  Сохранить неполную копию
                </Button>
              </div>
            )}
          </Callout>
        )}
        {result?.kind === 'partial-saved' && (
          <Callout tone="warning" role="status" title="Сохранена неполная копия" data-backup-result="partial">
            <p>
              В файле: {describeCounts(result.counts)}. Не вошло позиций: {result.omitted}. Список пропусков записан в сам
              файл и будет показан при восстановлении.
              {result.fileName ? ` Имя файла: ${result.fileName}.` : ' Сохраните все части ниже.'}
            </p>
            <p>Это не полная резервная копия. Исправьте перечисленное выше и создайте полную копию.</p>
          </Callout>
        )}
      </div>

      {parts && (
        <div className="grid gap-3 rounded-[var(--radius-lg)] bg-sunken p-4" data-backup-parts>
          <p className="font-semibold">Копия большая: частей — {parts.length}</p>
          <p className="text-sm text-ink-soft">
            Каждая часть не больше {TRANSFER_MAX_LABEL}, записи в них целые. Сохраните все части. При восстановлении
            загрузите их по порядку: 1, 2, 3…
          </p>
          <ol className="grid gap-2">
            {parts.map((file, i) => (
              <li key={file.name} className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-sm text-ink-soft">
                  {(file.bytes / 1024 / 1024).toFixed(1).replace('.', ',')} МБ{savedParts.has(i) && ' — сохранена'}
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
        </div>
      )}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Button variant="primary" size="lg" onClick={() => void save(false)} disabled={busy || !preview || nothingOwn}>
          {busy ? 'Готовим копию…' : 'Создать резервную копию'}
        </Button>
      </div>
      <p className="text-sm text-ink-muted">
        Перед сохранением данные проверяются ещё раз. Файл появится в загрузках этого устройства. Это не облачная копия:
        приложение никуда её не отправляет. Храните файл сами, например на флешке или в своём облачном диске.
      </p>
    </section>
  )
}

function SkippedList({ items }: { items: ReadonlyArray<BackupSkipped> }) {
  return (
    <ul className="grid list-disc gap-1 pl-5">
      {items.map((s) => (
        <li key={`${s.title}|${s.reason}`} className="wrap-anywhere">
          «{s.title}»: {s.reason}
        </li>
      ))}
    </ul>
  )
}

/** Что делать, если копия не может быть полной. */
function BackupFixHint() {
  return (
    <p>
      Что можно сделать: если изображение повреждено или пропало, загрузите файл переноса или прежнюю резервную копию, где
      оно есть, — изображение восстановится. Если проблема только в черновике, замените или уберите изображение в редакторе.
    </p>
  )
}

/**
 * Неиспользуемые изображения удаляются только здесь, явным действием: автоматической уборки нет,
 * чтобы не потерять фото, которое ещё нужно кнопке «Вернуть» или незавершённой загрузке файла.
 */
function UnusedImages() {
  const snapshot = useLibrary((s) => s.snapshot)
  const [unused, setUnused] = useState<UnusedMedia | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    findUnusedMedia(db)
      .then((found) => alive && setUnused(found))
      .catch(() => alive && setUnused(null))
    return () => {
      alive = false
    }
  }, [snapshot])

  if (!unused || unused.ids.length === 0) return null

  const remove = async () => {
    setBusy(true)
    try {
      const removed = await mutate(() => deleteUnusedMedia(db, unused.ids))
      setConfirm(false)
      setUnused(await findUnusedMedia(db))
      toast.success(`Удалено неиспользуемых изображений: ${removed}.`)
    } catch {
      toast.error('Браузер не дал удалить изображения. Ничего не удалено.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid justify-items-start gap-2 rounded-[var(--radius-lg)] bg-sunken p-4 text-sm" data-unused-images>
      <p className="font-semibold text-ink">
        Неиспользуемые изображения: {unused.ids.length} ({(unused.bytes / 1024 / 1024).toFixed(1).replace('.', ',')} МБ)
      </p>
      <p>
        Это изображения, которые убраны из действий или остались от удалённых инструкций. Приложение не удаляет их само:
        убранное изображение можно вернуть, а файл по частям — догрузить позже.
      </p>
      <Button variant="danger-quiet" className="-ml-3" onClick={() => setConfirm(true)}>
        Удалить неиспользуемые изображения
      </Button>
      <ConfirmDialog
        open={confirm}
        title="Удалить неиспользуемые изображения?"
        confirmLabel="Удалить изображения"
        confirmVariant="danger"
        busy={busy}
        onConfirm={() => void remove()}
        onCancel={() => setConfirm(false)}
      >
        <p>
          Изображения, на которые не ссылается ни одна версия и ни один черновик, будут удалены из этого браузера.
          Опубликованные версии и черновики не изменятся.
        </p>
        <p>
          Если вы загружаете файл по частям и ещё не загрузили все части, сначала закончите загрузку. Кнопка «Вернуть» в
          открытом редакторе вернёт изображение и после удаления.
        </p>
      </ConfirmDialog>
    </div>
  )
}

type RestoreState =
  | { status: 'idle' }
  | { status: 'reading' }
  | { status: 'error'; fileName: string; message: string }
  | { status: 'preview'; fileName: string; file: BackupFile; assets: MediaAsset[]; plan: RestorePlan }
  | { status: 'saving'; fileName: string; file: BackupFile; assets: MediaAsset[]; plan: RestorePlan }
  | { status: 'done'; fileName: string; plan: RestorePlan }

function RestoreBackup() {
  const [state, setState] = useState<RestoreState>({ status: 'idle' })
  const inputRef = useRef<HTMLInputElement>(null)
  const resultRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (state.status === 'done' || state.status === 'error') resultRef.current?.focus()
  }, [state.status])

  const read = async (picked: File) => {
    if (picked.size > TRANSFER_MAX_BYTES) {
      setState({ status: 'error', fileName: picked.name, message: BACKUP_TOO_BIG })
      return
    }
    setState({ status: 'reading' })
    try {
      const file = parseBackup(await picked.text())
      // Каждое изображение копии сверяется по SHA-256 до предпросмотра.
      const assets = await decodeTransferMedia(file.media, nowIso(), browserImageDecoder)
      const plan = await planRestore(db, file)
      setState({ status: 'preview', fileName: picked.name, file, assets, plan })
    } catch (error) {
      setState({
        status: 'error',
        fileName: picked.name,
        message:
          error instanceof TransferFileError || error instanceof MediaFileError
            ? error.message
            : 'Не удалось прочитать файл или данные браузера.',
      })
    }
  }

  const restore = async () => {
    if (state.status !== 'preview') return
    const { file, plan, fileName, assets } = state
    setState({ status: 'saving', file, assets, plan, fileName })
    try {
      const result = await mutate(() => commitRestore(db, file, plan, assets))
      setState({ status: 'done', fileName, plan: result })
      toast.success('Данные из резервной копии восстановлены.')
    } catch (error) {
      if (error instanceof ImportChangedError) {
        const fresh = await planRestore(db, file).catch(() => null)
        if (fresh) {
          setState({ status: 'preview', fileName, file, assets, plan: fresh })
          toast.error(error.message)
          return
        }
      }
      setState({
        status: 'error',
        fileName,
        message:
          error instanceof ImportChangedError
            ? error.message
            : 'Браузер не дал записать данные. Ничего не восстановлено — данные на устройстве не изменились.',
      })
    }
  }

  const chooseAnother = () => {
    setState({ status: 'idle' })
    if (inputRef.current) inputRef.current.value = ''
    inputRef.current?.focus()
  }

  return (
    <section aria-labelledby="restore-heading" className="surface grid gap-4 p-4 sm:p-6">
      <div className="flex items-start gap-3">
        <IconUpload size={22} className="mt-0.5 shrink-0 text-brand-strong" />
        <div className="grid gap-1">
          <h2 id="restore-heading" className="text-lg font-semibold">
            Восстановить из резервной копии
          </h2>
          <p className="text-ink-soft">
            Восстановление только добавляет недостающее: ваши записи на этом устройстве не удаляются и не
            перезаписываются.
          </p>
        </div>
      </div>

      <div className="grid gap-2">
        <label htmlFor="restore-file" className="font-semibold">
          Файл резервной копии
        </label>
        <input
          id="restore-file"
          ref={inputRef}
          type="file"
          accept=".json,application/json"
          aria-describedby="restore-file-hint"
          disabled={state.status === 'reading' || state.status === 'saving'}
          onChange={(e) => {
            const picked = e.target.files?.[0]
            if (picked) void read(picked)
          }}
          className="block w-full max-w-md cursor-pointer rounded-[var(--radius-md)] border border-line-strong bg-paper text-sm text-ink-soft file:mr-3 file:min-h-11 file:cursor-pointer file:border-0 file:border-r file:border-line-control file:bg-sunken file:px-4 file:font-semibold file:text-ink hover:file:bg-line"
        />
        <p id="restore-file-hint" className="text-sm text-ink-muted">
          До {TRANSFER_MAX_LABEL}. Большая копия состоит из частей — загрузите их по порядку. Файл читается только в этом
          браузере.
        </p>
      </div>

      {state.status === 'reading' && (
        <p role="status" className="text-ink-muted">
          Проверяем копию…
        </p>
      )}

      <div ref={resultRef} tabIndex={-1} className="grid gap-4 outline-none">
        {state.status === 'error' && (
          <Callout
            tone="danger"
            role="alert"
            title={`Файл «${state.fileName}» не восстановлен`}
            actions={<Button onClick={chooseAnother}>Выбрать другой файл</Button>}
          >
            <p>{state.message}</p>
            {state.message.includes('«Загрузить файл»') && (
              <p>
                <a href={paths.importData()} className="font-semibold underline underline-offset-2">
                  Перейти к загрузке файла
                </a>
              </p>
            )}
          </Callout>
        )}

        {state.status === 'done' && (
          <Callout
            role="status"
            title="Восстановлено"
            actions={
              <ButtonLink href={paths.library()} variant="primary">
                К инструкциям
              </ButtonLink>
            }
          >
            <p>
              Добавлено: {describeCounts(state.plan.add)}.
            </p>
            {state.plan.part && state.plan.part.index < state.plan.part.count && (
              <p className="font-semibold">
                Это часть {state.plan.part.index} из {state.plan.part.count}. Теперь выберите часть {state.plan.part.index + 1}.
              </p>
            )}
          </Callout>
        )}
      </div>

      {(state.status === 'preview' || state.status === 'saving') && (
        <RestorePreview
          plan={state.plan}
          omitted={state.file.omitted ?? []}
          saving={state.status === 'saving'}
          onRestore={() => void restore()}
          onCancel={chooseAnother}
        />
      )}
    </section>
  )
}

function RestorePreview({
  plan,
  omitted,
  saving,
  onRestore,
  onCancel,
}: {
  plan: RestorePlan
  omitted: ReadonlyArray<BackupOmission>
  saving: boolean
  onRestore: () => void
  onCancel: () => void
}) {
  const changes = restoreHasChanges(plan)
  const blocked = plan.entries.filter((e) => e.blocked)
  const rows: Array<[string, number, number]> = [
    ['Инструкции', plan.add.instructions, plan.same.instructions],
    ['Опубликованные версии', plan.add.versions, plan.same.versions],
    ['Черновики', plan.add.drafts, plan.same.drafts],
    ['Испытания', plan.add.finished + plan.add.running, plan.same.sessions],
    ['Задачи редактору', plan.add.issues, plan.same.issues],
    ['Изображения', plan.add.images, plan.same.images],
  ]
  const notices = plan.entries.filter((e) => !e.blocked && (e.plan.notices.length > 0 || e.plan.staleDraft))

  return (
    <div className="grid gap-4 border-t border-line pt-4" data-restore-preview>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-base font-semibold">Копия от {formatDateTime(plan.createdAt)}</h3>
        {plan.part && (
          <Badge tone="brand">
            Часть {plan.part.index} из {plan.part.count}
          </Badge>
        )}
      </div>
      <p className="text-sm text-ink-soft">В файле: {describeCounts(plan.counts)}.</p>

      {omitted.length > 0 && (
        <Callout tone="warning" title="Это неполная копия" data-backup-omitted>
          <p>При сохранении в неё не вошло:</p>
          <ul className="grid list-disc gap-1 pl-5">
            {omitted.map((o) => (
              <li key={`${o.title}|${o.reason}`} className="wrap-anywhere">
                «{o.title}»: {o.reason}
              </li>
            ))}
          </ul>
        </Callout>
      )}

      <table className="w-full text-left text-sm">
        <caption className="sr-only">Что изменится на этом устройстве</caption>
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
                {label === 'Испытания' && plan.add.running > 0 && (
                  <span className="block text-xs font-normal text-ink-muted">незавершённых: {plan.add.running}</span>
                )}
              </th>
              <td className="py-2.5 pr-3 text-right font-semibold">{add}</td>
              <td className="py-2.5 text-right text-ink-soft">{same}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {blocked.length > 0 && (
        <Callout tone="danger" role="alert" title={`Не восстановится: ${n(blocked.length, ['инструкция', 'инструкции', 'инструкций'])}`}>
          <ul className="grid gap-2">
            {blocked.map((entry) => (
              <li key={entry.instructionId} className="wrap-anywhere">
                <span className="font-semibold">«{entry.title}»</span>
                <ul className="list-disc pl-5">
                  {entry.plan.conflicts.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
          <p>
            Эти записи на устройстве расходятся с копией. Они не перезаписываются: разберитесь, какая версия верная.
            Остальные инструкции можно восстановить.
          </p>
        </Callout>
      )}

      {plan.repairImages.length > 0 && (
        <Callout tone="warning" title="Изображения на этом устройстве повреждены" data-media-repair>
          <p>
            {plan.repairImages.length === 1
              ? 'Одно изображение на этом устройстве повреждено.'
              : `Повреждённых изображений на этом устройстве: ${plan.repairImages.length}.`}{' '}
            В копии есть их исправная копия. После восстановления изображения снова будут целыми. Тексты и опубликованные
            версии не изменятся.
          </p>
        </Callout>
      )}

      {(plan.waitingVersions > 0 || plan.mediaConflicts > 0) && (
        <Callout title="Изображения">
          {plan.waitingVersions > 0 && (
            <p>
              {n(plan.waitingVersions, ['версия ждёт', 'версии ждут', 'версий ждут'])} изображений из других частей копии. Версия
              появится, когда все её изображения будут на устройстве: сначала восстановите части с изображениями.
            </p>
          )}
          {plan.mediaConflicts > 0 && (
            <p>
              {n(plan.mediaConflicts, ['изображение', 'изображения', 'изображений'])} в копии расходятся с сохранёнными на этом
              устройстве и не записываются. Записи, которые на них ссылаются, не восстановятся.
            </p>
          )}
        </Callout>
      )}

      {notices.map((entry) => (
        <Callout key={entry.instructionId} title={`«${entry.title}»`}>
          {entry.plan.notices.map((notice) => (
            <p key={notice}>{notice}</p>
          ))}
          {entry.plan.staleDraft && (
            <details className="grid gap-2">
              <summary className="min-h-11 cursor-pointer content-center font-semibold">
                Текст черновика (действий: {entry.plan.staleDraft.draft.steps.length})
              </summary>
              <ol className="grid list-decimal gap-1 pl-6 text-sm">
                {entry.plan.staleDraft.draft.steps.map((step, i) => (
                  <li key={i} className="wrap-anywhere">
                    {step.text || '—'}
                  </li>
                ))}
              </ol>
            </details>
          )}
        </Callout>
      ))}

      {!changes && (
        <Callout role="status" title="Добавлять нечего">
          <p>
            {blocked.length > 0
              ? 'Всё, что можно восстановить из этого файла, уже есть на устройстве.'
              : 'Всё из этого файла уже есть на устройстве. Повторное восстановление ничего не изменит.'}
          </p>
        </Callout>
      )}

      <div className="flex flex-col gap-2 sm:flex-row">
        {changes && (
          <Button variant="primary" size="lg" onClick={onRestore} disabled={saving}>
            {saving ? 'Восстанавливаем…' : 'Восстановить'}
          </Button>
        )}
        <Button size="lg" variant="quiet" onClick={onCancel} disabled={saving}>
          Выбрать другой файл
        </Button>
      </div>
    </div>
  )
}
