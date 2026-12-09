package main

import (
	"bytes"
	"encoding/binary"
	"image"
	"image/color"
	"image/jpeg"
	"math"
)

// The demo's pictures and voice note are generated here so the demo needs no
// files and no network.

// demoPicture renders a w×h JPEG: a diagonal gradient between two hues with a
// soft shape in a complementary colour. shape picks a circle, a ring, stripes
// or an arch.
func demoPicture(w, h int, hue float64, shape int) []byte {
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	from, to := hsl(hue, 0.45, 0.22), hsl(math.Mod(hue+40, 360), 0.55, 0.48)
	accent := hsl(math.Mod(hue+180, 360), 0.6, 0.8)
	cx, cy := float64(w)*0.66, float64(h)*0.36
	r := math.Min(float64(w), float64(h)) * 0.2
	for y := range h {
		for x := range w {
			t := (float64(x)/float64(w) + float64(y)/float64(h)) / 2
			c := mix(from, to, t)
			fx, fy := float64(x), float64(y)
			d := math.Hypot(fx-cx, fy-cy)
			var a float64
			switch shape % 4 {
			case 0: // circle
				a = 0.55 * smooth(r-d)
			case 1: // ring
				a = 0.6 * smooth(r*0.18-math.Abs(d-r))
			case 2: // stripes
				if int(fy/(float64(h)/9))%2 == 0 {
					a = 0.18
				}
			case 3: // arch
				if fy > cy && math.Abs(fx-cx) < r {
					a = 0.45
				} else if fy <= cy {
					a = 0.45 * smooth(r-d)
				}
			}
			if fy > float64(h)*0.74 {
				a = math.Max(a, 0.3)
			}
			img.Set(x, y, mix(c, accent, a))
		}
	}
	var buf bytes.Buffer
	_ = jpeg.Encode(&buf, img, &jpeg.Options{Quality: 82})
	return buf.Bytes()
}

// smooth turns a signed distance (pixels inside > 0) into a 0..1 edge.
func smooth(d float64) float64 { return math.Max(0, math.Min(1, d/2+0.5)) }

func mix(a, b color.RGBA, t float64) color.RGBA {
	l := func(x, y uint8) uint8 { return uint8(math.Round(float64(x) + (float64(y)-float64(x))*t)) }
	return color.RGBA{l(a.R, b.R), l(a.G, b.G), l(a.B, b.B), 255}
}

// hsl converts hue (degrees), saturation and lightness (0..1) to RGB.
func hsl(h, s, l float64) color.RGBA {
	c := (1 - math.Abs(2*l-1)) * s
	x := c * (1 - math.Abs(math.Mod(h/60, 2)-1))
	m := l - c/2
	var r, g, b float64
	switch {
	case h < 60:
		r, g = c, x
	case h < 120:
		r, g = x, c
	case h < 180:
		g, b = c, x
	case h < 240:
		g, b = x, c
	case h < 300:
		r, b = x, c
	default:
		r, b = c, x
	}
	v := func(f float64) uint8 { return uint8(math.Round((f + m) * 255)) }
	return color.RGBA{v(r), v(g), v(b), 255}
}

// demoVoice is a mono 8 kHz 16-bit WAV of a murmuring tone, seconds long.
func demoVoice(seconds int) []byte {
	const rate = 8000
	n := rate * seconds
	var buf bytes.Buffer
	w := func(v any) { _ = binary.Write(&buf, binary.LittleEndian, v) }
	buf.WriteString("RIFF")
	w(uint32(36 + n*2))
	buf.WriteString("WAVEfmt ")
	w(uint32(16))
	w(uint16(1)) // PCM
	w(uint16(1)) // mono
	w(uint32(rate))
	w(uint32(rate * 2))
	w(uint16(2))
	w(uint16(16))
	buf.WriteString("data")
	w(uint32(n * 2))
	for i := range n {
		env := math.Abs(math.Sin(float64(i) / 2300))
		w(int16(math.Sin(2*math.Pi*220*float64(i)/rate) * 7000 * env))
	}
	return buf.Bytes()
}

// demoWaveform is the voice note's waveform (what the browser would
// backfill): 64 peaks between 0 and 1.
func demoWaveform() []any {
	out := make([]any, 64)
	for i := range out {
		v := 0.2 + 0.75*math.Abs(math.Sin(float64(i)/3.1))*(1-float64(i)/110)
		out[i] = math.Round(v*100) / 100
	}
	return out
}
