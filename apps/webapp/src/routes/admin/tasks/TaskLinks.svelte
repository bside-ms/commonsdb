<!--
	"Links" of a task or series (ROADMAP 6d): pages of our wiki, entries
	of connected wikis (Outline) and web pages. The chosen links are hidden
	inputs links[i].key / links[i].title (like the shift rows, they live in
	the form's own state); search and the URL row only add to that list.

	Without JS the stored links are posted unchanged; adding needs JS.
-->
<script lang="ts">
	import { ExternalLink, X } from '@lucide/svelte';
	import type { RemoteFormFields } from '$app/server';
	import type { LinkView } from '@commonsdb/core';
	import { m } from '#lib/paraglide/messages.js';
	import { errorMessage } from '#lib/i18n/errors.ts';
	import { Button, FormField, Input } from '#lib/ui';
	import { linkSearch } from './tasks.remote';
	import type { LinkFormData, TemplateFormData } from './template.ts';

	const MAX = 10;

	type Props = {
		fields: RemoteFormFields<TemplateFormData>;
		initial: LinkFormData[];
		views: LinkView[];
	};

	let { fields: f, initial, views }: Props = $props();

	/** Added or removed: from then on the form state holds the whole list. */
	let touched = $state(false);
	const links: LinkFormData[] = $derived(
		(touched ? (f.links.value() ?? []) : (f.links.value() ?? initial)).filter(
			(l): l is LinkFormData => Boolean(l?.key)
		)
	);
	const keys = $derived(links.map((l) => l.key));

	/** Views of stored links and of the ones added here. */
	let added = $state<Record<string, { title: string; source: string | null }>>({});
	function viewOf(link: LinkFormData) {
		const stored = views.find((v) => v.key === link.key);
		const extra = added[link.key];
		const source =
			extra?.source ??
			(stored?.target.kind === 'provider'
				? stored.target.label
				: stored?.target.kind === 'url'
					? stored.target.host
					: null);
		return {
			title: extra?.title ?? link.title ?? stored?.title ?? link.key,
			available: stored?.available ?? true,
			external: link.key.startsWith('url:'),
			source
		};
	}

	function set(next: LinkFormData[]) {
		touched = true;
		f.links.set(next);
	}

	// ---- search -------------------------------------------------------------

	let term = $state('');
	let debounced = $state('');
	$effect(() => {
		const value = term;
		const timer = setTimeout(() => (debounced = value), 250);
		return () => clearTimeout(timer);
	});
	const groups = $derived(debounced.trim().length >= 2 ? await linkSearch(debounced) : []);
	const visible = $derived(
		groups.map((g) => ({ ...g, hits: g.hits.filter((h) => !keys.includes(h.key)) }))
	);
	const nothing = $derived(visible.every((g) => g.hits.length === 0 && !g.failed));

	function addHit(hit: { key: string; title: string }, source: string | null) {
		added[hit.key] = { title: hit.title, source };
		set([...links, { key: hit.key }]);
		term = '';
	}

	// ---- web page -----------------------------------------------------------

	let url = $state('');
	let urlTitle = $state('');
	let urlError = $state<string | null>(null);

	function addUrl() {
		let parsed: URL;
		try {
			parsed = new URL(url.trim().match(/^https?:\/\//i) ? url.trim() : `https://${url.trim()}`);
		} catch {
			urlError = m.error_link_url_invalid();
			return;
		}
		if (!['http:', 'https:'].includes(parsed.protocol)) {
			urlError = m.error_link_url_invalid();
			return;
		}
		const title = urlTitle.trim() || parsed.host.replace(/^www\./, '');
		const key = `url:${parsed.href}`;
		if (keys.includes(key)) return;
		added[key] = { title, source: parsed.host.replace(/^www\./, '') };
		set([...links, { key, title }]);
		url = '';
		urlTitle = '';
		urlError = null;
	}
</script>

<fieldset class="grid gap-4">
	<legend class="mb-4 text-h3">{m.task_section_links()}</legend>
	<p class="text-small text-muted">{m.task_links_hint()}</p>

	{#if links.length > 0}
		<ul class="grid gap-2" aria-label={m.task_links_linked()}>
			{#each links as link, i (link.key)}
				{@const view = viewOf(link)}
				<li class="flex items-center justify-between gap-3 border border-ink px-3 py-2">
					<input {...f.links[i].key.as('hidden', link.key)} />
					{#if view.external}
						<input {...f.links[i].title.as('hidden', view.title)} />
					{/if}
					<span>
						<span class="font-semibold">{view.title}</span>
						{#if view.external}
							<ExternalLink class="inline size-3.5" strokeWidth={2} aria-hidden="true" />
						{/if}
						{#if view.source}
							<span class="text-small text-muted"> · {view.source}</span>
						{/if}
						{#if !view.available}
							<span class="text-small text-muted"> · {m.wiki_link_unavailable()}</span>
						{/if}
					</span>
					<Button
						type="button"
						size="sm"
						variant="ghost"
						tone="danger"
						aria-label={m.task_links_remove({ title: view.title })}
						onclick={() => set(links.filter((l) => l.key !== link.key))}
					>
						<X class="size-4" strokeWidth={2} aria-hidden="true" />
					</Button>
				</li>
			{/each}
		</ul>
	{/if}

	{#each f.links.issues() ?? [] as issue (issue.message)}
		<p role="alert" class="font-semibold text-danger">{errorMessage(issue.message)}</p>
	{/each}

	{#if links.length < MAX}
		<FormField label={m.task_links_search()} optional>
			<!-- no name: the search term is never posted; Enter must not submit -->
			<Input
				type="search"
				bind:value={term}
				placeholder={m.task_links_search_placeholder()}
				autocomplete="off"
				onkeydown={(e: KeyboardEvent) => {
					if (e.key === 'Enter') e.preventDefault();
				}}
			/>
		</FormField>

		{#if debounced.trim().length >= 2}
			{#if nothing}
				<p class="text-small text-muted">{m.wiki_search_none({ q: debounced })}</p>
			{:else}
				{#each visible as group (group.provider)}
					{@const source = group.label ?? m.link_source_builtin()}
					{#if group.failed}
						<p class="text-small text-muted">{m.knowledge_source_unavailable({ source })}</p>
					{:else if group.hits.length > 0}
						<section class="grid gap-1" aria-label={source}>
							<h4 class="text-small font-semibold text-muted">{source}</h4>
							<ul class="grid gap-1">
								{#each group.hits as hit (hit.key)}
									<li class="flex items-start justify-between gap-3 border-b border-hair py-1.5">
										<span>
											<span class="block font-semibold">{hit.title}</span>
											{#if hit.snippet}
												<span class="block text-small text-muted">…{hit.snippet}…</span>
											{/if}
										</span>
										<Button
											type="button"
											size="sm"
											variant="ghost"
											aria-label={m.task_links_add({ title: hit.title })}
											onclick={() => addHit(hit, group.label)}
										>
											{m.task_links_add_short()}
										</Button>
									</li>
								{/each}
							</ul>
						</section>
					{/if}
				{/each}
			{/if}
		{/if}

		<div class="grid gap-2 sm:grid-cols-[2fr_1fr_auto] sm:items-end">
			<FormField label={m.task_link_url()} optional>
				<!-- no name: posted as links[i] once added -->
				<Input
					type="url"
					inputmode="url"
					bind:value={url}
					placeholder="https://"
					autocomplete="off"
					onkeydown={(e: KeyboardEvent) => {
						if (e.key === 'Enter') {
							e.preventDefault();
							addUrl();
						}
					}}
				/>
			</FormField>
			<FormField label={m.task_link_title()} optional>
				<Input bind:value={urlTitle} maxlength={200} autocomplete="off" />
			</FormField>
			<Button type="button" variant="secondary" disabled={!url.trim()} onclick={addUrl}>
				{m.task_link_add_url()}
			</Button>
		</div>
		{#if urlError}
			<p role="alert" class="text-small font-semibold text-danger">{urlError}</p>
		{/if}
	{/if}
</fieldset>
