<!--
	One super category: its categories as rows, a form to add one, and
	rename/delete for the super category itself (delete only when empty).
	Its own component so each card owns its form instances (see TaskRow).
-->
<script lang="ts">
	import type { ManagedSuperCategory } from '@commonsdb/core';
	import { m } from '#lib/paraglide/messages.js';
	import { errorMessage, fieldError as err } from '#lib/i18n/errors.ts';
	import { Button, Card, FormField, Input, toast } from '#lib/ui';
	import CategoryRow from './CategoryRow.svelte';
	import { addCategory, removeSuper, renameSuper } from './categories.remote';

	let { group, supers }: { group: ManagedSuperCategory; supers: ManagedSuperCategory[] } = $props();

	const add = $derived(addCategory.for(group.id));
	const rename = $derived(renameSuper.for(group.id));
	const del = $derived(removeSuper.for(group.id));
	const empty = $derived(group.categories.length === 0);
	const issues = $derived([...(rename.fields.issues() ?? []), ...(del.fields.issues() ?? [])]);
</script>

<Card title={group.name} padded={false}>
	{#snippet actions()}
		<span class="text-small text-muted">
			{m.admin_categories_count({ count: group.categories.length })}
		</span>
	{/snippet}

	{#if empty}
		<p class="px-4 py-3.5 text-small text-muted">{m.admin_categories_none_yet()}</p>
	{:else}
		<ul class="divide-y divide-hair">
			{#each group.categories as category (category.id)}
				<CategoryRow {category} superId={group.id} {supers} />
			{/each}
		</ul>
	{/if}

	<div class="grid gap-4 border-t border-hair px-4 py-4">
		<form
			{...add.enhance(async ({ element, submit }) => {
				if (await submit()) {
					element.reset();
					toast(m.admin_categories_added());
				}
			})}
			class="flex flex-wrap items-end gap-3"
		>
			<input {...add.fields.superCategoryId.as('hidden', group.id)} />
			<FormField
				label={m.admin_categories_new_in({ name: group.name })}
				error={err(add.fields.name)}
				class="min-w-56 flex-1 sm:max-w-sm"
			>
				<Input {...add.fields.name.as('text')} maxlength={60} required />
			</FormField>
			<Button type="submit" size="sm" variant="ghost" disabled={add.pending > 0}>
				{m.admin_categories_add()}
			</Button>
		</form>

		<details class="text-small">
			<summary class="cursor-pointer font-semibold">
				{m.admin_categories_edit_super()}
			</summary>
			<div class="mt-3 flex flex-wrap items-end gap-3">
				<form
					{...rename.enhance(async ({ submit }) => {
						if (await submit()) toast(m.admin_categories_saved());
					})}
					class="flex flex-wrap items-end gap-3"
				>
					<input {...rename.fields.id.as('hidden', group.id)} />
					<FormField
						label={m.admin_categories_name()}
						error={err(rename.fields.name)}
						class="min-w-56"
					>
						<Input {...rename.fields.name.as('text', group.name)} maxlength={60} required />
					</FormField>
					<Button type="submit" size="sm" disabled={rename.pending > 0}>
						{m.admin_categories_save()}
					</Button>
				</form>
				<form
					{...del.enhance(async ({ submit }) => {
						if (await submit()) toast(m.admin_categories_super_deleted({ name: group.name }));
					})}
				>
					<input {...del.fields.id.as('hidden', group.id)} />
					<Button
						type="submit"
						size="sm"
						variant="ghost"
						tone="danger"
						disabled={!empty || del.pending > 0}
						aria-describedby={empty ? undefined : `${group.id}-not-empty`}
					>
						{m.admin_categories_delete()}
					</Button>
				</form>
			</div>
			{#if !empty}
				<p id="{group.id}-not-empty" class="mt-2 text-tiny text-muted">
					{m.admin_categories_super_not_empty_hint()}
				</p>
			{/if}
			{#each issues as issue (issue.message)}
				<p role="alert" class="mt-2 font-semibold text-danger">{errorMessage(issue.message)}</p>
			{/each}
		</details>
	</div>
</Card>
