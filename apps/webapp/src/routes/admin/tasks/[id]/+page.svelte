<!--
	Edit a task. A draft (docs/task-drafts.md) shows its badge and what it
	still lacks; publishing is the form's main button, so changes and
	publishing go in one step. A published task nobody is on yet can go
	back to drafts.
-->
<script lang="ts">
	import { isBlocking } from '@commonsdb/core';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { m } from '#lib/paraglide/messages.js';
	import { errorMessage } from '#lib/i18n/errors.ts';
	import { Badge, Button, Card, toast } from '#lib/ui';
	import {
		adminTask,
		duplicate,
		assignableCategories,
		remove,
		restore,
		unpublish
	} from '../tasks.remote';
	import { gapLabel } from '../drafts.ts';
	import TaskForm from '../TaskForm.svelte';
	import AssignedShift from './AssignedShift.svelte';

	// page.params.id is typed from the folder name [id]. Both queries in one
	// await, so they load in parallel.
	const [task, categories] = $derived(
		await Promise.all([adminTask(page.params.id!), assignableCategories()])
	);

	const dup = $derived(duplicate.for(task.id));
	const del = $derived(remove.for(task.id));
	const res = $derived(restore.for(task.id));
	const unp = $derived(unpublish.for(task.id));
	const unpIssue = $derived(unp.fields.issues()?.[0]?.message);
	const held = $derived(task.shifts.filter((s) => s.status !== 'open'));
</script>

<svelte:head><title>{task.title} · {m.app_name()}</title></svelte:head>

<div class="flex flex-wrap items-end justify-between gap-4">
	<div>
		<p class="text-caps text-muted uppercase">
			{task.draft ? m.admin_task_draft_edit_title() : m.admin_task_edit_title()}
		</p>
		<h1 class="mt-1">{task.title}</h1>
	</div>
	<div class="flex flex-wrap gap-2">
		{#if task.canUnpublish}
			<form
				{...unp.enhance(async ({ submit }) => {
					if (await submit()) toast(m.admin_task_unpublished_toast());
				})}
			>
				<input {...unp.fields.id.as('hidden', task.id)} />
				<Button type="submit" size="sm" variant="ghost" title={m.admin_task_unpublish_hint()}>
					{m.admin_task_unpublish()}
				</Button>
			</form>
		{/if}
		<form {...dup}>
			<input {...dup.fields.id.as('hidden', task.id)} />
			<Button type="submit" size="sm" variant="ghost">{m.admin_task_duplicate()}</Button>
		</form>
		{#if task.deleted}
			<form
				{...res.enhance(async ({ submit }) => {
					if (await submit()) toast(m.admin_task_restored_toast());
				})}
			>
				<input {...res.fields.id.as('hidden', task.id)} />
				<Button type="submit" size="sm" variant="ghost">{m.admin_task_restore()}</Button>
			</form>
		{:else}
			<form
				{...del.enhance(async ({ submit }) => {
					if (await submit()) toast(m.admin_task_deleted_toast());
				})}
			>
				<input {...del.fields.id.as('hidden', task.id)} />
				<Button type="submit" size="sm" variant="ghost" tone="danger"
					>{m.admin_task_delete()}</Button
				>
			</form>
		{/if}
	</div>
</div>

<div class="mt-6 grid max-w-3xl gap-6">
	{#if unpIssue}
		<p role="alert" class="font-semibold text-danger">{errorMessage(unpIssue)}</p>
	{/if}

	{#if task.draft}
		<div class="border border-ink bg-sunken p-4">
			<p class="flex flex-wrap items-center gap-2">
				<Badge>{m.admin_task_draft_badge()}</Badge>
				<span class="text-small text-muted">{m.admin_task_draft_hint()}</span>
			</p>
			{#if task.gaps.length}
				<h2 class="mt-3 text-h3">{m.admin_task_missing_title()}</h2>
				<ul class="mt-1 list-disc pl-5">
					{#each task.gaps as gap (gap)}
						<li>
							{gapLabel(gap)}
							{#if gap === 'task_date_past'}
								<span class="text-small text-muted">({m.admin_task_missing_date_past()})</span>
							{/if}
							{#if isBlocking(gap)}
								<span class="text-small font-semibold text-danger">
									({m.admin_task_missing_blocking()})
								</span>
							{/if}
						</li>
					{/each}
				</ul>
			{:else}
				<p class="mt-3 text-small">{m.admin_task_draft_complete()}</p>
			{/if}
		</div>
	{/if}

	{#if task.deleted}
		<div>
			<Badge>{m.task_deleted()}</Badge>
		</div>
	{/if}

	{#if task.series}
		<p class="border-l-4 border-area-tasks pl-3 text-small">
			{m.task_series_hint({ title: task.series.title })}
			<a href={resolve('/admin/series/[id]', { id: task.series.id })} class="font-semibold">
				{m.task_series_link()}
			</a>
		</p>
	{/if}

	{#if held.length > 0}
		<Card title={m.admin_task_shifts_title()}>
			<p class="text-small text-muted">{m.admin_task_release_hint()}</p>
			<ul class="mt-2 divide-y divide-hair">
				{#each held as shift (shift.id)}
					<AssignedShift {shift} />
				{/each}
			</ul>
		</Card>
	{/if}

	<div class="border border-ink bg-paper p-4 sm:p-6">
		<!-- {#key}: a different task (e.g. after "Duplizieren") gets a fresh form and editor -->
		{#key task.id}
			<TaskForm {task} {categories} cancelHref={resolve('/admin/tasks')} />
		{/key}
	</div>
</div>
