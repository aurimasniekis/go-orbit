import type * as React from 'react'
import type { components } from '@/lib/api/schema.gen'

/**
 * IconStyle is how a stored icon is drawn (the API's icon_style on views,
 * view folders, label keys and people): a colour and the Iconify transforms.
 * Every field is optional; a missing one is the default.
 */
export type IconStyle = components['schemas']['IconStyle']

/** The colour tokens an icon may use: the label and avatar palette. */
export const ICON_COLOR_TOKENS = ['neutral', 'primary', 'time', 'location', 'urgent', 'mcp'] as const
export type IconColorToken = (typeof ICON_COLOR_TOKENS)[number]

/** Rotations in degrees clockwise. */
export const ICON_ROTATIONS = [0, 90, 180, 270] as const
export type IconRotation = (typeof ICON_ROTATIONS)[number]

/** A custom colour: #rrggbb, as the server accepts it. */
export const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/

export const DEFAULT_ICON_STYLE: Required<IconStyle> = Object.freeze({ color: '', rotate: 0, h_flip: false, v_flip: false })

/**
 * Each token draws with a theme variable (the readable foreground of the
 * accent), so a styled icon follows the theme. neutral is the secondary text
 * colour: a deliberate grey that does not brighten on hover or selection.
 */
const TOKEN_VARS: Record<IconColorToken, string> = {
  neutral: 'var(--text-secondary)',
  primary: 'var(--accent-primary-fg)',
  time: 'var(--accent-time-fg)',
  location: 'var(--accent-location-fg)',
  urgent: 'var(--accent-urgent-fg)',
  mcp: 'var(--accent-mcp-fg)',
}

export function isIconColorToken(c: string): c is IconColorToken {
  return (ICON_COLOR_TOKENS as readonly string[]).includes(c)
}

/** isIconColor reports whether c is a value the server accepts: "", a token or #rrggbb. */
export function isIconColor(c: string): boolean {
  return c === '' || isIconColorToken(c) || HEX_COLOR_RE.test(c)
}

/** iconColor is the CSS colour for a stored colour; undefined for none (or a value the server would refuse). */
export function iconColor(color: string | null | undefined): string | undefined {
  if (!color) return undefined
  if (isIconColorToken(color)) return TOKEN_VARS[color]
  return HEX_COLOR_RE.test(color) ? color : undefined
}

/** normalizeIconStyle fills in defaults and drops values the server would refuse. */
export function normalizeIconStyle(s: IconStyle | null | undefined): Required<IconStyle> {
  if (!s) return DEFAULT_ICON_STYLE
  return {
    color: s.color && isIconColor(s.color) ? s.color : '',
    rotate: (ICON_ROTATIONS as readonly number[]).includes(s.rotate ?? 0) ? (s.rotate ?? 0) : 0,
    h_flip: !!s.h_flip,
    v_flip: !!s.v_flip,
  }
}

export function isDefaultIconStyle(s: IconStyle | null | undefined): boolean {
  const n = normalizeIconStyle(s)
  return !n.color && !n.rotate && !n.h_flip && !n.v_flip
}

/** iconStyleKey is a stable string for a style (equal styles, equal keys). */
export function iconStyleKey(s: IconStyle | null | undefined): string {
  const n = normalizeIconStyle(s)
  return `${n.color}|${n.rotate}|${n.h_flip ? 1 : 0}|${n.v_flip ? 1 : 0}`
}

/**
 * iconTransform is the CSS transform Iconify applies for a style: flips first,
 * then the rotation (CSS applies the rightmost function first). Undefined when
 * there is nothing to transform.
 */
export function iconTransform(s: IconStyle | null | undefined): string | undefined {
  const n = normalizeIconStyle(s)
  const parts: string[] = []
  if (n.rotate) parts.push(`rotate(${n.rotate}deg)`)
  if (n.h_flip || n.v_flip) parts.push(`scale(${n.h_flip ? -1 : 1}, ${n.v_flip ? -1 : 1})`)
  return parts.length ? parts.join(' ') : undefined
}

/** iconCSS is the inline style that draws a lucide (or any currentColor svg) icon with s. */
export function iconCSS(s: IconStyle | null | undefined): React.CSSProperties {
  const n = normalizeIconStyle(s)
  const css: React.CSSProperties = {}
  const color = iconColor(n.color)
  if (color) css.color = color
  const transform = iconTransform(n)
  if (transform) css.transform = transform
  return css
}
