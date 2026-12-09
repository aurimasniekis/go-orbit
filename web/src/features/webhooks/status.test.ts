import { describe, expect, it } from 'vitest'
import { deliveryState, matchesFilter, responseLabel, serverStatus, STATE_META, STATUS_FILTERS } from './status'

describe('deliveryState', () => {
  it.each([
    [{ status: 'pending', attempts: 0 }, 'pending'],
    [{ status: 'pending', attempts: 3 }, 'retrying'],
    [{ status: 'sending', attempts: 1 }, 'sending'],
    [{ status: 'delivered', attempts: 2 }, 'delivered'],
    [{ status: 'dead', attempts: 10 }, 'dead'],
  ] as const)('%j -> %s', (d, want) => expect(deliveryState(d)).toBe(want))

  it('has a label and tone for every state', () => {
    for (const s of ['pending', 'sending', 'retrying', 'delivered', 'dead'] as const) expect(STATE_META[s].label).toBeTruthy()
  })
})

describe('filters', () => {
  it('maps chips to the server status (the server knows retrying and never-attempted pending)', () => {
    expect(STATUS_FILTERS.map((f) => serverStatus(f.id))).toEqual([undefined, 'pending', 'retrying', 'delivered', 'dead'])
  })
  it('drops rows that moved on while the page waits for a refetch', () => {
    const fresh = { status: 'pending', attempts: 0 } as const
    const tried = { status: 'pending', attempts: 2 } as const
    expect(matchesFilter('pending', fresh)).toBe(true)
    expect(matchesFilter('pending', tried)).toBe(false)
    expect(matchesFilter('retrying', tried)).toBe(true)
    expect(matchesFilter('retrying', fresh)).toBe(false)
    expect(matchesFilter('all', tried)).toBe(true)
    expect(matchesFilter('dead', { status: 'dead', attempts: 10 })).toBe(true)
  })
})

describe('responseLabel', () => {
  it('shows a dash when no response arrived', () => {
    expect(responseLabel({ response_status: null })).toBe('—')
    expect(responseLabel({ response_status: 500 })).toBe('500')
  })
})
