package attachments

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"hash/crc32"
	"image"
	"image/png"
	"strings"
	"testing"
	"time"
)

// pngHeader is a PNG that only declares its size: enough for DecodeConfig.
func pngHeader(w, h uint32) []byte {
	var b bytes.Buffer
	b.WriteString("\x89PNG\r\n\x1a\n")
	ihdr := make([]byte, 13)
	binary.BigEndian.PutUint32(ihdr[0:], w)
	binary.BigEndian.PutUint32(ihdr[4:], h)
	ihdr[8], ihdr[9] = 8, 2 // 8-bit RGB
	chunk := append([]byte("IHDR"), ihdr...)
	_ = binary.Write(&b, binary.BigEndian, uint32(len(ihdr)))
	b.Write(chunk)
	_ = binary.Write(&b, binary.BigEndian, crc32.ChecksumIEEE(chunk))
	return b.Bytes()
}

// TestThumbnailsAreBounded (QRY-07): images over MaxPixels are refused
// before decoding, and at most MaxConcurrentThumbs decodes run at once.
func TestThumbnailsAreBounded(t *testing.T) {
	if MaxPixels > 24_000_000 {
		t.Fatalf("MaxPixels %d", MaxPixels)
	}
	// 7,000 x 7,000 (the review's bomb) and 5,000 x 5,000 are refused
	// without allocating the pixels.
	for _, side := range []uint32{7000, 5000} {
		_, err := makeThumb(bytes.NewReader(pngHeader(side, side)))
		if err == nil || !strings.Contains(err.Error(), "too large") {
			t.Fatalf("%dx%d: %v", side, side, err)
		}
	}
	// A real small image still gets a thumbnail.
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewGray(image.Rect(0, 0, 800, 600))); err != nil {
		t.Fatal(err)
	}
	info, err := makeThumb(bytes.NewReader(buf.Bytes()))
	if err != nil || info.Width != 800 || len(info.Thumb) == 0 {
		t.Fatalf("small image: %+v %v", info, err)
	}

	// With every slot taken, a further decode waits and gives up with its
	// context instead of decoding.
	var releases []func()
	for range MaxConcurrentThumbs {
		r, err := acquireThumb(context.Background())
		if err != nil {
			t.Fatal(err)
		}
		releases = append(releases, r)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	if _, err := acquireThumb(ctx); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("a third decode started: %v", err)
	}
	releases[0]()
	r, err := acquireThumb(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	r()
	releases[1]()
}

// TestTIFFNeverReachesThumbnails pins why the imaging TIFF advisory
// (GHSA-q7pp-wcgr-pffx, no patched release) is not reachable from uploads:
// the MIME type comes from the leading bytes, a TIFF header sniffs as a
// generic file, and only the thumbnailable types reach imaging.Decode.
func TestTIFFNeverReachesThumbnails(t *testing.T) {
	tiffHeaders := map[string][]byte{
		"little-endian": {'I', 'I', '*', 0, 8, 0, 0, 0},
		"big-endian":    {'M', 'M', 0, '*', 0, 0, 0, 8},
	}
	for name, head := range tiffHeaders {
		t.Run(name, func(t *testing.T) {
			mimeType := Sniff(head, "image/jpeg") // a declared image type must not matter
			if mimeType == "image/tiff" || KindOf(mimeType) != KindFile {
				t.Fatalf("TIFF sniffed as %q (kind %q)", mimeType, KindOf(mimeType))
			}
			if thumbnailable(mimeType) {
				t.Fatalf("TIFF (%q) is thumbnailable", mimeType)
			}
		})
	}
}

// panicReader stands in for a decoder that panics on hostile input.
type panicReader struct{}

func (panicReader) Read([]byte) (int, error)       { panic("boom") }
func (panicReader) Seek(int64, int) (int64, error) { return 0, nil }

// TestMakeThumbRecoversFromPanics: a panic while decoding comes back as an
// error (logged and skipped by Upload), not a crash of the caller.
func TestMakeThumbRecoversFromPanics(t *testing.T) {
	info, err := makeThumb(panicReader{})
	if err == nil || info != nil || !strings.Contains(err.Error(), "boom") {
		t.Fatalf("got %+v, %v", info, err)
	}
}
