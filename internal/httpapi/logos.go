package httpapi

import (
	"context"
	"net/http"
	"sync"
	"time"

	"github.com/hackclub/merch/internal/shrimp"
)

// LogoSource lists the icons the shop's logo rotates through (the shrimp shuffler).
type LogoSource interface {
	Icons(ctx context.Context) ([]shrimp.Icon, error)
}

// logoTTL is how long the icon list is kept; past it, it's still served while
// a fresh one loads in the background.
const logoTTL = time.Hour

type logoCache struct {
	mu         sync.Mutex
	icons      []shrimp.Icon
	at         time.Time
	refreshing bool
}

// logos serves the icon pool; the browser picks one at random on each page load.
func (s *server) logos(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"logos": s.cachedLogos(r.Context())})
}

func (s *server) cachedLogos(ctx context.Context) []shrimp.Icon {
	if s.Logos == nil {
		return []shrimp.Icon{}
	}
	c := &s.logoCache
	c.mu.Lock()
	icons, fresh := c.icons, s.Now().Sub(c.at) < logoTTL
	if icons != nil && !fresh && !c.refreshing {
		c.refreshing = true
		go func() {
			fetched, err := s.Logos.Icons(context.Background())
			c.mu.Lock()
			defer c.mu.Unlock()
			c.refreshing = false
			if err == nil && len(fetched) > 0 {
				c.icons, c.at = fetched, s.Now()
			}
		}()
	}
	c.mu.Unlock()
	if icons != nil {
		return icons
	}
	// Nothing yet: fetch now. A failure leaves the cache empty, so the next visit tries again.
	fetched, err := s.Logos.Icons(ctx)
	if err != nil || len(fetched) == 0 {
		if err != nil {
			s.Log.Warn("shrimp shuffler fetch failed", "err", err)
		}
		return []shrimp.Icon{}
	}
	c.mu.Lock()
	c.icons, c.at = fetched, s.Now()
	c.mu.Unlock()
	return fetched
}
