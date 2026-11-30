import { createFileRoute, redirect } from '@tanstack/react-router'
import { firstProjectAllowed } from '@/features/onboarding/first-project-allowed'
import { OnboardingLayout } from '@/features/onboarding/onboarding-layout'
import { ProjectStep } from '@/features/onboarding/project-step'

// Step 3 of setup: optional, so it isn't one of the server's required next steps. A typed or
// old link goes Home when the step isn't for this person (the same checks as setup's last step).
export const Route = createFileRoute('/_app/onboarding_/project')({
  beforeLoad: ({ context }) => {
    if (!firstProjectAllowed(context.me)) throw redirect({ to: '/', replace: true })
  },
  component: () => (
    <OnboardingLayout step={3} withProject>
      <ProjectStep />
    </OnboardingLayout>
  ),
})
