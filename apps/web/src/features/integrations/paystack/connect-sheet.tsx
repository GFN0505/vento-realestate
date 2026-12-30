import { Link } from '@tanstack/react-router'
import type { PaystackCompanyCard } from '@vento/shared'
import { PAYSTACK_UNAVAILABLE_MESSAGE } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { hasFinePointer } from '@vento/ui/lib/pointer'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { LoaderCircleIcon, PlugIcon, PlusIcon } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { ConnectFields } from './connect-fields'
import { ConnectResult } from './connect-result'
import { ConnectSend } from './connect-send'
import { INTEGRATIONS_COPY } from './integrations-words'
import { useConnect } from './use-connect'
import { useConnectPreview } from './use-connect-preview'

export type ConnectSheetProps = {
  open: boolean
  card: PaystackCompanyCard | null
  onClose: () => void
}

/**
 * Connect Paystack, also Change keys (Finance edit; plan §7, no board): the secret key and where
 * it settles, **Test connection**, what the test found, then **Send for approval**. The key lives
 * only in this sheet's field until it's tested, and is gone from memory once it works or the
 * sheet closes. A tested connection left unsent is discarded on close.
 */
export function ConnectSheet({ open, card, onClose }: ConnectSheetProps) {
  const guard: Guard = useRef(null)
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => !next && (!guard.current || guard.current()) && onClose()}
    >
      {open && card && <Body card={card} guard={guard} onClose={onClose} />}
    </Sheet>
  )
}

type BodyProps = { card: PaystackCompanyCard; guard: Guard; onClose: () => void }

function Body({ card, guard, onClose }: BodyProps) {
  const id = useId()
  const online = useOnline()
  const live = card.connection?.status === 'live' ? card.connection : null
  const options = card.settlementOptions
  const initial =
    options.find((o) => o.id === live?.settlesTo.id)?.id ??
    (options.length === 1 ? (options[0]?.id ?? '') : '')
  const [secretKey, setSecretKey] = useState('')
  const [settlement, setSettlement] = useState(initial)
  // Sent: the sheet closes without asking (set once the guard below exists).
  const sent = useRef(onClose)
  const connect = useConnect(card.entity.id, () => sent.current())
  const { result, problems, pending } = connect
  const leave = () => {
    connect.discard()
    onClose()
  }
  const discard = useDiscard(secretKey.trim() !== '' || result !== null, guard, leave, 'sheet')
  sent.current = () => {
    discard.saved()
    onClose()
  }
  const settlesTo = options.find((o) => o.id === settlement)?.label ?? ''
  const affected = live
    ? live.virtualAccounts.active + live.virtualAccounts.pending + live.virtualAccounts.failed
    : 0

  const preview = useConnectPreview(card.entity.id, result !== null)

  async function test() {
    const out = await connect.test(secretKey, settlement)
    // Tested: the server holds the key, sealed; this sheet forgets it now, and focus moves to
    // what comes next (Send for approval, or the only owner's Connect Paystack).
    if (out === true) {
      setSecretKey('')
      requestAnimationFrame(() => document.getElementById(`${id}-send`)?.focus())
    } else if (out) document.getElementById(`${id}-${out}`)?.focus()
  }
  const noBank = options.length === 0

  return (
    <SheetFrame
      title={live ? INTEGRATIONS_COPY.changeKeys : INTEGRATIONS_COPY.connect}
      description={card.entity.name}
      lead={<PlugIcon aria-hidden className="size-5 text-muted-foreground" />}
      onOpenAutoFocus={(event) => {
        event.preventDefault()
        if (hasFinePointer()) document.getElementById(`${id}-key`)?.focus()
      }}
      // Integrations puts focus back on what opened the sheet (useReturnFocus).
      onCloseAutoFocus={(event) => event.preventDefault()}
      footer={
        result ? (
          <ConnectSend
            id={`${id}-send`}
            card={card}
            settlesTo={settlesTo}
            result={result}
            connect={connect}
            preview={preview}
            onCancel={discard.cancel}
          />
        ) : (
          <>
            <SaveErrorAlert error={connect.error} />
            {problems.unavailable && (
              <p role="alert" className="text-[13px] text-status-rose-fg">
                {PAYSTACK_UNAVAILABLE_MESSAGE}
              </p>
            )}
            {!online && (
              <p className="text-[13px] text-muted-foreground">{INTEGRATIONS_COPY.offline}</p>
            )}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={discard.cancel}
                disabled={pending !== null}
                className="max-md:h-11"
              >
                Cancel
              </Button>
              {noBank ? (
                <Button asChild className="max-md:h-11 max-md:flex-1">
                  <Link
                    to="/finance/bank-accounts"
                    search={{ entity: card.entity.id, account: 'new' }}
                  >
                    <PlusIcon aria-hidden />
                    {INTEGRATIONS_COPY.addBankAccount}
                  </Link>
                </Button>
              ) : (
                <Button
                  type="button"
                  onClick={() => void test()}
                  disabled={pending !== null || !online}
                  aria-busy={pending === 'test' || undefined}
                  className="max-md:h-11 max-md:flex-1"
                >
                  {pending === 'test' && <LoaderCircleIcon aria-hidden className="animate-spin" />}
                  {pending === 'test'
                    ? INTEGRATIONS_COPY.testing
                    : problems.unavailable
                      ? INTEGRATIONS_COPY.tryAgain
                      : INTEGRATIONS_COPY.test}
                </Button>
              )}
            </div>
          </>
        )
      }
    >
      {result ? (
        <ConnectResult
          out={result}
          settlesTo={settlesTo}
          buyersAffected={affected}
          chain={preview.chain}
          onAgain={connect.again}
          disabled={pending !== null}
        />
      ) : (
        // No form: a submitted form is what browsers offer to save as a password.
        <div className="flex flex-col gap-4">
          <ConnectFields
            id={id}
            company={card.entity.name}
            onEnter={() => void test()}
            secretKey={secretKey}
            onKey={setSecretKey}
            settlement={settlement}
            onSettlement={(next) => {
              setSettlement(next)
              connect.setProblem('settlement', undefined)
            }}
            options={options}
            problems={problems}
            onProblem={connect.setProblem}
            disabled={pending !== null}
          />
        </div>
      )}
      {discard.dialog}
    </SheetFrame>
  )
}
