import { createFileRoute } from '@tanstack/react-router'
import { validateCalendarSearch } from '@/features/calendar/callback'
import { CalendarPage } from '@/features/calendar/CalendarPage'

// The Google OAuth callback lands here with ?connected=<account id> or ?error=<code>; the page strips them after reading.
export const Route = createFileRoute('/_app/settings/calendar')({ validateSearch: validateCalendarSearch, component: CalendarPage })
