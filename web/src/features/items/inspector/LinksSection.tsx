import { Link2 } from 'lucide-react'
import type { Item } from '@/lib/api/types'
import { LinkPreview } from '../components/LinkPreview'
import { Section } from './Section'

/**
 * LinksSection lists the links in the title and notes with their previews
 * (item `links`, at most 10). A link the server has not previewed yet shows
 * its host; nothing is fetched from here.
 */
export function LinksSection({ item }: { item: Pick<Item, 'links'> }) {
  const links = item.links ?? []
  if (links.length === 0) return null
  return (
    <Section icon={Link2} title={links.length === 1 ? 'Link' : `Links · ${links.length}`}>
      <ul className="flex flex-col gap-1.5" aria-label="Links">
        {links.map((l, i) => (
          <li key={`${l.url}-${i}`}>
            <LinkPreview link={l} />
          </li>
        ))}
      </ul>
    </Section>
  )
}
