package httpapi

import (
	"context"
	"errors"
	"testing"

	"github.com/hackclub/merch/internal/shrimp"
)

type fakeLogos struct {
	icons []shrimp.Icon
	err   error
	calls int
}

func (f *fakeLogos) Icons(context.Context) ([]shrimp.Icon, error) {
	f.calls++
	return f.icons, f.err
}

// The shop's logo rotates through the shrimp shuffler's icons; the list is
// cached, so visitors don't each fetch the page.
func TestLogos(t *testing.T) {
	fl := &fakeLogos{icons: []shrimp.Icon{{URL: "https://cdn.hackclub.com/a/x", Name: "Phantom"}}}
	h := newHarness(t, func(d *Deps) { d.Logos = fl })
	var got struct {
		Logos []shrimp.Icon `json:"logos"`
	}
	for range 3 {
		if code := h.do(h.client(""), "GET", "/api/logos", nil, &got); code != 200 || len(got.Logos) != 1 || got.Logos[0].Name != "Phantom" {
			t.Fatalf("GET /api/logos = %d %+v", code, got)
		}
	}
	if fl.calls != 1 {
		t.Fatalf("fetched the shuffler %d times, want once", fl.calls)
	}

	// Down or unset: an empty list, and the shop keeps its plain logo.
	down := newHarness(t, func(d *Deps) { d.Logos = &fakeLogos{err: errors.New("down")} })
	if code := down.do(down.client(""), "GET", "/api/logos", nil, &got); code != 200 || len(got.Logos) != 0 {
		t.Fatalf("shuffler down = %d %+v", code, got)
	}
	off := newHarness(t)
	if code := off.do(off.client(""), "GET", "/api/logos", nil, &got); code != 200 || len(got.Logos) != 0 {
		t.Fatalf("no shuffler = %d %+v", code, got)
	}
}
