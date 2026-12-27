package items

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"reflect"
	"time"

	"github.com/danielgtaylor/huma/v2"

	"github.com/aurimasniekis/go-orbit/internal/attachments"
	"github.com/aurimasniekis/go-orbit/internal/changes"
	"github.com/aurimasniekis/go-orbit/internal/domain"
	"github.com/aurimasniekis/go-orbit/internal/reminders"
	"github.com/aurimasniekis/go-orbit/internal/repeat"
	"github.com/aurimasniekis/go-orbit/internal/store"
)

// Repeating items.
//
// Finishing (or skipping) an item that has a rule creates the next one in the
// same transaction. Only the newest item of a series is live: reopening an
// earlier one takes the next one back if nobody has touched it, and otherwise
// makes the reopened item a one-off. A finished item keeps its rule for that.

// Repeat is an item's repeat rule.
type Repeat repeat.Rule

// Schema renders Repeat inline and nullable (null means "does not repeat").
func (Repeat) Schema(r huma.Registry) *huma.Schema {
	s := huma.SchemaFromType(r, reflect.TypeFor[repeat.Rule]())
	s.Nullable = true
	s.Description = "How the item repeats; null when it does not. Finishing the item creates the next one."
	return s
}

// ParseRepeat reads a rule from its column; nil when there is none.
func ParseRepeat(text sql.NullString) *Repeat {
	var r Repeat
	if !text.Valid || json.Unmarshal([]byte(text.String), &r) != nil {
		return nil
	}
	return &r
}

// finished reports whether a status ends an occurrence.
func finished(status string) bool { return status == "done" || status == "archived" }

func (f *fields) dates() repeat.Dates { return repeat.Dates{Due: f.due, Start: f.start, End: f.end} }

// repeatProblem says why an item with these fields cannot have its rule.
func (f *fields) repeatProblem() string {
	switch {
	case f.kind == "note":
		return "a note cannot repeat: stop repeating first (repeat null), or keep it a task"
	case f.dates().Base() == nil:
		return "a repeating item needs a due or start date: set one, or stop repeating first (repeat null)"
	case f.allDay && f.repeat.Basis == repeat.CompletionTime:
		return "an all-day item has no time of day, so it cannot count from completion_time: use completion_date or schedule"
	}
	return ""
}

// checkRepeat applies the rules that depend on what the item was before. was
// is its status until now ("" for a new item); set is true when this write
// gives the rule. validate checks the rest.
func (f *fields) checkRepeat(was string, set bool) error {
	switch {
	case f.repeat == nil:
	case set && finished(f.status) && (was == "" || finished(was)):
		return domain.Invalid("repeat", "only an item that is still to be done can repeat: reopen it first (status open)")
	case !set && finished(was) && f.repeatProblem() != "":
		// History: the series went on without it, so it becomes a one-off.
		f.repeat = nil
	}
	return nil
}

// anchorRepeat starts the pattern at the item's dates when the rule is given,
// and when a date is added or cleared or the item starts or stops being
// all-day: the old pattern then no longer fits. Moving a date leaves the
// pattern alone.
func (f *fields) anchorRepeat(cur *Item, set bool) {
	same := func(a, b *time.Time) bool { return (a == nil) == (b == nil) }
	switch {
	case f.repeat == nil:
		f.anchor, f.slot = nil, nil
	case set || f.anchor == nil || f.slot == nil || cur.AllDay != f.allDay ||
		!same(cur.DueAt, f.due) || !same(cur.StartAt, f.start) || !same(cur.EndAt, f.end):
		d := repeat.Dates{Due: asStored(f.due), Start: asStored(f.start), End: asStored(f.end)}
		f.anchor, f.slot = &d, d.Base()
	}
}

// asStored is t as its column holds it, in UTC to the millisecond. The anchor
// must not be finer than the slot, or a slot would count as after itself.
func asStored(t *time.Time) *time.Time {
	if t == nil {
		return nil
	}
	v := t.UTC().Truncate(time.Millisecond)
	return &v
}

// next returns the dates of the item after this one when it is finished at
// done; false when it does not repeat or was the last.
func (s *Service) next(f *fields, done time.Time) (repeat.Dates, bool) {
	if f.repeat == nil || f.anchor == nil || f.slot == nil {
		return repeat.Dates{}, false
	}
	cur := f.dates().Base()
	if cur == nil {
		return repeat.Dates{}, false
	}
	return repeat.Rule(*f.repeat).Next(*f.anchor, repeat.Occurrence{Slot: *f.slot, Date: *cur, AllDay: f.allDay}, done, s.loc(), s.AllDayLateToday)
}

func (s *Service) loc() *time.Location {
	if s.Loc == nil {
		return time.UTC
	}
	return s.Loc
}

// createNext creates the item after cur, whose fields are now f.
func (s *Service) createNext(ctx context.Context, tx *store.Tx, now time.Time, id string, cur *Item, f *fields, dates repeat.Dates) error {
	// An item that was reopened as a one-off and then given a rule again has
	// an older next item, which now belongs to no series.
	old, err := s.nextItem(ctx, tx, cur.ID)
	if err != nil {
		return err
	}
	if old != nil {
		if err := s.detach(ctx, tx, now, old, false); err != nil {
			return err
		}
	}
	n := *f
	n.status = "open"
	n.due, n.start, n.end = dates.Due, dates.Start, dates.End
	n.slot = dates.Base()
	_, err = s.insertTx(ctx, tx, now, &n, insert{id: id, owner: cur.OwnerID, source: cur.Source, triaged: true, previousID: cur.ID})
	return err
}

// nextItem reads the item after id, also one in the trash; nil when there is
// none.
func (s *Service) nextItem(ctx context.Context, tx *store.Tx, id string) (*Item, error) {
	it, err := scanItem(tx.QueryRowContext(ctx, `SELECT `+cols+` FROM items i WHERE i.repeat_prev_id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &it, nil
}

// takeBackNext makes room for a reopened item: the item after it is deleted
// for good if nobody has touched it, and stops repeating if it is in the
// trash. It reports whether the reopened item is the live one of the series.
func (s *Service) takeBackNext(ctx context.Context, tx *store.Tx, now time.Time, id string) (bool, error) {
	next, err := s.nextItem(ctx, tx, id)
	if err != nil || next == nil {
		return err == nil, err
	}
	later, err := s.nextItem(ctx, tx, next.ID)
	if err != nil || later != nil {
		return false, err // the series went on after it
	}
	if next.TrashedAt != nil {
		return true, s.detach(ctx, tx, now, next, true)
	}
	if untouched, err := s.untouched(ctx, tx, id, next); err != nil || !untouched {
		return false, err
	}
	return true, s.hardDelete(ctx, tx, now, next, "item.delete")
}

// untouched reports whether next is as finishing the item before it left it.
// Its own reminders, attachments and calendar do not change its revision, so
// they are looked at too; the files, reminders and calendar it was created with
// do not count.
func (s *Service) untouched(ctx context.Context, tx *store.Tx, id string, next *Item) (bool, error) {
	if next.Revision != 1 {
		return false, nil
	}
	if s.Calendar != nil {
		if ok, err := s.Calendar.SameCalendar(ctx, tx, id, next.ID); err != nil || !ok {
			return false, err
		}
	}
	if ok, err := attachments.OnlyCarried(ctx, tx, id, next.ID, next.CreatedAt); err != nil || !ok {
		return false, err
	}
	return reminders.OnlyCopied(ctx, tx, id, next.ID, next.CreatedAt)
}

// detach cuts it loose from the item before it. With stop it no longer
// repeats either.
func (s *Service) detach(ctx context.Context, tx *store.Tx, now time.Time, it *Item, stop bool) error {
	set, changed := `repeat_prev_id = NULL`, []string{"previous_item_id"}
	if stop {
		set += `, repeat = NULL, repeat_anchor = NULL, repeat_slot = NULL`
		changed = append(changed, "repeat")
	}
	if _, err := tx.ExecContext(ctx, `UPDATE items SET `+set+`, updated_at = ?, revision = revision + 1 WHERE id = ?`, domain.MS(now), it.ID); err != nil {
		return err
	}
	return s.relinked(ctx, tx, now, it, changed)
}

// relinked records that the series links or the rule of it changed.
func (s *Service) relinked(ctx context.Context, tx *store.Tx, now time.Time, it *Item, changed []string) error {
	if err := domain.Audit(ctx, tx, now, "item.update", "item", it.ID, map[string]any{"fields": changed}); err != nil {
		return err
	}
	if err := changes.Record(ctx, tx, now, changes.Change{Kind: changes.KindItem, ID: it.ID, Action: changes.Updated, OwnerID: it.OwnerID,
		Household: it.Visibility == "household"}); err != nil {
		return err
	}
	return s.Events.Append(ctx, tx, now, EvUpdated, it.ID, s.event(it.ID, fieldsOf(it), it.Source))
}

// deleteRow deletes an item's row and joins its neighbours in the series, so
// the item after it still leads back to the one before. That has to raise the
// later item's revision: it is what keeps reopening the earlier one from taking
// it back as its own next item, and deleting it.
func (s *Service) deleteRow(ctx context.Context, tx *store.Tx, now time.Time, id string) error {
	// Read both now: an earlier delete in this transaction may have moved them.
	var prev, next sql.NullString
	if err := tx.QueryRowContext(ctx, `SELECT repeat_prev_id, (SELECT n.id FROM items n WHERE n.repeat_prev_id = i.id) FROM items i WHERE i.id = ?`, id).
		Scan(&prev, &next); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM items WHERE id = ?`, id); err != nil {
		return err
	}
	if !prev.Valid || !next.Valid {
		return nil
	}
	if _, err := tx.ExecContext(ctx, `UPDATE items SET repeat_prev_id = ?, updated_at = ?, revision = revision + 1 WHERE id = ?`,
		prev.String, domain.MS(now), next.String); err != nil {
		return err
	}
	later, err := scanItem(tx.QueryRowContext(ctx, `SELECT `+cols+` FROM items i WHERE i.id = ?`, next.String))
	if err != nil {
		return err
	}
	return s.relinked(ctx, tx, now, &later, []string{"previous_item_id"})
}

// Skip moves a repeating item on without doing it: the item is archived and
// the next one is created, as when it is finished.
func (s *Service) Skip(ctx context.Context, id string, rev int64) (*Item, error) {
	archived := "archived"
	return s.update(ctx, id, rev, PatchItemInput{Status: &archived}, updateOptions{action: "item.skip", skip: true})
}

// withSeries fills previous_item_id, next_item_id and next_due_at. An item
// the caller cannot see, or that is in the trash, is not named.
func (s *Service) withSeries(ctx context.Context, q store.Execer, list []*Item) error {
	if len(list) == 0 {
		return nil
	}
	byID := make(map[string]*Item, len(list))
	idList := make([]any, 0, len(list))
	prev := make([]any, 0, len(list))
	for _, it := range list {
		byID[it.ID] = it
		idList = append(idList, it.ID)
		if it.previousID != "" {
			prev = append(prev, it.previousID)
		}
		if it.Status == "open" || it.Status == "in_progress" {
			if it.Repeat != nil && it.Repeat.Basis == repeat.Schedule {
				if d, ok := s.next(fieldsOf(it), s.Clock.Now()); ok {
					it.NextDueAt = d.Base()
				}
			}
		}
	}
	vis, args := domain.VisibleItems(ctx, "i")
	type link struct {
		id, prev   string
		due, start sql.NullInt64
	}
	next, err := store.Query(ctx, q, func(sc store.Scanner) (link, error) {
		var l link
		return l, sc.Scan(&l.id, &l.prev, &l.due, &l.start)
	}, `SELECT i.id, i.repeat_prev_id, i.due_at, i.start_at FROM items i WHERE i.repeat_prev_id IN (`+store.Placeholders(len(idList))+`) AND `+vis,
		append(idList, args...)...)
	if err != nil {
		return err
	}
	for _, l := range next {
		it := byID[l.prev]
		it.NextItemID = &l.id
		it.NextDueAt = repeat.Dates{Due: domain.FromNullMS(l.due), Start: domain.FromNullMS(l.start)}.Base()
	}
	if len(prev) == 0 {
		return nil
	}
	seen, err := store.Query(ctx, q, func(sc store.Scanner) (string, error) {
		var id string
		return id, sc.Scan(&id)
	}, `SELECT i.id FROM items i WHERE i.id IN (`+store.Placeholders(len(prev))+`) AND `+vis, append(prev, args...)...)
	if err != nil {
		return err
	}
	visible := map[string]bool{}
	for _, id := range seen {
		visible[id] = true
	}
	for _, it := range list {
		if visible[it.previousID] {
			it.PreviousItemID = &it.previousID
		}
	}
	return nil
}
