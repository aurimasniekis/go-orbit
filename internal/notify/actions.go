package notify

import (
	"context"
	"errors"
	"slices"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/domain"
)

// Actions perform notification actions as the caller (the principal on ctx),
// so item visibility and permissions apply as for the API.
type Actions struct {
	Complete       func(ctx context.Context, itemID string) error
	SnoozeReminder func(ctx context.Context, reminderID string, until time.Time) error
	SnoozeItem     func(ctx context.Context, itemID string, until time.Time) error
	// AddToCalendar promotes the item to the caller's default calendar (nil
	// when calendars are not wired).
	AddToCalendar func(ctx context.Context, itemID string) error
}

// SetActions wires the action handlers.
func (s *Service) SetActions(a Actions) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.actions = a
}

// ActionResult describes what an action did.
type ActionResult struct {
	Action       string     `json:"action" enum:"done,snooze_1h,tomorrow,calendar"`
	ItemID       string     `json:"item_id"`
	SnoozedUntil *time.Time `json:"snoozed_until,omitempty"`
	Message      string     `json:"message" doc:"Short confirmation, e.g. \"Marked done\"."`
}

// ErrNotActionable means the notification does not offer the action.
var ErrNotActionable = domain.Conflict("this notification does not offer that action")

// Act performs an action offered by one of the caller's notifications.
func (s *Service) Act(ctx context.Context, notificationID, action string) (*ActionResult, error) {
	uid, _ := domain.Viewer(ctx)
	n, err := s.get(ctx, notificationID)
	if err != nil {
		return nil, err
	}
	if n.userID != uid {
		return nil, domain.NotFound("notification")
	}
	offered := slices.Contains(n.Actions, action) || (action == domain.ActionCalendar && n.Kind == "reminder")
	if n.ItemID == "" || !offered {
		return nil, ErrNotActionable
	}
	s.mu.RLock()
	a := s.actions
	s.mu.RUnlock()
	if a.Complete == nil {
		return nil, errors.New("notify: actions are not wired")
	}
	now := s.Clock.Now()
	res := &ActionResult{Action: action, ItemID: n.ItemID}
	var until time.Time
	switch action {
	case domain.ActionDone:
		if err := a.Complete(ctx, n.ItemID); err != nil {
			return nil, err
		}
		res.Message = "Marked done"
		return res, nil
	case domain.ActionCalendar:
		if a.AddToCalendar == nil {
			return nil, ErrNotActionable
		}
		if err := a.AddToCalendar(ctx, n.ItemID); err != nil {
			return nil, err
		}
		res.Message = "Added to your calendar"
		return res, nil
	case domain.ActionSnooze1h:
		until = now.Add(time.Hour).UTC()
		res.Message = "Snoozed for 1 hour"
	case domain.ActionTomorrow:
		loc := s.Loc
		if loc == nil {
			loc = time.UTC
		}
		l := now.In(loc)
		until = time.Date(l.Year(), l.Month(), l.Day()+1, 9, 0, 0, 0, loc).UTC()
		res.Message = "Snoozed until tomorrow 9:00"
	default:
		return nil, ErrNotActionable
	}
	err = domain.NotFound("reminder")
	if n.ReminderID != "" {
		err = a.SnoozeReminder(ctx, n.ReminderID, until)
	}
	var nf domain.NotFoundError
	if errors.As(err, &nf) && nf.Kind == "reminder" {
		// No reminder (a mention) or it was deleted: remind about the item.
		err = a.SnoozeItem(ctx, n.ItemID, until)
	}
	if err != nil {
		return nil, err
	}
	res.SnoozedUntil = &until
	return res, nil
}
