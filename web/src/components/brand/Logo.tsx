import * as React from 'react'
import { cn } from '@/lib/utils'
import { LOGO, backMaskR, frontMaskWidth, ringBackPath, ringFrontPath, ringTransform } from './logo-geometry'

interface LogoProps {
  /** `mark` is the planet alone; `full` adds the "Orbit" wordmark. */
  variant?: 'mark' | 'full'
  /** Mark size in px (the wordmark scales with it). */
  size?: number
  className?: string
  /** Accessible name; set to "" when a visible "Orbit" label sits next to it. */
  title?: string
}

/** Logo is the ringed-planet mark (DESIGN.md "Logo"), optionally with the wordmark. No subtitle. */
export function Logo({ variant = 'mark', size = 24, className, title = 'Orbit' }: LogoProps) {
  const uid = React.useId().replace(/:/g, '')
  const id = (s: string) => `${uid}-${s}`
  const L = LOGO
  const mark = (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${L.size} ${L.size}`}
      fill="none"
      role={variant === 'mark' && title ? 'img' : undefined}
      aria-label={variant === 'mark' && title ? title : undefined}
      aria-hidden={variant === 'full' || !title ? true : undefined}
      className="shrink-0"
    >
      <defs>
        <linearGradient id={id('stroke')} x1="4" y1="28" x2="28" y2="4" gradientUnits="userSpaceOnUse">
          <stop offset="0" style={{ stopColor: 'var(--logo-from)' }} />
          <stop offset="1" style={{ stopColor: 'var(--logo-to)' }} />
        </linearGradient>
        <radialGradient id={id('fill')} cx="12.5" cy="11.5" r="11" gradientUnits="userSpaceOnUse">
          <stop offset="0" style={{ stopColor: 'var(--logo-to)', stopOpacity: 0.34 }} />
          <stop offset="1" style={{ stopColor: 'var(--logo-from)', stopOpacity: 0.06 }} />
        </radialGradient>
        <mask id={id('back')} maskUnits="userSpaceOnUse" x="0" y="0" width="32" height="32">
          <rect width="32" height="32" fill="white" />
          <circle cx={L.cx} cy={L.cy} r={backMaskR} fill="black" />
        </mask>
        <mask id={id('planet')} maskUnits="userSpaceOnUse" x="0" y="0" width="32" height="32">
          <rect width="32" height="32" fill="white" />
          <path d={ringFrontPath} transform={ringTransform} fill="none" stroke="black" strokeWidth={frontMaskWidth} />
        </mask>
      </defs>
      <path d={ringBackPath} transform={ringTransform} stroke={`url(#${id('stroke')})`} strokeWidth={L.stroke} strokeLinecap="round" mask={`url(#${id('back')})`} />
      <circle cx={L.cx} cy={L.cy} r={L.planetR} fill={`url(#${id('fill')})`} stroke={`url(#${id('stroke')})`} strokeWidth={L.stroke} mask={`url(#${id('planet')})`} />
      <path d={ringFrontPath} transform={ringTransform} stroke={`url(#${id('stroke')})`} strokeWidth={L.stroke} strokeLinecap="round" />
    </svg>
  )
  if (variant === 'mark') return <span className={cn('inline-flex', className)}>{mark}</span>
  return (
    <span className={cn('inline-flex items-center', className)} style={{ gap: Math.round(size * 0.36) }} role={title ? 'img' : undefined} aria-label={title || undefined}>
      {mark}
      <span aria-hidden="true" className="leading-none font-semibold tracking-[-0.02em] text-primary" style={{ fontSize: Math.round(size * 0.78) }}>
        Orbit
      </span>
    </span>
  )
}
