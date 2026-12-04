<!--
	A held shift in the "Angenommen" tab: one row per shift, with the
	person on it (prototype). Messaging the person comes with the task
	chat; for now the row leads to the task.
-->
<script lang="ts">
	import type { AdminShift, AdminTaskListItem } from '@commonsdb/core';
	import { resolve } from '$app/paths';
	import { m } from '#lib/paraglide/messages.js';
	import { formatHours, formatRepros, formatShiftTime, formatWhen } from '#lib/format.ts';
	import { Button } from '#lib/ui';

	let { task, shift }: { task: AdminTaskListItem; shift: AdminShift } = $props();
	const href = $derived(resolve('/admin/tasks/[id]', { id: task.id }));
	const person = $derived(shift.assigneeName ?? (shift.guest ? m.action_guest() : '—'));
</script>

<tr class="align-top">
	<td class="px-4 py-3">
		<a {href} class="font-semibold">{task.title}</a>
		<p class="text-tiny text-muted">
			{[formatWhen(task), task.place].filter(Boolean).join(' · ')}
		</p>
	</td>
	<td class="px-4 py-3 whitespace-nowrap">
		{formatShiftTime(shift)}
		<p class="text-tiny text-muted">{formatHours(shift.hoursTenths)}</p>
	</td>
	<td class="px-4 py-3">{person}</td>
	<td class="px-4 py-3 font-semibold">{formatRepros(shift.hoursTenths)}</td>
	<td class="px-4 py-3">
		<div class="flex justify-end">
			<Button size="sm" variant="ghost" {href}>{m.admin_task_edit()}</Button>
		</div>
	</td>
</tr>
