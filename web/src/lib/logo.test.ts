import { describe, expect, it } from 'vitest';
import { pickLogo } from './logo';

describe('pickLogo', () => {
	const icons = [
		{ url: 'https://cdn.hackclub.com/a', name: 'Phantom' },
		{ url: 'https://cdn.hackclub.com/b', name: 'High Seas' },
		{ url: 'https://cdn.hackclub.com/c', name: 'TTY' }
	];
	it('picks one icon from the pool by a random number in [0, 1)', () => {
		expect(pickLogo(icons, 0)).toBe(icons[0]);
		expect(pickLogo(icons, 0.5)).toBe(icons[1]);
		expect(pickLogo(icons, 0.9999)).toBe(icons[2]);
	});
	it('is null with no icons, so the plain logo stays', () => {
		expect(pickLogo([], 0.3)).toBeNull();
	});
});
