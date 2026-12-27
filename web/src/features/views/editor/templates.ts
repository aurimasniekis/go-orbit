import type { LabelKey, LabelKeyType, LabelValue } from '@/lib/api/types'
import type { ViewDraft } from './editor-store'

/**
 * Starter templates for "New view". Each is a complete draft plus the label
 * keys it relies on; keys that do not exist yet are created on save (keys
 * that exist are left exactly as they are).
 */

export interface TemplateLabelKey {
  key: string
  name: string
  type: LabelKeyType
  icon: string
  values?: LabelValue[]
}

export interface ViewTemplate {
  id: string
  name: string
  description: string
  draft: ViewDraft
  labelKeys: TemplateLabelKey[]
}

const urgency: TemplateLabelKey = {
  key: 'urgency',
  name: 'Urgency',
  type: 'enum',
  icon: 'flame',
  values: [
    { value: 'high', name: 'High', color: 'urgent' },
    { value: 'medium', name: 'Medium', color: 'time' },
    { value: 'low', name: 'Low', color: 'neutral' },
  ],
}

export const TEMPLATES: ViewTemplate[] = [
  {
    id: 'groceries',
    name: 'Groceries',
    description: 'A shopping list in the order you walk the shop. Tag items #groceries.',
    draft: {
      name: 'Groceries',
      icon: 'shopping-basket',
      description: 'Everything tagged #groceries, by aisle.',
      filter: '"groceries" in tags && status != "archived"',
      layout: 'aisle',
      group_by: 'labels.aisle',
      sort: 'created_at:asc',
      visible_fields: ['labels.qty', 'labels.store'],
      options: { aisle: { group_key: 'aisle', qty_key: 'qty' } },
    },
    labelKeys: [
      {
        key: 'aisle',
        name: 'Aisle',
        type: 'enum',
        icon: 'shopping-cart',
        values: [
          { value: 'produce', name: 'Produce', color: 'location' },
          { value: 'bakery', name: 'Bakery', color: 'time' },
          { value: 'dairy', name: 'Dairy', color: 'primary' },
          { value: 'meat', name: 'Meat & fish', color: 'urgent' },
          { value: 'pantry', name: 'Pantry', color: 'neutral' },
          { value: 'frozen', name: 'Frozen', color: 'primary' },
          { value: 'household', name: 'Household', color: 'mcp' },
        ],
      },
      { key: 'qty', name: 'Quantity', type: 'text', icon: 'hash' },
      { key: 'store', name: 'Store', type: 'text', icon: 'map-pin' },
    ],
  },
  {
    id: 'trip',
    name: 'Trip',
    description: 'Flights, stays and plans on a day-by-day itinerary. Label items trip=<name>.',
    draft: {
      name: 'Trip',
      icon: 'plane',
      description: 'Everything with a trip label, day by day.',
      filter: 'labels.trip != nil && status != "archived"',
      layout: 'timeline',
      group_by: '',
      sort: 'start_at:asc',
      visible_fields: ['labels.booking', 'tags'],
      options: { timeline: { date_field: 'auto', color_by: 'labels.booking' } },
    },
    labelKeys: [
      { key: 'trip', name: 'Trip', type: 'text', icon: 'plane' },
      {
        key: 'booking',
        name: 'Booking',
        type: 'enum',
        icon: 'ticket',
        values: [
          { value: 'flight', name: 'Flight', color: 'primary' },
          { value: 'stay', name: 'Stay', color: 'mcp' },
          { value: 'activity', name: 'Activity', color: 'location' },
          { value: 'food', name: 'Food', color: 'time' },
          { value: 'transport', name: 'Transport', color: 'neutral' },
        ],
      },
    ],
  },
  {
    id: 'notes',
    name: 'Notes & links',
    description: 'Things to keep rather than do. What you add here is a note.',
    draft: {
      name: 'Notes & links',
      icon: 'notebook',
      description: 'Links, references and other notes.',
      filter: 'kind == "note" && status != "archived"',
      layout: 'list',
      group_by: '',
      sort: 'created_at:desc',
      visible_fields: ['labels', 'tags'],
      options: { new_items: { kind: 'note', text: '' } },
    },
    labelKeys: [],
  },
  {
    id: 'moodboard',
    name: 'Moodboard',
    description: 'Photos, voice notes and files as a Pinterest-style wall.',
    draft: {
      name: 'Moodboard',
      icon: 'images',
      description: 'Everything with a photo, recording or file.',
      filter: 'has_attachments && status != "archived"',
      layout: 'gallery',
      group_by: '',
      sort: 'created_at:desc',
      visible_fields: ['labels.collection', 'tags'],
      options: { gallery: { size: 'md' } },
    },
    labelKeys: [{ key: 'collection', name: 'Collection', type: 'text', icon: 'palette' }],
  },
  {
    id: 'projects',
    name: 'Projects board',
    description: 'Project work in status columns; drag cards to move them along.',
    draft: {
      name: 'Projects',
      icon: 'kanban',
      description: 'Open project work by status.',
      filter: 'labels.project != nil && status != "archived"',
      layout: 'board',
      group_by: 'status',
      sort: 'sort_key:asc',
      visible_fields: ['labels.project', 'labels.urgency', 'tags', 'due_at'],
      options: { board: { source: 'group', hide_empty: false } },
    },
    labelKeys: [
      {
        key: 'project',
        name: 'Project',
        type: 'enum',
        icon: 'folder',
        values: [
          { value: 'home', name: 'Home', color: 'primary' },
          { value: 'work', name: 'Work', color: 'mcp' },
          { value: 'personal', name: 'Personal', color: 'location' },
        ],
      },
      urgency,
    ],
  },
  {
    id: 'everything',
    name: 'Everything table',
    description: 'Every item in a sortable table with your labels as columns.',
    draft: {
      name: 'Everything',
      icon: 'table',
      description: 'All items that are not archived.',
      filter: 'status != "archived"',
      layout: 'table',
      group_by: '',
      sort: 'updated_at:desc',
      visible_fields: ['status', 'labels', 'tags', 'due_at', 'place', 'source', 'created_at'],
      options: { table: { density: 'comfortable' } },
    },
    labelKeys: [urgency],
  },
]

/** missingLabelKeys lists the template keys that do not exist yet. */
export function missingLabelKeys(needed: TemplateLabelKey[], existing: Map<string, LabelKey>): TemplateLabelKey[] {
  return needed.filter((k) => !existing.has(k.key))
}
