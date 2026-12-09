import { createFileRoute } from '@tanstack/react-router'
import { PulsePage } from '@/features/pulse/PulsePage'
import { validatePulseSearch } from '@/features/pulse/search'

// ?rule=<id>|new (with ?template= or ?from=, and ?try=pev_… to load an event into the dry run),
// ?event=pev_…, ?outcome= and ?by=<rule id> are linkable; Back closes the sheets.
export const Route = createFileRoute('/_app/pulse')({ validateSearch: validatePulseSearch, component: PulsePage })
