import { Button } from '@/components/ui/button'
import { CopyButton } from '@/components/ui/code-block'
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog'

const valueBox =
  'no-scrollbar flex min-h-8 min-w-0 flex-1 items-center overflow-x-auto rounded-md border border-default bg-canvas px-3 font-mono text-[13px] whitespace-nowrap text-primary pointer-coarse:min-h-11'

export interface IssuedSecret {
  name: string
  clientId: string
  /** Absent for public clients, which have no secret. */
  secret?: string
  rotated?: boolean
}

/** SecretDialog shows a new client secret once, with a copy button. */
export function SecretDialog({ issued, onClose }: { issued?: IssuedSecret; onClose: () => void }) {
  return (
    <Dialog open={!!issued} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={issued?.secret ? (issued.rotated ? 'Copy the new client secret' : 'Copy the client secret') : 'Client created'}
        description={
          issued?.secret
            ? 'This is the only time the secret is shown. Orbit keeps only a hash, so a lost secret cannot be recovered, only rotated.'
            : 'This is a public client: it has no secret and proves itself with PKCE. Give the app its client ID.'
        }
        size="lg"
      >
        {issued && (
          <div className="flex flex-col gap-4">
            <div>
              <p id="oauth-client-id-label" className="mb-1.5 text-meta text-secondary">
                Client ID
              </p>
              <div className="flex items-stretch gap-2">
                {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
                <code tabIndex={0} aria-labelledby="oauth-client-id-label" className={valueBox}>
                  {issued.clientId}
                </code>
                <CopyButton text={issued.clientId} label="Copy client ID" done="Client ID copied" />
              </div>
            </div>
            {issued.secret && (
              <div>
                <p id="oauth-client-secret-label" className="mb-1.5 text-meta text-secondary">
                  Client secret
                </p>
                <div className="flex items-stretch gap-2">
                  {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
                  <code tabIndex={0} aria-labelledby="oauth-client-secret-label" className={valueBox}>
                    {issued.secret}
                  </code>
                  <CopyButton text={issued.secret} label="Copy client secret" done="Client secret copied" />
                </div>
              </div>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
