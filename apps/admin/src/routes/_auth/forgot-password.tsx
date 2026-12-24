import { createFileRoute, Link } from '@tanstack/react-router'
import { authClient } from '@vento/ui/account/auth-client'
import { RequestLinkForm } from '@vento/ui/account/sign-in/request-link-form'
import { AuthFootnote, AuthHeader } from '@vento/ui/components/auth/auth-layout'
import { FormAlert } from '@vento/ui/components/auth/form-alert'
import { useState } from 'react'
import { StaffAuthLayout } from '@/features/auth/staff-auth-layout'
import { useConsoleTitle } from '@/features/shell/use-console-title'

export const Route = createFileRoute('/_auth/forgot-password')({
  component: ForgotPasswordPage,
})

/** Board ForgotPassword, at the staff door. The reply never says whether an account exists. */
function ForgotPasswordPage() {
  const [sentTo, setSentTo] = useState<string | null>(null)
  useConsoleTitle('Reset your password')
  return (
    <StaffAuthLayout>
      <AuthHeader title="Reset your password">
        Enter your staff email and we'll send a reset link.
      </AuthHeader>
      <RequestLinkForm
        submitLabel={sentTo ? 'Send again' : 'Send reset link'}
        pendingLabel="Sending…"
        send={(email) => authClient.requestPasswordReset({ email, redirectTo: '/reset-password' })}
        onSent={setSentTo}
      />
      {sentTo && (
        <FormAlert variant="success" title="Check your email.">
          If an account exists for {sentTo}, a link is on its way. It expires in 30 minutes.
        </FormAlert>
      )}
      <AuthFootnote>
        <Link to="/sign-in">Back to sign in</Link>
      </AuthFootnote>
    </StaffAuthLayout>
  )
}
