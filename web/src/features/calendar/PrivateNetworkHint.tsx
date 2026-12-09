import { Info } from 'lucide-react'

/** PrivateNetworkHint explains the server's refusal of private, loopback and link-local addresses. */
export function PrivateNetworkHint() {
  return (
    <div className="-mt-2 flex items-start gap-2 rounded-md border border-subtle bg-canvas px-3 py-2.5 text-[13px] leading-5 text-muted">
      <Info className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
      <div className="min-w-0">
        <p>
          Orbit does not connect to servers on private networks unless the operator allows the range. For a server on your home network, add it to{' '}
          <code className="font-mono text-secondary">calendar.allowed_cidrs</code> and restart Orbit:
        </p>
        <pre className="mt-2 rounded-md border border-subtle bg-surface px-3 py-2 font-mono text-[12px] leading-5 break-all whitespace-pre-wrap text-secondary">
          {'calendar:\n  allowed_cidrs: ["192.168.1.0/24"]'}
        </pre>
      </div>
    </div>
  )
}
