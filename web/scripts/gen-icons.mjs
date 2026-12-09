// Generates the favicon and PWA icon set from the Logo geometry
// (src/components/brand/logo-geometry.ts) and the colours in
// src/styles/tokens.css. Run with `pnpm run gen:icons`; the outputs in
// public/ are committed.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Resvg } from '@resvg/resvg-js'
import { markSvgBody } from '../src/components/brand/logo-geometry.ts'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const tokens = readFileSync(path.join(root, 'src/styles/tokens.css'), 'utf8')
function token(name) {
  const m = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`).exec(tokens)
  if (!m) throw new Error(`token --${name} not found in tokens.css`)
  return m[1]
}
const colours = { from: token('logo-from'), to: token('logo-to') }
const bg = token('bg-sidebar')

/**
 * iconSvg places the 32-unit mark on a square canvas of `size` px.
 * scale: share of the canvas the mark occupies; radius: corner radius as a
 * share of the size (0 = full-bleed square, for maskable and Apple icons).
 */
function iconSvg({ size, scale, radius, background = true }) {
  const mark = size * scale
  const offset = (size - mark) / 2
  const r = size * radius
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`,
    background ? `<rect width="${size}" height="${size}" rx="${r}" ry="${r}" fill="${bg}"/>` : '',
    `<g transform="translate(${offset} ${offset}) scale(${mark / 32})">${markSvgBody(colours, 'm')}</g>`,
    `</svg>`,
  ].join('')
}

function png(svg, size) {
  return new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng()
}

const pub = path.join(root, 'public')
mkdirSync(path.join(pub, 'icons'), { recursive: true })

// Favicon: the mark alone on transparent.
const favicon = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">${markSvgBody(colours, 'f')}</svg>\n`
writeFileSync(path.join(pub, 'favicon.svg'), favicon)

const outputs = [
  // "any" icons: rounded square on the sidebar colour.
  { file: 'icons/icon-192.png', size: 192, scale: 0.66, radius: 0.22 },
  { file: 'icons/icon-512.png', size: 512, scale: 0.66, radius: 0.22 },
  // Maskable: full bleed, mark inside the 80 % safe circle.
  { file: 'icons/maskable-512.png', size: 512, scale: 0.54, radius: 0 },
  // iOS rounds the corners itself and ignores transparency.
  { file: 'icons/apple-touch-icon.png', size: 180, scale: 0.64, radius: 0 },
  { file: 'icons/favicon-32.png', size: 32, scale: 1, radius: 0, background: false },
]
for (const o of outputs) {
  writeFileSync(path.join(pub, o.file), png(iconSvg(o), o.size))
  console.log('wrote', o.file)
}
process.exit(0)
