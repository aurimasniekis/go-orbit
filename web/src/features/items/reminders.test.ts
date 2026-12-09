import { describe, expect, it } from 'vitest'
import {
  anchorOf,
  channelNames,
  defaultChannels,
  describeOffset,
  describeReminder,
  fireAtFor,
  formatOffset,
  nextReminder,
  parseOffset,
  presetInput,
  REMINDER_PRESETS,
  reminderSnoozeChoices,
  snoozeBody,
} from './reminders'
import { makeItem, makeReminder } from './test-fixtures'

// Local times throughout: the helpers format in the browser's timezone.
const now = new Date(2026, 10, 15, 9, 0)
const at = (day: number, h: number, m = 0) => new Date(2026, 10, day, h, m).toISOString()

describe('offsets', () => {
  it('parses signed sums of w, d, h and m into minutes', () => {
    expect(parseOffset('-15m')).toBe(-15)
    expect(parseOffset('-1h30m')).toBe(-90)
    expect(parseOffset('1w')).toBe(10080)
    expect(parseOffset('0m')).toBe(0)
    expect(parseOffset('soon')).toBeNull()
    expect(parseOffset('')).toBeNull()
  })

  it('formats minutes the way the API writes them', () => {
    expect(formatOffset(-15)).toBe('-15m')
    expect(formatOffset(-60)).toBe('-1h')
    expect(formatOffset(-1500)).toBe('-1d1h')
    expect(formatOffset(0)).toBe('0m')
  })

  it.each([
    ['-15m', 'due_at', '15 min before due'],
    ['-1h', 'due_at', '1 hour before due'],
    ['-1h30m', 'start_at', '1 hour 30 min before start'],
    ['-2d', 'due_at', '2 days before due'],
    ['0m', 'due_at', 'At due time'],
    ['0m', 'start_at', 'At start time'],
    ['1h', 'due_at', '1 hour after due'],
  ])('describes %s on %s as %s', (offset, anchor, want) => {
    expect(describeOffset(offset, anchor)).toBe(want)
  })
})

describe('describeReminder', () => {
  it('puts a scheduled offset reminder in plain words', () => {
    const d = describeReminder(makeReminder({ next_fire_at: at(15, 17, 45), fire_at: at(15, 17, 45) }), now)
    expect(d.summary).toBe('15 min before due · Today 17:45')
    expect(d.stateText).toBe('Scheduled')
    expect(d.canSnooze).toBe(true)
  })

  it('shows an absolute reminder as its time only', () => {
    const d = describeReminder(makeReminder({ at: at(21, 9), offset: '', anchor: '', fire_at: at(21, 9), next_fire_at: at(21, 9) }), now)
    expect(d.label).toBe('')
    expect(d.when).toBe('Sat 9:00')
    expect(d.summary).toBe('Sat 9:00')
  })

  it('names the weekday within a week and the date beyond', () => {
    expect(describeReminder(makeReminder({ offset: '', anchor: '', at: at(20, 9), fire_at: at(20, 9), next_fire_at: at(20, 9) }), now).when).toBe('Fri 9:00')
    expect(describeReminder(makeReminder({ offset: '', anchor: '', at: at(30, 9), fire_at: at(30, 9), next_fire_at: at(30, 9) }), now).when).toBe('30 Nov 9:00')
  })

  it('says until when a reminder is snoozed', () => {
    const d = describeReminder(makeReminder({ state: 'snoozed', snoozed_until: at(15, 18), next_fire_at: at(15, 18), fire_at: at(15, 17, 45) }), now)
    expect(d.stateText).toBe('Snoozed until Today 18:00')
    expect(d.tone).toBe('primary')
    expect(d.canSnooze).toBe(true)
  })

  it('says when a reminder fired', () => {
    const d = describeReminder(makeReminder({ state: 'fired', fired_at: at(15, 8, 45), next_fire_at: null, fire_at: at(15, 8, 45) }), now)
    expect(d.stateText).toBe('Fired Today 8:45')
    expect(d.summary).toBe('15 min before due · Today 8:45')
  })

  it('handles unscheduled and cancelled reminders', () => {
    const un = describeReminder(makeReminder({ state: 'unscheduled', fire_at: null, next_fire_at: null }), now)
    expect(un.summary).toBe('15 min before due')
    expect(un.stateText).toBe('Needs a time')
    const c = describeReminder(makeReminder({ state: 'cancelled', next_fire_at: null }), now)
    expect(c.stateText).toBe('Cancelled')
    expect(c.canSnooze).toBe(false)
  })
})

describe('channels', () => {
  it('reads an empty list as all channels', () => {
    expect(channelNames([]).map((c) => c.name)).toEqual(['Telegram', 'Push', 'Pulse'])
    expect(channelNames(['pulse', 'telegram']).map((c) => c.name)).toEqual(['Telegram', 'Pulse'])
  })

  it('defaults from the notification preferences and keeps Pulse on', () => {
    expect(defaultChannels(undefined)).toEqual(['telegram', 'web_push', 'pulse'])
    expect(defaultChannels({ telegram: false, web_push: true })).toEqual(['web_push', 'pulse'])
    expect(defaultChannels({ telegram: false, web_push: false })).toEqual(['pulse'])
    expect(defaultChannels({ telegram: true, web_push: true, pulse: false })).toEqual(['telegram', 'web_push'])
    expect(defaultChannels({ telegram: false, web_push: true, pulse: true })).toEqual(['web_push', 'pulse'])
  })
})

describe('presets', () => {
  const item = makeItem({ due_at: at(15, 18) })
  const ch = ['telegram', 'pulse']
  const preset = (id: string) => REMINDER_PRESETS.find((p) => p.id === id)!

  it('turns offset presets into relative reminders on the due time', () => {
    expect(presetInput(preset('at-time'), item, 'due_at', ch)).toEqual({ offset: '0m', anchor: 'due_at', channels: ch })
    expect(presetInput(preset('5m'), item, 'due_at', ch)).toEqual({ offset: '-5m', anchor: 'due_at', channels: ch })
    expect(presetInput(preset('15m'), item, 'due_at', ch)).toEqual({ offset: '-15m', anchor: 'due_at', channels: ch })
    expect(presetInput(preset('1h'), item, 'due_at', ch)).toEqual({ offset: '-1h', anchor: 'due_at', channels: ch })
  })

  it('turns "1 day before, 9:00" into an absolute time', () => {
    expect(presetInput(preset('1d-9'), item, 'due_at', ch)).toEqual({ at: at(14, 9), channels: ch })
  })

  it('hangs offsets on the start time when asked', () => {
    const both = makeItem({ due_at: at(15, 18), start_at: at(16, 10) })
    expect(anchorOf(both)).toBe('due_at')
    expect(anchorOf(both, 'start_at')).toBe('start_at')
    expect(presetInput(preset('15m'), both, 'start_at', ch)).toEqual({ offset: '-15m', anchor: 'start_at', channels: ch })
    expect(fireAtFor({ offset: '-15m', anchor: 'start_at' }, both)).toBe(at(16, 9, 45))
  })

  it('has nothing to offer when the item has no due or start time', () => {
    const bare = makeItem()
    expect(anchorOf(bare)).toBeNull()
    for (const p of REMINDER_PRESETS) expect(presetInput(p, bare, null, ch)).toBeNull()
  })
})

describe('snooze choices', () => {
  it('offers 1 hour, this evening and tomorrow 9:00', () => {
    const c = reminderSnoozeChoices(now)
    expect(c.map((x) => x.id)).toEqual(['1h', 'evening', 'tomorrow'])
    expect(snoozeBody(c[0]!)).toEqual({ duration: '1h' })
    expect(snoozeBody(c[1]!)).toEqual({ until: at(15, 18) })
    expect(snoozeBody(c[2]!)).toEqual({ until: at(16, 9) })
  })

  it('drops this evening when it is nearly or already evening', () => {
    expect(reminderSnoozeChoices(new Date(2026, 10, 15, 17, 45)).map((x) => x.id)).toEqual(['1h', 'tomorrow'])
    expect(reminderSnoozeChoices(new Date(2026, 10, 15, 21, 0)).map((x) => x.id)).toEqual(['1h', 'tomorrow'])
  })
})

describe('nextReminder', () => {
  it('picks the soonest reminder still to fire', () => {
    const item = makeItem({
      reminders: [
        makeReminder({ id: 'rem_a', next_fire_at: at(17, 9) }),
        makeReminder({ id: 'rem_b', next_fire_at: at(16, 9), state: 'snoozed' }),
        makeReminder({ id: 'rem_c', next_fire_at: null, state: 'fired' }),
        makeReminder({ id: 'rem_d', next_fire_at: at(15, 10), state: 'cancelled' }),
      ],
    })
    expect(nextReminder(item)?.reminder.id).toBe('rem_b')
  })

  it('has none for finished items or without reminders', () => {
    expect(nextReminder(makeItem())).toBeNull()
    expect(nextReminder(makeItem({ status: 'done', reminders: [makeReminder()] }))).toBeNull()
  })
})
