import { Button } from '@vento/ui/ui/button'
import { CheckIcon, CopyIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { INTEGRATIONS_COPY } from './integrations-words'

type Props = {
  text: string
  /** The toast once copied: "Webhook address copied". */
  done: string
  /** Names what is copied for screen readers: "Copy webhook address". */
  label: string
  /** The button's words instead of "Copy": "Copy payment link". */
  caption?: string
  className?: string
}

/**
 * **Copy** (the share-link sheet's): the tick shows for 2 seconds and the toast says what was
 * copied. A refused clipboard (an old browser, a denied permission) says to copy by hand.
 */
export function CopyButton({ text, done, label, caption, className }: Props) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2_000)
    return () => clearTimeout(timer)
  }, [copied])
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      toast.success(done)
    } catch {
      toast.error(INTEGRATIONS_COPY.copyFailed)
    }
  }
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => void copy()}
      aria-label={label}
      className={className}
    >
      {copied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
      {copied ? INTEGRATIONS_COPY.copied : (caption ?? INTEGRATIONS_COPY.copy)}
    </Button>
  )
}
