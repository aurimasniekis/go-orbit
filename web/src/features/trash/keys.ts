/** Query keys of the trash (kept apart from api.ts so the item mutations can invalidate them without a cycle). */
export const trashKeys = {
  all: ['trash'] as const,
  list: ['trash', 'list'] as const,
}
