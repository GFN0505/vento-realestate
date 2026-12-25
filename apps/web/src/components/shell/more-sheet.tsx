import { Link } from '@tanstack/react-router'
import { useMe } from '@vento/ui/account/use-me'
import { AiMarker, AiStar } from '@vento/ui/components/ai-marker'
import { Avatar } from '@vento/ui/components/avatar'
import { cn } from '@vento/ui/lib/utils'
import { sheetRow } from '@vento/ui/shell/sheet-row'
import { ThemeSegments } from '@vento/ui/shell/theme-segments'
import { Badge } from '@vento/ui/ui/badge'
import { Sheet, SheetContent, SheetDescription, SheetHandle, SheetTitle } from '@vento/ui/ui/sheet'
import {
  CheckIcon,
  ChevronRightIcon,
  EyeIcon,
  KeyboardIcon,
  LockKeyholeIcon,
  LogOutIcon,
} from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { openAsk, useCanAsk } from '@/features/ask/ask-entry'
import { useSwitchOrganization } from '@/features/organization/switch-organization'
import { canPreview, useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { moreItems, type NavTag, navTag } from '@/features/shell/nav'
import { navHref } from '@/features/shell/nav-paths'
import { shellUi } from '@/features/shell/shell-ui'
import { useShellActions } from '@/features/shell/use-shell-actions'
import { CountPill, useApprovalsWaiting, waitingWords } from './approvals-count'
import { PreviewRolesSheet } from './preview-roles-sheet'

type Props = { open: boolean; onOpenChange: (open: boolean) => void }

/** Phones: the rest of the role's modules and the account menu (spec "More"). */
export function MoreSheet({ open, onOpenChange }: Props) {
  const me = useMe()
  const access = useEffectiveAccess()
  const actions = useShellActions()
  const switchOrganization = useSwitchOrganization()
  const [view, setView] = useState<'main' | 'preview'>('main')
  const close = () => onOpenChange(false)
  const modules = moreItems(access, access.roleKey)
  const waiting = useApprovalsWaiting()
  const canAsk = useCanAsk()

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next)
        if (!next) setView('main')
      }}
    >
      <SheetContent
        side="bottom"
        className="gap-1 overflow-y-auto px-3 pb-[max(1rem,env(safe-area-inset-bottom))]"
      >
        <SheetHandle />
        <SheetTitle className="sr-only">More</SheetTitle>
        <SheetDescription className="sr-only">
          Modules, organization, theme and your account
        </SheetDescription>
        {view === 'preview' ? (
          <PreviewRolesSheet onBack={() => setView('main')} onDone={close} />
        ) : (
          <>
            <div className="flex items-center gap-3 px-3 pt-2 pb-3 pr-14">
              <Avatar name={me.user.name} className="size-10 text-sm" />
              <div className="min-w-0">
                <p className="truncate font-semibold text-[15px]">{me.user.name}</p>
                <p className="truncate text-muted-foreground text-xs">
                  {me.member ? `${me.member.role.name} · ` : ''}
                  {me.user.email}
                </p>
              </div>
            </div>
            {canAsk && (
              <button
                type="button"
                className={sheetRow}
                onClick={() => {
                  close()
                  openAsk()
                }}
              >
                <AiStar className="size-4! text-ai!" />
                <span className="flex-1">Ask</span>
                <AiMarker />
              </button>
            )}
            <Link to="/settings/security" onClick={close} className={cn(sheetRow, 'mb-1')}>
              <LockKeyholeIcon aria-hidden />
              <span className="flex-1">My security</span>
              <ChevronRightIcon aria-hidden />
            </Link>
            {modules.length > 0 && (
              <Section title="Modules">
                {modules.map((item) => (
                  <Link key={item.key} to={navHref(item.to)} onClick={close} className={sheetRow}>
                    <item.icon aria-hidden strokeWidth={1.8} />
                    <span className="flex-1 truncate">
                      {item.label}
                      {item.key === 'approvals' && waiting > 0 && (
                        <span className="sr-only">, {waitingWords(waiting)}</span>
                      )}
                    </span>
                    {item.key === 'approvals' && <CountPill count={waiting} />}
                    <NavTagBadge tag={navTag(access, item)} />
                  </Link>
                ))}
              </Section>
            )}
            {me.organizations.length > 1 && (
              <Section title="Organizations">
                {me.organizations.map((org) => (
                  <button
                    key={org.id}
                    type="button"
                    disabled={switchOrganization.isPending}
                    onClick={() =>
                      org.id !== me.organization?.id &&
                      switchOrganization.mutate({ organizationId: org.id })
                    }
                    aria-current={org.id === me.organization?.id ? 'true' : undefined}
                    className={sheetRow}
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate font-medium">{org.name}</span>
                      <span className="text-muted-foreground text-xs">{org.roleName}</span>
                    </span>
                    {org.id === me.organization?.id && (
                      <CheckIcon aria-label="Current" className="text-brand!" />
                    )}
                  </button>
                ))}
              </Section>
            )}
            <Section title="Theme">
              <ThemeSegments />
            </Section>
            <div className="mt-2 flex flex-col border-t pt-2">
              {canPreview(me) && (
                <button type="button" className={sheetRow} onClick={() => setView('preview')}>
                  <EyeIcon aria-hidden />
                  <span className="flex-1">Preview as role</span>
                  <ChevronRightIcon aria-hidden />
                </button>
              )}
              <button
                type="button"
                className={cn(sheetRow, 'pointer-coarse:max-md:hidden')}
                onClick={() => {
                  close()
                  shellUi.open('shortcuts')
                }}
              >
                <KeyboardIcon aria-hidden />
                Keyboard shortcuts
              </button>
              <button
                type="button"
                className={sheetRow}
                onClick={() => {
                  close()
                  void actions.signOut()
                }}
              >
                <LogOutIcon aria-hidden />
                Sign out
              </button>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}

function NavTagBadge({ tag }: { tag: NavTag | null }) {
  if (tag === 'soon') return <Badge variant="outline">Soon</Badge>
  if (tag === 'early_access') return <Badge variant="brand">Early access</Badge>
  return null
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-0.5 border-t pt-2 pb-1">
      <h2 className="px-3 pt-1 pb-1 font-semibold text-[11px] text-muted-foreground uppercase tracking-[0.04em]">
        {title}
      </h2>
      {children}
    </section>
  )
}
