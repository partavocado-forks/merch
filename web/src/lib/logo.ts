// The shop's logo rotates through Hack Club's Slack icons (the shrimp shuffler,
// served by GET /api/logos): a different one on each page load.

export type Logo = { url: string; name: string };

/** One icon from the pool, for a random number in [0, 1); null when there are none. */
export const pickLogo = (icons: Logo[], r: number): Logo | null => icons[Math.floor(r * icons.length)] ?? null;
