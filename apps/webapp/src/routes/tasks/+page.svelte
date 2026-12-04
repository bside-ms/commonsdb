<!--
	Member task list, laid out like the prototype (2026-10): one list of
	cards (urgent first, then by date; a series once, with "und N weitere
	Termine"), the toggles up front, areas and categories behind "Mehr
	Filter" (several at once).

	Filters are links (?now=1&together=1&urgent=1, ?super=…&category=…,
	repeatable) and a GET search form, so everything works without JS and
	can be bookmarked. "Mehr Filter" is a <details>: open while an area or
	category is picked.
-->
<script lang="ts">
	import { SquareCheck } from '@lucide/svelte';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { m } from '#lib/paraglide/messages.js';
	import { Button, Chip, EmptyState, Input } from '#lib/ui';
	import { memberTasks, taskCategories } from './tasks.remote';
	import TaskCard from '#lib/components/TaskCard.svelte';

	const params = $derived(page.url.searchParams);
	const q = $derived(params.get('q') ?? '');
	const supers = $derived(params.getAll('super'));
	const cats = $derived(params.getAll('category'));
	const urgent = $derived(params.has('urgent'));
	const now = $derived(params.has('now'));
	const together = $derived(params.has('together'));

	const [groups, tasks] = $derived(
		await Promise.all([
			taskCategories(),
			memberTasks({ q, superCategoryIds: supers, categoryIds: cats, urgent, now, together })
		])
	);

	const pickedCount = $derived(supers.length + cats.length);
	const anyToggle = $derived(urgent || now || together);
	const filtered = $derived(Boolean(q || pickedCount || anyToggle));

	/** The on/off filters: label, URL key, current state, explanation. */
	const toggles = $derived([
		[m.tasks_filter_now(), 'now', now, m.tasks_explain_now()],
		[m.tasks_filter_together(), 'together', together, m.tasks_explain_together()],
		[m.tasks_filter_urgent(), 'urgent', urgent, m.tasks_explain_urgent()]
	] as const);

	/** This page with some params changed; `undefined` removes, an array repeats. */
	function withParams(changes: Record<string, string | string[] | undefined>) {
		// a throwaway copy to build a link, not state
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const next = new URLSearchParams(page.url.search);
		for (const [key, value] of Object.entries(changes)) {
			next.delete(key);
			for (const v of [value ?? []].flat()) next.append(key, v);
		}
		const s = next.toString();
		return s ? `?${s}` : resolve('/tasks');
	}
	const toggle = (list: string[], id: string) =>
		list.includes(id) ? list.filter((x) => x !== id) : [...list, id];

	const subCategories = $derived(
		groups.filter((g) => supers.includes(g.id)).flatMap((g) => g.categories)
	);
	/** Unpicking an area also drops its categories. */
	function superHref(id: string) {
		const on = supers.includes(id);
		const own = groups.find((g) => g.id === id)?.categories.map((c) => c.id) ?? [];
		return withParams({
			super: toggle(supers, id),
			category: on ? cats.filter((c) => !own.includes(c)) : cats
		});
	}

	// "Heute machbar" or "Gemeinsam" alone found nothing: say why, offer all
	const onlyTimeFilter = $derived(!q && !pickedCount && !urgent);
	const emptyText = $derived(
		onlyTimeFilter && now
			? m.tasks_empty_now()
			: onlyTimeFilter && together
				? m.tasks_empty_together()
				: m.tasks_empty_hint()
	);
</script>

<svelte:head><title>{m.tasks_title()} · {m.app_name()}</title></svelte:head>

<h1>{m.tasks_title()}</h1>
<p class="mt-3 max-w-[58ch] text-small text-muted">{m.tasks_intro()}</p>

<form method="get" data-sveltekit-reset="false" class="mt-4 flex gap-2" role="search">
	{#each supers as id (id)}<input type="hidden" name="super" value={id} />{/each}
	{#each cats as id (id)}<input type="hidden" name="category" value={id} />{/each}
	{#each toggles as [, key, on] (key)}
		{#if on}<input type="hidden" name={key} value="1" />{/if}
	{/each}
	<Input
		type="search"
		name="q"
		value={q}
		placeholder={m.tasks_search_placeholder()}
		aria-label={m.tasks_search()}
		class="flex-1"
	/>
	<Button type="submit" variant="ghost">{m.tasks_search()}</Button>
</form>

<nav class="mt-3 flex flex-wrap items-center gap-2" aria-label={m.tasks_filter_more()}>
	<Chip
		href={withParams({
			now: undefined,
			together: undefined,
			urgent: undefined,
			super: undefined,
			category: undefined
		})}
		pressed={!anyToggle && !pickedCount}
	>
		{m.tasks_filter_all()}
	</Chip>
	{#each toggles as [label, key, on] (key)}
		<Chip href={withParams({ [key]: on ? undefined : '1' })} pressed={on}>{label}</Chip>
	{/each}
</nav>

<details class="group mt-2" open={pickedCount > 0}>
	<summary
		class="inline-flex cursor-pointer list-none items-center gap-1 border border-ink bg-paper px-2.75 py-1.5 text-tiny font-medium hover:bg-hover"
	>
		<span class="group-open:hidden">
			{m.tasks_more_filters()}{pickedCount ? ` (${pickedCount})` : ''} ▾
		</span>
		<span class="hidden group-open:inline">{m.tasks_less_filters()} ▴</span>
	</summary>
	<nav class="mt-2.5 grid gap-2" aria-label={m.tasks_filter_categories()}>
		<div class="flex flex-wrap gap-2">
			{#each groups as g (g.id)}
				{@const on = supers.includes(g.id)}
				<Chip href={superHref(g.id)} pressed={on}>{on ? '✓ ' : ''}{g.name}</Chip>
			{/each}
		</div>
		{#if subCategories.length}
			<div class="flex flex-wrap gap-1.5">
				{#each subCategories as c (c.id)}
					{@const on = cats.includes(c.id)}
					<Chip size="sub" href={withParams({ category: toggle(cats, c.id) })} pressed={on}>
						{on ? '✓ ' : ''}{c.name}
					</Chip>
				{/each}
			</div>
		{/if}
		{#if cats.length > 1}
			<p class="text-tiny text-muted">{m.tasks_picked_categories({ count: cats.length })}</p>
		{:else if !cats.length && supers.length > 1}
			<p class="text-tiny text-muted">{m.tasks_picked_areas({ count: supers.length })}</p>
		{/if}
	</nav>
</details>

{#if anyToggle}
	<div class="mt-3 border-l-4 border-accent bg-accent/10 px-3 py-2 text-small">
		{#each toggles.filter(([, , on]) => on) as [label, key, , text] (key)}
			<p><span class="font-semibold">{label}:</span> {text}</p>
		{/each}
	</div>
{/if}

<p class="sr-only" role="status">{m.tasks_found({ count: tasks.length })}</p>
{#if tasks.length === 0}
	<EmptyState class="mt-5" icon={SquareCheck} title={m.tasks_empty_title()} description={emptyText}>
		{#snippet action()}
			{#if filtered}
				<Button size="sm" variant="ghost" href={resolve('/tasks')}>{m.tasks_show_all()}</Button>
			{/if}
		{/snippet}
	</EmptyState>
{:else}
	<ul class="mt-5 grid gap-3 lg:grid-cols-2">
		{#each tasks as task (task.id)}
			<li><TaskCard {task} /></li>
		{/each}
	</ul>
{/if}

<div class="mt-6 border border-hair bg-sunken p-4">
	<p class="font-semibold">{m.tasks_suggest_title()}</p>
	<p class="mt-1.5 mb-3 text-small text-muted">{m.tasks_suggest_text()}</p>
	<Button size="sm" href={resolve('/suggestions')}>{m.tasks_suggest_button()}</Button>
</div>
