<!--
	Confirmation queue: reported shifts, oldest first. Every admin may
	confirm any; admins with own areas start with those (?scope=all shows
	everything, like the inbox). Each row owns its forms (see ConfirmationRow).
-->
<script lang="ts">
	import { CheckCheck } from '@lucide/svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { page } from '$app/state';
	import { Chip, EmptyState } from '#lib/ui';
	import { hasOwnScope } from '../messages/messages.remote';
	import { confirmations } from './confirmations.remote';
	import { resolve } from '$app/paths';
	import ConfirmationRow from '#lib/components/ConfirmationRow.svelte';
	import { confirm, sendBack } from './confirmations.remote';

	const scope = $derived(page.url.searchParams.get('scope') === 'all' ? 'all' : 'mine');
	const ownScope = $derived(await hasOwnScope());
	const items = $derived(await confirmations({ mine: ownScope && scope === 'mine' }));
</script>

<svelte:head><title>{m.admin_confirmations_title()} · {m.app_name()}</title></svelte:head>

<h1>{m.admin_confirmations_title()}</h1>
<p class="mt-1 text-small text-muted">{m.admin_confirmations_intro()}</p>

{#if ownScope}
	<p class="mt-4 flex flex-wrap gap-2">
		<Chip href={resolve('/admin/confirmations')} pressed={scope === 'mine'}>
			{m.admin_messages_scope_mine()}
		</Chip>
		<Chip href="{resolve('/admin/confirmations')}?scope=all" pressed={scope === 'all'}>
			{m.admin_messages_scope_all()}
		</Chip>
	</p>
{/if}

{#if items.length === 0}
	<EmptyState
		class="mt-6"
		icon={CheckCheck}
		title={m.admin_confirmations_empty_title()}
		description={m.admin_confirmations_empty_hint()}
	/>
{:else}
	<ul class="mt-6 divide-y divide-ink border border-ink bg-paper">
		{#each items as item (item.shiftId)}
			<ConfirmationRow
				{item}
				{confirm}
				{sendBack}
				taskHref={resolve('/admin/tasks/[id]', { id: item.task.id })}
			/>
		{/each}
	</ul>
{/if}
