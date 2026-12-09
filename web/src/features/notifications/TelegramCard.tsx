import * as React from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ExternalLink, Link2, MessageCircle, Send } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { ErrorState, Skeleton, Spinner } from '@/components/ui/feedback'
import { withReauth } from '@/features/auth/reauth'
import { CopyButton } from '@/components/ui/code-block'
import { Meta, SettingsList, SettingsRow, SettingsSection } from '@/features/settings/SettingsPage'
import { announce } from '@/lib/announce'
import { ApiError, errorMessage } from '@/lib/api/client'
import { formatDate } from '@/lib/format'
import { can, useSession } from '@/lib/session'
import { countdown, createTelegramLinkCode, deleteTelegramLink, notifyKeys, telegramDeepLink, telegramLinksQuery, telegramStatusQuery, type TelegramLink, type TelegramLinkCode } from './api'

/** TelegramCard: whether the bot runs here, linking a chat with a one-time code, and the linked chats. */
export function TelegramCard() {
  const qc = useQueryClient()
  const { data: s } = useSession()
  const canManage = can(s, 'tokens.manage')
  const [code, setCode] = React.useState<TelegramLinkCode>()
  const [linksAtStart, setLinksAtStart] = React.useState(0)
  const [creating, setCreating] = React.useState(false)
  const [unlinking, setUnlinking] = React.useState<TelegramLink>()
  // Poll while a code is on screen, until the chat is linked.
  const status = useQuery({ ...telegramStatusQuery, refetchInterval: code ? 3000 : false })
  const configured = status.data?.configured === true
  const links = useQuery({ ...telegramLinksQuery, enabled: configured })

  const refreshAll = React.useCallback(
    () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: notifyKeys.telegramLinks }),
        qc.invalidateQueries({ queryKey: notifyKeys.telegramStatus }),
        qc.invalidateQueries({ queryKey: notifyKeys.integrations }),
      ]),
    [qc],
  )

  const linkedCount = status.data?.link_count ?? 0
  React.useEffect(() => {
    if (code && linkedCount > linksAtStart) {
      setCode(undefined)
      announce('Telegram is linked. Reminders will arrive there.', 'success')
      void refreshAll()
    }
  }, [code, linkedCount, linksAtStart, refreshAll])

  const newCode = async () => {
    setCreating(true)
    try {
      const c = await withReauth(createTelegramLinkCode)
      setLinksAtStart(status.data?.link_count ?? 0)
      setCode(c)
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'reauth_required')) announce(errorMessage(e), 'error')
    } finally {
      setCreating(false)
    }
  }

  const unlink = async (l: TelegramLink) => {
    try {
      await deleteTelegramLink(l.id)
    } catch (e) {
      announce(errorMessage(e), 'error')
      throw e
    }
    announce('Telegram chat unlinked.')
    await refreshAll()
  }

  const bot = status.data?.bot_username
  return (
    <SettingsSection
      title="Telegram"
      description="Reminders in a private chat with your bot, with Done, Snooze 1h and Tomorrow buttons. Anything you send the bot lands in your Inbox."
    >
      {status.isPending && <Skeleton className="h-12 rounded-md" />}
      {status.isError && <ErrorState title="Could not load Telegram status" error={status.error} onRetry={() => void status.refetch()} className="py-8" />}
      {status.data && !configured && (
        <div className="flex items-start gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-elevated text-secondary">
            <Send className="size-4" strokeWidth={1.75} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1 text-[13px] leading-5 text-muted">
            <p className="text-item text-primary">Not set up on this server</p>
            <p className="mt-0.5">An administrator turns it on with a bot token from BotFather, then restarts Orbit:</p>
            <pre className="mt-2.5 rounded-md border border-subtle bg-canvas px-3 py-2.5 font-mono text-[12px] leading-5 break-all whitespace-pre-wrap text-secondary">
              {'telegram.enabled: true\nORBIT_TELEGRAM_BOT_TOKEN=…'}
            </pre>
            <p className="mt-1.5">
              Or put the token in a file named by <code className="font-mono text-secondary">telegram.bot_token_file</code>.
            </p>
          </div>
        </div>
      )}
      {status.data && configured && (
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-start gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-elevated text-accent-fg">
                <Send className="size-4" strokeWidth={1.75} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 text-item text-primary">
                  {bot ? <span className="truncate font-mono">@{bot}</span> : 'Telegram bot'}
                  {status.data.linked ? <Badge tone="location">Linked</Badge> : <Badge tone="time">Not linked</Badge>}
                </p>
                <Meta items={[status.data.mode === 'webhook' ? 'Webhook' : 'Polling', `${linkedCount} ${linkedCount === 1 ? 'chat' : 'chats'}`]} />
              </div>
            </div>
            {canManage && !code && (
              <Button variant={status.data.linked ? 'secondary' : 'primary'} size="lg" onClick={() => void newCode()} disabled={creating} className="w-full sm:w-auto">
                <Link2 aria-hidden="true" strokeWidth={1.75} /> {creating ? 'Creating code…' : status.data.linked ? 'Link another chat' : 'Link Telegram'}
              </Button>
            )}
          </div>
          {!canManage && <p className="text-[13px] leading-5 text-muted">Linking and unlinking chats needs the tokens.manage permission.</p>}
          {code && <LinkCodePanel code={code} bot={bot} onCancel={() => setCode(undefined)} onRenew={() => void newCode()} renewing={creating} />}
          {links.isPending && <Skeleton className="h-14 rounded-lg" />}
          {links.isError && <ErrorState title="Could not load linked chats" error={links.error} onRetry={() => void links.refetch()} className="py-8" />}
          {links.data && links.data.length > 0 && (
            <SettingsList label="Linked Telegram chats" className="bg-canvas">
              {links.data.map((l) => (
                <SettingsRow key={l.id}>
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-md bg-elevated text-secondary">
                      <MessageCircle className="size-4" strokeWidth={1.75} aria-hidden="true" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-item text-primary">{l.first_name || (l.username ? `@${l.username}` : 'Telegram chat')}</p>
                      <Meta items={[l.username && <span className="font-mono">@{l.username}</span>, `Linked ${formatDate(l.created_at)}`]} />
                    </div>
                  </div>
                  {canManage && (
                    <Button variant="danger" onClick={() => setUnlinking(l)} aria-label={`Unlink ${l.first_name || l.username || 'chat'}`} className="self-start pointer-coarse:h-11 sm:self-center">
                      Unlink
                    </Button>
                  )}
                </SettingsRow>
              ))}
            </SettingsList>
          )}
        </div>
      )}
      <ConfirmDialog
        open={!!unlinking}
        onOpenChange={(o) => !o && setUnlinking(undefined)}
        title={`Unlink ${unlinking?.first_name || (unlinking?.username ? `@${unlinking.username}` : 'this chat')}?`}
        description="The chat stops receiving reminders and can no longer add items or press buttons. You can link it again with a new code."
        confirmLabel="Unlink chat"
        tone="danger"
        onConfirm={() => (unlinking ? unlink(unlinking) : undefined)}
      />
    </SettingsSection>
  )
}

function useNow(active: boolean) {
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    if (!active) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [active])
  return now
}

function LinkCodePanel({ code, bot, onCancel, onRenew, renewing }: { code: TelegramLinkCode; bot?: string; onCancel: () => void; onRenew: () => void; renewing: boolean }) {
  const now = useNow(true)
  const left = countdown(code.expires_at, now)
  const command = `/start ${code.code}`
  const link = telegramDeepLink(code, bot)
  return (
    <div className="rounded-lg border border-accent/25 bg-accent-soft/40 p-4" aria-label="Telegram link code" role="group">
      <p className="text-[13px] leading-5 text-secondary">
        {link ? 'Open the bot in Telegram and press Start, or send it this message:' : `Send this message to ${bot ? `@${bot}` : 'the bot'} in a private chat:`}
      </p>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <code aria-label="Link command" className="flex min-h-11 min-w-0 flex-1 items-center rounded-md border border-default bg-canvas px-3 font-mono text-[15px] tracking-wide break-all text-primary sm:min-h-10">
          {command}
        </code>
        <CopyButton text={command} label="Copy command" done="Command copied" className="h-11 sm:h-10" />
      </div>
      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="flex items-center gap-2 text-[13px] text-muted" aria-live="polite">
          {left.expired ? (
            <span className="text-time-fg">This code expired.</span>
          ) : (
            <>
              <Spinner size={14} label="Waiting for Telegram" />
              <span>
                Waiting for your message · <span className="whitespace-nowrap">expires in <span className="font-mono text-secondary tabular">{left.text}</span></span>
              </span>
            </>
          )}
        </p>
        {/* Phones stack the primary action on top, nearest the thumb. */}
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button onClick={onCancel} className="pointer-coarse:h-11">
            Cancel
          </Button>
          {left.expired ? (
            <Button variant="primary" onClick={onRenew} disabled={renewing} className="pointer-coarse:h-11">
              {renewing ? 'Creating code…' : 'New code'}
            </Button>
          ) : (
            link && (
              <Button asChild variant="primary" className="pointer-coarse:h-11">
                <a href={link} target="_blank" rel="noreferrer">
                  <ExternalLink aria-hidden="true" strokeWidth={1.75} /> Open Telegram
                </a>
              </Button>
            )
          )}
        </div>
      </div>
    </div>
  )
}
