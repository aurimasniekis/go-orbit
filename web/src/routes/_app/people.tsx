import { createFileRoute } from '@tanstack/react-router'
import { PeoplePage } from '@/features/people/PeoplePage'
import { validatePeopleSearch } from '@/features/people/search'

// ?person=per_… opens that person's sheet (linkable; Back closes it).
export const Route = createFileRoute('/_app/people')({ validateSearch: validatePeopleSearch, component: PeoplePage })
