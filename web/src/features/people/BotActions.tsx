import { useQuery } from '@tanstack/react-query'
import { Eye, KeyRound, Send } from 'lucide-react'
import * as React from 'react'
import { Button } from '@/components/ui/button'
import { NativeSelect } from '@/components/ui/input'
import { Spinner } from '@/components/ui/feedback'
import { CodeBlock } from '@/components/ui/code-block'
import { errorMessage } from '@/lib/api/client'
import { cn } from '@/lib/utils'
import { previewPayload, sampleItemsQuery, testPerson, type Person, type WebhookPreview, type WebhookTest } from './api'

/** prettyBody formats a JSON body for reading; anything that is not JSON is shown as received. */
export function prettyBody(body: string): string {
  try {
    return JSON.stringify(JSON.parse(body), null, 2)
  } catch {
    return body
  }
}

/** headerLines renders headers as they appear on the wire, one per line. */
export function headerLines(h: Record<string, string>): string {
  return Object.entries(h)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n')
}

type TestState = { state: 'idle' } | { state: 'running' } | { state: 'done'; r: WebhookTest } | { state: 'failed'; message: string }
type PreviewState = { state: 'idle' } | { state: 'loading' } | { state: 'done'; p: WebhookPreview } | { state: 'failed'; message: string }

/** BotActions: send a test, preview the exact payload and rotate the secret. Results stay on screen only. */
export function BotActions({ person, onRotate }: { person: Person; onRotate: () => void }) {
  const [test, setTest] = React.useState<TestState>({ state: 'idle' })
  const [preview, setPreview] = React.useState<PreviewState>({ state: 'idle' })
  const [itemId, setItemId] = React.useState('')
  const [open, setOpen] = React.useState(false)
  const items = useQuery({ ...sampleItemsQuery, enabled: open })

  const runTest = async () => {
    setTest({ state: 'running' })
    try {
      setTest({ state: 'done', r: await testPerson(person) })
    } catch (e) {
      setTest({ state: 'failed', message: errorMessage(e) })
    }
  }
  const runPreview = React.useCallback(
    async (id: string) => {
      setPreview({ state: 'loading' })
      try {
        setPreview({ state: 'done', p: await previewPayload(person, id || undefined) })
      } catch (e) {
        setPreview({ state: 'failed', message: errorMessage(e) })
      }
    },
    [person],
  )

  return (
    <section aria-labelledby="bot-actions" className="flex flex-col gap-3">
      <h3 id="bot-actions" className="text-section text-primary">
        Test and secret
      </h3>
      <div className="flex flex-wrap gap-2">
        <Button size="md" className="pointer-coarse:h-11" onClick={() => void runTest()} disabled={test.state === 'running'}>
          <Send aria-hidden="true" /> Send test
        </Button>
        <Button
          size="md"
          className="pointer-coarse:h-11"
          aria-expanded={open}
          onClick={() => {
            const next = !open
            setOpen(next)
            if (next && preview.state === 'idle') void runPreview(itemId)
          }}
        >
          <Eye aria-hidden="true" /> Preview payload
        </Button>
        <Button size="md" className="pointer-coarse:h-11" onClick={onRotate}>
          <KeyRound aria-hidden="true" /> Rotate secret
        </Button>
      </div>
      <p className="text-meta font-normal text-muted">Signing secrets are shown only here, once. Assistants connected over MCP cannot read or rotate them.</p>

      <div aria-live="polite">
        {test.state === 'running' && (
          <p className="flex items-center gap-2 text-[13px] text-muted">
            <Spinner label="Sending test" /> Sending a signed test request…
          </p>
        )}
        {test.state === 'done' && (
          <p
            data-testid="test-result"
            className={cn(
              'rounded-md border px-3 py-2 text-[13px] leading-5',
              test.r.ok ? 'border-location/30 bg-location-soft text-location-fg' : 'border-urgent/30 bg-urgent-soft text-urgent-fg',
            )}
          >
            <span className="font-medium">{test.r.ok ? 'Receiver accepted the test' : 'Test failed'}</span>
            <span className="font-mono text-[12px]">
              {' · '}
              {test.r.status_code != null ? `HTTP ${test.r.status_code}` : 'no response'}
              {' · '}
              {test.r.latency_ms} ms
            </span>
            {test.r.error && <span className="block text-secondary">{test.r.error}</span>}
          </p>
        )}
        {test.state === 'failed' && <p className="rounded-md border border-urgent/30 bg-urgent-soft px-3 py-2 text-[13px] text-urgent-fg">{test.message}</p>}
      </div>

      {open && (
        <div className="flex flex-col gap-3 rounded-lg border border-subtle bg-canvas p-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="preview-item" className="text-meta text-secondary">
              Preview with
            </label>
            <NativeSelect
              id="preview-item"
              value={itemId}
              onChange={(e) => {
                setItemId(e.target.value)
                void runPreview(e.target.value)
              }}
            >
              <option value="">Sample item</option>
              {(items.data ?? []).map((it) => (
                <option key={it.id} value={it.id}>
                  {it.title}
                </option>
              ))}
            </NativeSelect>
          </div>
          {preview.state === 'loading' && (
            <p className="flex items-center gap-2 text-[13px] text-muted">
              <Spinner label="Loading preview" /> Building the payload…
            </p>
          )}
          {preview.state === 'failed' && (
            <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md border border-urgent/30 bg-urgent-soft px-3 py-2 text-[13px] text-urgent-fg">
              <span className="min-w-0 flex-1">{preview.message}</span>
              <Button size="md" className="pointer-coarse:h-11" onClick={() => void runPreview(itemId)}>
                Try again
              </Button>
            </div>
          )}
          {preview.state === 'done' && (
            <>
              <p className="text-meta font-normal text-muted">The exact request, except Orbit-Signature, which is added when sending. Header values you set show as [secret].</p>
              <CodeBlock caption={`${preview.p.method} · headers`} code={headerLines(preview.p.headers)} copyLabel="Copy headers" />
              <CodeBlock caption="Body · JSON, formatted for reading" code={prettyBody(preview.p.body)} copyLabel="Copy body" />
            </>
          )}
        </div>
      )}
    </section>
  )
}
