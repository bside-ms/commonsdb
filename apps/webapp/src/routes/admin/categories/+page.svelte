<!--
	Category management (superadmin). Super categories are cards, their
	categories rows. Everything is a plain form, so it works without JS;
	editing opens in a <details>, so the list stays calm.
-->
<script lang="ts">
	import { Tags } from '@lucide/svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { errorMessage, fieldError as err } from '#lib/i18n/errors.ts';
	import { Button, EmptyState, FormField, Input, toast } from '#lib/ui';
	import SuperCategoryCard from './SuperCategoryCard.svelte';
	import { addSuperCategory, managedCategories } from './categories.remote';

	const supers = $derived(await managedCategories());
	const f = $derived(addSuperCategory.fields);
</script>

<svelte:head><title>{m.admin_categories_title()} · {m.app_name()}</title></svelte:head>

<h1>{m.admin_categories_title()}</h1>
<p class="mt-3 max-w-2xl text-muted">{m.admin_categories_intro()}</p>

<form
	{...addSuperCategory.enhance(async ({ element, submit }) => {
		if (await submit()) {
			element.reset();
			toast(m.admin_categories_super_added());
		}
	})}
	class="mt-6 flex flex-wrap items-end gap-3"
>
	<FormField
		label={m.admin_categories_new_super()}
		error={err(f.name)}
		class="min-w-64 flex-1 sm:max-w-sm"
	>
		<Input {...f.name.as('text')} maxlength={60} required />
	</FormField>
	<Button type="submit" disabled={addSuperCategory.pending > 0}>
		{m.admin_categories_add_super()}
	</Button>
	{#each f.issues() ?? [] as issue (issue.message)}
		<p role="alert" class="basis-full text-small font-semibold text-danger">
			{errorMessage(issue.message)}
		</p>
	{/each}
</form>

{#if supers.length === 0}
	<EmptyState class="mt-6" icon={Tags} title={m.admin_categories_empty()} />
{:else}
	<div class="mt-8 grid gap-6">
		{#each supers as group (group.id)}
			<SuperCategoryCard {group} {supers} />
		{/each}
	</div>
{/if}
