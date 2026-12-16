<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { goto, pushState, replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { api, ApiError, formatCents, isInternational } from '$lib/api';
	import { addressComplete, addressSummary, blankAddress, prefillAddress } from '$lib/address';
	import AddressLine1 from '$lib/AddressLine1.svelte';
	import { backorderNote, shortNote, soldOut } from '$lib/backorder';
	import { applyPlace } from '$lib/addressSearch';
	import { bag, setCart, setNeed, setPurpose, setSizes } from '$lib/bag.svelte';
	import { cartLines, emptyCart, quantityProblem, setQuantity, setSizeQuantity, sizeLabel, sizesSummary, stepOf, stickerNudge, totalQuantity } from '$lib/cart';
	import { lineCosts, lockedItems, nearestQuantity, orderSummary, priceText, stepQuantity } from '$lib/shop';
	import { feeTooltip, galleryRows, roughFee } from '$lib/gallery';
	import { clearDraft, readDraft, resumeAddress, resumeStep, saveDraft, VERIFY_EMAIL_URL, verifyEmailProps } from '$lib/draft';
	import { clipKind, itemPath, thumbnail } from '$lib/items';
	import { blankClassroom, forGroups, needsReason, printing, PURPOSES, STAFF_NEEDS } from '$lib/purpose';
	import PrintRequest from '$lib/PrintRequest.svelte';
	import { sectionize, tileFact } from '$lib/sections';
	import { session } from '$lib/session.svelte';
	import { payShipping, type CardForm } from '$lib/payment';
	import CardField from '$lib/CardField.svelte';
	import { arrivalText, summaryText, usd, worthText, type CostSides, type Packing, type ShippingEstimate, type ShippingSummary } from '$lib/shipping';
	import {
		chainBackorderNote,
		chainBreakdownText,
		chainPriorityNote,
		chainShortNote,
		chainSoldOut,
		disabledSizes,
		displayItems,
		fallbackChains,
		requestProblems,
		resolveFallbackLines,
		switchPurposeCart
	} from '$lib/fallback';
	import Haul3D from '$lib/Haul3D.svelte';
	import { blockerMessage, problemItemId, submitBlockedProps, submitBlockers, type SubmitBlocker } from '$lib/submit';
	import { thumb } from '$lib/thumb';
	import { pickLogo, type Logo } from '$lib/logo';
	import { track } from '$lib/track';
	import { heavyNote, tooHeavy, weightCrossing, weightLimitProps, weightMeter, type TooHeavy } from '$lib/weight';
	import type { Address, Classroom, Catalog, Item, Purpose, SwagRequest } from '$lib/types';

	let catalog = $state<Catalog | null>(null);
	// Prefilled from the person's Hack Club Auth address when they have one.
	const prefilled = prefillAddress(blankAddress(), session.me?.user?.address);
	let address = $state<Address>(prefilled);
	// A complete address folds into a "Ship to" summary. Editing shows the fields until they press "Use this address";
	// `manual` shows every field instead of just the autocomplete search.
	let editing = $state(!addressComplete(prefilled));
	// Signed out, address search isn't offered (lookups cost money), so every field shows.
	let manual = $state(!!prefilled.line_1.trim() || !session.me?.user);
	let note = $state('');
	let teacher = $state<Classroom>(blankClassroom());
	let understood = $state(false);
	let customsOK = $state(false); // outside the US: they'll pay their country's customs fees
	let error = $state('');
	// Why Submit didn't go through, shown next to the button.
	let submitError = $state('');
	let submitting = $state(false);
	let card = $state<CardForm | null>(null);
	let form = $state<HTMLFormElement | null>(null);
	// Where a blocked Submit points: the boxes it can name, and the error lines by the button.
	let understoodBox = $state<HTMLInputElement | null>(null);
	let customsBox = $state<HTMLInputElement | null>(null);
	let submitNote = $state<HTMLDivElement | null>(null);
	// The first reason the last Submit tap didn't go through, while it still applies.
	let blockedReason = $state<SubmitBlocker | null>(null);
	// Back from verifying their email abroad: the card is all that's left.
	let verified = $state(false);
	// Delivery times from past shipments, and this request's packing and arrival estimate.
	let summary = $state<ShippingSummary | null>(null);
	// `costs`: what it costs Hack Club to send, in the US and abroad.
	let quote = $state<{ estimate: ShippingEstimate; packing: Packing; costs?: CostSides } | null>(null);
	let quoteError = $state('');
	// The server's 3 lb refusal, with its weights, for the meter over the list.
	let heavy = $state<TooHeavy | null>(null);

	// A different Hack Club Slack icon as the logo on each page load; the red "h" until it loads.
	let logo = $state<Logo | null>(null);
	let logoReady = $state(false);

	onMount(async () => {
		api.get<ShippingSummary>('/api/shipping').then((s) => (summary = s), () => {});
		api.get<{ logos: Logo[] }>('/api/logos').then((r) => (logo = pickLogo(r.logos, Math.random())), () => {});
		try {
			catalog = await api.get<Catalog>('/api/catalog');
			const normalized = switchPurposeCart(bag.cart, bag.sizes, catalog.items, bag.purpose, bag.purpose, catalog.stock);
			setSizes(normalized.sizes);
			setCart(normalized.cart);
			if (await resume()) return;
			// "Review request" links from product pages land here as /#request: the checkout.
			if (location.hash === '#request') replaceState('#request', { checkout: true });
		} catch (e) {
			error = e instanceof ApiError ? e.message : 'Couldn’t load the swag. Try refreshing the page.';
		}
	});

	const cart = $derived(bag.cart);
	const sizes = $derived(bag.sizes);
	const purpose = $derived(bag.purpose);
	const purposeInfo = $derived(PURPOSES.find((p) => p.value === purpose));
	// Staff can get postcards or posters made instead: the print flow takes the place of the swag list.
	const print = $derived(printing(purpose, bag.need));
	// Personal requests don't offer club-only items (the full-size magazine, the T-shirt).
	// Non-staff see multi-item fallback chains collapsed into one unified row; HQ staff see all tiers individually.
	const shown = $derived(catalog ? displayItems(catalog.items, purpose, catalog.stock) : []);
	const chainsByHead = $derived(
		catalog && purpose !== 'staff' ? new Map(fallbackChains(catalog.items, purpose).map((c) => [c[0].id, c])) : new Map<number, Item[]>()
	);
	const sections = $derived(sectionize(shown));
	// Anyone can fill in the whole request; signing in only comes at Submit, to verify their email.
	const open = $derived(!!catalog?.settings.requests_open);
	const signedIn = $derived(!!session.me?.user);
	const count = $derived(totalQuantity(cart));
	const rawLines = $derived(cartLines(cart, shown, sizes));
	const resolved = $derived(
		catalog
			? resolveFallbackLines(rawLines, catalog.items, catalog.stock, purpose)
			: { lines: [], errors: [], resolved: false, splits: 0, tierIds: [], byChain: {} }
	);
	const resolvedPayloadLines = $derived(
		resolved.lines.length
			? resolved.lines.map((l) => (l.sku ? { item_id: l.item_id, quantity: l.quantity, sku: l.sku } : { item_id: l.item_id, quantity: l.quantity }))
			: rawLines
	);
	const problems = $derived(catalog ? requestProblems(cart, sizes, catalog.items, catalog.stock, purpose, resolved) : []);
	const intl = $derived(isInternational(address.country));
	// Clubs and events asking for a few each of many sticker designs: suggest packs of 50 (never blocks).
	const nudge = $derived(catalog ? stickerNudge(cart, shown, purpose) : null);
	let nudged = false;
	// They've read the note: we may send more of fewer designs. Submit waits for it while the note shows.
	let regroupOK = $state(false);
	// Why Submit can't go yet. The button stays enabled so tapping it can say so (and log submit_blocked).
	const blockers = $derived(submitBlockers({ understood, customsOK, intl, nudge: !!nudge, regroupOK, problems, quoteError }));
	// Only the two boxes have no error line of their own by the button; the rest are already spelled out there.
	const blockedText = $derived(
		blockedReason && blockers.includes(blockedReason) && (blockedReason === 'understood' || blockedReason === 'customs')
			? blockerMessage(blockedReason, problems, quoteError)
			: ''
	);
	$effect(() => {
		if (nudge && !nudged) track('sticker_nudge', { designs: nudge.designs, loose: nudge.loose });
		nudged = !!nudge;
	});
	// Abroad, the packed weight against the 3 lb limit, while they pick (the server weighs it).
	const meter = $derived(intl && count > 0 ? weightMeter(quote?.packing, heavy) : null);
	let wasOver = false;
	$effect(() => {
		const c = weightCrossing(wasOver, meter);
		if (c.fire && meter) track('weight_limit', weightLimitProps(meter, address.country));
		wasOver = c.over;
	});
	// International shipping is paid by card right on the form (once they've verified their email).
	const payByCard = $derived(intl && !!quote?.estimate.fee_cents);
	const cardNow = $derived(payByCard && signedIn);
	// Two strips of everything under the intro: photos and products on top, magazine pages and backs below.
	const rows = $derived(catalog ? galleryRows(catalog.items) : null);
	// Image boxes in CSS pixels, so thumbnails come at the size they show (see .slide, .card .im and .th below):
	// slides are 11rem tall, products 4:5 with 8% padding; shop cards about 13rem square at 80%; line thumbnails 3.5rem;
	// the detail card's picture about 18rem.
	const SLIDE = { h: 176 };
	const SLIDE_PRODUCT = { w: 120, h: 154 };
	const CARD_THUMB = { w: 170 };
	const LINE_THUMB = { w: 48 };
	const DETAIL = { w: 290, h: 290 };
	// What's coming, line by line (resolved concrete tiers and sizes), for the 3D preview in the order summary.
	const haul = $derived(resolved.lines.map((l) => ({ item: l.item, quantity: l.quantity, size: l.size })));
	// Phones get the purpose menu under the heading and a checkout bar along the bottom.
	const narrow = new MediaQuery('max-width: 47.5rem');
	const still = new MediaQuery('prefers-reduced-motion: reduce');

	// The shop, then one checkout page (/#request). Checkout is a history entry, so Back returns to the shop.
	const checkout = $derived(!!page.state.checkout);
	let pushed = false;
	function openCheckout(from: string) {
		track('checkout', { from, items: count });
		pushed = true;
		menu = '';
		pushState('#request', { checkout: true });
		window.scrollTo(0, 0);
	}
	function closeCheckout() {
		if (pushed) history.back();
		else replaceState('/', {});
		pushed = false;
		window.scrollTo(0, 0);
	}
	// Club items a personal request can't add, greyed out last with a way to change who it's for.
	const locked = $derived(catalog ? lockedItems(catalog.items, purpose, catalog.stock) : []);
	// Most stickers are for groups, so the locked shelf shows a row until asked for the rest.
	const LOCKED_PREVIEW = 5;
	let allLocked = $state(false);
	// Which "Who's it for?" menu is open: the top bar's, the one under the heading on phones, or checkout's.
	let menu = $state<'' | 'bar' | 'shop' | 'co'>('');
	// The item whose detail card is open, and the size picked there.
	let detail = $state<number | null>(null);
	let size = $state('');
	const detailItem = $derived(detail == null ? null : (shown.find((i) => i.id === detail) ?? locked.find((i) => i.id === detail) ?? null));
	function openDetail(item: Item, from: string) {
		detail = item.id;
		menu = '';
		size = item.variants.find((v) => sizes[item.id]?.[v.sku])?.sku ?? item.variants[Math.min(1, item.variants.length - 1)]?.sku ?? '';
		track('item_detail', { item_id: item.id, from, ...(item.clip && { clip: clipKind(item.clip) }) });
	}
	// "Change who it's for" on a locked item: close the card and open the menu.
	function unlock() {
		detail = null;
		menu = checkout ? 'co' : narrow.current ? 'shop' : 'bar';
	}
	// What sending the box costs Hack Club, line by line and in total, and what they owe (postage abroad).
	const costLines = $derived(lineCosts(resolved.lines, catalog?.stock));
	const sideCosts = $derived(quote?.costs ? (intl ? quote.costs.international : quote.costs.us) : null);
	const totals = $derived(orderSummary(sideCosts, intl ? (quote?.estimate.fee_cents ?? 0) : 0));
	// One unit's cost for the detail card: the picked size's, else the item's (its cheapest size).
	const eachText = (item: Item, sku = '') => priceText(catalog?.stock?.[sku]?.unit_cost ?? catalog?.stock?.[item.sku]?.unit_cost);
	const fee = $derived(catalog?.settings.international_shipping_fee_cents ?? 0);

	// Re-quote shipping as the bag or country changes. The server refuses what won't pack together
	// (a poster with a stack of postcards) or is over 3 lb abroad, so this also catches those before Submit.
	$effect(() => {
		if (!catalog || !open || count === 0) return;
		const body = { country: address.country.trim().toUpperCase(), purpose, lines: resolvedPayloadLines };
		const timer = setTimeout(async () => {
			try {
				quote = await api.post('/api/shipping/estimate', body);
				quoteError = '';
				heavy = null;
			} catch (e) {
				quote = null;
				quoteError = e instanceof ApiError && e.status === 422 ? e.message : '';
				heavy = e instanceof ApiError && e.status === 422 ? tooHeavy(e.data) : null;
			}
		}, 300);
		return () => clearTimeout(timer);
	});

	function choose(p: Purpose) {
		const prev = purpose;
		setPurpose(p);
		if (!catalog) return;
		const next = switchPurposeCart(cart, sizes, catalog.items, prev, p, catalog.stock);
		setSizes(next.sizes);
		setCart(next.cart);
	}

	function pickPlace(place: Address) {
		address = applyPlace(address, place);
		if (addressComplete(address)) editing = manual = false;
		else manual = true;
	}

	function setSize(item: Item, sku: string, n: number) {
		const next = setSizeQuantity(cart, sizes, item, sku, n);
		setSizes(next.sizes);
		setCart(next.cart);
	}

	// Empty the whole request (asks first, since it can't be undone).
	function clearAll() {
		if (!confirm('Clear everything from your request?')) return;
		setCart(emptyCart());
		setSizes({});
	}

	const setAmount = (item: Item, n: number) => setCart(setQuantity(cart, item, n));
	// Why the last typed amount changed (its packs, multiple or limit), shown under that item's stepper.
	let rounded = $state<{ id: number; text: string } | null>(null);
	// One tap of − or +: the next quick pick, pack size or multiple ($lib/shop).
	const step = (item: Item, dir: 1 | -1) => ((rounded = null), setAmount(item, stepQuantity(item, cart[item.id] ?? 0, dir)));
	// A typed amount (for big orders), rounded to the nearest one the item allows, saying why.
	function typeAmount(item: Item, n: number) {
		const q = nearestQuantity(item, n);
		rounded = q && q !== Math.floor(n) ? { id: item.id, text: n > item.max_per_request ? `Up to ${item.max_per_request} per request.` : `Rounded to ${q}. ${quantityProblem(item, Math.floor(n))}` } : null;
		setAmount(item, q);
	}
	// One more (or one more multiple) of a size, or one fewer; the item's limit counts every size, and out-of-stock sizes only go down.
	function stepSize(item: Item, sku: string, dir: 1 | -1) {
		rounded = null;
		const mine = sizes[item.id] ?? {};
		const total = Object.values(mine).reduce((a, b) => a + b, 0);
		const off = catalog ? disabledSizes(item, catalog.items, catalog.stock, purpose).has(sku) : false;
		if (dir > 0 && (total + stepOf(item) > item.max_per_request || off)) return;
		setSize(item, sku, Math.max(0, (mine[sku] ?? 0) + dir * stepOf(item)));
	}
	// A typed amount of one size: setSizeQuantity keeps it a multiple and within the limit.
	function typeSize(item: Item, sku: string, n: number) {
		setSize(item, sku, n);
		const got = bag.sizes[item.id]?.[sku] ?? 0;
		rounded = got && got !== Math.floor(n) ? { id: item.id, text: got < Math.floor(n) - stepOf(item) || stepOf(item) === 1 ? `Up to ${item.max_per_request} per request, all sizes together.` : `Rounded to ${got}. These come in multiples of ${stepOf(item)}.` } : null;
	}

	// The form as they left it to verify their email. Back signed in, US requests send themselves;
	// abroad the card field waits. Returns whether it picked one up.
	async function resume(): Promise<boolean> {
		const d = readDraft(sessionStorage);
		if (!d) return false;
		address = resumeAddress(d.address, session.me?.user?.address);
		note = d.note;
		teacher = d.teacher ?? blankClassroom();
		understood = d.understood;
		customsOK = d.customs_ok;
		regroupOK = d.regroup_ok;
		editing = !addressComplete(address);
		manual = true;
		replaceState('#request', { checkout: true });
		if (!signedIn) return true; // they backed out of signing in: the form is still filled in, at checkout
		clearDraft(sessionStorage);
		const next = resumeStep(isInternational(address.country));
		track('verify_email_back', { next, items: count });
		await tick();
		form?.scrollIntoView({ behavior: 'smooth' });
		if (next === 'card') verified = true;
		else if (count > 0 && !blockers.length) form?.requestSubmit();
		return true;
	}

	// Point at the first thing keeping Submit from going: its box, the sticker note, the cart line that's
	// wrong, or the error lines by the button. (Empty address/note fields never get here: the browser
	// blocks those itself and logs field_invalid, so nothing is reported twice.)
	async function focusBlocker(b: SubmitBlocker) {
		await tick();
		let el: HTMLElement | null = null;
		if (b === 'understood') el = understoodBox;
		else if (b === 'customs') el = customsBox;
		else if (b === 'sticker_regroup') el = document.querySelector('#sticker-note input[type="checkbox"]');
		else if (b === 'cart_problem') {
			const id = catalog ? problemItemId(problems, shown) : null;
			const row = id ? document.querySelector(`[data-item="${id}"]`) : null;
			el = row?.querySelector<HTMLElement>('input, select, button') ?? (row instanceof HTMLElement ? row : submitNote);
		} else el = submitNote;
		el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
		el?.focus?.({ preventScroll: true });
	}

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (!catalog) return;
		if (blockers.length) {
			blockedReason = blockers[0];
			track('submit_blocked', submitBlockedProps('request', blockers, { intl, items: count, signedIn }));
			void focusBlocker(blockers[0]);
			return;
		}
		blockedReason = null;
		if (!signedIn) {
			const d = { teacher: purpose === 'teacher' ? teacher : undefined, address, note: needsReason(purpose) ? note : '', understood, customs_ok: customsOK, regroup_ok: regroupOK };
			saveDraft(sessionStorage, d);
			track('verify_email', verifyEmailProps(d, { items: count, intl, purpose }));
			location.href = VERIFY_EMAIL_URL;
			return;
		}
		submitError = '';
		submitting = true;
		try {
			// Check the card before the request exists, so a typo doesn't leave an unpaid request.
			const cardProblem = payByCard && card ? await card.check() : null;
			if (cardProblem) {
				submitError = cardProblem;
				return;
			}
			const r = await api.post<SwagRequest>('/api/requests', {
				purpose,
				teacher: purpose === 'teacher' ? teacher : undefined,
				address: { ...address, country: address.country.trim().toUpperCase() },
				lines: resolvedPayloadLines,
				note: needsReason(purpose) ? note : '',
				customs_ok: intl && customsOK
			});
			// Charge the card before emptying the bag: the card field goes away with it.
			const failed = r.stripe_key && card ? await payShipping(card, r.id, (path) => api.post(path), window.location.origin) : null;
			setCart(emptyCart());
			setSizes({});
			if (failed !== null) {
				// Paid: My requests thanks them. Not paid: the request waits there, with the card field to try again.
				goto(failed ? `/requests?unpaid=${r.id}` : `/requests?paid=${r.id}`, { state: { payError: failed } });
			} else goto('/requests');
		} catch (e) {
			submitError = e instanceof ApiError ? e.message : 'Something went wrong. Please try again.';
		} finally {
			submitting = false;
		}
	}
</script>

<svelte:head><title>Hack Club Merch</title></svelte:head>

<svelte:window
	onclick={(e) => menu && !(e.target as Element).closest?.('.mwrap') && (menu = '')}
	onkeydown={(e) => {
		if (e.key !== 'Escape') return;
		if (detail != null) detail = null;
		else menu = '';
	}} />

<!-- The logo: today's Slack icon once it has loaded, else the red "h". -->
{#snippet brandMark()}
	<span class="logo" class:icon={logoReady} title={logo?.name}>
		{#if logo}<img {...thumb(logo.url, { w: 28, h: 28 })} alt="" onload={() => (logoReady = true)} onerror={() => (logo = null)} />{/if}
		{#if !logoReady}h{/if}
	</span>
{/snippet}

{#snippet icon(d: string, s = 12)}
	<svg width={s} height={s} viewBox="0 0 12 12" fill="none" aria-hidden="true"><path {d} stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
{/snippet}

<!-- − amount +, the number centered between two drawn icons. -->
<!-- The number is a field too, so a big order (500 flyers) can be typed instead of tapped. -->
{#snippet stepper(value: number, label: string, onstep: (dir: 1 | -1) => void, atMost = false, onset?: (n: number) => void)}
	<div class="qty" role="group" aria-label={label}>
		<button type="button" aria-label="Fewer" onclick={() => onstep(-1)}>{@render icon('M2 6h8')}</button>
		{#if onset}
			<input class="qn" name="quantity" type="text" inputmode="numeric" pattern="[0-9]*" aria-label="Amount" value={value}
				onfocus={(e) => e.currentTarget.select()}
				onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), e.currentTarget.blur())}
				onchange={(e) => { const el = e.currentTarget; onset(Number(el.value.replace(/\D/g, '')) || 0); el.value = String(value); }} />
		{:else}
			<span aria-live="polite">{value}</span>
		{/if}
		<button type="button" aria-label="More" disabled={atMost} onclick={() => onstep(1)}>{@render icon('M2 6h8M6 2v8')}</button>
	</div>
{/snippet}

<!-- "Who's it for?": a menu of the five purposes. `where` picks the trigger: a pill in the bar, or a field at checkout. -->
{#snippet purposeMenu(where: 'bar' | 'shop' | 'co')}
	<div class="mwrap m-{where}">
		{#if where === 'co'}
			<button type="button" class="field" aria-haspopup="listbox" aria-expanded={menu === where} data-track="purpose_menu" onclick={() => (menu = menu === where ? '' : where)}>
				<span>{purposeInfo?.label ?? 'Pick one'}</span>{@render icon('M3 4.5 6 7.5 9 4.5')}
			</button>
		{:else}
			<button type="button" class="pill" aria-haspopup="listbox" aria-expanded={menu === where} data-track="purpose_menu" onclick={() => (menu = menu === where ? '' : where)}>
				<span class="g">For</span> {purposeInfo?.short ?? 'Pick one'} {@render icon('M3 4.5 6 7.5 9 4.5')}
			</button>
		{/if}
		{#if menu === where}
			<div class="menu" role="listbox" aria-label="Who's it for?">
				{#each PURPOSES as p (p.value)}
					<button type="button" role="option" aria-selected={purpose === p.value} onclick={() => ((menu = ''), choose(p.value))}>
						<span>{p.label}</span>
						{#if purpose === p.value}{@render icon('M2.5 6.5 5 9l4.5-6', 14)}{/if}
					</button>
				{/each}
			</div>
		{/if}
	</div>
{/snippet}

<div class="store" class:co={checkout}>
	{#if !checkout}
		<header class="bar">
			<a class="brand" href="/">{@render brandMark()}<span class="nm">Hack Club Merch</span></a>
			<span class="sp"></span>
			{#if open && !narrow.current}{@render purposeMenu('bar')}{/if}
			{#if session.me?.roles.admin}<a class="acct" href="/admin">Admin</a>{/if}
			{#if signedIn}
				<a class="acct" href="/requests" data-track="my-requests"><span class="av" data-private>{(session.me?.user?.name || session.me?.user?.email || '?')[0].toUpperCase()}</span>My requests</a>
			{:else if session.loaded}
				<a class="acct out" href="/auth/login" data-sveltekit-reload>Sign in</a>
			{/if}
			{#if count > 0 && !print && !narrow.current}
				<button type="button" class="cta" data-track="checkout_bar" onclick={() => openCheckout('bar')}>Checkout · {count}</button>
			{/if}
		</header>

		<div class="shop">
			<div class="intro">
				<h1>Want to spread <a href="https://hackclub.com" target="_blank" rel="noreferrer">Hack Club</a> in your community or classroom?</h1>
				<p class="lead">Get some awesome hand-designed swag made by Hack Clubbers!</p>
				<p>Free shipping in the US.{#if fee > 0}{' '}Outside the US, you pay postage by card, usually <span class="fee" title={feeTooltip}>{roughFee(summary?.international.fee_cents || fee)}</span>.{/if}</p>
				<p>We review every request, usually within 6–10 hours, and ship Mon–Fri. {summaryText(summary) || 'Delivery takes 2–5 business days in the US and 2–4 weeks elsewhere.'}</p>
			</div>

			{#if rows && rows[0].length}
				<!-- Each row renders twice so it loops without a seam; the copy is hidden from screen readers. -->
				<div class="strips" data-track="strips">
					{#each rows as row, r (r)}
						<div class="strip" class:reverse={r === 1}>
							<div class="track" style="--n: {row.length}">
								{#each [0, 1] as copy}
									{#each row as s, i (i)}
										<a href={s.href} class="slide" class:real={s.real} class:page={s.page} class:sticker={s.sticker}
											aria-hidden={copy === 1} tabindex={copy === 1 ? -1 : undefined}>
											<img {...thumb(s.src, s.real || s.page ? SLIDE : SLIDE_PRODUCT)} alt={copy === 1 ? '' : s.alt} decoding="async" />
										</a>
									{/each}
								{/each}
							</div>
						</div>
					{/each}
				</div>
			{/if}

			{#if error}<p class="error">{error}</p>{/if}

			{#if catalog}
				{#if !open}<p class="error">Requests are closed right now. Check back soon!</p>{/if}
				{#if open && narrow.current}
					<div class="forrow">Who's it for? {@render purposeMenu('shop')}</div>
				{/if}
				{#if open && purpose === 'staff'}
					<div class="seg" role="radiogroup" aria-label="What do you need?" id="staff-need">
						{#each STAFF_NEEDS as n (n.value)}
							<button type="button" role="radio" aria-checked={bag.need === n.value} onclick={() => setNeed(n.value)}>{n.label}</button>
						{/each}
					</div>
				{/if}

				{#if print}
					<div class="legacy"><PrintRequest /></div>
				{:else}
					{#if open && meter}
						<div class="weight" class:over={meter.over} data-track="weight_meter" role="status">
							<div class="wbar"><span style="width: {meter.pct}%"></span></div>
							<p>{meter.text}</p>
							{#if meter.heaviestText}<p>{meter.heaviestText}</p>{/if}
						</div>
					{/if}
					{#each sections as { section, title, tiles }, n (section.key)}
						{#if section.extra && !sections[n - 1]?.section.extra}
							<div class="extras"><h2>Extras</h2><p class="muted">More to request, if you’ll use them.</p></div>
						{/if}
						<section class="group" aria-labelledby="group-{section.key}">
							<h3 id="group-{section.key}">{title}</h3>
							{#if section.blurb}<p class="blurb">{section.blurb}</p>{/if}
							{#if section.key === 'stickers' && forGroups(purpose)}
								<p class="blurb">For classrooms, clubs and events: pick a few favorite designs and get a pack of 50 of each. Packs are much easier for us to ship than a few each of many designs.</p>
							{/if}
							<div class="grid">
								{#each tiles as { item } (item.id)}{@render product(item, false)}{/each}
							</div>
						</section>
					{:else}
						<p class="muted">Nothing here yet. Check back soon!</p>
					{/each}
					{#if locked.length}
						<section class="group" aria-labelledby="group-locked">
							<h3 id="group-locked">For clubs, events and classrooms</h3>
							<p class="blurb">Change who it's for to add these.</p>
							<div class="grid">
								{#each allLocked ? locked : locked.slice(0, LOCKED_PREVIEW) as item (item.id)}{@render product(item, true)}{/each}
							</div>
							{#if !allLocked && locked.length > LOCKED_PREVIEW}
								<button type="button" class="btn ghost" data-track="locked_more" onclick={() => (allLocked = true)}>Show all {locked.length}</button>
							{/if}
						</section>
					{/if}
				{/if}
			{:else if !error}
				<p class="muted">Loading swag…</p>
			{/if}
		</div>

		{#if open && count > 0 && !print && narrow.current}
			<div class="dock">
				<div class="stack">
					{#each resolved.lines.slice(0, 3) as l (l.item.id + (l.sku ?? ''))}
						<span class="th">{#if thumbnail(l.item)}<img {...thumb(thumbnail(l.item), LINE_THUMB)} alt="" />{/if}</span>
					{/each}
				</div>
				<div class="dt"><b>{count} item{count === 1 ? '' : 's'}</b><small>{intl && quote?.estimate.fee_cents ? `${formatCents(quote.estimate.fee_cents)} postage` : intl ? 'Postage at checkout' : 'Free shipping'}</small></div>
				<button type="button" class="cta big" data-track="checkout_dock" onclick={() => openCheckout('dock')}>Checkout</button>
			</div>
		{/if}
	{:else if catalog}
		{@render checkoutPage()}
	{:else}
		<p class="muted pad">Loading…</p>
	{/if}

	{#if detailItem}{@render detailCard(detailItem)}{/if}
</div>

<!-- One product in the shop grid: picture and name open its detail card; the button adds the first amount, then −/+. -->
{#snippet product(item: Item, isLocked: boolean)}
	{@const chain = chainsByHead.get(item.id)}
	{@const cRes = resolved.byChain[item.id]}
	{@const isOut = chain ? chainSoldOut(chain, catalog?.stock) : soldOut(item, catalog?.stock)}
	{@const bo = isLocked ? '' : chain ? chainBackorderNote(cRes, catalog?.stock) : backorderNote(item, catalog?.stock, cart, sizes)}
	{@const sn = isLocked ? '' : chain ? chainShortNote(item, chain, cRes, catalog?.stock, cart) : shortNote(item, catalog?.stock, cart, sizes)}
	{@const priority = chain && !cart[item.id] ? chainPriorityNote(item, catalog?.items ?? [], catalog?.stock, purpose) : ''}
	{@const breakdown = chain && cart[item.id] ? chainBreakdownText(cRes) : ''}
	{@const heavyItem = chain ? (chain.map((t) => heavyNote(meter, t.id)).find(Boolean) ?? '') : heavyNote(meter, item.id)}
	{@const q = cart[item.id] ?? 0}
	<div class="p" class:locked={isLocked} class:picked={q > 0} data-item={item.id}>
		<button type="button" class="im" class:sticker={item.packs === 'sticker'} aria-label="{item.name} details" onclick={() => openDetail(item, 'grid')}>
			{#if thumbnail(item)}<img {...thumb(thumbnail(item), CARD_THUMB)} alt="" loading="lazy" />{/if}
			{#if isLocked}<span class="tag">{@render icon('M3.5 5.5V4a2.5 2.5 0 0 1 5 0v1.5M2.5 5.5h7v5h-7z', 11)} Groups</span>{/if}
		</button>
		<button type="button" class="n" onclick={() => openDetail(item, 'grid')}>{item.name}</button>
		<span class="s">{isLocked ? 'For clubs, events and classrooms' : tileFact(item)}{#if sizesSummary(item, sizes)}{' · '}<b>{sizesSummary(item, sizes)}</b>{/if}</span>
		{#if priority}<span class="s">{priority}</span>{/if}
		{#if breakdown}<span class="s ink" data-track="fallback_breakdown">{breakdown}</span>{/if}
		{#if bo}<span class="s warn" data-track="backorder">{bo}</span>{/if}
		{#if sn}<span class="s warn" data-track="out_of_stock">{sn}</span>{/if}
		{#if heavyItem}<span class="s warn" data-track="weight_heavy">{heavyItem}</span>{/if}
		{#if open}
			<div class="act">
				{#if isLocked}
					<button type="button" class="add ghost" onclick={unlock}>Change who it's for</button>
				{:else if item.variants.length}
					<button type="button" class="add" class:ghost={q > 0} onclick={() => openDetail(item, 'grid')}>{q ? `${q} in your box · Sizes` : 'Choose size'}</button>
				{:else if isOut && !q}
					<!-- Nothing to add: the note under its name says it's out of stock. -->
				{:else if q}
					{@render stepper(q, `How many ${item.name}`, (d) => step(item, d), stepQuantity(item, q, 1) === q, (n) => typeAmount(item, n))}
				{:else}
					<button type="button" class="add" onclick={() => step(item, 1)}>Add {stepQuantity(item, 0, 1)}</button>
				{/if}
			</div>
			{#if rounded?.id === item.id && !detailItem}<span class="s warn" role="status">{rounded.text}</span>{/if}
		{/if}
	</div>
{/snippet}

<!-- The detail card: a modal on wide screens, a sheet from the bottom on phones. -->
{#snippet detailCard(item: Item)}
	{@const isLocked = locked.some((i) => i.id === item.id)}
	{@const each = eachText(item, size)}
	{@const q = item.variants.length ? (sizes[item.id]?.[size] ?? 0) : (cart[item.id] ?? 0)}
	{@const off = catalog && item.variants.length ? disabledSizes(item, catalog.items, catalog.stock, purpose) : new Set<string>()}
	{@const isOut = !item.variants.length && soldOut(item, catalog?.stock)}
	{@const clip = clipKind(item.clip)}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div class="ov" onclick={(e) => e.target === e.currentTarget && (detail = null)}>
		<div class="dcard" role="dialog" aria-modal="true" aria-label={item.name} data-item={item.id}>
			<button type="button" class="dx" aria-label="Close" onclick={() => (detail = null)}>{@render icon('m3 3 6 6M9 3 3 9')}</button>
			<!-- The item's clip, a real-world loop or photo, when it has one; else its product photo. -->
			<div class="dimg" class:sticker={!clip && item.packs === 'sticker'} class:clip data-track={clip ? 'detail_clip' : undefined}>
				{#if clip === 'video'}
					<video src={item.clip} muted loop playsinline autoplay={!still.current} controls={still.current} preload="metadata"></video>
				{:else if clip === 'gif'}
					<img src={item.clip} alt="" />
				{:else if clip === 'photo'}
					<img {...thumb(item.clip, { w: 400 })} alt="" />
				{:else if thumbnail(item)}
					<img {...thumb(thumbnail(item), DETAIL)} alt="" />
				{/if}
			</div>
			<div class="dbody">
				<div>
					<h2 class="dn">{item.name}</h2>
					<div class="ds">{tileFact(item)}</div>
					{#if each}<div class="dp">{each} <span>each</span></div><div class="ds">{intl ? 'Free to you. You pay postage.' : 'Free to you. Hack Club pays.'}</div>{/if}
				</div>
				{#if item.description}<p class="dd">{item.description}</p>{/if}
				{#if isLocked}
					<div class="drow"><button type="button" class="add" onclick={unlock}>Change who it's for</button></div>
				{:else if open}
					{#if item.variants.length}
						<div>
							<div class="dl">Size</div>
							<div class="szs" role="radiogroup" aria-label="Size">
								{#each item.variants as v (v.sku)}
									{@const n = sizes[item.id]?.[v.sku] ?? 0}
									<button type="button" role="radio" aria-checked={size === v.sku} class:off={off.has(v.sku)} onclick={() => (size = v.sku)}>
										{v.label}{#if n}<i>{n}</i>{/if}
									</button>
								{/each}
							</div>
							{#if off.has(size)}<p class="ds warn">Size {sizeLabel(item, size)} is out of stock.</p>{/if}
						</div>
					{/if}
					<div class="drow">
						{#if isOut && !q}
							<p class="ds warn">Out of stock.</p>
						{:else if q}
							{#if item.variants.length}
								{@render stepper(q, `How many ${item.name}, size ${sizeLabel(item, size)}`, (d) => stepSize(item, size, d), off.has(size), (n) => typeSize(item, size, n))}
							{:else}
								{@render stepper(q, `How many ${item.name}`, (d) => step(item, d), stepQuantity(item, q, 1) === q, (n) => typeAmount(item, n))}
							{/if}
							<button type="button" class="add" onclick={() => (detail = null)}>Done</button>
						{:else if item.variants.length}
							<button type="button" class="add" disabled={off.has(size)} onclick={() => stepSize(item, size, 1)}>Add {stepOf(item)} · size {sizeLabel(item, size)}</button>
						{:else}
							<button type="button" class="add" onclick={() => step(item, 1)}>Add {stepQuantity(item, 0, 1)}</button>
						{/if}
					</div>
					{#if rounded?.id === item.id}<p class="ds warn" role="status">{rounded.text}</p>{/if}
					{#if q && each}
						{@const unit = Number(catalog?.stock?.[size || item.sku]?.unit_cost ?? catalog?.stock?.[item.sku]?.unit_cost)}
						<div class="ds">{q} in your box{item.variants.length ? ` (size ${sizeLabel(item, size)})` : ''}{Number.isFinite(unit) ? ` · ${formatCents(Math.round(unit * q * 100))}` : ''}</div>
					{/if}
				{/if}
				<a class="more" href={itemPath(item)}>Photos{item.width_in || item.binding || item.model ? ', 3D view' : ''} and more →</a>
			</div>
		</div>
	</div>
{/snippet}

{#snippet checkoutPage()}
	<div class="cols">
		<section class="left" aria-label="Order summary">
			<button type="button" class="back" data-track="checkout_back" onclick={closeCheckout}>{@render icon('M7.5 2.5 4 6l3.5 3.5')}{@render brandMark()}<b>Hack Club Merch</b></button>
			{#if count === 0}
				<p class="muted">Your box is empty. <button type="button" class="lnk" onclick={closeCheckout}>Add swag</button></p>
			{:else}
				<div>
					<div class="due">Estimated cost to send</div>
					<div class="total">{totals ? formatCents(totals.total) : '—'}{sideCosts?.unpriced_skus.length ? '+' : ''}</div>
					<div class="due you">{#if intl && !totals}You pay the postage. Hack Club pays the rest.{:else if totals?.you}You pay <b>{formatCents(totals.you)}</b> for postage. Hack Club pays the rest.{:else}You pay <b>{formatCents(0)}</b>. Hack Club covers it all.{/if}</div>
				</div>
				{#if meter}
					<div class="weight" class:over={meter.over} data-track="weight_meter" role="status">
						<div class="wbar"><span style="width: {meter.pct}%"></span></div>
						<p>{meter.text}</p>
						{#if meter.heaviestText}<p>{meter.heaviestText}</p>{/if}
					</div>
				{/if}
				<div class="items">
					{#each costLines as l (l.key)}
						{@const head = l.item.id in cart ? l.item : (shown.find((i) => i.id === resolved.lines.find((r) => r.item.id === l.item.id)?.chainHeadId) ?? l.item)}
						<div class="it" data-item={head.id}>
							<span class="th">{#if thumbnail(l.item)}<img {...thumb(thumbnail(l.item), LINE_THUMB)} alt="" />{/if}</span>
							<div class="nm2">
								<button type="button" class="n" onclick={() => openDetail(head, 'checkout')}>{l.item.name}</button>
								<div class="s">{l.size ? `Size ${l.size}` : ''}{l.size && l.each ? ' · ' : ''}{l.each ? `${l.each} each` : ''}</div>
								{#if rounded?.id === head.id && !detailItem}<div class="s warn" role="status">{rounded.text}</div>{/if}
							</div>
							<div class="rt">
								<span class="lv">{l.totalCents != null ? formatCents(l.totalCents) : ''}</span>
								{#if head.variants.length || head.id !== l.item.id}
									<button type="button" class="chip" onclick={() => openDetail(head, 'checkout')}>{l.quantity} · Change</button>
								{:else}
									{@render stepper(l.quantity, `How many ${l.item.name}`, (d) => step(head, d), stepQuantity(head, l.quantity, 1) === l.quantity, (n) => typeAmount(head, n))}
								{/if}
							</div>
						</div>
					{/each}
				</div>
				{#if nudge}
					<div class="nudge" id="sticker-note" data-track="sticker_nudge" role="status">
						<p>{nudge.text}</p>
						<label class="check"><input type="checkbox" name="sticker_regroup_ok" bind:checked={regroupOK} /><span>I understand.</span></label>
					</div>
				{/if}
				{#if totals}
					<div class="rows">
						<div><span class="g">Swag ({count} item{count === 1 ? '' : 's'})</span><span>{formatCents(totals.items)}{sideCosts?.unpriced_skus.length ? '+' : ''}</span></div>
						<div><span class="g">Packing and handling</span><span>{formatCents(totals.handling)}</span></div>
						<div><span class="g">Shipping{#if quote && arrivalText(quote.estimate)}<small>{arrivalText(quote.estimate)}</small>{/if}</span><span>{totals.shipping ? formatCents(totals.shipping) : 'Not estimated'}</span></div>
						<div class="hc"><span>Paid for by Hack Club</span><span>−{formatCents(totals.hackClub)}</span></div>
						<div class="tt"><span>Total due</span><span>{formatCents(totals.you)}</span></div>
					</div>
				{/if}
				{#if haul.length}
					<div class="haul"><Haul3D lines={haul} includes={catalog?.includes} table={forGroups(purpose)} /></div>
					<div><button type="button" class="lnk sub" onclick={clearAll}>Clear request</button></div>
				{/if}
			{/if}
		</section>

		<section class="right">
			<form id="request" bind:this={form} onsubmit={submit} data-track="form">
				<div class="blk">
					<h4>Who's it for?</h4>
					{@render purposeMenu('co')}
					{#if purpose === 'teacher'}
						<p class="hint">Tell us about your classroom so we can review your request. Please leave out student names.</p>
						<label>School or learning community<input name="teacher_school" bind:value={teacher.school} maxlength="200" required /></label>
						<label>Grades or ages you teach<input name="teacher_grades" bind:value={teacher.grades} maxlength="100" required placeholder="e.g. Grades 9–12" /></label>
						<label>About how many students will you share this with?<input data-private name="teacher_students" type="number" min="1" max="100000" step="1" bind:value={teacher.students} required /></label>
					{/if}
					{#if needsReason(purpose)}
						<label><span class="reason">{purposeInfo?.reason}</span>
							<textarea bind:value={note} rows="3" required placeholder={purposeInfo?.example}></textarea></label>
					{/if}
				</div>

				<div class="blk">
					<h4>Contact</h4>
					{#if signedIn}
						<div class="me"><span class="av">{(session.me?.user?.name || session.me?.user?.email || '?')[0].toUpperCase()}</span>
							<span data-private><b>{session.me?.user?.email}</b><small>Signed in with Hack Club</small></span></div>
					{:else}
						<p class="hint">When you send, you'll sign in with Hack Club to verify your email{payByCard && quote ? `, then pay the ${usd(quote.estimate.fee_cents)} postage by card` : ''}.</p>
					{/if}
				</div>

				<div class="blk">
					<h4>Shipping address</h4>
					{#if !editing}
						<div class="ship-to">
							<address data-private>{#each addressSummary(address) as l}<span>{l}</span>{/each}</address>
							<button type="button" class="lnk" onclick={() => (editing = manual = true)}>Edit</button>
						</div>
					{:else}
						<div class="two">
							<label>First name <input required bind:value={address.first_name} autocomplete="given-name" /></label>
							<label>Last name <input required bind:value={address.last_name} autocomplete="family-name" /></label>
						</div>
						<AddressLine1 bind:value={address.line_1} onpick={pickPlace} onunavailable={() => (manual = true)}
							label={manual ? 'Address line 1' : 'Address'} placeholder="Start typing your street address…"
							hint={manual ? 'Type to search for a different address, or fix any field below.' : 'Pick it from the suggestions and we’ll fill in the rest.'} />
						{#if manual}
							<div class="two">
								<label>Address line 2 (optional) <input bind:value={address.line_2} autocomplete="address-line2" /></label>
								<label>City <input required bind:value={address.city} autocomplete="address-level2" /></label>
								<label>State / province <input bind:value={address.state} autocomplete="address-level1" /></label>
								<label>ZIP / postal code <input required bind:value={address.postal_code} autocomplete="postal-code" /></label>
								<label>Country (US, CA, GB…) <input required maxlength="2" bind:value={address.country} autocomplete="country" /></label>
								<label>Phone {intl ? '(required for customs)' : '(optional)'}<input required={intl} bind:value={address.phone_number} autocomplete="tel" /></label>
							</div>
							{#if addressComplete(address)}
								<button type="button" class="btn ghost" onclick={() => (editing = manual = false)}>Use this address</button>
							{/if}
						{:else}
							<button type="button" class="lnk" onclick={() => (manual = true)}>Can’t find it? Type it in yourself</button>
						{/if}
					{/if}
				</div>

				{#if intl}
					<div class="blk">
						<h4>Postage</h4>
						{#if verified}<p class="hint"><b>Email verified.</b> Pay the postage by card to send your request.</p>{/if}
						{#if cardNow && quote}
							<div class="cardf"><CardField bind:this={card} stripeKey={catalog?.settings.stripe_key ?? ''} amountCents={quote.estimate.fee_cents} billing={address} /></div>
						{/if}
						<label class="check box"><input type="checkbox" name="customs_ok" bind:this={customsBox} bind:checked={customsOK} />
							<span>I understand I'm responsible for any customs fees or import taxes my country charges to receive a package from the USA.</span></label>
					</div>
				{/if}

				<!-- Always open, right above the button: what Hack Club pays, why, and the promise to use it. -->
				<div class="pays">
					<h3>{#if totals}Hack Club pays <em>{formatCents(totals.hackClub)}</em> to send you this{:else}Hack Club pays to send you this{/if}</h3>
					<p>Hack Club is a nonprofit, and people like you spreading the word is the best way we reach more teenagers! Please only ask for what you'll use. If you run out, come back for more!</p>
					{#if shown.some((i) => i.variants.length && cart[i.id])}
						<p>T-shirts are for you to wear, not to give away. For prize or event shirts, ask Zach.</p>
					{/if}
					<p>We aim to spend at most $50 USD for each new teenager who joins Hack Club and ships a project in one of our programs (10 approved hours). {(sideCosts && totals && worthText({ ...sideCosts, total_cents: totals.hackClub })) || 'This is worth it if 1 teen joins Hack Club and ships a project!'}</p>
					<!-- Not `required`: submit() catches this box itself (submit_blocked), so the browser's field_invalid would double-report it. -->
					<label class="check box"><input type="checkbox" bind:this={understoodBox} bind:checked={understood} />
						<span>I'll only ask for what I'll hand out, put up or wear.</span></label>
				</div>

				<div class="submit" tabindex="-1" bind:this={submitNote}>
					{#if nudge && !regroupOK}<p class="error"><a href="#sticker-note">Check “I understand.” under the sticker note</a> in your order summary to send this request.</p>{/if}
					{#each problems as p}<p class="error">{p}</p>{/each}
					{#if quoteError}<p class="error">{quoteError}</p>{/if}
					{#if blockedText}<p class="error" role="alert">{blockedText}</p>{/if}
					{#if submitError}<p class="error" role="alert">{submitError}</p>{/if}
					<button class="btn big" disabled={submitting || count === 0}>
						{!signedIn ? 'Verify email to send' : submitting ? 'Sending…' : cardNow && quote ? `Send and pay ${formatCents(quote.estimate.fee_cents)}` : `Send request (${count} item${count === 1 ? '' : 's'})`}
					</button>
					<p class="fine">{quote && arrivalText(quote.estimate) ? `${arrivalText(quote.estimate)} via ${quote.estimate.service}. ` : ''}We review every request before it ships.</p>
				</div>
			</form>
		</section>
	</div>
{/snippet}

<style>
	/* Checkout-style shop: white page, soft greys, rounded controls, Hack Club red for the one main action.
	   The global stylesheet's square, uppercase buttons and mono labels are reset here for this page only. */
	.store {
		--ink: #17171d; --sub: #6b6b76; --line: #e3e3e8; --soft: #f5f5f7; --ring: rgb(236 55 80 / 0.22);
		position: relative; min-height: 100vh; overflow-x: clip; background: white; color: var(--ink); font-size: 15px; line-height: 1.45;
	}
	/* This page brings its own top bar; the site header and main padding step aside. */
	:global(body:has(.store) > div > header), :global(header:has(+ main .store)) { display: none; }
	:global(main:has(.store)) { max-width: none; padding: 0; }
	/* Resets are wrapped in :where() so each component class below wins over them. */
	:where(.store) :is(h1, h2, h3, h4) { text-transform: none; letter-spacing: -0.01em; line-height: 1.2; margin: 0; }
	:where(.store) button { font: inherit; text-transform: none; letter-spacing: 0; border-radius: 999px; cursor: pointer; -webkit-tap-highlight-color: transparent; }
	.store :is(button, a):focus-visible { outline: none; box-shadow: 0 0 0 3px var(--ring); }
	:where(.right) :global(label) { font-family: inherit; text-transform: none; letter-spacing: 0; font-size: 0.87rem; font-weight: 700; color: var(--ink); gap: 0.35rem; }
	:where(.right) :global(label .hint) { font-weight: 400; color: var(--sub); }
	.right :global(:is(input, textarea)) {
		font-family: 'Phantom Sans', system-ui, sans-serif; text-transform: none; letter-spacing: 0; font-size: 0.95rem; font-weight: 400; border: 0; border-radius: 8px; padding: 0.65rem 0.8rem;
		box-shadow: 0 0 0 1px var(--line), 0 1px 2px rgb(0 0 0 / 0.04);
	}
	.right :global(:is(input, textarea):focus) { box-shadow: 0 0 0 3px var(--ring), 0 0 0 1px var(--red); }
	.store :global(input[type='checkbox']) { box-shadow: none; width: 1.05rem; height: 1.05rem; padding: 0; accent-color: var(--red); flex: none; margin: 0.15rem 0 0; }
	.muted, .s, .ds, .hint, .due, .g { color: var(--sub); }
	.error { color: var(--red); font-weight: 700; margin: 0; }
	.pad { padding: 2rem; }
	.lnk { background: none; border: 0; padding: 0; color: var(--red); font-weight: 700; font-size: 0.9rem; }
	.sp { flex: 1; }

	/* Top bar */
	.bar { position: sticky; top: 0; z-index: 6; display: flex; align-items: center; gap: 0.6rem; padding: 0.8rem 1.75rem; background: white; box-shadow: 0 1px 0 var(--line); }
	.brand { display: flex; align-items: center; gap: 0.6rem; text-decoration: none; font-weight: 700; white-space: nowrap; }
	.logo { position: relative; overflow: hidden; width: 1.65rem; height: 1.65rem; border-radius: 6px; background: var(--red); color: white; display: grid; place-items: center; font-weight: 700; font-size: 1rem; flex: none; }
	.logo.icon { background: none; }
	/* Loads hidden behind the "h", then takes its place. */
	.logo img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; opacity: 0; }
	.logo.icon img { opacity: 1; }
	.av { width: 1.6rem; height: 1.6rem; border-radius: 50%; background: #ffe3e7; color: var(--red); display: grid; place-items: center; font-weight: 700; font-size: 0.75rem; flex: none; }
	.acct { display: inline-flex; align-items: center; gap: 0.5rem; height: 2.25rem; padding: 0 0.75rem 0 0.25rem; border-radius: 999px; text-decoration: none; font-weight: 700; font-size: 0.87rem; white-space: nowrap; }
	.acct:not(:has(.av)) { padding: 0 0.9rem; }
	.acct:hover { background: var(--soft); }
	.acct.out { box-shadow: 0 0 0 1px var(--line); }
	.cta { display: inline-flex; align-items: center; height: 2.25rem; padding: 0 1rem; border: 0; background: var(--red); color: white; font-weight: 700; font-size: 0.87rem; white-space: nowrap; }
	.cta.big { height: 2.75rem; padding: 0 1.3rem; font-size: 0.95rem; border-radius: 12px; }

	/* Who's it for? */
	.mwrap { position: relative; }
	.pill { display: inline-flex; align-items: center; gap: 0.35rem; height: 2.25rem; padding: 0 0.85rem 0 0.95rem; border: 0; background: var(--soft); color: var(--ink); font-size: 0.87rem; white-space: nowrap; }
	.pill .g { margin-right: 0.15rem; }
	.pill:hover, .pill[aria-expanded='true'] { background: #ececf0; }
	.pill :global(svg), .field :global(svg) { color: var(--sub); transition: transform 0.15s; }
	[aria-expanded='true'] :global(svg) { transform: rotate(180deg); }
	.field { display: flex; align-items: center; gap: 0.6rem; width: 100%; text-align: left; border: 0; border-radius: 8px; background: white; color: var(--ink); padding: 0.75rem 0.85rem; box-shadow: 0 0 0 1px var(--line), 0 1px 2px rgb(0 0 0 / 0.04); }
	.field span { flex: 1; }
	.field[aria-expanded='true'] { box-shadow: 0 0 0 3px var(--ring), 0 0 0 1px var(--red); }
	.menu { position: absolute; top: calc(100% + 6px); right: 0; z-index: 8; width: 19rem; max-width: calc(100vw - 2rem); padding: 0.35rem; background: white; border-radius: 12px; box-shadow: 0 0 0 1px var(--line), 0 12px 32px -8px rgb(0 0 0 / 0.22); }
	.mwrap.m-shop .menu { left: 0; right: auto; }
	.mwrap.m-co .menu { left: 0; right: 0; width: auto; }
	.menu button { display: flex; align-items: center; gap: 0.6rem; width: 100%; text-align: left; border: 0; border-radius: 8px; background: none; color: var(--ink); padding: 0.6rem 0.7rem; font-size: 0.92rem; }
	.menu button span { flex: 1; }
	.menu button:hover { background: var(--soft); }
	.menu button[aria-selected='true'] { font-weight: 700; }
	.menu :global(svg) { color: var(--red); flex: none; }
	.forrow { position: relative; display: flex; align-items: center; gap: 0.6rem; color: var(--sub); }
	/* On phones the menu hangs from the row's left edge, so it stays on screen. */
	.forrow .mwrap { position: static; }

	/* Shop */
	.shop { max-width: 72rem; margin: 0 auto; padding: 1.75rem 1.75rem 4rem; display: grid; gap: 1.5rem; }
	.intro { display: grid; gap: 0.4rem; max-width: 42rem; }
	.intro h1 { font-size: 1.85rem; margin-bottom: 0.3rem; }
	.intro h1 a { color: var(--red); text-decoration: none; }
	.intro p { margin: 0; color: var(--sub); }
	.intro .lead { color: var(--ink); font-size: 1.05rem; }
	.fee { text-decoration: underline dotted; cursor: help; }
	/* Two strips edge to edge, scrolling opposite ways; they pause under the pointer. */
	.strips { display: grid; gap: 0.5rem; margin-inline: calc(50% - 50vw); overflow: hidden; }
	.strip { overflow: hidden; }
	.track { display: flex; gap: 0.5rem; width: max-content; animation: scroll calc(var(--n) * 5s) linear infinite; }
	.strip.reverse .track { animation-direction: reverse; }
	.strips:hover .track { animation-play-state: paused; }
	@keyframes scroll { to { transform: translateX(calc(-50% - 0.25rem)); } }
	@media (prefers-reduced-motion: reduce) { .strip { overflow-x: auto; } .track { animation: none; } }
	.slide { display: block; flex: none; height: 11rem; aspect-ratio: 4 / 5; background: var(--tile); border-radius: 10px; overflow: hidden; }
	.slide img { display: block; width: 100%; height: 100%; object-fit: contain; padding: 8%; box-sizing: border-box; mix-blend-mode: multiply; }
	.slide.sticker img { mix-blend-mode: normal; }
	.slide:is(.real, .page) { aspect-ratio: auto; }
	.slide:is(.real, .page) img { width: auto; padding: 0; mix-blend-mode: normal; }
	.seg { display: inline-flex; gap: 3px; padding: 3px; background: var(--soft); border-radius: 10px; justify-self: start; flex-wrap: wrap; }
	.seg button { border: 0; border-radius: 8px; background: none; color: var(--sub); padding: 0.45rem 0.8rem; font-size: 0.9rem; }
	.seg button[aria-checked='true'] { background: white; color: var(--ink); font-weight: 700; box-shadow: 0 1px 2px rgb(0 0 0 / 0.08), 0 0 0 1px var(--line); }
	.legacy { max-width: 42rem; }
	.extras { padding-top: 1.25rem; border-top: 1px solid var(--line); }
	.extras h2 { font-size: 1.3rem; }
	.extras p { margin: 0.2rem 0 0; }
	.group { display: grid; gap: 0.6rem; }
	.group h3 { font-size: 1.1rem; }
	.blurb { margin: 0; color: var(--sub); }
	.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr)); gap: 1.4rem 0.9rem; margin-top: 0.4rem; }
	.p { display: flex; flex-direction: column; gap: 0.15rem; min-width: 0; }
	.p .im { position: relative; display: grid; place-items: center; aspect-ratio: 1; width: 100%; padding: 0; margin-bottom: 0.4rem; border: 0; border-radius: 12px; background: var(--tile); overflow: hidden; }
	.p .im img { width: 80%; height: 80%; object-fit: contain; mix-blend-mode: multiply; transition: transform 0.25s ease-out; }
	.p .im.sticker img { mix-blend-mode: normal; }
	.p .im:hover img { transform: scale(1.04); }
	.p.picked .im { box-shadow: inset 0 0 0 2px var(--red); }
	.p.locked .im img { filter: grayscale(0.6); opacity: 0.55; }
	.tag { position: absolute; left: 0.5rem; top: 0.5rem; display: inline-flex; align-items: center; gap: 0.25rem; padding: 0.2rem 0.55rem 0.2rem 0.45rem; border-radius: 999px; background: white; color: var(--sub); font-size: 0.75rem; box-shadow: 0 0 0 1px var(--line); }
	.p .n, .it .n { border: 0; padding: 0; background: none; color: var(--ink); text-align: left; font-weight: 700; font-size: 0.95rem; line-height: 1.25; border-radius: 4px; }
	.p .n:hover, .it .n:hover { text-decoration: underline; text-underline-offset: 2px; }
	.s { font-size: 0.83rem; }
	.s b, .ink { color: var(--ink); }
	.warn { color: var(--red) !important; }
	.act { margin-top: auto; padding-top: 0.6rem; }
	.add { display: inline-flex; align-items: center; justify-content: center; width: 100%; height: 2.5rem; border: 0; background: var(--ink); color: white; font-weight: 700; font-size: 0.9rem; transition: transform 0.1s; }
	.add:active { transform: scale(0.97); }
	.add:disabled { opacity: 0.4; }
	.add.ghost { background: white; color: var(--ink); box-shadow: 0 0 0 1px var(--line); }
	.qty { display: flex; align-items: stretch; height: 2.5rem; border-radius: 999px; background: white; box-shadow: 0 0 0 1px var(--line); }
	.qty button { flex: none; display: grid; place-items: center; width: 2.5rem; border: 0; padding: 0; background: none; color: var(--sub); }
	.qty button:hover:not(:disabled) { color: var(--ink); background: var(--soft); }
	.qty button:disabled { opacity: 0.3; cursor: default; }
	.qty span { flex: 1; display: grid; place-items: center; min-width: 2rem; font-weight: 700; font-variant-numeric: tabular-nums; }
	/* The typed amount sits exactly where the number did: same box, centered both ways, no field chrome. */
	.qty .qn { flex: 1; min-width: 2rem; width: 0; height: 100%; margin: 0; padding: 0; border: 0; border-radius: 6px; background: none; box-shadow: none;
		font: inherit; font-weight: 700; font-variant-numeric: tabular-nums; line-height: normal; color: inherit; text-align: center; }
	.qty .qn:focus { outline: none; background: var(--soft); }
	.weight { font-size: 0.9rem; }
	.weight p { margin: 0.25rem 0 0; }
	.wbar { height: 6px; border-radius: 3px; background: var(--soft); overflow: hidden; }
	.wbar span { display: block; height: 100%; background: currentColor; opacity: 0.5; }
	.weight.over { color: var(--red); }
	.weight.over .wbar span { opacity: 1; }

	/* Phone checkout bar */
	.dock { position: fixed; left: 0.75rem; right: 0.75rem; bottom: 0.75rem; z-index: 5; display: flex; align-items: center; gap: 0.75rem; padding: 0.5rem 0.5rem 0.5rem 0.75rem; background: white; border-radius: 16px; box-shadow: 0 0 0 1px var(--line), 0 12px 30px -10px rgb(0 0 0 / 0.3); }
	.stack { display: flex; flex: none; }
	.stack .th { width: 2.25rem; height: 2.25rem; margin-right: -0.75rem; box-shadow: 0 0 0 2px white; }
	.dt { flex: 1; min-width: 0; padding-left: 0.75rem; display: grid; line-height: 1.25; }
	.dt small { color: var(--sub); }
	.th { display: grid; place-items: center; width: 3.25rem; height: 3.25rem; border-radius: 10px; background: var(--tile); overflow: hidden; flex: none; }
	.th img { width: 82%; height: 82%; object-fit: contain; mix-blend-mode: multiply; }

	/* Detail card */
	.ov { position: fixed; inset: 0; z-index: 20; display: grid; place-items: center; padding: 1rem; background: rgb(20 20 26 / 0.42); animation: fade 0.15s; }
	@keyframes fade { from { opacity: 0; } }
	@keyframes up { from { opacity: 0; transform: translateY(8px); } }
	.dcard { position: relative; display: grid; grid-template-columns: 17rem 1fr; width: min(44rem, 100%); max-height: calc(100vh - 2rem); overflow: auto; background: white; border-radius: 16px; box-shadow: 0 24px 60px -12px rgb(0 0 0 / 0.4); animation: up 0.2s ease-out; }
	.dimg { position: relative; min-height: 17rem; background: var(--tile); overflow: hidden; }
	/* Out of flow, so a tall picture fits the box instead of stretching it. */
	.dimg img { position: absolute; inset: 9%; width: 82%; height: 82%; object-fit: contain; mix-blend-mode: multiply; }
	.dimg.sticker img { mix-blend-mode: normal; }
	/* Clips are photos and loops of the real thing: fill the box, with people's faces in frame. */
	.dimg.clip :is(img, video) { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: 50% 25%; mix-blend-mode: normal; }
	.dbody { display: grid; gap: 0.9rem; align-content: start; padding: 1.5rem; }
	.dn { font-size: 1.25rem; padding-right: 2rem; }
	.ds { font-size: 0.85rem; }
	.dp { margin: 0.6rem 0 0.1rem; font-size: 1.5rem; font-weight: 700; font-variant-numeric: tabular-nums; }
	.dp span { font-size: 0.9rem; font-weight: 400; color: var(--sub); }
	.dd { margin: 0; color: #3a3a44; font-size: 0.93rem; }
	.dl { font-size: 0.85rem; font-weight: 700; margin-bottom: 0.4rem; }
	.szs { display: flex; flex-wrap: wrap; gap: 0.5rem; }
	.szs button { position: relative; min-width: 3rem; height: 2.6rem; padding: 0 0.8rem; border: 0; border-radius: 10px; background: white; color: var(--ink); font-weight: 700; box-shadow: 0 0 0 1px var(--line); }
	.szs button[aria-checked='true'] { background: var(--ink); color: white; box-shadow: none; }
	.szs button.off { text-decoration: line-through; color: var(--sub); }
	.szs i { position: absolute; top: -0.45rem; right: -0.45rem; display: grid; place-items: center; min-width: 1.15rem; height: 1.15rem; padding: 0 0.25rem; border-radius: 999px; background: var(--red); color: white; font-style: normal; font-size: 0.7rem; }
	.drow { display: flex; gap: 0.6rem; }
	.drow .qty { flex: 1; height: 2.75rem; }
	.drow .qty button { width: 2.75rem; }
	.drow .add { flex: 1; height: 2.75rem; }
	.drow p { margin: 0; }
	.more { color: var(--red); font-weight: 700; font-size: 0.9rem; text-decoration: none; }
	.dx { position: absolute; top: 0.75rem; right: 0.75rem; z-index: 1; display: grid; place-items: center; width: 2rem; height: 2rem; padding: 0; border: 0; background: white; color: var(--ink); box-shadow: 0 0 0 1px var(--line); }

	/* Checkout */
	.cols { display: grid; grid-template-columns: 1fr 1fr; min-height: 100vh; }
	.left { background: var(--soft); padding: 2.5rem max(1.75rem, calc(50vw - 34rem)) 2.5rem 3rem; display: grid; gap: 1.4rem; align-content: start; justify-items: stretch; }
	.left > * { max-width: 28rem; width: 100%; justify-self: end; }
	.right { padding: 2.5rem 3rem; box-shadow: -1px 0 0 var(--line); }
	.right form { max-width: 28rem; display: grid; gap: 1.6rem; }
	.back { justify-self: start !important; display: inline-flex; align-items: center; gap: 0.55rem; border: 0; padding: 0.2rem 0.4rem 0.2rem 0; background: none; color: var(--ink); font-size: 1rem; border-radius: 8px; }
	.back :global(svg) { color: var(--sub); }
	.due { font-size: 0.95rem; }
	.due.you { margin-top: 0.25rem; }
	.due.you b { color: var(--ink); }
	.total { font-size: 2.2rem; font-weight: 700; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
	.items { display: grid; gap: 1rem; }
	.it { display: grid; grid-template-columns: auto 1fr auto; gap: 0.9rem; align-items: center; }
	.it .th { background: #ebece7; }
	.nm2 { min-width: 0; display: grid; gap: 0.1rem; }
	.it .s { font-size: 0.83rem; }
	.rt { display: flex; flex-direction: column; align-items: flex-end; gap: 0.35rem; }
	.lv { font-weight: 700; font-size: 0.9rem; font-variant-numeric: tabular-nums; }
	.rt .qty { height: 2rem; border-radius: 8px; }
	.rt .qty button { width: 2rem; border-radius: 8px; }
	.chip { height: 2rem; padding: 0 0.75rem; border: 0; border-radius: 8px; background: white; color: var(--ink); font-size: 0.83rem; font-weight: 700; box-shadow: 0 0 0 1px var(--line); }
	.rows { display: grid; gap: 0.7rem; padding-top: 1.1rem; border-top: 1px solid var(--line); font-size: 0.93rem; }
	.rows > div { display: flex; justify-content: space-between; gap: 1rem; font-variant-numeric: tabular-nums; }
	.rows small { display: block; font-size: 0.78rem; }
	.rows .hc { color: #127a5c; font-weight: 700; }
	.rows .tt { padding-top: 0.9rem; border-top: 1px solid var(--line); font-weight: 700; font-size: 1rem; }
	.nudge { display: grid; gap: 0.6rem; padding: 0.9rem 1rem; background: #fff8e6; border-radius: 10px; font-size: 0.9rem; }
	.nudge p { margin: 0; }
	.haul { border-radius: 12px; overflow: hidden; }
	.lnk.sub { color: var(--sub); font-weight: 400; font-size: 0.85rem; text-decoration: underline; }
	.blk { display: grid; gap: 0.75rem; }
	.blk h4 { font-size: 0.95rem; }
	.hint { margin: 0; font-size: 0.87rem; }
	.reason { white-space: pre-line; font-weight: 400; color: var(--sub); }
	.two { display: grid; grid-template-columns: 1fr 1fr; gap: 0.75rem; }
	.blk :global(.hint) { font-weight: 400; }
	.me { display: flex; align-items: center; gap: 0.7rem; padding: 0.75rem 0.85rem; border-radius: 8px; box-shadow: 0 0 0 1px var(--line); }
	.me span:last-child { display: grid; }
	.me small { color: var(--sub); }
	.ship-to { display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; padding: 0.85rem 1rem; border-radius: 8px; box-shadow: 0 0 0 1px var(--line); }
	.ship-to address { display: grid; font-style: normal; }
	.btn { display: inline-flex; align-items: center; justify-content: center; justify-self: start; height: 2.5rem; padding: 0 1.1rem; border: 0; background: var(--ink); color: white; font-weight: 700; font-size: 0.9rem; }
	.btn.ghost { background: white; color: var(--ink); box-shadow: 0 0 0 1px var(--line); }
	.btn.big { justify-self: stretch; height: 3.25rem; border-radius: 12px; background: var(--red); font-size: 1.05rem; }
	.btn.big:disabled { opacity: 0.55; }
	.check { display: flex; gap: 0.65rem; align-items: flex-start; font-weight: 700; font-size: 0.92rem; cursor: pointer; }
	.check.box { padding: 0.85rem 1rem; border-radius: 10px; background: white; box-shadow: 0 0 0 1px var(--line); }
	.check.box:has(input:checked) { box-shadow: 0 0 0 2px var(--red); }
	.pays { display: grid; gap: 0.7rem; padding: 1.25rem; border-radius: 14px; background: #fff5f6; box-shadow: 0 0 0 1px #ffd5dc; }
	.pays h3 { font-size: 1.15rem; }
	.pays em { font-style: normal; color: var(--red); }
	.pays p { margin: 0; color: #4a4a55; font-size: 0.9rem; }
	.submit { display: grid; gap: 0.7rem; outline: none; }
	.submit p { margin: 0; }
	.fine { text-align: center; color: var(--sub); font-size: 0.83rem; }
	.cardf { padding: 0.75rem; border-radius: 10px; box-shadow: 0 0 0 1px var(--line); }

	@media (max-width: 47.5rem) {
		.bar { padding: 0.7rem 1rem; }
		.shop { padding: 1.25rem 1rem 6.5rem; gap: 1.25rem; }
		.intro h1 { font-size: 1.45rem; }
		.slide { height: 8rem; }
		.grid { grid-template-columns: 1fr 1fr; gap: 1.1rem 0.6rem; }
		.dcard { grid-template-columns: 1fr; position: fixed; left: 0; right: 0; bottom: 0; width: 100%; max-height: 90vh; border-radius: 18px 18px 0 0; }
		.ov { padding: 0; place-items: end stretch; }
		.dimg { min-height: 0; height: 13rem; }
		.cols { grid-template-columns: 1fr; }
		.left, .right { padding: 1.25rem 1rem; box-shadow: none; }
		.left > *, .right form { max-width: none; justify-self: stretch; }
		.right { padding-bottom: 2.5rem; }
		.two { grid-template-columns: 1fr; }
	}
</style>
