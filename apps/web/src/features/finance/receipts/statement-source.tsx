import { Link } from '@tanstack/react-router'
import { dueDateText, type ReceiptStatementLine } from '@vento/shared'
import { seesStatements } from '@/features/finance/statements/statement-access'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'

/** "From Wema ··6789 statement · 28 Dec 2026" (plan §7), linked to the statement when it opens. */
export const statementSourceText = (s: ReceiptStatementLine) =>
  `From ${s.account} statement · ${dueDateText(s.lineOn)}`

/**
 * A receipt made from a bank statement line (Finance slice 14): where it came from, a link to
 * the statement's matching page with `finance.bank_import`, otherwise the words alone.
 */
export function StatementSource({ line }: { line: ReceiptStatementLine }) {
  const opens = seesStatements(useEffectiveAccess())
  const text = statementSourceText(line)
  if (!opens) return <p className="text-[13px] text-muted-foreground tabular-nums">{text}</p>
  return (
    <p className="text-[13px] tabular-nums">
      <Link
        to="/finance/bank-accounts/statements/$statementId"
        params={{ statementId: line.statementId }}
        search={(prev) => ({ entity: prev.entity })}
        preload="intent"
        className="rounded-sm text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
      >
        {text}
      </Link>
    </p>
  )
}
