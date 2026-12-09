import { KeyRound, TriangleExclamationPoint } from 'lucide-react'
import * as React from 'react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { CodeBlock, CopyButton } from '@/components/ui/code-block'
import { VERIFY_LANGS, verifySnippet, type VerifyLang } from './snippets'

/**
 * SecretPanel shows a signing secret exactly once, with a copy button and the
 * receiver snippets filled in. The secret lives in the parent's component
 * state; nothing here stores it.
 */
export function SecretPanel({ handle, secret, rotated }: { handle: string; secret: string; rotated?: boolean }) {
  const [lang, setLang] = React.useState<VerifyLang>('go')
  return (
    <section aria-label="Signing secret" className="flex flex-col gap-3 rounded-lg border border-location/40 bg-surface p-3.5">
      <div className="flex items-start gap-2">
        <KeyRound className="mt-0.5 size-4 shrink-0 text-location-fg" strokeWidth={1.75} aria-hidden="true" />
        <div className="min-w-0 text-[13px] leading-5">
          <p className="font-medium text-primary">{rotated ? `New signing secret for @${handle}` : `Signing secret for @${handle}`}</p>
          <p className="text-secondary">
            Copy it now and store it in your receiver. Orbit cannot show it again{rotated ? '' : '; rotate it if you lose it'}. Assistants connected over MCP never see signing secrets.
            {rotated && ' The old secret keeps working for 24 hours, so you can switch over without dropping deliveries.'}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
        <code aria-label="Signing secret value" className="min-w-0 flex-1 rounded-md border border-default bg-canvas px-3 py-2 font-mono text-[13px] leading-5 break-all text-primary select-all">
          {secret}
        </code>
        <CopyButton text={secret} label="Copy secret" done="Secret copied" />
      </div>
      <p className="flex items-start gap-1.5 text-meta font-normal text-secondary">
        <TriangleExclamationPoint className="mt-px size-3.5 shrink-0 text-time-fg" strokeWidth={1.75} aria-hidden="true" />
        This disappears when you close this panel.
      </p>
      <div>
        <p className="mb-1 text-meta text-secondary">Verify the signature in your receiver</p>
        <Tabs value={lang} onValueChange={(v) => setLang(v as VerifyLang)}>
          <TabsList aria-label="Language">
            {VERIFY_LANGS.map((l) => (
              <TabsTrigger key={l.id} value={l.id} className="pointer-coarse:h-11">
                {l.label}
              </TabsTrigger>
            ))}
          </TabsList>
          {VERIFY_LANGS.map((l) => (
            <TabsContent key={l.id} value={l.id} className="pt-3">
              <CodeBlock caption={l.caption} code={verifySnippet(l.id, secret)} copyLabel={`Copy ${l.label} snippet`} />
            </TabsContent>
          ))}
        </Tabs>
      </div>
    </section>
  )
}
