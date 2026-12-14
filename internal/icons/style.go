package icons

import (
	"encoding/json"
	"regexp"
	"slices"
)

// Colors are the colour tokens an icon may use: the palette shared with
// label values and avatars (domain.Colors). The browser maps each token to a
// theme variable, so a token follows light and dark mode.
var Colors = []string{"neutral", "primary", "time", "location", "urgent", "mcp"}

// Rotations are the accepted rotate values, in degrees clockwise.
var Rotations = []int{0, 90, 180, 270}

var hexRE = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

// IconStyle is how a stored icon is drawn: its colour and the Iconify transforms
// (rotation and flips). The zero IconStyle is the default: the colour of the
// surrounding text, upright, unflipped. It is stored as one JSON object next
// to the icon name (see docs/contracts/core-api.md, "Icon style").
//
// Sizing and inline alignment are not part of it: they belong to the place
// that renders the icon (a sidebar row, a page title), not to the entity.
type IconStyle struct {
	Color  string `json:"color" required:"false" maxLength:"7" doc:"Icon colour: a colour token (neutral, primary, time, location, urgent, mcp) or a custom #rrggbb; empty for the colour of the surrounding text."`
	Rotate int    `json:"rotate" required:"false" enum:"0,90,180,270" doc:"Clockwise rotation in degrees: 0, 90, 180 or 270."`
	HFlip  bool   `json:"h_flip" required:"false" doc:"Mirror the icon horizontally."`
	VFlip  bool   `json:"v_flip" required:"false" doc:"Mirror the icon vertically."`
}

// Problem is one invalid field of an IconStyle: Field is relative to the style
// object (color, rotate).
type Problem struct {
	Field, Message string
}

// ColorMessage is the validation message for an unknown colour.
const ColorMessage = "must be empty, a colour token (neutral, primary, time, location, urgent, mcp) or #rrggbb"

// RotateMessage is the validation message for an unsupported rotation.
const RotateMessage = "must be 0, 90, 180 or 270"

// ValidColor reports whether c is empty, a colour token or #rrggbb.
func ValidColor(c string) bool {
	return c == "" || slices.Contains(Colors, c) || hexRE.MatchString(c)
}

// Problems returns what is wrong with s; none when it is valid.
func (s IconStyle) Problems() []Problem {
	var out []Problem
	if !ValidColor(s.Color) {
		out = append(out, Problem{"color", ColorMessage})
	}
	if !slices.Contains(Rotations, s.Rotate) {
		out = append(out, Problem{"rotate", RotateMessage})
	}
	return out
}

// stored is the column form: default fields are left out, so the default
// style is {} and equal styles are equal strings.
type stored struct {
	Color  string `json:"color,omitempty"`
	Rotate int    `json:"rotate,omitempty"`
	HFlip  bool   `json:"h_flip,omitempty"`
	VFlip  bool   `json:"v_flip,omitempty"`
}

// Encode returns the stored (column) form of s.
func (s IconStyle) Encode() string {
	b, _ := json.Marshal(stored(s))
	return string(b)
}

// DecodeStyle reads a stored style; anything unreadable is the default.
func DecodeStyle(text string) IconStyle {
	var st stored
	if json.Unmarshal([]byte(text), &st) != nil {
		return IconStyle{}
	}
	return IconStyle(st)
}
