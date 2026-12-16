package shrimp

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

// A trimmed copy of shrimp-shuffler.a.hackclub.dev: the current icon, the pool, then YSWS icons.
const page = `<h3>Current:</h3>
<div class="logo"><img src="https://cdn.hackclub.com/a/phantom" alt="Phantom" class="logo-img"/></div>
<h3>Possible icons: </h3>
<div class="logo-grid">
<div class="logo"><img src="https://cdn.hackclub.com/b/high-seas" alt="High Seas" class="logo-img"/></div>
<div class="logo"><img src="https://cdn.hackclub.com/c/tty" alt="TTY &amp; more" class="logo-img"/></div>
<div class="logo"><img src="http://evil.example/x" alt="Not https" class="logo-img"/></div>
<div class="logo"><img src="https://cdn.hackclub.com/a/phantom" alt="Phantom" class="logo-img"/></div>
</div>
<h3>Possible YSWS icons: </h3>
<div class="logo"><img src="https://cdn.hackclub.com/d/sprig" alt="Sprig" class="logo-img"/></div>`

func TestParseTakesThePoolOnly(t *testing.T) {
	got := Parse(page)
	want := []Icon{
		{URL: "https://cdn.hackclub.com/b/high-seas", Name: "High Seas"},
		{URL: "https://cdn.hackclub.com/c/tty", Name: "TTY & more"},
		{URL: "https://cdn.hackclub.com/a/phantom", Name: "Phantom"},
	}
	if len(got) != len(want) {
		t.Fatalf("got %+v, want %+v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("icon %d = %+v, want %+v", i, got[i], want[i])
		}
	}
}

func TestIcons(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.Write([]byte(page)) }))
	defer srv.Close()
	got, err := New(srv.URL, nil).Icons(context.Background())
	if err != nil || len(got) != 3 {
		t.Fatalf("Icons = %+v, %v", got, err)
	}
	bad := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { http.Error(w, "no", 502) }))
	defer bad.Close()
	if _, err := New(bad.URL, nil).Icons(context.Background()); err == nil {
		t.Fatal("want an error on a 502")
	}
}
