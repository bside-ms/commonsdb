<!--
	One draft in the "Entwürfe" tab (docs/task-drafts.md), laid out like
	the prototype: what it is and who started it, when it was last
	edited, what's still missing, the planned date. "Veröffentlichen"
	right here; if something required is missing, the server opens the
	draft instead (its "Fehlt noch" box says what).
-->
<script lang="ts">
	import { isBlocking, type AdminTaskListItem } from '@commonsdb/core';
	import { resolve } from '$app/paths';
	import { m } from '#lib/paraglide/messages.js';
	import { formatStamp, formatWhen } from '#lib/format.ts';
	import { Badge, Button, toast } from '#lib/ui';
	import { publish, remove } from './tasks.remote';
	import { gapLabel } from './drafts.ts';

	let { task }: { task: AdminTaskListItem } = $props();

	const pub = $derived(publish.for(task.id));
	const del = $derived(remove.for(task.id));
	const href = $derived(resolve('/admin/tasks/[id]', { id: task.id }));
</script>

<tr class="align-top">
	<td class="px-4 py-3">
		<a {href} class="font-semibold">{task.title}</a>
		{#if task.createdByName}
			<p class="text-tiny text-muted">{m.admin_task_draft_by({ name: task.createdByName })}</p>
		{/if}
	</td>
	<td class="px-4 py-3 whitespace-nowrap text-muted">{formatStamp(task.updatedAt)}</td>
	<td class="px-4 py-3">
		{#if task.gaps.length}
			<ul class="flex flex-wrap gap-1.5">
				{#each task.gaps as gap (gap)}
					<li>
						<Badge tone={isBlocking(gap) ? 'attention' : 'neutral'} outline={!isBlocking(gap)}>
							{gapLabel(gap)}
						</Badge>
					</li>
				{/each}
			</ul>
		{:else}
			<span class="text-muted">–</span>
		{/if}
	</td>
	<td class="px-4 py-3 whitespace-nowrap">{formatWhen(task)}</td>
	<td class="px-4 py-3">
		<div class="flex justify-end gap-1.5 whitespace-nowrap">
			<Button size="sm" variant="ghost" {href}>{m.admin_task_edit()}</Button>
			<form
				{...pub.enhance(async ({ submit }) => {
					// a draft that lacks something comes back as a redirect to its page: no toast then
					if ((await submit()) && pub.result?.done) toast(m.admin_task_published_toast());
				})}
			>
				<input {...pub.fields.id.as('hidden', task.id)} />
				<Button type="submit" size="sm" disabled={pub.pending > 0}>{m.admin_task_publish()}</Button>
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
		</div>
	</td>
</tr>
