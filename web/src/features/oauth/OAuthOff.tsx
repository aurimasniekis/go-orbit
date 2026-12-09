import { Plug } from 'lucide-react'
import { EmptyState } from '@/components/ui/feedback'

/** OAuthOff explains that OAuth sign-in for apps is not switched on. */
export function OAuthOff() {
  return (
    <div className="rounded-lg border border-dashed border-default">
      <EmptyState
        icon={Plug}
        title="OAuth for apps is off."
        description={
          <>
            An administrator can turn it on with <code className="font-mono text-secondary">mcp.oauth.enabled</code> in the server configuration. API tokens keep working either way.
          </>
        }
      />
    </div>
  )
}
