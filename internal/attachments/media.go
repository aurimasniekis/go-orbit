package attachments

import (
	"bytes"
	"context"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"io"
	"mime"
	"net/http"
	"path"
	"strings"
	"unicode"

	"github.com/disintegration/imaging"
	_ "golang.org/x/image/webp" // decode WebP uploads for thumbnails
)

// Kinds.
const (
	KindImage = "image"
	KindAudio = "audio"
	KindVideo = "video"
	KindPDF   = "pdf"
	KindFile  = "file"
)

// ThumbMax is the longest side of a thumbnail in pixels.
const ThumbMax = 640

// MaxPixels bounds decoded images (decompression bombs): larger images are
// stored but get no thumbnail. 24 MP keeps one decode (RGBA plus an EXIF
// rotated copy) under about 200 MB.
const MaxPixels = 24_000_000

// MaxConcurrentThumbs bounds how many images are decoded at once.
const MaxConcurrentThumbs = 2

var thumbSem = make(chan struct{}, MaxConcurrentThumbs)

// acquireThumb waits for a decode slot; the caller must call release.
func acquireThumb(ctx context.Context) (release func(), err error) {
	select {
	case thumbSem <- struct{}{}:
		return func() { <-thumbSem }, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

// Sniff determines the MIME type from the content. The declared type is not
// trusted; it only decides between audio and video for containers that hold
// either (WebM, MP4, Ogg).
func Sniff(head []byte, declared string) string {
	detected := http.DetectContentType(head)
	base, _, _ := mime.ParseMediaType(detected)
	decl, _, _ := mime.ParseMediaType(declared)
	if len(head) >= 12 && string(head[4:8]) == "ftyp" {
		switch string(head[8:12]) {
		case "heic", "heix", "hevc", "heim", "heis", "hevm", "hevs", "mif1", "msf1":
			return "image/heic"
		case "avif", "avis":
			return "image/avif"
		case "M4A ", "M4B ", "M4P ":
			return "audio/mp4"
		case "qt  ":
			return "video/quicktime"
		}
		if base == "application/octet-stream" {
			base = "video/mp4"
		}
	}
	switch base {
	case "video/webm":
		if decl == "audio/webm" {
			return "audio/webm"
		}
	case "video/mp4":
		if decl == "audio/mp4" || decl == "audio/x-m4a" || decl == "audio/m4a" || decl == "audio/aac" {
			return "audio/mp4"
		}
	case "application/ogg":
		if strings.HasPrefix(decl, "video/") {
			return "video/ogg"
		}
		return "audio/ogg"
	case "application/octet-stream":
		// AAC in ADTS frames (Safari voice memos exported raw).
		if len(head) >= 2 && head[0] == 0xFF && head[1]&0xF6 == 0xF0 {
			return "audio/aac"
		}
	}
	if strings.HasPrefix(base, "text/") {
		return detected // keep the charset
	}
	return base
}

// KindOf derives the attachment kind from a MIME type.
func KindOf(mimeType string) string {
	base, _, _ := mime.ParseMediaType(mimeType)
	switch {
	case base == "application/pdf":
		return KindPDF
	case strings.HasPrefix(base, "image/"):
		return KindImage
	case strings.HasPrefix(base, "audio/"):
		return KindAudio
	case strings.HasPrefix(base, "video/"):
		return KindVideo
	}
	return KindFile
}

// inlineSafe lists types the browser may render inline. Everything else is
// served as a download.
func inlineSafe(mimeType string) bool {
	base, _, _ := mime.ParseMediaType(mimeType)
	switch base {
	case "image/jpeg", "image/png", "image/gif", "image/webp", "image/bmp", "image/avif", "image/heic",
		"application/pdf", "text/plain":
		return true
	}
	return strings.HasPrefix(base, "audio/") || strings.HasPrefix(base, "video/")
}

// thumbnailable lists formats Go can decode.
func thumbnailable(mimeType string) bool {
	switch mimeType {
	case "image/jpeg", "image/png", "image/gif", "image/webp", "image/bmp":
		return true
	}
	return false
}

// SanitizeFilename keeps the base name, drops control characters and path
// separators and bounds the length.
func SanitizeFilename(name string) string {
	name = strings.ReplaceAll(name, "\\", "/")
	name = path.Base(strings.TrimSpace(name))
	name = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || r == '/' || r == '"' {
			return -1
		}
		return r
	}, name)
	name = strings.TrimLeft(name, ".")
	if name == "" || name == "/" {
		return "attachment"
	}
	if r := []rune(name); len(r) > 200 {
		ext := path.Ext(name)
		if len([]rune(ext)) > 20 {
			ext = ""
		}
		name = string(r[:200-len([]rune(ext))]) + ext
	}
	return name
}

// imageInfo is what thumbnailing learns about an image.
type imageInfo struct {
	Width, Height int
	Thumb         []byte
	ThumbExt      string // jpg | png
}

// makeThumb decodes an image (respecting EXIF orientation), refusing images
// over MaxPixels before decoding, and renders a thumbnail no larger than
// ThumbMax on its longest side: JPEG for opaque images, PNG otherwise.
func makeThumb(data io.ReadSeeker) (info *imageInfo, err error) {
	// A decoder panic on a hostile image must not take down the caller (the
	// Telegram path has no HTTP recovery): report it as an error so the
	// upload logs it and goes on without a thumbnail. This covers only this
	// goroutine: imaging.Fit runs its resize workers in goroutines of its own,
	// and a panic there is not caught by this recover.
	defer func() {
		if r := recover(); r != nil {
			info, err = nil, fmt.Errorf("thumbnail panic: %v", r)
		}
	}()
	cfg, _, err := image.DecodeConfig(data)
	if err != nil {
		return nil, err
	}
	if cfg.Width <= 0 || cfg.Height <= 0 || int64(cfg.Width)*int64(cfg.Height) > MaxPixels {
		return nil, fmt.Errorf("image too large to thumbnail (%dx%d)", cfg.Width, cfg.Height)
	}
	if _, err := data.Seek(0, io.SeekStart); err != nil {
		return nil, err
	}
	img, err := imaging.Decode(data, imaging.AutoOrientation(true))
	if err != nil {
		return nil, err
	}
	b := img.Bounds()
	info = &imageInfo{Width: b.Dx(), Height: b.Dy()}
	thumb := imaging.Fit(img, ThumbMax, ThumbMax, imaging.Lanczos)
	var buf bytes.Buffer
	if thumb.Opaque() {
		info.ThumbExt = "jpg"
		err = jpeg.Encode(&buf, thumb, &jpeg.Options{Quality: 82})
	} else {
		info.ThumbExt = "png"
		err = (&png.Encoder{CompressionLevel: png.BestSpeed}).Encode(&buf, thumb)
	}
	if err != nil {
		return nil, err
	}
	info.Thumb = buf.Bytes()
	return info, nil
}
