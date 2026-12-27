package rules

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/domain"
	"github.com/aurimasniekis/go-orbit/internal/items"
	"github.com/aurimasniekis/go-orbit/internal/platform/clock"
)

// DryRunEvent is a pasted event.
type DryRunEvent struct {
	Subject string     `json:"subject" minLength:"1" maxLength:"256" doc:"The event subject, e.g. evt.github.pr.review_requested."`
	ID      string     `json:"id,omitempty" maxLength:"128" doc:"Event id; defaults to dry-run."`
	Type    string     `json:"type,omitempty" maxLength:"256"`
	Source  string     `json:"source,omitempty" maxLength:"256"`
	Time    *time.Time `json:"time,omitempty" doc:"Defaults to now."`
	Payload any        `json:"payload,omitempty" doc:"The event body: any JSON value (a string is used as a text body)."`
}

// DryRunInput names a rule (saved or draft) and an event (pasted or from the
// event log).
type DryRunInput struct {
	RuleID     string       `json:"rule_id,omitempty" maxLength:"64" doc:"A saved rule of yours (rul_…)."`
	Rule       *RuleInput   `json:"rule,omitempty" doc:"A rule draft (used when rule_id is empty)."`
	Event      *DryRunEvent `json:"event,omitempty" doc:"A pasted event."`
	EventLogID string       `json:"event_log_id,omitempty" maxLength:"64" doc:"An event from the event log (pev_…), used when event is absent."`
}

// TargetPreview is what an update rule's target found.
type TargetPreview struct {
	Value  string     `json:"value"`
	Found  bool       `json:"found"`
	ItemID string     `json:"item_id,omitempty"`
	Error  *ExprError `json:"error,omitempty"`
}

// ItemPreview is the item a rule would create, or the target item as it
// would be after the update.
type ItemPreview struct {
	ID              string            `json:"id,omitempty" doc:"The updated item (update_item)."`
	Revision        int64             `json:"revision,omitempty"`
	Title           string            `json:"title"`
	BodyMD          string            `json:"body_md"`
	Kind            string            `json:"kind" enum:"task,note"`
	Status          string            `json:"status"`
	Labels          map[string]string `json:"labels"`
	Tags            []string          `json:"tags"`
	Mentions        []string          `json:"mentions"`
	DueAt           *time.Time        `json:"due_at" nullable:"true"`
	StartAt         *time.Time        `json:"start_at" nullable:"true"`
	EndAt           *time.Time        `json:"end_at" nullable:"true"`
	AllDay          bool              `json:"all_day"`
	Place           *items.Place      `json:"place"`
	Repeat          *items.Repeat     `json:"repeat"`
	Visibility      string            `json:"visibility"`
	Triaged         bool              `json:"triaged" doc:"false: the item is (or stays) in the Inbox."`
	Source          string            `json:"source"`
	ValidationError string            `json:"validation_error,omitempty" doc:"Why saving this item would fail."`
}

// DryRunResult is what a rule would do with an event. Nothing is written.
type DryRunResult struct {
	SubjectMatch bool                    `json:"subject_match" doc:"The rule's subject filter matches the event subject."`
	When         *bool                   `json:"when" nullable:"true" doc:"The when result (null without a when expression or when it failed)."`
	WhenError    *ExprError              `json:"when_error,omitempty"`
	Fields       map[string]FieldOutcome `json:"fields" doc:"Each field's computed value or error."`
	Target       *TargetPreview          `json:"target,omitempty"`
	Outcome      string                  `json:"outcome" enum:"would_create,would_update,skipped,error,no_match" doc:"What the rule would do."`
	Reason       string                  `json:"reason,omitempty"`
	Item         *ItemPreview            `json:"item,omitempty"`
	// Expressions lists expressions of a draft that do not compile.
	Expressions    []ExprIssue `json:"expressions" doc:"Expressions that do not compile, with positions (drafts)."`
	AlreadyHandled bool        `json:"already_handled" doc:"The saved rule already handled this event id; a delivery would be a duplicate."`
}

// SubjectMatches reports whether a NATS-style filter (* one token, a final >
// one or more) matches a subject.
func SubjectMatches(filter, subject string) bool {
	f, s := strings.Split(filter, "."), strings.Split(subject, ".")
	for i, t := range f {
		if t == ">" {
			return i == len(f)-1 && len(s) > i
		}
		if i >= len(s) || (t != "*" && t != s[i]) {
			return false
		}
	}
	return len(f) == len(s)
}

// DryRun evaluates a rule against an event without writing anything.
func (s *Service) DryRun(ctx context.Context, l *Log, in DryRunInput) (*DryRunResult, error) {
	var r Rule
	switch {
	case in.RuleID != "":
		got, err := s.Get(ctx, in.RuleID)
		if err != nil {
			return nil, err
		}
		r = *got
	case in.Rule != nil:
		draft := *in.Rule
		if err := normalize(&draft); err != nil {
			return nil, err
		}
		r = ruleFromInput(draft)
		r.OwnerID, _ = domain.Viewer(ctx)
	default:
		return nil, domain.Invalid("rule", "give rule_id or a rule draft")
	}
	ev, err := dryRunEvent(ctx, s, l, in)
	if err != nil {
		return nil, err
	}
	c, issues := compileRule(r)
	res := &DryRunResult{SubjectMatch: SubjectMatches(r.Subject, ev.Subject), Fields: map[string]FieldOutcome{}, Expressions: issues}
	if res.Expressions == nil {
		res.Expressions = []ExprIssue{}
	}
	for _, is := range issues {
		e := is.ExprError
		switch {
		case is.Field == "when":
			res.WhenError = &e
		case strings.HasPrefix(is.Field, "fields."):
			res.Fields[strings.TrimPrefix(is.Field, "fields.")] = FieldOutcome{Error: &e}
		case is.Field == "target.expr":
			res.Target = &TargetPreview{Error: &e}
		}
	}
	if r.ID != "" {
		if res.AlreadyHandled, err = l.handled(ctx, r.ID, ev.ID); err != nil {
			return nil, err
		}
	}
	env := NewEnv(ev)
	env.dryRun = true
	whenOK := true
	if c.when != nil {
		v, err := c.when.Eval(env)
		if err != nil {
			res.WhenError, whenOK = asExprError(err), false
		} else {
			b, _ := v.(bool)
			res.When, whenOK = &b, b
		}
	}
	pl, outs, err := evalFields(c, env)
	if err != nil {
		return nil, err
	}
	for k, v := range outs {
		res.Fields[k] = v
	}
	failed := len(issues) > 0 || res.WhenError != nil
	if _, ee := firstError(res.Fields); ee != nil {
		failed = true
	}
	var target *targetItem
	if r.Action == ActionUpdate && c.target != nil {
		key, ee, err := targetValue(c, env)
		if err != nil {
			return nil, err
		}
		res.Target = &TargetPreview{Value: key, Error: ee}
		if ee != nil {
			failed = true
		} else if key != "" {
			if target, err = findTarget(ctx, s.DB.R, r, key); err != nil {
				return nil, err
			}
			if target != nil {
				res.Target.Found, res.Target.ItemID = true, target.id
			}
		}
	}
	switch {
	case failed:
		res.Outcome, res.Reason = OutcomeError, "an expression failed; the event would be logged as error"
	case !res.SubjectMatch:
		res.Outcome, res.Reason = "no_match", "the subject filter does not match this event; the rule would not see it"
	case !whenOK:
		res.Outcome, res.Reason = OutcomeSkipped, "when is false"
	case r.Action == ActionUpdate && target != nil:
		res.Outcome = "would_update"
		res.Item, err = s.updatePreview(ctx, target, pl)
		if err != nil {
			return nil, err
		}
	case r.Action == ActionUpdate && !r.FallbackCreate:
		res.Outcome, res.Reason = OutcomeSkipped, "no item matched the target"
	default:
		res.Outcome = "would_create"
		res.Item = createPreview(pl.createInput(sourceMeta(r, ev)), deref(pl.triaged))
	}
	if res.Item != nil && res.Item.ValidationError != "" {
		res.Outcome, res.Reason = OutcomeError, "the item would be invalid"
	}
	return res, nil
}

func dryRunEvent(ctx context.Context, s *Service, l *Log, in DryRunInput) (Event, error) {
	if in.Event != nil {
		e := in.Event
		ev := Event{Subject: strings.TrimSpace(e.Subject), ID: e.ID, Type: e.Type, Source: e.Source, Time: s.Clock.Now().UTC()}
		if ev.ID == "" {
			ev.ID = "dry-run"
		}
		if e.Time != nil {
			if !clock.InRange(*e.Time) {
				return Event{}, domain.Invalid("event.time", clock.RangeMessage)
			}
			ev.Time = e.Time.UTC()
		}
		switch p := e.Payload.(type) {
		case nil:
		case string:
			ev.Data = []byte(p)
		default:
			b, err := json.Marshal(p)
			if err != nil {
				return Event{}, domain.Invalid("event.payload", "must be a JSON value")
			}
			ev.Data = b
		}
		if ev.Subject == "" {
			return Event{}, domain.Invalid("event.subject", "is required")
		}
		return ev, nil
	}
	if in.EventLogID == "" {
		return Event{}, domain.Invalid("event", "give an event or an event_log_id")
	}
	d, err := l.Get(ctx, in.EventLogID)
	if err != nil {
		return Event{}, err
	}
	if d.PayloadTruncated {
		return Event{}, domain.Invalid("event_log_id", "the logged payload was truncated (events.pulse.log_payload_bytes); paste the event instead")
	}
	ev := Event{Subject: d.Subject, ID: d.EventID, Type: d.Type, Source: d.Source, Data: []byte(d.Payload)}
	if d.EventTime != nil {
		ev.Time = *d.EventTime
	}
	return ev, nil
}

func validationText(err error) string {
	var ve domain.ValidationError
	if errors.As(err, &ve) {
		return ve.Error()
	}
	if err != nil {
		return err.Error()
	}
	return ""
}

func createPreview(in items.CreateItemInput, triaged bool) *ItemPreview {
	p := &ItemPreview{Title: in.Title, BodyMD: in.BodyMD, Kind: in.Kind, Status: in.Status, Labels: in.Labels, Tags: in.Tags, Mentions: in.Mentions,
		DueAt: in.DueAt, StartAt: in.StartAt, EndAt: in.EndAt, AllDay: in.AllDay, Place: in.Place, Repeat: in.Repeat, Visibility: in.Visibility, Triaged: triaged,
		Source: "pulse"}
	if p.Kind == "" {
		p.Kind = "task"
	}
	if p.Status == "" {
		p.Status = "open"
	}
	if p.Visibility == "" {
		p.Visibility = "private"
	}
	if p.Labels == nil {
		p.Labels = map[string]string{}
	}
	p.Tags = normalizeList(p.Tags, items.NormalizeTag)
	p.Mentions = normalizeList(p.Mentions, items.NormalizeMention)
	p.ValidationError = validationText(items.Validate(in))
	return p
}

func normalizeList(in []string, norm func(string) string) []string {
	out := []string{}
	for _, x := range in {
		x = norm(x)
		if !slices.Contains(out, x) {
			out = append(out, x)
		}
	}
	return out
}

// updatePreview applies the plan to the target item in memory.
func (s *Service) updatePreview(ctx context.Context, t *targetItem, pl *plan) (*ItemPreview, error) {
	var it items.Item
	var labels, tags, mentions, place string
	var placeNull *string
	var rule sql.NullString
	var due, start, end, triaged *int64
	err := s.DB.R.QueryRowContext(ctx, `SELECT id, revision, title, body_md, kind, status, labels, tags, mentions, due_at, start_at, end_at, all_day,
		place, visibility, source, triaged_at, repeat FROM items WHERE id = ?`, t.id).Scan(&it.ID, &it.Revision, &it.Title, &it.BodyMD, &it.Kind, &it.Status, &labels,
		&tags, &mentions, &due, &start, &end, &it.AllDay, &placeNull, &it.Visibility, &it.Source, &triaged, &rule)
	if err != nil {
		return nil, err
	}
	if placeNull != nil {
		place = *placeNull
	}
	p := &ItemPreview{ID: it.ID, Revision: it.Revision, Title: it.Title, BodyMD: it.BodyMD, Kind: it.Kind, Status: it.Status, Labels: map[string]string{},
		AllDay: it.AllDay, Visibility: it.Visibility, Source: it.Source, Triaged: triaged != nil}
	_ = json.Unmarshal([]byte(labels), &p.Labels)
	_ = json.Unmarshal([]byte(tags), &p.Tags)
	_ = json.Unmarshal([]byte(mentions), &p.Mentions)
	if place != "" {
		p.Place = &items.Place{}
		_ = json.Unmarshal([]byte(place), p.Place)
	}
	ms := func(v *int64) *time.Time {
		if v == nil {
			return nil
		}
		return new(domain.FromMS(*v))
	}
	p.DueAt, p.StartAt, p.EndAt = ms(due), ms(start), ms(end)
	p.Repeat = items.ParseRepeat(rule)
	was := p.Status
	set := func(dst *string, v *string) {
		if v != nil {
			*dst = *v
		}
	}
	set(&p.Title, pl.title)
	set(&p.BodyMD, pl.body)
	if pl.kind != nil {
		p.Status = items.StatusForKind(p.Kind, *pl.kind, p.Status)
		p.Kind = *pl.kind
	}
	set(&p.Status, pl.status)
	set(&p.Visibility, pl.visibility)
	for k, v := range pl.labels {
		p.Labels[k] = v
	}
	p.Tags = normalizeList(append(p.Tags, pl.tags...), items.NormalizeTag)
	p.Mentions = normalizeList(append(p.Mentions, pl.mentions...), items.NormalizeMention)
	if pl.due != nil {
		p.DueAt = pl.due
	}
	if pl.start != nil {
		p.StartAt = pl.start
	}
	if pl.end != nil {
		p.EndAt = pl.end
	}
	if pl.allDay != nil {
		p.AllDay = *pl.allDay
	}
	if pl.place != nil {
		p.Place = pl.place
	}
	if pl.repeat != nil {
		p.Repeat = pl.repeat
	}
	if pl.triaged != nil {
		p.Triaged = *pl.triaged
	}
	left, err := items.ValidateUpdate(items.CreateItemInput{Title: p.Title, BodyMD: p.BodyMD, Kind: p.Kind, Status: p.Status, Labels: p.Labels,
		Tags: p.Tags, Mentions: p.Mentions, DueAt: p.DueAt, StartAt: p.StartAt, EndAt: p.EndAt, AllDay: p.AllDay, Place: p.Place,
		Visibility: p.Visibility, Repeat: p.Repeat}, was, pl.repeat != nil)
	p.Repeat, p.ValidationError = left, validationText(err)
	return p, nil
}
