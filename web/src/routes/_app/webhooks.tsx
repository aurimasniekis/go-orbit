import { createFileRoute } from '@tanstack/react-router'
import { validateWebhooksSearch } from '@/features/webhooks/search'
import { WebhooksPage } from '@/features/webhooks/WebhooksPage'

// ?status=, ?person= (handle or id) and ?delivery=dlv_… are linkable; Back closes the detail sheet.
export const Route = createFileRoute('/_app/webhooks')({ validateSearch: validateWebhooksSearch, component: WebhooksPage })
