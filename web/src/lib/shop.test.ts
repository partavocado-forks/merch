import { describe, expect, it } from 'vitest';
import { lineCosts, lockedItems, nearestQuantity, orderSummary, priceText, stepQuantity } from './shop';
import type { ResolvedLine } from './fallback';
import type { Costs } from './shipping';
import type { Item } from './types';

const base: Item = {
	id: 1, sku: 'Pri/A', name: 'Card', description: '', images: [], visible: true, sort_order: 0, max_per_request: 15, min_per_request: 1,
	quick_picks: [], max_per_user: null, width_in: null, height_in: null, variants: [], finish: '', thickness_in: null, weight_oz: null,
	photos: [], print_files: [], packs: '', binding: '', pages: [], ships_with: [], club_only: false, staff_only: false, model: '',
	allow_backorder: false, clip: ''
};
const item = (o: Partial<Item>): Item => ({ ...base, ...o });

describe('lockedItems', () => {
	const open = item({ id: 1, sku: 'Pri/A' });
	const shirt = item({ id: 2, sku: 'Swa/Shirt/HC', club_only: true });
	const plush = item({ id: 3, sku: 'Swa/Plu', staff_only: true });
	const hidden = item({ id: 4, sku: 'Swa/Old', club_only: true, visible: false });
	const all = [open, shirt, plush, hidden];

	it('shows a personal request the club items it could get as a group, but not staff-only ones', () => {
		expect(lockedItems(all, 'personal').map((i) => i.id)).toEqual([2]);
	});
	it('locks nothing once the request is for a group or staff', () => {
		expect(lockedItems(all, 'club')).toEqual([]);
		expect(lockedItems(all, 'teacher')).toEqual([]);
		expect(lockedItems(all, 'staff')).toEqual([]);
	});
});

describe('nearestQuantity', () => {
	it('rounds a typed amount to the nearest one allowed, within the limit', () => {
		const flyer = item({ max_per_request: 500, step: 25 });
		expect(nearestQuantity(flyer, 60)).toBe(50);
		expect(nearestQuantity(flyer, 63)).toBe(75);
		expect(nearestQuantity(flyer, 5)).toBe(25);
		expect(nearestQuantity(flyer, 9000)).toBe(500);
		expect(nearestQuantity(flyer, 0)).toBe(0);
		expect(nearestQuantity(item({ packs: 'postcard', max_per_request: 150 }), 37)).toBe(25);
		expect(nearestQuantity(item({ max_per_request: 15 }), 7)).toBe(7);
	});
});

describe('stepQuantity', () => {
	// Quick picks 1, 2, 3, 5, 10, 15 (worked out from the limit).
	const plain = item({});
	it('steps through the quick picks, and below the first one takes the item out', () => {
		expect(stepQuantity(plain, 0, 1)).toBe(1);
		expect(stepQuantity(plain, 3, 1)).toBe(5);
		expect(stepQuantity(plain, 5, -1)).toBe(3);
		expect(stepQuantity(plain, 1, -1)).toBe(0);
		expect(stepQuantity(plain, 15, 1)).toBe(15);
	});
	it('moves from a typed amount to the nearest pick on either side', () => {
		expect(stepQuantity(plain, 4, 1)).toBe(5);
		expect(stepQuantity(plain, 4, -1)).toBe(3);
	});
	it('moves one multiple at a time when the item has a step', () => {
		const flyer = item({ max_per_request: 100, step: 25 });
		expect(stepQuantity(flyer, 0, 1)).toBe(25);
		expect(stepQuantity(flyer, 50, 1)).toBe(75);
		expect(stepQuantity(flyer, 100, 1)).toBe(100);
		expect(stepQuantity(flyer, 25, -1)).toBe(0);
	});
	it('reaches every pack size up to the limit, past the quick picks', () => {
		const postcard = item({ packs: 'postcard', max_per_request: 150 });
		expect(stepQuantity(postcard, 0, 1)).toBe(5);
		expect(stepQuantity(postcard, 25, -1)).toBe(20);
		expect(stepQuantity(postcard, 100, 1)).toBe(150);
	});
	it('takes the item out below its minimum', () => {
		const ten = item({ min_per_request: 10, max_per_request: 50 });
		expect(stepQuantity(ten, 0, 1)).toBe(10);
		expect(stepQuantity(ten, 10, -1)).toBe(0);
	});
});

describe('lineCosts', () => {
	const mag = item({ id: 1, sku: 'Pri/Bok/Mini25/1st', name: 'Mini-Magazine' });
	const shirt = item({ id: 2, sku: 'Swa/Shirt/HC', variants: [{ label: 'M', sku: 'Swa/Shirt/HC/M' }] });
	const stock = {
		'Pri/Bok/Mini25/1st': { in_stock: 10, inbound: 0, unit_cost: '0.44' },
		'Swa/Shirt/HC/M': { in_stock: 10, inbound: 0, unit_cost: '13.8166' }
	};
	const lines: ResolvedLine[] = [
		{ item_id: 1, item: mag, quantity: 25 },
		{ item_id: 2, item: shirt, quantity: 2, sku: 'Swa/Shirt/HC/M', size: 'M' }
	];

	it("prices each line at its own SKU's unit cost, a size by the size's SKU", () => {
		expect(lineCosts(lines, stock)).toEqual([
			{ key: '1:Pri/Bok/Mini25/1st', item: mag, size: '', quantity: 25, each: '$0.44', totalCents: 1100 },
			{ key: '2:Swa/Shirt/HC/M', item: shirt, size: 'M', quantity: 2, each: '$13.82', totalCents: 2763 }
		]);
	});
	it('leaves a line unpriced when the warehouse has no cost for it', () => {
		expect(lineCosts([lines[0]], {})[0]).toMatchObject({ each: '', totalCents: null });
	});
});

describe('priceText', () => {
	it('shows a price in cents, keeping the digits of one that costs under a cent', () => {
		expect(priceText('13.8166')).toBe('$13.82');
		expect(priceText('0.44')).toBe('$0.44');
		expect(priceText('0.0042')).toBe('$0.0042');
		expect(priceText(null)).toBe('');
		expect(priceText('n/a')).toBe('');
	});
});

describe('orderSummary', () => {
	const costs: Costs = { items_cents: 1220, labor_cents: 200, packing_cents: 20, postage_cents: 992, total_cents: 2432, unpriced_skus: [] };
	it('splits the cost into what Hack Club pays and what the requester owes', () => {
		expect(orderSummary(costs, 0)).toEqual({ total: 2432, items: 1220, handling: 220, shipping: 992, hackClub: 2432, you: 0 });
		expect(orderSummary(costs, 985)).toMatchObject({ hackClub: 1447, you: 985 });
	});
	it('has nothing to say without costs (over 3 lb abroad)', () => {
		expect(orderSummary(null, 0)).toBeNull();
	});
});
