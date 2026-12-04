<!--
	The categories of a task or series: one to three checkboxes, grouped
	by super category. Every admin of a picked category is responsible for
	the task. Admins see everyone's categories, but one of their own has to
	stay picked (core checks it; the hint says so). Plain checkboxes, so it
	works without JS; the order saved is the order on the page.
-->
<script lang="ts">
	import type { RemoteFormField } from '$app/server';
	import type { AssignableGroup } from '@commonsdb/core';
	import { m } from '#lib/paraglide/messages.js';
	import { fieldError as err } from '#lib/i18n/errors.ts';
	import { Checkbox } from '#lib/ui';

	type Props = {
		field: RemoteFormField<string[]>;
		groups: AssignableGroup[];
		initial: string[];
	};

	let { field, groups, initial }: Props = $props();

	/** Superadmins own every category: no need to tell theirs apart. */
	const ownsAll = $derived(groups.every((g) => g.categories.every((c) => c.mine)));
	const error = $derived(err(field));
	const uid = $props.id();
</script>

<fieldset class="grid gap-3" aria-describedby="{uid}-hint{error ? ` ${uid}-error` : ''}">
	<legend class="mb-1.5 text-small font-semibold">{m.task_categories()}</legend>
	<p id="{uid}-hint" class="text-small text-muted">
		{ownsAll ? m.task_categories_hint() : m.task_categories_hint_admin()}
	</p>
	<div class="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
		{#each groups as group (group.id)}
			<div class="grid content-start gap-2" role="group" aria-labelledby="{uid}-{group.id}">
				<p id="{uid}-{group.id}" class="text-tiny font-semibold">{group.name}</p>
				{#each group.categories as c (c.id)}
					<Checkbox
						{...field.as('checkbox', c.id, initial.includes(c.id))}
						label={c.name}
						hint={ownsAll || c.mine ? undefined : m.task_category_not_yours()}
					/>
				{/each}
			</div>
		{/each}
	</div>
	{#if error}
		<p id="{uid}-error" role="alert" class="text-small font-semibold text-danger">{error}</p>
	{/if}
</fieldset>
