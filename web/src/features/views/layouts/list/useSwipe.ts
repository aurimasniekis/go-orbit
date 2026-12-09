import * as React from 'react'

export interface SwipeOptions {
  /** Distance to the right that completes (px). */
  completeAt?: number
  /** Width of the actions revealed on the left swipe (px). */
  actionsWidth?: number
  onSwipeRight: () => void
  enabled: boolean
}

export interface Swipe {
  /** Current offset of the row content (px); positive = right. */
  offset: number
  /** True while the left actions are held open. */
  open: boolean
  dragging: boolean
  close: () => void
  handlers: {
    onPointerDown: (e: React.PointerEvent) => void
    onPointerMove: (e: React.PointerEvent) => void
    onPointerUp: (e: React.PointerEvent) => void
    onPointerCancel: (e: React.PointerEvent) => void
    onClickCapture: (e: React.MouseEvent) => void
  }
}

/**
 * useSwipe gives a list row the phone gestures (DESIGN.md "Layout", mobile):
 * swipe right past `completeAt` to complete, swipe left to reveal actions
 * (snooze, more). Only touch pointers swipe; a mostly vertical move is left
 * to the page so scrolling still works (the row sets `touch-action: pan-y`).
 */
export function useSwipe({ completeAt = 88, actionsWidth = 136, onSwipeRight, enabled }: SwipeOptions): Swipe {
  const [offset, setOffset] = React.useState(0)
  const [open, setOpen] = React.useState(false)
  const [dragging, setDragging] = React.useState(false)
  const g = React.useRef<{ x0: number; y0: number; base: number; axis: 'x' | 'y' | null; id: number } | null>(null)
  const moved = React.useRef(false)

  const close = React.useCallback(() => {
    setOpen(false)
    setOffset(0)
  }, [])

  const onPointerDown = (e: React.PointerEvent) => {
    if (!enabled || e.pointerType !== 'touch') return
    if ((e.target as HTMLElement).closest('[data-swipe-ignore]')) return
    g.current = { x0: e.clientX, y0: e.clientY, base: open ? -actionsWidth : 0, axis: null, id: e.pointerId }
    moved.current = false
  }
  const onPointerMove = (e: React.PointerEvent) => {
    const s = g.current
    if (!s || e.pointerId !== s.id) return
    const dx = e.clientX - s.x0
    const dy = e.clientY - s.y0
    if (s.axis === null) {
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        s.axis = 'x'
        moved.current = true
        setDragging(true)
        ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
      } else if (Math.abs(dy) > 8) {
        s.axis = 'y'
        g.current = null
        return
      } else return
    }
    const raw = s.base + dx
    // Resist beyond the ends.
    const max = completeAt * 1.6
    const min = -actionsWidth * 1.25
    setOffset(raw > max ? max : raw < min ? min : raw)
  }
  const end = (e: React.PointerEvent, cancelled: boolean) => {
    const s = g.current
    g.current = null
    if (!s || s.axis !== 'x') return
    setDragging(false)
    const dx = e.clientX - s.x0
    const final = s.base + dx
    if (!cancelled && final >= completeAt) {
      setOpen(false)
      setOffset(0)
      onSwipeRight()
      return
    }
    if (!cancelled && final <= -actionsWidth / 2) {
      setOpen(true)
      setOffset(-actionsWidth)
      return
    }
    close()
  }

  return {
    offset,
    open,
    dragging,
    close,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: (e) => end(e, false),
      onPointerCancel: (e) => end(e, true),
      onClickCapture: (e) => {
        // A swipe is not a tap: swallow the click that ends it.
        if (moved.current) {
          moved.current = false
          e.preventDefault()
          e.stopPropagation()
        }
      },
    },
  }
}
