<!--
	One task in the admin table (open, done, expired, deleted tabs; drafts
	have DraftRow, deleted drafts show up here with their badge). Its
	own component so each row owns its form instances: when a row goes
	(deleted, restored), its forms go with it.
-->
<script lang="ts">
	import type { AdminTaskListItem } from '@commonsdb/core';
	import { resolve } from '$app/paths';
	import { m } from '#lib/paraglide/messages.js';
	import { categoryNames, formatRepros, formatWhen } from '#lib/format.ts';
	import { Badge, Button, toast } from '#lib/ui';
	import { duplicate, remove, restore } from './tasks.remote';

	let {
		task,
		tab
	}: { task: AdminTaskListItem; tab: 'open' | 'taken' | 'done' | 'expired' | 'deleted' } = $props();

	// One form instance per row and action; `.for(id)` keeps their states apart.
	const dup = $derived(duplicate.for(task.id));
	const del = $derived(remove.for(task.id));
	const res = $derived(restore.for(task.id));

	const total = $derived(task.shifts.length);
	const free = $derived(task.shifts.filter((s) => s.status === 'open').length);
	// 1 hour = 1 Repro; a range when shifts differ
	const repros = $derived.by(() => {
		const hours = task.shifts.map((s) => s.hoursTenths);
		const [min, max] = [Math.min(...hours), Math.max(...hours)];
		return min === max ? formatRepros(min) : `${formatRepros(min)}–${formatRepros(max)}`;
	});
	const href = $derived(resolve('/admin/tasks/[id]', { id: task.id }));
</script>

<tr class="align-top">
	<td class="px-4 py-3">
		<a {href} class="font-semibold">{task.title}</a>
		{#if task.state === 'draft'}<Badge class="ml-1">{m.admin_task_draft_badge()}</Badge>{/if}
		{#if task.urgent}<Badge tone="attention" class="ml-1">{m.task_urgent()}</Badge>{/if}
		{#if task.seriesId}<Badge tone="neutral" class="ml-1">⟳ {m.task_series_badge()}</Badge>{/if}
		{#if task.place}<p class="text-tiny text-muted">{task.place}</p>{/if}
	</td>
	<td class="px-4 py-3 whitespace-nowrap">
		{formatWhen(task)}
		<p class="text-tiny text-muted">
			{task.whenKind === 'date' ? m.admin_tasks_fixed_date() : m.admin_tasks_range()}
		</p>
	</td>
	<td class="px-4 py-3">{categoryNames(task.categories)}</td>
	<td class="px-4 py-3 whitespace-nowrap">
		{tab === 'open' ? m.task_shifts_free({ free, total }) : m.task_shifts_count({ count: total })}
	</td>
	<td class="px-4 py-3 font-semibold whitespace-nowrap">{repros}</td>
	<td class="px-4 py-3">
		<div class="flex justify-end gap-1.5 whitespace-nowrap">
			{#if tab === 'deleted'}
				<form
					{...res.enhance(async ({ submit }) => {
						if (await submit()) toast(m.admin_task_restored_toast());
					})}
				>
					<input {...res.fields.id.as('hidden', task.id)} />
					<Button type="submit" size="sm" variant="ghost" disabled={res.pending > 0}>
						{m.admin_task_restore()}
					</Button>
				</form>
			{:else}
				<Button size="sm" variant="ghost" {href}>{m.admin_task_edit()}</Button>
				<form {...dup}>
					<input {...dup.fields.id.as('hidden', task.id)} />
					<Button type="submit" size="sm" variant="ghost" disabled={dup.pending > 0}>
						{tab === 'done' || tab === 'expired'
							? m.admin_task_duplicate_new_date()
							: m.admin_task_duplicate()}
					</Button>
				</form>
				<form
					{...del.enhance(async ({ submit }) => {
						if (await submit()) toast(m.admin_task_deleted_toast());
					})}
				>
					<input {...del.fields.id.as('hidden', task.id)} />
					<Button type="submit" size="sm" variant="ghost" tone="danger" disabled={del.pending > 0}>
						{m.admin_task_delete()}
					</Button>
				</form>
			{/if}
		</div>
	</td>
</tr>
