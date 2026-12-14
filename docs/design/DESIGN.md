# Orbit design system

The reference mockups live outside this repository. The
mockups set palette, density and mood; this file is the rule. Inspiration: Linear, Things 3, Raycast. Calm,
dark, hairline borders, no neon, no "MVP checkbox list".

## Tokens (`web/src/styles/tokens.css`)

```css
:root {
  --bg-canvas: #0F1115;  --bg-sidebar: #0C0E12;  --bg-surface: #161920;
  --bg-surface-hover: #1C2029;  --bg-elevated: #212632;
  --border-subtle: rgba(255,255,255,.06);  --border-default: rgba(255,255,255,.10);  --border-strong: rgba(255,255,255,.16);
  --text-primary: #F3F4F6;  --text-secondary: #9CA3AF;  --text-muted: #6B7280;
  --accent-primary: #6366F1;  --accent-primary-hover: #7578F3;  --accent-primary-fg: #A5B4FC;  --accent-primary-bg: rgba(99,102,241,.14);
  --accent-time: #F59E0B;      --accent-time-bg: rgba(245,158,11,.12);      /* alerts, deadlines */
  --accent-location: #10B981;  --accent-location-bg: rgba(16,185,129,.12);  /* places, connected, matched */
  --accent-urgent: #F43F5E;    --accent-urgent-bg: rgba(244,63,94,.12);     /* high urgency, destructive */
  --accent-mcp: #A855F7;       --accent-mcp-bg: rgba(168,85,247,.12);       /* AI / MCP source, calendar */
}
```

Mapped into Tailwind v4 with `@theme inline` as semantic utilities: `bg-canvas`, `bg-sidebar`, `bg-surface`,
`bg-surface-hover`, `bg-elevated`, `border-subtle|default|strong`, `text-primary|secondary|muted`, and for each
accent `text-<accent>`, `bg-<accent>`, `bg-<accent>-soft`. **Components never use raw hex or Tailwind palette
colours.** Dark only for now; keep everything behind tokens so a light theme can be added.

Chip text on a soft accent background uses the accent colour lightened for contrast (≥ 4.5:1 on the surface).

## Type

Inter Variable (UI, `font-feature-settings: "cv02","cv03","cv04","cv11"`) and JetBrains Mono Variable
(expressions, subjects, shortcuts, timestamps, JSON), self-hosted via `@fontsource-variable/*`.

| Role | Size / line | Weight | Tracking |
|---|---|---|---|
| Page title | 20 / 28 | 600 | -0.02em |
| Section / group header | 13 / 20 | 600 | -0.01em |
| Item title | 14 / 20 | 500 | |
| Body / markdown | 14 / 22 | 400 | |
| Meta / chips | 12 / 16 | 500 | |
| Micro / shortcuts | 11 / 14 | 500 mono | |

On touch devices inputs and the composer are 16 px (iOS zooms below that).

## Shape, space, motion

- Radius: 12 modals, sheets, composer · 10 cards · 8 inputs, buttons, nav items · 6 chips, thumbnails · full for dots and counts.
- 4 px grid. Sidebar 240 px. Inspector and Edit View drawer 400 px. Content max width 1100 px in list layouts.
- Borders are 1 px hairlines. Canvas is flat; shadow `0 16px 40px rgba(0,0,0,.45), 0 0 0 1px var(--border-default)` only on floating layers (composer, popovers, menus).
- Motion 150 ms `cubic-bezier(0.16, 1, 0.3, 1)`; sheets 220 ms. No bounce. Respect `prefers-reduced-motion`.
- Focus ring: 2 px `--accent-primary` with 2 px offset in canvas colour, on keyboard focus only.

## Icons

`lucide-react`, `size={16}`, `strokeWidth={1.75}`. 18 px in the mobile tab bar. Interface icons are always lucide.

User-chosen icons (views, folders, label keys, avatars) are one stored string, rendered by `AppIcon`: a bare name in the
curated map (about 110 lucide icons, also written `lucide:name`) renders through lucide-react with no network call; any
other Iconify name `set:name` (`tabler:plane`, `simple-icons:github`) is loaded by the browser from the public Iconify
API with `@iconify/react` (`<Icon icon="set:name">`), in a separate chunk that is fetched with the first such icon.
Animated sets such as `line-md` play as Iconify draws them. While an icon loads `AppIcon` shows an empty svg of the same
size, and on an error the dashed-circle fallback until the page is reloaded. Iconify sets draw with their own stroke weight (the 1.75 rule applies to lucide only) and always use
`currentColor`, so they follow the same semantic text tokens. The inline picker shows the curated set and "More icons…"
opens the full dialog: sets list (filter by name or category), a virtualized grid per set with category chips, search
across all sets or inside one, a large preview with the `prefix:name`, and recent icons on the device. It is a
full-screen sheet on phones. If the Iconify API cannot be reached the dialog says so and the curated set keeps working.

An entity's `icon_style` (colour, quarter-turn rotation, flips) is applied wherever its icon is drawn: through
`resolveStyledIcon(name, style)` (a component like `resolveIcon`'s) or `<AppIcon name iconStyle color rotate hFlip vFlip>`
(`web/src/lib/icon-style.ts` holds the tokens, rotations and validation). Colour tokens map to the accent `-fg`
variables (`neutral` to `--text-secondary`); a custom `#rrggbb` is used as is and overrides the row's own text colour,
hover and active states included. Lucide icons are transformed with CSS, Iconify icons with Iconify's
`rotate`/`hFlip`/`vFlip`. The pickers edit it with `IconStyleControls` (palette swatches, a custom colour with a
non-blocking warning below 3:1 contrast against `--bg-surface`, rotate, flips, reset).

## Logo

Ringed planet: a filled-outline circle with one tilted elliptical ring passing behind and in front, stroke
gradient `#6366F1 → #818CF8`, on transparent. Wordmark `Orbit`, Inter 600, -0.02em, `--text-primary`. No
subtitle anywhere. One `Logo` component (mark, or mark + wordmark); the same SVG renders the PWA icons on a
`--bg-sidebar` rounded square.

## Layout

Desktop (≥ 1024 px): sidebar · main · optional right panel (inspector or Edit View) that pushes content at
≥ 1280 px and overlays with a scrim below.

Sidebar, top to bottom: Logo · `Quick capture ⌘K` button · **Smart views** (Inbox, Today, Upcoming, Anytime,
with counts) · **Views** (custom, with a + menu for New view and New folder) · **Automations** (Pulse, Webhooks) · **System** (MCP, People &
bots, Settings) · footer: connection status dot + label, user avatar menu.

Mobile (< 768 px, and the installed PWA): no sidebar. Bottom tab bar: Today · Inbox · Views · Search · More,
above the home-indicator inset. A capture bar ("Capture anything…" + mic/attach) floats above the tab bar on
list screens. Inspector, composer, Edit View and menus are bottom sheets with a grab handle, drag to dismiss.
Tables become cards. Boards scroll horizontally with column snap. Touch targets ≥ 44 px. Swipe an item right to
complete, left for snooze / more. `viewport-fit=cover`; pad with `env(safe-area-inset-*)`.

Page header: icon + title, optional one-line description, right side: layout switcher (segmented), filter
chips row below when the view defines quick filters, `Edit view`. Never a raw query bar on the canvas.

## Components

- **Button**: primary (indigo fill), secondary (elevated + hairline), ghost, danger; sizes sm 28, md 32, lg 40 (touch).
- **Chip**: 22 px high, radius 6, 12/16 medium. Variants: neutral (elevated), and soft accent (time, location,
  urgent, mcp, primary). Label values render as the value's display name (`High`), never `urgency=high`, coloured by
  the label key's value colour. Tags render as `#tag` in muted neutral. Source chip `AI via MCP` uses mcp accent with
  the sparkles icon.
- **Item row (list)**: 20 px round status toggle · optional 40 px thumbnail (first image) · title + one-line
  body preview · chips row (alert, place, label values chosen by the view, tags) · right: due/time in mono
  muted, source chip, `…` menu. Selected row: `--accent-primary-bg` wash with `--accent-primary` hairline.
- **Card (board, gallery, grid)**: radius 10, surface, hairline. Gallery cards lead with the image at natural
  aspect ratio (masonry), then audio player (play button + waveform + duration) or file pills, title, chips.
- **Group header**: coloured dot (value colour) + display name + count; collapsible.
- **Inspector**: title (editable inline), body (markdown editor), then sections: Details (label fields as rows
  with type-aware editors, tags, place, dates), Reminders, Attachments, Calendar, Source (who captured it, raw
  metadata collapsed). Autosaves; shows "Saved" quietly.
- **Composer**: see `docs/design/composer.md` once written; first line title, markdown body, inline token
  highlight, chips row, attachment strip, `Create ⌘↵`.
- **Empty states**: one muted icon, one sentence, one action. No illustrations.
- **Toasts**: bottom-centre on mobile (above tab bar), bottom-right on desktop; undo for complete/delete.

## Wording

Sentence case. Short labels. "Add to calendar", "Edit view", "New view", "Quick capture". Group names come
from data. Dates: "Today 14:00", "Tomorrow", "Sat 9:00", "12 Nov"; relative in tooltips. 24-hour clock.
