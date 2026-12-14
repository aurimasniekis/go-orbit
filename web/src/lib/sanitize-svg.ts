import DOMPurify, { type Config } from 'dompurify'

// Iconify icon data comes from a third-party API and @iconify/react inserts the
// body into the page as markup, so it is cleaned here first. DOMPurify's SVG
// profile (a maintained allowlist of shape, gradient, mask, clip, use, defs and
// symbol elements and presentation attributes; about 9 kB gzipped, loaded only
// with the icon renderer) is narrowed further: no style, script, foreignObject,
// link, image or animation elements, and no reference that leaves the icon.
// A hand-rolled allowlist would be smaller but is the kind of code that rots.

const local = /^#[\w.:-]+$/
const urls = /url\(\s*(['"]?)([^'")]*)\1\s*\)/gi

/** onlyLocalRefs reports whether every url(...) in value points at a #id of the same icon. */
function onlyLocalRefs(value: string): boolean {
  for (const m of value.matchAll(urls)) if (!local.test((m[2] ?? '').trim())) return false
  return !/@import|expression\s*\(|javascript:/i.test(value)
}

const purify = DOMPurify(window)
purify.addHook('uponSanitizeAttribute', (_node, data) => {
  const name = data.attrName.toLowerCase()
  if (name === 'href' || name === 'xlink:href') {
    if (!local.test(data.attrValue.trim())) data.keepAttr = false
  } else if (/url\(|@import|expression\s*\(|javascript:/i.test(data.attrValue) && !onlyLocalRefs(data.attrValue)) {
    data.keepAttr = false
  }
})

const CONFIG: Config & { RETURN_DOM: true } = {
  USE_PROFILES: { svg: true, svgFilters: true },
  FORBID_TAGS: ['style', 'script', 'foreignObject', 'a', 'image', 'animate', 'animateMotion', 'animateTransform', 'set', 'title', 'desc', 'metadata'],
  FORBID_ATTR: ['style'],
  ADD_TAGS: ['use'],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
  RETURN_DOM: true,
}

/** sanitizeIconBody returns the inner markup of an icon's svg body with everything outside the allowlist removed. */
export function sanitizeIconBody(body: string): string {
  const out = purify.sanitize(`<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`, CONFIG) 
  return out?.querySelector('svg')?.innerHTML ?? ''
}
