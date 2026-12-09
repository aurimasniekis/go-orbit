package api

import (
	"strings"
	"testing"
)

func TestParseETag(t *testing.T) {
	tests := []struct {
		in      string
		rev     int64
		anyRev  bool
		wantErr bool
	}{
		{in: `"r1"`, rev: 1},
		{in: "r1", rev: 1},
		{in: " r12 ", rev: 12},
		{in: `W/"r7"`, rev: 7},
		{in: "W/r7", rev: 7},
		{in: "*", anyRev: true},
		{in: "", wantErr: true},
		{in: "r0", wantErr: true},
		{in: `"r0"`, wantErr: true},
		{in: "r00", wantErr: true},
		{in: "r", wantErr: true},
		{in: `""`, wantErr: true},
		{in: `"r"`, wantErr: true},
		{in: "1", wantErr: true},
		{in: "rx", wantErr: true},
		{in: "r-1", wantErr: true},
		{in: "r+1", wantErr: true},
		{in: `"r1`, wantErr: true},
		{in: `r1"`, wantErr: true},
		{in: "r99999999999999999999", wantErr: true},
		{in: "garbage", wantErr: true},
	}
	for _, tc := range tests {
		t.Run(tc.in, func(t *testing.T) {
			rev, anyRev, err := ParseETag(tc.in)
			if tc.wantErr {
				if err == nil || !strings.Contains(err.Error(), "r1") && !strings.Contains(err.Error(), `"r<revision>"`) {
					t.Fatalf("want an error showing the expected form, got %v", err)
				}
				return
			}
			if err != nil || rev != tc.rev || anyRev != tc.anyRev {
				t.Fatalf("got %d %v %v", rev, anyRev, err)
			}
		})
	}
}
