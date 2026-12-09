import * as React from 'react'
import { useQuery } from '@tanstack/react-query'
import { peopleQuery } from '@/features/people/api'

/** joinNames writes a list of names the way a sentence does: "Alex", "Alex and Sam", "Alex, Sam and Kim". */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/**
 * useUserNames maps user ids to names, from the people who stand for users
 * (the only users a non-admin can see). `names(ids)` falls back to "N people"
 * for ids it cannot name.
 */
export function useUserNames() {
  const q = useQuery(peopleQuery)
  return React.useMemo(() => {
    const byUser = new Map<string, string>()
    for (const p of q.data ?? []) if (p.user_id) byUser.set(p.user_id, p.display_name || p.handle)
    return {
      /** People you can share with: humans standing for a user. */
      people: (q.data ?? []).filter((p) => p.kind === 'human' && p.user_id),
      byUser,
      names: (ids: string[]): string => {
        const known = ids.map((id) => byUser.get(id)).filter((n): n is string => !!n)
        const rest = ids.length - known.length
        return joinNames(rest > 0 ? [...known, rest === 1 ? '1 other person' : `${rest} other people`] : known)
      },
    }
  }, [q.data])
}
