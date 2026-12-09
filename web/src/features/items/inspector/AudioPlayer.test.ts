import { barsFor, downsample } from './AudioPlayer'

describe('barsFor', () => {
  it('fits 3 px bars with 2 px gaps into the width, between 12 and 48', () => {
    expect(barsFor(238)).toBe(48)
    expect(barsFor(1000)).toBe(48)
    expect(barsFor(118)).toBe(24) // a narrow gallery card
    expect(barsFor(20)).toBe(12)
  })
})

describe('downsample', () => {
  it('averages into n bars and clamps to 0..1', () => {
    expect(downsample([0, 1, 1, 0], 2)).toEqual([0.5, 0.5])
    expect(downsample([2, -1], 4)).toEqual([1, 0])
  })
})
