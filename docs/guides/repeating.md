# Repeating items

A repeating item is an ordinary task with a rule. When you finish it, it stays in your history as done and Orbit creates
the next one, with the next date. There is only ever one open item of a series.

## Setting it up

**In the composer**, write `every …` on the title line:

```text
Water the plants every 7 days after done
```

| You write | The item repeats |
|---|---|
| `every day`, `every week`, `every month`, `every year` | on that schedule |
| `every 3 days`, `every 2 weeks` | at that interval |
| `every mon`, `every tue and fri` | weekly on those days |
| `… after done` (`every 7 days after done`, `every 3 hours after done`) | counted from the moment you finish |

- The words stay in the title, as dates do.
- A chip says what was understood. Click it to change what the next date counts from, or remove it when "every" is just
  part of the title ("Read every day poem"). A dismissed phrase is plain text: no date is read from it either.
- A date on the same line is the first date (`Pay rent every month 1 dec`). Without one, the first item is due today
  (all day), or on the first named weekday. With `after done` it is due one interval from now.
- An all-day date cannot count from a moment, so `tomorrow every 3 months after done` counts from the day you finish.
- `until` with a day ends the series: `every day until 31 dec`. That day is the **Last date**, not the first one. A time
  after it belongs to the items (`every day until friday at 9:00`); a time range there, or a time before the day
  (`until 9:00 friday`), is dropped. A month alone (`until december`) is not a day: it
  is read as the first date, and the series has no end.
- `after done` may follow a time, a day or `until`: `every 7 days 9:00 after done`.
- Weekdays stay on the schedule: `every mon after done` repeats every Monday.
- A note does not repeat, and quick capture from the command palette does not repeat either. In both, the words of
  `every …` and `until …` stay in the title and set no date, so `every mon` is not one Monday. A day written
  elsewhere on the line, such as `tomorrow`, is still read.

**In the item panel**, set **Repeat** under **Due**: Never, Daily, Weekly, Monthly, Yearly or Custom. The item needs a due
or start date. Custom sets the interval, its unit and, for a weekly schedule, the weekdays.

- **Count from** is what the next date counts from:
  - **The schedule**: the fixed pattern, for example every Monday, even if you finish late.
  - **The day I finish**: that day plus the interval, at the item's usual time.
  - **The moment I finish**: exactly that long after you tick it. Not for all-day items.
- **Last date** ends the series: no item is created after it.

Below the settings the panel shows when the next one comes, and **Previous one** / **Next one** open the neighbouring
items of the series.

## Finishing, skipping and stopping

- **Finish** it from any list, board, table, the panel, a notification, Telegram or an assistant. The web app says when
  the next one is due, with **Undo**. Undo removes the next item again, as long as nobody has changed it. A changed one
  stays, and the reopened item no longer repeats.
- **Skip this time** (the `…` menu) archives the item without marking it done and creates the next. It needs a
  connection.
- **Stop repeating** (the `…` menu or the panel) removes the rule; the item stays.
- Archiving or deleting the open item also ends the series.
- A repeating item cannot become a note. Stop repeating it first.

## Dates

- On the schedule, finishing late gives one next item in the future, not one for each you missed. Finishing early does
  not bring the same occurrence back.
- Moving a date by hand changes that item only. Saving the Repeat setting again starts the pattern anew from the item's
  dates.
- A monthly item on the 31st falls on the last day of shorter months and returns to the 31st.
- **All-day items finished late.** When an all-day item on the schedule is finished late on a day of its pattern, the
  server setting [`repeat.all_day_late`](configuration.md#repeat) decides whether that day is covered. With `next`, the
  default, last Monday's weekly item finished this Monday is next due next Monday. With `today` it is due today.

## What the next item gets

The title, notes, labels, tags, people, place, visibility and calendar, and reminders set as an offset ("1 day before").
Reminders at a fixed time and snoozes stay behind.

**Files carry over every time.** The finished item and the next one show the same file. Removing it from one does not
remove it from the other.

## Offline

Ticking a repeating item without a connection is queued like any other change, and it is finished even if it was
changed elsewhere meanwhile. In the panel, a tick made while what you just typed is still unsaved goes with it as one
edit, which is refused like any edit of an item changed elsewhere. Edits you make after ticking are refused then too.
The next item appears when it syncs. The
server counts the item as finished at that moment, so the next date of one that repeats from completion is counted from
then.

The API and MCP forms are in [contracts/core-api.md](../contracts/core-api.md#repeating-items).
