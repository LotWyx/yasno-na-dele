import { useState } from 'react'
import { requestLeave } from '../../app/leaveGuard'
import { navigate, paths } from '../../app/router'
import { db } from '../../db/database'
import { createInstruction } from '../../db/repository'
import { mutate } from '../../stores/libraryStore'
import { toast } from '../../stores/toastStore'

/** Создаёт пустую инструкцию и открывает её редактор. */
export function useCreateInstruction() {
  const [busy, setBusy] = useState(false)
  const create = async () => {
    if (busy) return
    // Сначала — разрешение уйти с текущего экрана, иначе новая запись появится зря.
    if (!(await requestLeave())) return
    setBusy(true)
    try {
      const { instruction } = await mutate(() => createInstruction(db))
      navigate(paths.editor(instruction.id))
    } catch {
      toast.error('Не удалось создать инструкцию: браузер не дал записать данные. Проверьте, не включён ли приватный режим.')
    } finally {
      setBusy(false)
    }
  }
  return { create, busy }
}
