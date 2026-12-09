import type { Outcome } from './api'
import { isOutcome } from './OutcomeChip'
import { TEMPLATES } from './templates'

/**
 * /pulse search parameters. Everything that opens a sheet or filters the
 * stream is in the URL, so it can be linked to and Back closes it.
 */
export interface PulseSearch {
  /** Rule editor: a rule id, or "new". */
  rule?: string
  /** With rule=new: start from a template. */
  template?: string
  /** With rule=new: duplicate this rule. */
  from?: string
  /** Load this logged event into the editor's dry run. */
  try?: string
  /** Event detail sheet. */
  event?: string
  /** Event stream filters. */
  outcome?: Outcome
  by?: string
  /** Scroll to a section on arrival (the palette's "Pulse events"). */
  section?: 'events'
}

const RULE_RE = /^rul_[0-9A-Za-z]{1,64}$/
const EVENT_RE = /^pev_[0-9A-Za-z]{1,64}$/

export function validatePulseSearch(s: Record<string, unknown>): PulseSearch {
  const out: PulseSearch = {}
  if (s.rule === 'new' || (typeof s.rule === 'string' && RULE_RE.test(s.rule))) out.rule = s.rule
  if (out.rule === 'new' && typeof s.template === 'string' && TEMPLATES.some((t) => t.id === s.template)) out.template = s.template
  if (out.rule === 'new' && typeof s.from === 'string' && RULE_RE.test(s.from)) out.from = s.from
  if (out.rule && typeof s.try === 'string' && EVENT_RE.test(s.try)) out.try = s.try
  if (typeof s.event === 'string' && EVENT_RE.test(s.event)) out.event = s.event
  if (isOutcome(s.outcome)) out.outcome = s.outcome
  if (typeof s.by === 'string' && RULE_RE.test(s.by)) out.by = s.by
  if (s.section === 'events') out.section = 'events'
  return out
}

/** cleanSearch drops empty values so URLs stay short. */
export function cleanSearch(s: PulseSearch): PulseSearch {
  return Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined && v !== '')) as PulseSearch
}
