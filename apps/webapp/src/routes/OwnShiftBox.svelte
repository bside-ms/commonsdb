<!--
	A shift the member holds, on the start page (prototype `.box.mine`):
	when, title, place and Repros, with the actions right on it. Report
	sends without a note (the task page has the note field); a task that
	is over asks "Hast du es geschafft?" and giving back reads "Hab ich
	nicht geschafft". Reported shifts are quieter: they wait for the admins.
	Its own component so each box owns its form instances.
-->
<script lang="ts">
	import type { OwnShift } from '@commonsdb/core';
	import { resolve } from '$app/paths';
	import { m } from '#lib/paraglide/messages.js';
	import { errorMessage } from '#lib/i18n/errors.ts';
	import { formatRepros, formatShiftTime, formatStamp, formatWhenLong } from '#lib/format.ts';
	import { Badge, Button, toast } from '#lib/ui';
	import { release, report } from './tasks/tasks.remote';

	let { shift }: { shift: OwnShift } = $props();

	const rep = $derived(report.for(shift.shiftId));
	const rel = $derived(release.for(shift.shiftId));
	const href = $derived(resolve('/tasks/[id]', { id: shift.task.id }));
	const repros = $derived(
		shift.hoursTenths === 10
			? m.task_repros_one()
			: m.task_repros({ value: formatRepros(shift.hoursTenths) })
	);
	const when = $derived(
		[formatWhenLong(shift.task), shift.startsTime ? formatShiftTime(shift) : null]
			.filter(Boolean)
			.join(' · ')
	);
	const issues = $derived([...(rep.fields.issues() ?? []), ...(rel.fields.issues() ?? [])]);
</script>

{#if shift.status === 'reported'}
	<div class="flex items-start justify-between gap-3 border border-hair bg-sunken p-4">
		<div>
			<Badge tone="neutral">{m.task_waiting_confirmation()}</Badge>
			<p class="mt-1.5 text-h3">
				<a {href} class="no-underline hover:underline">{shift.task.title}</a>
			</p>
			{#if shift.reportedAt}
				<p class="text-small text-muted">
					{m.home_reported_at({ when: formatStamp(shift.reportedAt) })}
				</p>
			{/if}
		</div>
		<span class="font-semibold whitespace-nowrap">+{formatRepros(shift.hoursTenths)}</span>
	</div>
{:else}
	<div class="border border-l-4 border-ink border-l-accent bg-paper p-4">
		<div class="flex items-start justify-between gap-3">
			<div>
				<p class="text-tiny font-semibold text-muted">{when}</p>
				<p class="mt-1 text-h3">{shift.task.title}</p>
				{#if shift.task.place}<p class="text-small text-muted">{shift.task.place}</p>{/if}
			</div>
			<span class="font-semibold whitespace-nowrap">{repros}</span>
		</div>
		{#if shift.sentBack}
			<p class="mt-3 border border-danger bg-danger/5 p-2.5 text-small">
				<span class="font-semibold">{m.home_sent_back_title()}</span>
				{m.home_sent_back_text()}
			</p>
		{/if}
		{#if shift.over}
			<p class="mt-3 border border-accent bg-accent/10 p-2.5 text-small">
				<span class="font-semibold">{m.home_over_title()}</span>
				{m.home_over_text()}
			</p>
		{/if}
		<div class="mt-3 flex flex-wrap gap-2">
			<form
				{...rep.enhance(async ({ submit }) => {
					if (await submit()) toast(m.task_reported_toast());
				})}
			>
				<input {...rep.fields.shiftId.as('hidden', shift.shiftId)} />
				<Button type="submit" size="sm" variant="accent" disabled={rep.pending > 0}>
					{m.task_report()} →
				</Button>
			</form>
			<form
				{...rel.enhance(async ({ submit }) => {
					if (await submit()) toast(m.task_released_toast());
				})}
			>
				<input {...rel.fields.shiftId.as('hidden', shift.shiftId)} />
				<Button type="submit" size="sm" variant="ghost" tone="danger" disabled={rel.pending > 0}>
					{shift.over ? m.home_not_done() : m.task_give_back()}
				</Button>
			</form>
			<Button size="sm" variant="ghost" {href}>{m.home_details()}</Button>
		</div>
		{#each issues as issue (issue.message)}
			<p role="alert" class="mt-2 text-small font-semibold text-danger">
				{errorMessage(issue.message)}
			</p>
		{/each}
	</div>
{/if}
