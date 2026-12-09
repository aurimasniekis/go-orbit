import { splitHighlight } from './highlight'

/** Highlighted renders text with the matched word starts in <mark> (location tokens: "matched", DESIGN.md). */
export function Highlighted({ text, terms }: { text: string; terms: readonly string[] }) {
  const segments = splitHighlight(text, terms)
  if (segments.length === 1 && !segments[0]!.match) return <>{text}</>
  return (
    <>
      {segments.map((s, i) =>
        s.match ? (
          <mark key={i} className="rounded-xs bg-location-soft px-px text-location-fg">
            {s.text}
          </mark>
        ) : (
          <span key={i}>{s.text}</span>
        ),
      )}
    </>
  )
}
