<!--
	An entry of a connected wiki (Outline), read inside the app: members
	need no account there. Admins get a link to edit it at the source.
-->
<script lang="ts">
	import { ExternalLink } from '@lucide/svelte';
	import { page } from '$app/state';
	import { m } from '#lib/paraglide/messages.js';
	import { formatStamp } from '#lib/format.ts';
	import { RichText } from '#lib/ui';
	import { externalEntry } from '../../../wiki.remote';

	const entry = $derived(
		await externalEntry({ provider: page.params.provider!, ref: page.params.ref! })
	);
</script>

<svelte:head><title>{entry.title} · {entry.label} · {m.app_name()}</title></svelte:head>

<article class="max-w-3xl">
	<p class="text-small text-muted">{entry.label}</p>
	<h1 class="mt-1">{entry.title}</h1>
	<p class="mt-2 text-small text-muted">
		{m.wiki_updated({ when: formatStamp(entry.updatedAt) })}
		{#if entry.editUrl}
			·
			<a href={entry.editUrl} target="_blank" rel="noopener noreferrer">
				{m.knowledge_edit_at_source({ source: entry.label })}
				<ExternalLink class="inline size-3.5" strokeWidth={2} aria-hidden="true" />
			</a>
		{/if}
	</p>

	<div class="mt-6">
		<RichText html={entry.html} />
	</div>
</article>
