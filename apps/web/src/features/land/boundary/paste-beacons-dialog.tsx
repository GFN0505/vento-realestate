import { type Beacon, parsePastedBeacons } from '@vento/shared'
import { XIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  BOUNDARY_COPY,
  foundLine,
  replaceBody,
  replaceConfirm,
  replaceTitle,
} from './boundary-words'

/** More than this and the list of row problems says "and N more". */
const ROW_PROBLEMS_SHOWN = 4

/**
 * Paste from Excel, and pasting a table straight into a grid cell, in one flow: readable text
 * fills the grid at once (asking first when it would replace beacons already there); text with
 * problems opens the dialog with them listed by row, so they can be fixed in place.
 */
export function usePasteBeacons({
  existingCount,
  onApply,
}: {
  /** Beacons in the grid now: pasting over them asks first. */
  existingCount: number
  onApply: (beacons: Beacon[]) => void
}) {
  const [dialog, setDialog] = useState<{ open: boolean; text: string; key: number }>({
    open: false,
    text: '',
    key: 0,
  })
  const [replacing, setReplacing] = useState<Beacon[] | null>(null)

  const use = (beacons: Beacon[]) => {
    if (existingCount > 0) setReplacing(beacons)
    else onApply(beacons)
  }
  const openWith = (text: string) => setDialog((d) => ({ open: true, text, key: d.key + 1 }))

  return {
    open: () => openWith(''),
    /** A table pasted into a cell. */
    pasteText: (text: string) => {
      const parsed = parsePastedBeacons(text)
      if (parsed.errors.length === 0 && parsed.beacons.length > 0) use(parsed.beacons)
      else openWith(text)
    },
    dialog: (
      <>
        <PasteBeaconsDialog
          key={dialog.key}
          open={dialog.open}
          initialText={dialog.text}
          onOpenChange={(open) => setDialog((d) => ({ ...d, open }))}
          onUse={(beacons) => {
            setDialog((d) => ({ ...d, open: false }))
            use(beacons)
          }}
        />
        <ConfirmDialog
          open={replacing !== null}
          onOpenChange={(open) => !open && setReplacing(null)}
          title={replaceTitle(existingCount)}
          confirmLabel={replaceConfirm}
          onConfirm={() => {
            if (replacing) onApply(replacing)
            setReplacing(null)
          }}
        >
          {replaceBody(replacing?.length ?? 0)}
        </ConfirmDialog>
      </>
    ),
  }
}

type DialogProps = {
  open: boolean
  initialText: string
  onOpenChange: (open: boolean) => void
  onUse: (beacons: Beacon[]) => void
}

export function PasteBeaconsDialog({ open, initialText, onOpenChange, onUse }: DialogProps) {
  const id = useId()
  const [text, setText] = useState(initialText)
  const parsed = parsePastedBeacons(text)
  const problems = parsed.errors
  const ready = parsed.beacons.length > 0 && problems.length === 0
  const more = problems.length - ROW_PROBLEMS_SHOWN

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Its own close, 44 px on phones; the shared dialog's is 32 px everywhere (land only). */}
      <DialogContent className="max-w-[560px]" showCloseButton={false}>
        <DialogClose className="vento-dialog-close" aria-label="Close">
          <XIcon aria-hidden />
        </DialogClose>
        <DialogHeader>
          <DialogTitle>{BOUNDARY_COPY.paste}</DialogTitle>
          <DialogDescription>{BOUNDARY_COPY.pasteHint}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            // Portaled, but React still bubbles it to the sheet's form, which would save.
            event.stopPropagation()
            if (ready) onUse(parsed.beacons)
          }}
        >
          <DialogBody>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-text`}>{BOUNDARY_COPY.pasteLabel}</Label>
              <Textarea
                id={`${id}-text`}
                name="beacon-table"
                rows={7}
                value={text}
                onChange={(e) => setText(e.target.value)}
                spellCheck={false}
                autoCapitalize="off"
                autoComplete="off"
                aria-invalid={problems.length > 0 || undefined}
                aria-describedby={`${id}-result`}
                placeholder={'SC/LA 4410\t587580.67\t714953.05'}
                className="font-mono text-[13px]"
              />
            </div>
            <div id={`${id}-result`} aria-live="polite" className="min-h-5 text-[13px]">
              {problems.length > 0 ? (
                <ul className="flex flex-col gap-0.5 text-destructive">
                  {problems.slice(0, ROW_PROBLEMS_SHOWN).map((problem) => (
                    <li key={problem}>{problem}</li>
                  ))}
                  {more > 0 && <li>and {more} more</li>}
                </ul>
              ) : parsed.beacons.length > 0 ? (
                <p className="text-muted-foreground">{foundLine(parsed.beacons.length)}</p>
              ) : null}
            </div>
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
              className="max-md:h-11"
            >
              Cancel
            </Button>
            <Button type="submit" disabled={!ready} className="max-md:h-11">
              {BOUNDARY_COPY.pasteUse}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
