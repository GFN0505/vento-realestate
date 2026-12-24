import { useQueryClient } from '@tanstack/react-query'
import type { ProgressSave } from '@vento/shared'
import { toastApiError } from '@vento/ui/lib/api-errors'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { refreshProject } from '../projects-queries'
import { useProjectSave } from './use-project-save'

/** The 2-minute author Undo (plan §4): restores exactly what this save changed. */
export function undoToast(
  queryClient: ReturnType<typeof useQueryClient>,
  text: string,
  save: ProgressSave,
) {
  const undo = save.undo
  toast.success(text, {
    duration: undo ? Math.max(0, Date.parse(undo.until) - Date.now()) : undefined,
    action: undo
      ? {
          label: 'Undo',
          onClick: () =>
            void client.projects.progress
              .undo({ projectId: save.project.id, saveId: undo.saveId })
              .then((p) => {
                refreshProject(queryClient, p)
                toast.success('Change undone')
              }, toastApiError),
        }
      : undefined,
  })
}

/** Saves progress or a milestone marked done, with the author's Undo. */
export function useSaveProgress(projectId: string, onSaved: () => void) {
  const queryClient = useQueryClient()
  const save = useProjectSave(projectId)
  return {
    ...save,
    run: (call: () => Promise<ProgressSave>, text: string) =>
      save.run(call, (saved) => {
        refreshProject(queryClient, saved.project)
        undoToast(queryClient, text, saved)
        onSaved()
      }),
  }
}
