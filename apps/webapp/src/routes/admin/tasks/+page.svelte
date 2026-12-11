<!--
	Admin task list, laid out like the prototype: tabs by state, a banner
	when shifts wait for confirmation, search, "only once", and category
	chips (several areas and categories at once).

	Everything lives in the URL (?tab, ?q, ?once, ?super=…&super=…,
	?category=…), so it works without JS, survives reloads and can be
	shared. One query loads the filtered tasks; tabs and counts are split
	from it here (core gives each task its `state`).

	"Warten auf Bestätigung" is a tab that leads to the confirmation page:
	confirming lives there, with its own forms.

	"Entwürfe" (docs/task-drafts.md) comes first: every admin's drafts,
	whatever "meine Bereiche" says (core leaves them in). Its rows have
	their own columns (DraftRow).
-->
<script lang="ts">
	import { Plus, SquareCheck } from '@lucide/svelte';
	import type { AdminTaskListItem, AdminTaskState } from '@commonsdb/core';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { m } from '#lib/paraglide/messages.js';
	import { Button, Card, Chip, EmptyState, Input } from '#lib/ui';
	import { adminTasks, manageableCategories } from './tasks.remote';
	import { confirmationCount } from '../confirmations/confirmations.remote';
	import { hasOwnScope } from '../messages/messages.remote';
	import TaskRow from './TaskRow.svelte';
	import DraftRow from './DraftRow.svelte';
	import TakenShiftRow from './TakenShiftRow.svelte';

	type Tab = Exclude<AdminTaskState, 'waiting'> | 'deleted';
	const TABS: Tab[] = ['draft', 'open', 'taken', 'done', 'expired', 'deleted'];

	const params = $derived(page.url.searchParams);
	const tab = $derived<Tab>(TABS.find((t) => t === params.get('tab')) ?? 'open');
	const q = $derived(params.get('q') ?? '');
	const onlyOnce = $derived(params.has('once'));
	const supers = $derived(params.getAll('super'));
	const cats = $derived(params.getAll('category'));
	const deleted = $derived(tab === 'deleted');
	// own areas first (like the inbox); ?scope=all shows everything
	const scope = $derived(params.get('scope') === 'all' ? 'all' : 'mine');

	const [ownScope, groups, waiting] = $derived(
		await Promise.all([hasOwnScope(), manageableCategories(), confirmationCount()])
	);
	const mine = $derived(ownScope && scope === 'mine');
	const tasks = $derived(
		await adminTasks({ q, superCategoryIds: supers, categoryIds: cats, onlyOnce, mine, deleted })
	);

	const hasCategories = $derived(groups.length > 0);
	const filtered = $derived(Boolean(q || onlyOnce || supers.length || cats.length));

	const inTab = (t: Tab) => (x: AdminTaskListItem) => (t === 'deleted' ? true : x.state === t);
	const rows = $derived(tasks.filter(inTab(tab)));
	/** Taken: one row per held shift, like the prototype. */
	const takenShifts = $derived(
		rows.flatMap((task) =>
			task.shifts.filter((s) => s.status === 'taken').map((shift) => ({ task, shift }))
		)
	);

	/** Tasks per tab; "taken" counts held shifts. Deleted ones aren't loaded unless shown. */
	function count(t: Tab): number | undefined {
		if (t === 'deleted') return deleted ? tasks.length : undefined;
		if (deleted) return undefined;
		const list = tasks.filter(inTab(t));
		return t === 'taken'
			? list.reduce((n, x) => n + x.shifts.filter((s) => s.status === 'taken').length, 0)
			: list.length;
	}

	const tabLabel: Record<Tab, () => string> = {
		draft: m.admin_tasks_tab_draft,
		open: m.admin_tasks_tab_open,
		taken: m.admin_tasks_tab_taken,
		done: m.admin_tasks_tab_done,
		expired: m.admin_tasks_tab_expired,
		deleted: m.admin_tasks_tab_deleted
	};
	const tabHint: Partial<Record<Tab, () => string>> = {
		draft: m.admin_tasks_hint_draft,
		expired: m.admin_tasks_hint_expired,
		deleted: m.admin_tasks_hint_deleted
	};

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
		return s ? `?${s}` : resolve('/admin/tasks');
	}
	const toggle = (list: string[], id: string) =>
		list.includes(id) ? list.filter((x) => x !== id) : [...list, id];

	/** Categories of the picked areas, as the second chip row. */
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
</script>

<svelte:head><title>{m.admin_tasks_title()} · {m.app_name()}</title></svelte:head>

<div class="flex flex-wrap items-end justify-between gap-4">
	<div>
		<h1>{m.admin_tasks_title()}</h1>
		<p class="mt-2 text-small text-muted">{m.admin_tasks_intro()}</p>
	</div>
	{#if hasCategories}
		<Button href={resolve('/admin/tasks/new')}>
			<Plus class="size-4.5" strokeWidth={2} aria-hidden="true" />
			{m.admin_tasks_new()}
		</Button>
	{/if}
</div>

{#if !hasCategories}
	<EmptyState
		class="mt-6"
		icon={SquareCheck}
		title={m.admin_no_capabilities_title()}
		description={m.admin_no_capabilities_hint()}
	/>
{:else}
	{#if waiting > 0}
		<div
			class="mt-6 flex flex-wrap items-center justify-between gap-3 border border-accent bg-accent/10 px-4 py-3"
		>
			<p>
				<span class="font-semibold"
					>{waiting === 1
						? m.admin_tasks_waiting_banner_one()
						: m.admin_tasks_waiting_banner({ count: waiting })}</span
				>
				<span class="text-small text-muted">{m.admin_tasks_waiting_banner_hint()}</span>
			</p>
			<Button size="sm" href={resolve('/admin/confirmations')}>
				{m.admin_tasks_waiting_banner_action()}
			</Button>
		</div>
	{/if}

	<!-- GET form: submitting just changes the URL; the other filters ride along hidden -->
	<form
		method="get"
		data-sveltekit-reset="false"
		class="mt-6 flex flex-wrap items-center gap-x-4 gap-y-3"
		role="search"
	>
		{#if tab !== 'open'}<input type="hidden" name="tab" value={tab} />{/if}
		{#if scope === 'all'}<input type="hidden" name="scope" value="all" />{/if}
		{#each supers as id (id)}<input type="hidden" name="super" value={id} />{/each}
		{#each cats as id (id)}<input type="hidden" name="category" value={id} />{/each}
		<Input
			type="search"
			name="q"
			value={q}
			placeholder={m.admin_tasks_search_placeholder()}
			aria-label={m.admin_tasks_search()}
			class="w-full max-w-80"
		/>
		<label class="flex items-center gap-2 text-small font-semibold">
			<input
				type="checkbox"
				name="once"
				value="1"
				checked={onlyOnce}
				class="size-4.5 accent-ink"
				onchange={(e) => e.currentTarget.form?.requestSubmit()}
			/>
			{m.admin_tasks_only_once()}
		</label>
		<Button type="submit" size="sm" variant="ghost">{m.admin_tasks_filter()}</Button>
		{#if filtered}
			<Button
				size="sm"
				variant="ghost"
				href={withParams({ q: undefined, once: undefined, super: undefined, category: undefined })}
			>
				{m.admin_tasks_filter_reset()}
			</Button>
		{/if}
	</form>

	{#if ownScope}
		<p class="mt-4 flex flex-wrap gap-2">
			<Chip href={withParams({ scope: undefined })} pressed={scope === 'mine'}>
				{m.admin_messages_scope_mine()}
			</Chip>
			<Chip href={withParams({ scope: 'all' })} pressed={scope === 'all'}>
				{m.admin_messages_scope_all()}
			</Chip>
		</p>
	{/if}

	<nav class="mt-4 grid gap-2" aria-label={m.admin_tasks_filter_categories()}>
		<div class="flex flex-wrap gap-1.75">
			<Chip
				size="sub"
				href={withParams({ super: undefined, category: undefined })}
				pressed={!supers.length && !cats.length}
			>
				{m.admin_tasks_all_categories()}
			</Chip>
			{#each groups as g (g.id)}
				{@const on = supers.includes(g.id)}
				<Chip size="sub" href={superHref(g.id)} pressed={on}>{on ? '✓ ' : ''}{g.name}</Chip>
			{/each}
		</div>
		{#if subCategories.length}
			<div class="flex flex-wrap gap-1.75">
				{#each subCategories as c (c.id)}
					{@const on = cats.includes(c.id)}
					<Chip size="sub" href={withParams({ category: toggle(cats, c.id) })} pressed={on}>
						{on ? '✓ ' : ''}{c.name}
					</Chip>
				{/each}
			</div>
		{/if}
	</nav>

	<nav class="mt-6 flex flex-wrap border-b border-ink" aria-label={m.admin_tasks_views()}>
		{#snippet tabLink(href: string, label: string, n: number | undefined, current: boolean)}
			<!-- eslint-disable svelte/no-navigation-without-resolve -- callers pass resolved links -->
			<a
				{href}
				aria-current={current ? 'page' : undefined}
				class={[
					'-mb-px flex items-center gap-2 border border-b-0 px-3.5 py-2.5 text-small font-semibold no-underline',
					current ? 'border-ink bg-paper' : 'border-transparent text-muted hover:text-ink'
				]}
			>
				{label}
				{#if n !== undefined}
					<span class="bg-sunken px-1.5 text-tiny tabular-nums">{n}</span>
				{/if}
			</a>
			<!-- eslint-enable svelte/no-navigation-without-resolve -->
		{/snippet}
		{@render tabLink(
			withParams({ tab: 'draft' }),
			tabLabel.draft(),
			count('draft'),
			tab === 'draft'
		)}
		{@render tabLink(
			withParams({ tab: undefined }),
			tabLabel.open(),
			count('open'),
			tab === 'open'
		)}
		{@render tabLink(
			withParams({ tab: 'taken' }),
			tabLabel.taken(),
			count('taken'),
			tab === 'taken'
		)}
		{@render tabLink(resolve('/admin/confirmations'), m.admin_tasks_tab_waiting(), waiting, false)}
		{#each ['done', 'expired', 'deleted'] as const as t (t)}
			{@render tabLink(withParams({ tab: t }), tabLabel[t](), count(t), tab === t)}
		{/each}
	</nav>

	{#if (tab === 'taken' ? takenShifts.length : rows.length) === 0}
		<EmptyState
			class="mt-6"
			title={tab === 'draft' ? m.admin_tasks_drafts_empty_title() : m.admin_tasks_empty_title()}
			description={tab === 'draft' ? m.admin_tasks_drafts_empty_hint() : m.admin_tasks_empty_hint()}
		>
			{#snippet action()}
				{#if filtered}
					<Button
						size="sm"
						variant="ghost"
						href={withParams({
							q: undefined,
							once: undefined,
							super: undefined,
							category: undefined
						})}
					>
						{m.admin_tasks_filter_reset()}
					</Button>
				{/if}
			{/snippet}
		</EmptyState>
	{:else}
		<Card padded={false} class="overflow-x-auto border-t-0">
			<table class="w-full text-left text-small">
				<thead class="border-b border-ink">
					<tr>
						{#if tab === 'draft'}
							<th scope="col" class="px-4 py-2.5">{m.admin_tasks_col_draft()}</th>
							<th scope="col" class="px-4 py-2.5">{m.admin_tasks_col_updated()}</th>
							<th scope="col" class="px-4 py-2.5">{m.admin_tasks_col_missing()}</th>
							<th scope="col" class="px-4 py-2.5">{m.admin_tasks_col_planned()}</th>
						{:else}
							<th scope="col" class="px-4 py-2.5">{m.admin_tasks_col_task()}</th>
							{#if tab === 'taken'}
								<th scope="col" class="px-4 py-2.5">{m.admin_tasks_col_shift()}</th>
								<th scope="col" class="px-4 py-2.5">{m.admin_tasks_col_person()}</th>
							{:else}
								<th scope="col" class="px-4 py-2.5">{m.admin_tasks_col_when()}</th>
								<th scope="col" class="px-4 py-2.5">{m.admin_tasks_col_categories()}</th>
								<th scope="col" class="px-4 py-2.5">
									{tab === 'open' ? m.admin_tasks_col_places() : m.admin_tasks_col_shifts()}
								</th>
							{/if}
							<th scope="col" class="px-4 py-2.5">{m.admin_tasks_col_repros()}</th>
						{/if}
						<th scope="col" class="px-4 py-2.5"
							><span class="sr-only">{m.admin_tasks_col_actions()}</span></th
						>
					</tr>
				</thead>
				<tbody class="divide-y divide-hair">
					{#if tab === 'draft'}
						{#each rows as task (task.id)}
							<DraftRow {task} />
						{/each}
					{:else if tab === 'taken'}
						{#each takenShifts as { task, shift } (shift.id)}
							<TakenShiftRow {task} {shift} />
						{/each}
					{:else}
						{#each rows as task (task.id)}
							<TaskRow {task} {tab} />
						{/each}
					{/if}
				</tbody>
			</table>
		</Card>
	{/if}
	{#if tabHint[tab]}
		<p class="mt-3 text-small text-muted">{tabHint[tab]!()}</p>
	{/if}
{/if}
