import { describe, expect, it } from 'vitest'
import { makeItem } from '@/features/items/test-fixtures'
import type { Attachment } from '@/lib/api/types'
import { aspect, assignColumns, columnCount, estimateHeight } from './masonry'

const img = (w: number, h: number) => ({ id: 'att', kind: 'image', meta: { width: w, height: h } }) as unknown as Attachment

describe('assignColumns', () => {
  it('fills the shortest column, leftmost on ties', () => {
    expect(assignColumns([100, 100, 100, 100, 100, 100], 3)).toEqual([
      [0, 3],
      [1, 4],
      [2, 5],
    ])
    // A tall first card pushes the next ones to the other columns.
    expect(assignColumns([300, 100, 100, 100, 100], 2)).toEqual([
      [0, 4],
      [1, 2, 3],
    ])
  })

  it('counts the gap between cards', () => {
    // Column 0: 100 + gap 20 + 100 = 220; column 1: 210 → the next card goes to column 1.
    expect(assignColumns([100, 210, 100, 50], 2, 20)).toEqual([[0, 2], [1, 3]])
  })

  it('keeps reading order within each column and handles one column', () => {
    const cols = assignColumns([50, 80, 20, 60, 40, 90, 10], 3)
    for (const c of cols) expect([...c].sort((a, b) => a - b)).toEqual(c)
    expect(cols.flat().sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6])
    expect(assignColumns([1, 2, 3], 1)).toEqual([[0, 1, 2]])
    expect(assignColumns([], 3)).toEqual([[], [], []])
  })
})

describe('columnCount', () => {
  it('goes from 2 on phones to 5 on wide screens', () => {
    expect(columnCount(358)).toBe(2)
    expect(columnCount(800)).toBe(2)
    expect(columnCount(900)).toBe(3)
    expect(columnCount(1100)).toBe(4)
    expect(columnCount(1200)).toBe(4)
    expect(columnCount(2000)).toBe(5)
    expect(columnCount(1100, 'sm')).toBe(5)
    expect(columnCount(1100, 'lg')).toBe(3)
  })
})

describe('heights', () => {
  it('uses the stored aspect ratio, clamped', () => {
    expect(aspect(img(400, 300))).toBe(0.75)
    expect(aspect(img(100, 1000))).toBe(1.8)
    expect(aspect(undefined)).toBe(0.75)
    const tall = makeItem({ attachments: [img(300, 450)] })
    const wide = makeItem({ attachments: [img(600, 300)] })
    expect(estimateHeight(tall, 200)).toBeGreaterThan(estimateHeight(wide, 200))
  })
})
