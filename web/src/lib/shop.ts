// The request form's shop and checkout: what a purpose can't add yet, the −/+ steps,
// and what each line and the whole box cost Hack Club to send.
import { formatCents } from './api';
import { allowedQuantities, presetQuantities, stepOf } from './cart';
import { displayItems, type ResolvedLine, type Stock } from './fallback';
import { formatUnitCost } from './items';
import type { Costs } from './shipping';
import type { Item, Purpose } from './types';

/** Items a personal request can't add but a group request could (the T-shirts, the pin): the shop
 * shows them greyed out, with a way to change who it's for. Staff-only items stay hidden. */
export function lockedItems(items: Item[], purpose: Purpose | '', stock?: Stock): Item[] {
	if (purpose !== 'personal') return [];
	const mine = new Set(displayItems(items, purpose, stock).map((i) => i.id));
	return displayItems(items, 'club', stock).filter((i) => i.visible && !mine.has(i.id));
}

/** The amount after one tap of − or +: the next quick pick or pack size up to the limit, and
 * 0 (out of the box) below the smallest. cart.setQuantity still checks the result. */
export function stepQuantity(item: Item, current: number, dir: 1 | -1): number {
	// Items in packs or multiples go one allowed amount at a time; others jump between quick picks.
	const fixed = item.packs || stepOf(item) > 1;
	const allowed = allowedQuantities(item);
	const steps = [...new Set([...presetQuantities(item), ...(fixed ? allowed : [item.max_per_request])])]
		.filter((q) => q >= item.min_per_request && q <= item.max_per_request && (!fixed || allowed.includes(q)))
		.sort((a, b) => a - b);
	if (dir > 0) return steps.find((q) => q > current) ?? current;
	return steps.filter((q) => q < current).at(-1) ?? 0;
}

/** A typed amount rounded to the nearest one the item allows (its packs, step and limits); the
 * lower one on a tie. 0 stays 0 (out of the box). */
export function nearestQuantity(item: Item, typed: number): number {
	const n = Math.floor(typed) || 0;
	if (n <= 0) return 0;
	return allowedQuantities(item).reduce((best, q) => (!best || Math.abs(q - n) < Math.abs(best - n) ? q : best), 0);
}

/** One unit's warehouse cost ("13.8166" dollars) as a price: "$13.82", or every digit
 * when it rounds to under a cent ("$0.0042"); '' when unpriced. */
export function priceText(cost: string | null | undefined): string {
	const n = Number(cost);
	if (!cost || !Number.isFinite(n)) return '';
	return Math.round(n * 100) >= 1 ? formatCents(Math.round(n * 100)) : formatUnitCost(cost);
}

export type CostLine = { key: string; item: Item; size: string; quantity: number; each: string; totalCents: number | null };

/** The checkout's lines, each at its SKU's warehouse unit cost ("$0.44" each); unpriced lines have no total. */
export function lineCosts(lines: ResolvedLine[], stock: Stock): CostLine[] {
	return lines.map((l) => {
		const sku = l.sku ?? l.item.sku;
		const cost = stock?.[sku]?.unit_cost ?? null;
		const n = Number(cost);
		const priced = !!cost && Number.isFinite(n);
		return {
			key: `${l.item.id}:${sku}`, item: l.item, size: l.size ?? '', quantity: l.quantity,
			each: priceText(cost), totalCents: priced ? Math.round(n * l.quantity * 100) : null
		};
	});
}

/** The order summary: what sending the box costs Hack Club, the part Hack Club pays, and what the
 * requester owes (their postage abroad, else nothing). Null when it can't ship (over 3 lb abroad). */
export function orderSummary(c: Costs | null, youCents: number) {
	if (!c) return null;
	return {
		total: c.total_cents, items: c.items_cents, handling: c.labor_cents + c.packing_cents, shipping: c.postage_cents,
		hackClub: Math.max(0, c.total_cents - youCents), you: youCents
	};
}
