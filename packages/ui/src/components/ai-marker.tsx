import { cn } from '../lib/utils'

/** The four-point star the boards draw for AI (AskVento, Capabilities & AI components). */
export function AiStar({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn('size-2.5 shrink-0', className)}>
      <path d="M12 2l2.2 7.8L22 12l-7.8 2.2L12 22l-2.2-7.8L2 12l7.8-2.2z" fill="currentColor" />
    </svg>
  )
}

/**
 * The one AI marker (star + "AI", decision 0022 and DESIGN-NOTES *AI*): only on what AI
 * produced or on the door to an AI feature (Ask). AI tokens in both themes; the word is real
 * text, so it is read out ("AI") and never colour alone.
 */
export function AiMarker({ className, label = 'AI' }: { className?: string; label?: string }) {
  return (
    <span
      data-slot="ai-marker"
      className={cn(
        'inline-flex shrink-0 select-none items-center gap-[3px] whitespace-nowrap rounded-full border border-ai-border bg-ai-bg py-px pr-[7px] pl-[5px] align-middle font-bold text-[10px] text-ai leading-4 tracking-[0.05em]',
        className,
      )}
    >
      {/* Important: rows that size and tint every icon (⌘K, More) must not restyle the star. */}
      <AiStar className="size-2.5! text-ai!" />
      {label}
    </span>
  )
}
