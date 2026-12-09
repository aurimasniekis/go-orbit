/**
 * Geometry of the Orbit mark (ringed planet), on a 32 × 32 grid. Shared by
 * the Logo component and scripts/gen-icons.mjs so the favicon and PWA icons
 * are the same drawing. Colours are passed in; none live here.
 *
 * The ring is one tilted ellipse split into two arcs: the back arc is drawn
 * first and masked out where the planet covers it; the front arc is drawn
 * last, and the planet is masked along it so the ring reads as passing in
 * front with a hairline gap.
 */
export const LOGO = {
  size: 32,
  cx: 16,
  cy: 16,
  planetR: 8.4,
  stroke: 2,
  ringRx: 14.4,
  ringRy: 4.7,
  ringTilt: -24,
  gap: 1.25,
} as const

const L = LOGO

export const ringTransform = `rotate(${L.ringTilt} ${L.cx} ${L.cy})`
/** Upper half of the ring (passes behind the planet). */
export const ringBackPath = `M ${L.cx - L.ringRx} ${L.cy} A ${L.ringRx} ${L.ringRy} 0 0 1 ${L.cx + L.ringRx} ${L.cy}`
/** Lower half of the ring (passes in front of the planet). */
export const ringFrontPath = `M ${L.cx + L.ringRx} ${L.cy} A ${L.ringRx} ${L.ringRy} 0 0 1 ${L.cx - L.ringRx} ${L.cy}`
/** Radius of the hole cut into the back arc. */
export const backMaskR = L.planetR + L.stroke / 2 + L.gap
/** Width of the cut along the front arc through the planet. */
export const frontMaskWidth = L.stroke + L.gap * 2

export interface MarkColours {
  from: string
  to: string
}

/**
 * markSvgBody returns the mark's SVG elements (defs + shapes) for a 32 × 32
 * viewBox, for string-built SVGs such as the favicon and PWA icons.
 */
export function markSvgBody(c: MarkColours, id = 'orbit'): string {
  return [
    `<defs>`,
    `<linearGradient id="${id}-stroke" x1="4" y1="28" x2="28" y2="4" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${c.from}"/><stop offset="1" stop-color="${c.to}"/></linearGradient>`,
    `<radialGradient id="${id}-fill" cx="12.5" cy="11.5" r="11" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${c.to}" stop-opacity="0.34"/><stop offset="1" stop-color="${c.from}" stop-opacity="0.06"/></radialGradient>`,
    `<mask id="${id}-back" maskUnits="userSpaceOnUse" x="0" y="0" width="32" height="32"><rect width="32" height="32" fill="white"/><circle cx="${L.cx}" cy="${L.cy}" r="${backMaskR}" fill="black"/></mask>`,
    `<mask id="${id}-planet" maskUnits="userSpaceOnUse" x="0" y="0" width="32" height="32"><rect width="32" height="32" fill="white"/><path d="${ringFrontPath}" transform="${ringTransform}" fill="none" stroke="black" stroke-width="${frontMaskWidth}"/></mask>`,
    `</defs>`,
    `<path d="${ringBackPath}" transform="${ringTransform}" fill="none" stroke="url(#${id}-stroke)" stroke-width="${L.stroke}" stroke-linecap="round" mask="url(#${id}-back)"/>`,
    `<circle cx="${L.cx}" cy="${L.cy}" r="${L.planetR}" fill="url(#${id}-fill)" stroke="url(#${id}-stroke)" stroke-width="${L.stroke}" mask="url(#${id}-planet)"/>`,
    `<path d="${ringFrontPath}" transform="${ringTransform}" fill="none" stroke="url(#${id}-stroke)" stroke-width="${L.stroke}" stroke-linecap="round"/>`,
  ].join('')
}
