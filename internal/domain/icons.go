package domain

import "github.com/aurimasniekis/go-orbit/internal/icons"

// CheckIconStyle adds the problems of an icon style to v, under
// icon_style.<field>. A nil style (absent from the request) is fine.
func CheckIconStyle(v *Validator, s *icons.IconStyle) {
	if s == nil {
		return
	}
	for _, p := range s.Problems() {
		v.Add("icon_style."+p.Field, "%s", p.Message)
	}
}

// IconStyleOr returns *s, or cur when s is nil: an absent icon_style keeps
// the current one.
func IconStyleOr(s *icons.IconStyle, cur icons.IconStyle) icons.IconStyle {
	if s == nil {
		return cur
	}
	return *s
}
