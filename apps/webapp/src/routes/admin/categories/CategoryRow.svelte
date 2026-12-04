<!--
	One category: name and what uses it; editing (rename, move to another
	super category) and deleting open in a <details>. A category in use
	can't be deleted: core refuses, and the button says why beforehand.
-->
<script lang="ts">
	import type { ManagedCategory, ManagedSuperCategory } from '@commonsdb/core';
	import { m } from '#lib/paraglide/messages.js';
	import { errorMessage, fieldError as err } from '#lib/i18n/errors.ts';
	import { Button, FormField, Input, Select, toast } from '#lib/ui';
	import { removeCategory, saveCategory } from './categories.remote';

	let {
		category,
		superId,
		supers
	}: { category: ManagedCategory; superId: string; supers: ManagedSuperCategory[] } = $props();

	const save = $derived(saveCategory.for(category.id));
	const del = $derived(removeCategory.for(category.id));
	const inUse = $derived(category.tasks + category.series > 0);
	const options = $derived(supers.map((s) => ({ value: s.id, label: s.name })));
	const issues = $derived([...(save.fields.issues() ?? []), ...(del.fields.issues() ?? [])]);
</script>

<li class="grid gap-2 px-4 py-3">
	<div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
		<span class="font-semibold">{category.name}</span>
		<span class="text-tiny text-muted">
			{m.admin_categories_usage({
				tasks: category.tasks,
				series: category.series,
				admins: category.admins
			})}
		</span>
	</div>
	<details class="text-small">
		<summary class="cursor-pointer text-muted">{m.admin_categories_edit()}</summary>
		<div class="mt-3 flex flex-wrap items-end gap-3">
			<form
				{...save.enhance(async ({ submit }) => {
					if (await submit()) toast(m.admin_categories_saved());
				})}
				class="flex flex-wrap items-end gap-3"
			>
				<input {...save.fields.id.as('hidden', category.id)} />
				<FormField label={m.admin_categories_name()} error={err(save.fields.name)} class="min-w-48">
					<Input {...save.fields.name.as('text', category.name)} maxlength={60} required />
				</FormField>
				<FormField
					label={m.admin_categories_super()}
					error={err(save.fields.superCategoryId)}
					class="min-w-48"
				>
					<Select {...save.fields.superCategoryId.as('select', superId)} {options} />
				</FormField>
				<Button type="submit" size="sm" disabled={save.pending > 0}>
					{m.admin_categories_save()}
				</Button>
			</form>
			<form
				{...del.enhance(async ({ submit }) => {
					if (await submit()) toast(m.admin_categories_deleted({ name: category.name }));
				})}
			>
				<input {...del.fields.id.as('hidden', category.id)} />
				<Button
					type="submit"
					size="sm"
					variant="ghost"
					tone="danger"
					disabled={inUse || del.pending > 0}
					aria-describedby={inUse ? `${category.id}-in-use` : undefined}
				>
					{m.admin_categories_delete()}
				</Button>
			</form>
		</div>
		{#if inUse}
			<p id="{category.id}-in-use" class="mt-2 text-tiny text-muted">
				{m.admin_categories_in_use_hint()}
			</p>
		{/if}
		{#each issues as issue (issue.message)}
			<p role="alert" class="mt-2 font-semibold text-danger">{errorMessage(issue.message)}</p>
		{/each}
	</details>
</li>
