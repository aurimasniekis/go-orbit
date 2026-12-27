# Views

A view is a saved filter with a presentation: a layout, a grouping, a sort, the fields to show and some options.
The built-in views and your own views use the same engine. Shapes and rules are in
[`contracts/core-api.md`](../contracts/core-api.md#view).

## Built-in views

| View | Shows | Shortcut |
|---|---|---|
| Inbox | Untriaged items that are not done or archived. Everything an assistant, a Pulse rule or Telegram creates lands here. | `g` `i` |
| Today | Open tasks due or starting before tomorrow, overdue ones included, and notes due or starting today. | `g` `t` |
| Upcoming | Open items due or starting tomorrow or later, grouped by due date. | `g` `u` |
| Anytime | Triaged open tasks with no due or start date. | `g` `a` |

An item is a task or a note. A note is something to keep, such as a link or a reference, and is never done. Notes
show in the Inbox until reviewed, in Today only on their own date, in Upcoming when dated later, in search and in
your own views; add `kind == "task"` to a view's filter to leave them out. See [Notes](#notes).

Built-in views cannot be deleted. Their layout, grouping, sort, visible fields and options are **per user**: when you
switch Today to a board, nobody else's Today changes. Their name, icon, description, filter and position are shared
by everyone. `reset_view_preferences` (`DELETE /api/v1/views/{id}/preferences`) drops your own presentation.

## Notes

In every layout a note has a small link or note icon where a task has its circle. It cannot be completed: `x`, a
swipe to the right, a drag into a Done or In progress column and a tap in the Aisle layout do not check it off
(`x` and the swipe say why). A note is **open** or **archived**, and is never overdue.

- **Convert one item** from its `…` menu (**Turn into note** / **Turn into task**) or with **Kind** in the item panel.
  A task that is done or in progress becomes an open note. Turned back into a task, it keeps its status.
- **Archive** a note from the same menu when you no longer want it, or delete it.
- **Make a view add notes:** in **Edit view**, under **New items**, set **New items here are** to **Notes**. The
  composer then starts on Note while that view is open, also offline and from the command palette's quick capture.
  **Starting text** (for example `#links`) is put in the empty composer, so that new items match the view's filter.
- **Convert what is already there:** **Turn the N items here into notes**, in the same section, changes every task the
  view's filter matches, after a confirmation, which says how many of them others own. It happens at once, without
  saving the view, and names any item it could not change. An item that changed meanwhile and no longer matches is left
  alone. If a change cannot be sent (for example the connection drops), it stops and says how many were changed and how
  many are left. Reminders that already passed are not sent again.

For a link list, start from the **Notes & links** template.

## Your own views

Create one from the **+** beside **Views** in the sidebar (**New view**). A view has:

| Field | Meaning |
|---|---|
| `name`, `slug`, `icon`, `description` | How it appears. The slug is its address: `/views/<slug>`. The icon is a lucide name or an Iconify `set:name` ([Icons](#icons)). |
| `filter` | A filter expression ([filters.md](filters.md)). Validated when you save. |
| `layout` | `list`, `board`, `table`, `gallery`, `timeline`, `aisle` or `grid`. |
| `group_by` | Empty, `status`, `source`, `due` (today / this week / later) or `labels.<key>`. |
| `sort` | `field:asc` or `field:desc`. One field on the server; extra rules break ties in the browser. |
| `visible_fields` | The chips on cards and rows, or the columns of the table: `labels.<key>`, `tags`, `due_at`, `attachments`, `source`, … |
| `options` | Per-layout settings and quick filters (below). Free-form JSON, at most 8 KiB. |
| `shared_with` | User ids who also see the view. Only the creator can change or delete it. |

Views are ordered by dragging them in the sidebar, and can be filed into [folders](#folders). Sharing a view does not share the items: each person sees the
items that they can see and that match the filter.

### Editing

**Edit view** opens a drawer. On screens 1280 px and wider it pushes the page aside; below that it is a sheet (a
bottom sheet on phones). The page previews your draft (filter, sort, layout, options) until you **Save** or
**Discard**.

- **Filter.** A builder with rows of field, operator and value, and an **Expression** tab with a code editor,
  completion and inline errors at the exact position. The builder is offered only when it can represent the
  expression; otherwise you edit the expression.
- **Layout**, **Group by**, **Sort** (several rules), **Fields** (drag to order, toggle to show), per-layout
  options and **Quick filters**.
- **Duplicate** and **Delete**.

If someone else saved the view while you were editing, Save shows a conflict banner instead of overwriting.

![The Edit view drawer beside a board: name, description, a filter builder with three conditions marked Valid filter, and the layout choices](../../site/public/screenshots/view-editor.png "Edit view: the filter builder, with the page previewing the draft")

## Folders

Folders keep a long list of views tidy. A folder holds views and other folders, up to four levels deep, and each
person can have 200. Built-in views (Inbox, Today, Upcoming, Anytime) stay at the top and cannot be filed.

![The sidebar with a Trips folder open: Japan inside it holds the Flights view, and Hotels sits next to Japan](../../site/public/screenshots/folders-sidebar.png "The sidebar: folders first, then views, nested")

### On a computer

- **New folder** in the **+** menu beside **Views** in the sidebar (or the command palette) makes one. Give it a name, an icon and a description.
- The chevron opens and closes a folder, and the sidebar remembers which are open on this device. A folder that
  holds the page you are on opens by itself. Clicking the name opens the folder page.
- The **⋯** on every folder and view has Open, Edit, Share, New view here, New folder here, **Move to…** and
  Delete. Drag the grip beside a row (or use the keyboard on it) to reorder it among its neighbours.
- **Move to…** opens a list of your folders. Places that would put a folder inside itself, past four levels or
  where it already is are greyed out with the reason. Dragging a row into another folder is not supported; use
  Move to….
- The **Folder** row of the Edit view drawer files a view; **New view here** starts one inside a folder.

![The Move Hotels dialog: Top level and the folders, with Trips marked Already here](../../site/public/screenshots/folders-move.png "Move to…")

### On a phone

The Views tab lists your folders as cards above your views. A card opens the folder page; its **⋯** (always
visible) has the same actions as on a computer, and Move to… is a sheet with large rows.

![The Views tab on a phone: the smart views, a Trips folder card with its menu, and New view and New folder](../../site/public/screenshots/phone-folders.png "The Views tab")

### The folder page

`/folders/<id>` opens on **All items** and has a second tab, **Views**:

- **All items** (the first thing you see) lists every item that matches **any** view in the folder or in a folder below it,
  each item once. An empty folder shows an empty state instead, with **New view here**.
- **Views** shows the subfolders and views of the folder as cards. It is at `/folders/<id>?tab=views`.

![The Trips folder, All items tab: three items that match the Flights and Hotels views, newest first](../../site/public/screenshots/folders-all-items.png "All items")

![The Trips folder, Views tab: the Japan folder and the Hotels view as cards](../../site/public/screenshots/folders-views-tab.png "The Views tab of a folder")

How All items works:

- The views' filters are combined with OR. A view with an empty filter makes All items everything you can see.
- Each filter is read **as you**: `me()` is you, and you only get items you may see. In a view shared with you,
  `owner == me()` therefore lists your items, not the owner's.
- Sort it with the menu (newest first by default). It is a plain list: no grouping or layouts, and no count.
- At most 50 views are combined; a bigger folder says so, and you open a subfolder. A view whose filter no
  longer compiles is skipped.

### Deleting a folder

Delete asks what to do with what is inside. By default **nothing is deleted**: the subfolders and views move to
the folder's parent (or the top level). Tick **Also delete the N views inside** to delete the folder, its
subfolders and your views in them for good. Views shared with you and shared folders you had filed there are only
moved to the parent. The box is off by default and disabled when there are no views of yours inside.

![The delete dialog: one view directly inside moves to Trips, with the box Also delete the 1 view inside unchecked](../../site/public/screenshots/folders-delete.png "Delete a folder")

### Sharing a folder

**Share…** in a folder's ⋯ menu picks people (anyone with an Orbit account who appears in People & bots).

![The Share Trips dialog with Bea ticked](../../site/public/screenshots/folders-share.png "Share a folder")

- Sharing a folder shares **every view and subfolder in it, now and later**, with the people you chose, read-only:
  they can open and duplicate the views, but only you change them. Each person still sees only the items they may
  see, matched by the view's filter.
- **Moving shares too.** A view or folder you move into a shared folder is shared with its people; moving it out
  stops that, unless it is shared another way. The Move to… dialog says who gains or loses sight before you
  confirm. Views shared with you that you filed in your own folder are never passed on.
- The people you share with see the folder at the top of their list (or in one of their own folders if they
  move it there with Move to…) and below it your folders and order. Nothing above it is shown to them. They
  cannot edit, share, delete or file things in it, and they cannot hide it; you can stop sharing at any time and
  it disappears from their screens at once.
- Deleting a shared folder deletes it for everyone, and the views deleted with it too.

### Assistants and Terraform

- The MCP tools `list_view_folders`, `get_view_folder`, `create_view_folder`, `update_view_folder`,
  `delete_view_folder` (destructive; `delete_views=true` also deletes your views inside) and `arrange_views`
  (move and order folders and views in one call) work on the same folders. `find_items` takes `folder` for All
  items, `list_views` takes `folder` to list one folder's views, and `orbit://view-folders` lists the tree.
- Views carry `folder_id`. An update that leaves it out keeps the view where it is.

## Layouts

Switch layouts with the icons in the view header. On your own views the switch is saved at once. Grouping is done
in the browser from one fetched list, so every layout shows the same items.

| Layout | What it is for | Notes |
|---|---|---|
| **List** | The default. Rows with chips, grouped under headers. | `j` / `k` move, `x` completes a task, `Enter` opens. On phones, swipe a row to complete (tasks) or snooze. |
| **Board** | Columns to drag cards between. | Columns come from `group_by` (status or an enum label key) or from chosen tags. Dropping a card changes the status, label or tag. Drag within a column to reorder. Each card has a keyboard "Move" handle. On phones columns snap and a long press starts a drag. |
| **Table** | A spreadsheet-like grid with inline editing. | Cells are typed by the label key (text, enum, number, date, duration). Sortable headers, column resize and reorder, comfortable or compact density. On phones rows become cards. |
| **Gallery** | A masonry wall of pictures, voice notes and files. | Images at their natural ratio with a lightbox; audio with a player; items without a file as quote cards. Card size small, medium or large. |
| **Timeline** | Items on a day-by-day rail. | Sticky day headers, times, span bars for items with a start and an end, place chips, a "Now" marker and a collapsed "No date" group. Choose the date field (auto, `start_at`, `due_at`) and what colours the dots (status or a label key). |
| **Aisle** | A shopping checklist. | Grouped by a label key (default the view's group), with a quantity label shown as a pill. Tap anywhere on a row to check it off. Checked items move to a Done group; **Clear done** archives them, with Undo. Shows "N of M" and keeps the screen awake while open. |
| **Grid** | Even cards. | |

![The Priorities view as a board with High, Medium and Low columns of cards and an empty No urgency column](../../site/public/screenshots/view-board.png "Board, grouped by the Urgency label key")

![The Everything view as a table with Item, Status, Urgency, Project, Effort and Tags columns](../../site/public/screenshots/view-table.png "Table, with typed cells")

![The Moodboard view as a masonry gallery of pictures in several aspect ratios and a voice note with a waveform](../../site/public/screenshots/view-gallery.png "Gallery, with pictures and a voice note")

![The Tokyo trip view as a timeline: a flight, a hotel stay shown as a span over several days, and activities with place chips under day headers](../../site/public/screenshots/view-timeline.png "Timeline, with span bars and place chips")

![The Groceries view as an aisle checklist: 2 of 12 done, groups for Produce, Bakery and Dairy, a quantity pill on each row, and Keep screen on and Clear done buttons](../../site/public/screenshots/view-aisle.png "Aisle, a shopping checklist grouped by a label key")

Layout options live in `options`:

```json
{
  "board":    { "source": "group", "tags": [], "hide_empty": false },
  "gallery":  { "size": "md" },
  "timeline": { "date_field": "auto", "color_by": "labels.booking" },
  "aisle":    { "group_key": "aisle", "qty_key": "qty" },
  "table":    { "density": "comfortable", "sizing": {}, "order": [] },
  "quick_filters": [ { "kind": "label", "key": "store", "value": "lidl" }, { "kind": "tag", "tag": "bulk" } ],
  "sort_more": ["title:asc"]
}
```

These are the keys the web UI reads and writes. Unknown keys are kept, so other clients can store their own.

## Label keys as custom fields

A label is `key=value` on an item: `urgency=high`, `project=home`, `aisle=dairy`. Any key works the moment you type
it. A **label key** definition turns a key into a proper field:

| Property | Effect |
|---|---|
| `name` | The display name: a group header reads **High**, not `urgency=high`. |
| `type` | `text`, `enum`, `number`, `date` or `duration`. Decides the editor in the table and inspector, and how values sort. |
| `values` (enum) | An ordered list of `{ value, name, color }`. The order is the group order and the sort order, so High comes before Medium whatever the alphabet says. |
| `color` | A token name: `neutral`, `primary`, `time`, `location`, `urgent` or `mcp`. |
| `icon` | A lucide icon name (`flame`) or any Iconify name `set:name` (`tabler:plane`). See [Icons](#icons). |

- A key is created automatically, as `text`, the first time an item uses it.
- Label keys are shared by all users.
- Keys match `[a-z][a-z0-9_]{0,31}`. Values are text up to 200 characters.
- Deleting a definition does not remove the label from items.

Define the keys a view relies on **before** you use them, or they start as plain text. Ways to define one:

- a view template (below) creates the keys it needs;
- the API or an assistant: `create_label_key`, `update_label_key`;
- Terraform: `orbit_label_key` ([terraform.md](terraform.md)).

Edit a key's name, type, icon and choices (order and colour) in **Settings → Labels & fields**, or with "Edit field…"
on a label in the inspector or on a group header.

![Settings, Labels and fields: label keys such as Urgency, Project and Aisle with their type, their coloured choices and the number of items that use them](../../site/public/screenshots/label-fields.png "Settings → Labels & fields")

In filters a label is `labels.<key>`. A number key compares numerically: `labels.qty >= 2`.

## Templates

**New view** offers six starters. Each is a complete view plus the label keys it needs. Keys that already exist are
left exactly as they are; only missing ones are created.

| Template | Filter | Layout | Label keys it creates |
|---|---|---|---|
| Groceries | `"groceries" in tags && status != "archived"` | aisle | `aisle` (enum: produce, bakery, dairy, meat, pantry, frozen, household), `qty`, `store` |
| Trip | `labels.trip != nil && status != "archived"` | timeline | `trip`, `booking` (enum: flight, stay, activity, food, transport) |
| Notes & links | `kind == "note" && status != "archived"`, adds notes | list | none |
| Moodboard | `has_attachments && status != "archived"` | gallery | `collection` |
| Projects board | `labels.project != nil && status != "archived"` | board | `project` (enum: home, work, personal), `urgency` (enum: high, medium, low) |
| Everything table | `status != "archived"` | table | `urgency` |

So a grocery item is `Oat milk #groceries aisle=dairy qty=2`, and a trip item is `Flight to Tokyo trip=tokyo
booking=flight` with a start and end time.

## Quick filters

Quick filters are chips in the view header that narrow the loaded list without changing the view. Add them in the
Edit View drawer. A chip is a label value (`store: Lidl`) or a tag (`#bulk`).

- Chips on the same label key are alternatives: `store: Lidl` and `store: Maxima` together show both.
- All tag chips are alternatives to each other.
- Chips on different keys must all match.
- **Clear all** turns every chip off. The header shows "N of M items" while chips are active.

Quick filters run in the browser on the items already loaded. For a narrowing that should be part of the view,
change the filter instead.

## Views for assistants and Terraform

- `list_views` and the `orbit://views` resource give an assistant every view with its filter and item count.
  `find_items` takes `view=<slug>`.
- `orbit_view` in the Terraform provider manages views, and can adopt the built-in ones.
- `order_views` (`PUT /api/v1/views/order`) sets the order of custom views. Views inside a folder shared with you keep
  their owner's order: `order_views` skips them without an error, while `arrange_views` refuses them with 422
  `folder_not_yours`.
- Folders have their own tools; see [Folders](#folders).

## Icons

Views, folders, labels & fields and people's avatars share one icon picker. The small picker opens on your **recent**
icons, from any set. When you have only a few, Orbit's built-in icons (about 110, drawn by Orbit itself) follow as
**suggestions**. Type to search every icon on [Iconify](https://iconify.design); built-in matches come first, and each
icon's name and set show on hover and to screen readers. **More icons…** opens the full browser: it starts on
Recent when you have recent icons (otherwise on Orbit's built-in suggestions), with the search box ready ("Search all
icons"). It covers every Iconify set (Tabler, Material Design, Simple
Icons for brands, emoji sets and more), listed with its licence and author. Pick a set in the sidebar to browse it
by category or to search only inside it ("Search <set>"); **Orbit** is one of those sets. The arrow keys move
through the grid, Enter chooses, and Select confirms. Choosing an icon in either picker adds it to the recent list
(up to 24, kept on this device).

![The icon browser on a computer: it opens on Recent, with the search box "Search all icons" and the chosen icon previewed as tabler:plane](../../site/public/screenshots/icon-picker.png "The icon browser: sets on the left, recent icons, a preview")

![The same browser on a phone: a set menu, the search box, recent icons and the preview](../../site/public/screenshots/icon-picker-phone.png "On a phone the browser fills the screen")

An icon is stored as text: a bare name such as `flame` is a built-in icon, and `set:name` such as `tabler:plane` or
`simple-icons:github` is an Iconify icon. Existing icons keep working unchanged. Orbit does not check that an Iconify
name exists; an unknown one shows a dashed circle.

Icons outside the built-in set are loaded by your browser from the public Iconify API (`api.iconify.design`), not by
the Orbit server, so those icons need that connection and the host learns which icons you view. If it cannot be
reached, the picker still offers your recent icons and the built-in icons and shows a short message, and Iconify icons already in
use show a dashed circle until you reload the page. The icon licence is the set's own; check it for public use.

An icon can also have a style: a colour (one of the palette colours, or any `#rrggbb`), a rotation by quarter turns and
a horizontal or vertical flip. Orbit draws the style everywhere the icon appears; palette colours follow the theme.

Both pickers (and the avatar picker for people) have a **Style** row under the icons:

- **Colour**: the default (the normal text colour), the six palette colours (Grey, Indigo, Violet, Green, Amber, Rose),
  or **Custom colour**. Custom shows a colour chooser and a text field for a `#rrggbb` value. A custom colour with less
  than 3:1 contrast against the surface it is drawn on gets a warning ("Low contrast"); the colour is still saved, so
  the choice stays yours. Palette colours follow the theme and never warn.
- **Rotate**: 0°, 90°, 180° or 270°, clockwise.
- **Flip horizontally** and **Flip vertically**: toggles that can be combined with a rotation.
- **Reset style** puts the colour, rotation and flips back to the default.

In the small picker a style change applies to the icon button at once; in the full browser it is previewed beside the
selected icon and applies with **Select**. Either way it is saved with the rest of the form (**Save** on a view, field or
profile, **Save** or **Create** on a folder). Assistants and scripts set the same thing as `icon_style` (see
[core-api.md](../contracts/core-api.md#icon-style)).

![The icon picker on a computer with the Style row: colour swatches, rotation, flips and Reset style](../../site/public/screenshots/icon-style.png "The Style row of the icon picker")

![The same Style row on a phone](../../site/public/screenshots/icon-style-phone.png "On a phone the Style row fits the picker")
