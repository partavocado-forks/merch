// Package shrimp reads the pool of Hack Club Slack icons from the shrimp
// shuffler (shrimp-shuffler.a.hackclub.dev), which the shop rotates its logo
// through. The page is plain HTML with no CORS headers, so the server reads it.
package shrimp

import (
	"context"
	"fmt"
	"html"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"
)

// Icon is one Slack icon in the pool.
type Icon struct {
	URL  string `json:"url"`
	Name string `json:"name"`
}

type Client struct {
	url  string
	http *http.Client
}

func New(url string, hc *http.Client) *Client {
	if hc == nil {
		hc = &http.Client{Timeout: 10 * time.Second}
	}
	return &Client{url: url, http: hc}
}

// Icons fetches the page and returns its pool of icons.
func (c *Client) Icons(ctx context.Context) ([]Icon, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.url, nil)
	if err != nil {
		return nil, err
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("shrimp shuffler: %s", resp.Status)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, err
	}
	return Parse(string(body)), nil
}

var img = regexp.MustCompile(`<img src="([^"]+)" alt="([^"]*)" class="logo-img"`)

// Parse returns the "Possible icons" pool, which includes the current one:
// not the YSWS program icons listed after it. Only https URLs, once each.
func Parse(page string) []Icon {
	if i := strings.Index(page, "Possible icons"); i >= 0 {
		page = page[i:]
	}
	if i := strings.Index(page, "Possible YSWS icons"); i >= 0 {
		page = page[:i]
	}
	seen := map[string]bool{}
	var out []Icon
	for _, m := range img.FindAllStringSubmatch(page, -1) {
		u := html.UnescapeString(m[1])
		if !strings.HasPrefix(u, "https://") || seen[u] {
			continue
		}
		seen[u] = true
		out = append(out, Icon{URL: u, Name: html.UnescapeString(m[2])})
	}
	return out
}
