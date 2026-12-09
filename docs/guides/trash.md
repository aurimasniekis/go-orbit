# Trash

Deleting an item does not delete it. It moves to the trash, where it stays for 30 days (`trash.retention`,
see [configuration.md](configuration.md)) and is then deleted for good, with its attachments. Until then you can put it
back exactly as it was.

![The Trash screen: three deleted items, each with when it was deleted, when it is gone for good, and Restore and Delete forever buttons](../../site/public/screenshots/trash.png "Trash: deleted items with Restore and Delete forever")

## Delete and undo

Delete an item from its `…` menu in the inspector or from a list. A toast says **Moved to trash** and offers
**Undo** for a few seconds. Undo restores the item; after the toast is gone, restore it from the Trash.

## The Trash screen

Open **Trash** in the sidebar, or in **More** on a phone. It lists your deleted items, most recently deleted first,
with how long ago each was deleted and when it is gone for good (for example "Deleted 3 days ago, gone in 27
days").

| Action | Result |
|---|---|
| Open an item | Shows it read-only with a banner and a **Restore** button. |
| **Restore** | Puts the item back in its lists and views. |
| **Delete forever** | Asks first, then deletes the item and its attachments for good. Only the item's owner sees this button. |
| **Empty trash** | Asks first (the count comes from the server, not from the pages loaded), then deletes for good every item you own in the trash. Items you deleted but that belong to someone else stay for their owner. |

## Who sees what

- **Who can trash and restore.** Anyone who can see an item can move it to the trash and restore it, including a user
  it only mentions. (Deleting was already open to everyone who can see the item; the trash does not change that.)
  Only the owner can delete an item for good or empty it from the trash.
- A trashed item is in its owner's trash. For a household item that someone else deleted, whoever deleted it also
  sees it in their Trash (marked "owned by" the owner) and can restore it, which is what makes Undo work for
  everyone. Only the owner can delete it for good.
- A trashed item is hidden everywhere else: lists, views and counts, search, shares and mentions (people it was shared
  with lose access until it is restored), the calendar, webhooks and the MCP tools.
- Reminders on a trashed item do not fire. Restoring does not fire reminders whose time passed in the meantime.
- Restoring puts the calendar event back when its calendar is still connected.

## Assistants and scripts

`delete_item` (`DELETE /api/v1/items/{id}`) moves an item to the trash. `list_trash`, `restore_item`,
`delete_forever` and `empty_trash` do the rest; see [contracts/core-api.md](../contracts/core-api.md). Items carry
`trashed_at`, `trashed_by` and `purge_at`. The events are `item.trashed` and `item.restored`;
`item.deleted` now means deleted for good ([contracts/events.md](../contracts/events.md)).
