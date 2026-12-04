<!--
	A task in the member list (prototype `.task-row.card`): text left,
	photo filling the card's height right. The whole card is the link (one
	tab stop, big touch target); the photo is decorative, the title names
	the link. Only what stands out gets a badge: urgent, doable today,
	together, part of a series. "Alone" is the normal case.
-->
<script lang="ts">
	import type { MemberTaskListItem } from '@commonsdb/core';
	import { resolve } from '$app/paths';
	import { m } from '#lib/paraglide/messages.js';
	import { categoryNames, formatHours, formatHoursRange, formatWhen } from '#lib/format.ts';
	import { mediaUrl } from '#lib/media.ts';
	import { Badge, Thumb } from '#lib/ui';

	let { task }: { task: MemberTaskListItem } = $props();

	const shifts = $derived(task.shifts);
	// your own shift's hours once you have one; otherwise what's on offer
	const hours = $derived(
		shifts.mine ? formatHours(shifts.mine.hoursTenths) : formatHoursRange(shifts.hoursTenths)
	);
	const meta = $derived(
		[formatWhen(task), hours, categoryNames(task.categories)].filter(Boolean).join(' · ')
	);
</script>

<a
	href={resolve('/tasks/[id]', { id: task.id })}
	class="flex h-full min-h-52 border border-ink bg-paper no-underline hover:bg-hover"
>
	<span class="flex min-w-0 flex-1 flex-col gap-1.5 p-4">
		<!-- title first: it's what a screen reader announces as the link's name -->
		<span class="line-clamp-2 text-h3">{task.title}</span>
		<span class="text-small text-muted">{meta}</span>
		{#if task.moreDates > 0}
			<span class="text-tiny text-muted">{m.tasks_more_dates({ count: task.moreDates })}</span>
		{/if}
		<span class="mt-auto flex flex-wrap items-center gap-1.5 pt-2">
			{#if shifts.mine?.status === 'reported'}
				<Badge tone="info">{m.task_status_reported()}</Badge>
			{:else if shifts.mine}
				<Badge tone="neutral">{m.task_mine()}</Badge>
			{/if}
			{#if task.urgent}<Badge tone="attention">{m.task_urgent()}</Badge>{/if}
			{#if shifts.doableNow}<Badge tone="success">{m.task_doable_now()}</Badge>{/if}
			{#if shifts.together}<Badge outline>{m.task_together()}</Badge>{/if}
			{#if task.seriesId}<Badge tone="neutral">⟳ {m.task_series_badge()}</Badge>{/if}
			{#if !shifts.mine && shifts.total > 1}
				<span class="text-tiny font-semibold" class:text-muted={shifts.free === 0}>
					{shifts.free === 0
						? m.task_places_full()
						: m.task_places_free({ free: shifts.free, total: shifts.total })}
				</span>
			{/if}
		</span>
	</span>
	<Thumb
		class="h-auto w-28 border-0 border-l sm:w-39"
		seed={task.seriesId ?? task.id}
		src={task.image && mediaUrl(task.image.id, 'thumb')}
	/>
</a>
