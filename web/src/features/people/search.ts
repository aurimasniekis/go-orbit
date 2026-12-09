/** The /people search params; kept apart from PeoplePage so the route's code split keeps the page out of the entry chunk. */
export interface PeopleSearch {
  person?: string
}

const ID_RE = /^per_[0-9A-Za-z]{1,64}$/

export function validatePeopleSearch(search: Record<string, unknown>): PeopleSearch {
  const v = search.person
  return typeof v === 'string' && ID_RE.test(v) ? { person: v } : {}
}
