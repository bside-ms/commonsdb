<!--
	Task detail, laid out like the prototype (2026-10):
	- head: photo beside title, date, Repros and the facts
	- description (and links) before the shifts
	- every shift is a box with its own action: "Diese Schicht annehmen",
	  or report / give back on the member's own one
	- who is already on it, then the series' coming dates
	- at the bottom: task chat (when on it) and a question to the admins

	A member holds at most one shift per task (core), so once they have
	one, the other free shifts show no button.

	Taking asks for confirmation in a modal, but only with JS: each take
	button is a real submit button whose click handler opens the modal
	instead. Without JS the click just submits. The modal's confirm button
	submits the chosen shift's form via the `form` attribute.
-->
<script lang="ts">
	import { ArrowLeft, ExternalLink } from '@lucide/svelte';
	import type { MemberShift, SeriesDate } from '@commonsdb/core';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { m } from '#lib/paraglide/messages.js';
	import { errorMessage } from '#lib/i18n/errors.ts';
	import {
		formatHours,
		formatHoursRange,
		formatRepros,
		formatShiftTime,
		formatWhen,
		formatWhenLong
	} from '#lib/format.ts';
	import { mediaUrl } from '#lib/media.ts';
	import { Badge, Button, FormField, Modal, RichText, Textarea, Thumb, toast } from '#lib/ui';
	import { ruleText } from '../../admin/series/rule-text.ts';
	import { memberTask, release, report, take } from '../tasks.remote';
	import { taskChat } from '../../messages/messages.remote';

	const task = $derived(await memberTask(page.params.id!));

	/** The member's own shift on this task, whatever its status. */
	const mine = $derived(task.shifts.find((s) => s.mine));
	const others = $derived(task.shifts.filter((s) => !s.mine && s.status !== 'open'));
	const personName = (p: { assigneeName: string | null; guest: boolean }) =>
		p.assigneeName ?? (p.guest ? m.action_guest() : '—');

	// 1 hour = 1 Repro
	const hours = $derived(task.summary.hoursTenths);
	const repros = $derived(
		hours.min === hours.max && hours.min === 10
			? m.task_repros_one()
			: m.task_repros({
					value:
						hours.min === hours.max
							? formatRepros(hours.min)
							: `${formatRepros(hours.min)}–${formatRepros(hours.max)}`
				})
	);

	const facts = $derived(
		[
			[m.task_meeting_point(), task.place],
			[m.task_effort(), m.task_effort_value({ hours: formatHoursRange(hours), repros })],
			[m.task_contact(), task.selfService ? m.task_self_service_contact() : task.contact],
			[m.task_bring(), task.bring],
			[m.task_physical_demands(), task.physicalDemands]
		].filter((f): f is [string, string] => Boolean(f[1]))
	);

	const chatForm = $derived(taskChat.for(task.id));

	// confirmation modal: which take form it submits
	const uid = $props.id();
	const formId = (shiftId: string) => `${uid}-take-${shiftId}`;
	let confirmFor = $state<string | null>(null);
	let confirmWhen = $state('');

	function askTake(e: MouseEvent, shiftId: string, when: string) {
		e.preventDefault();
		confirmFor = shiftId;
		confirmWhen = when;
	}
</script>

<svelte:head><title>{task.title} · {m.app_name()}</title></svelte:head>

{#snippet takeForm(shiftId: string, when: string, label: string, block = true)}
	{@const f = take.for(shiftId)}
	<form
		id={formId(shiftId)}
		{...f.enhance(async ({ submit }) => {
			confirmFor = null;
			if (await submit()) toast(m.task_taken_toast());
		})}
	>
		<input {...f.fields.shiftId.as('hidden', shiftId)} />
		<Button
			type="submit"
			size="sm"
			variant={block ? 'accent' : 'primary'}
			{block}
			disabled={f.pending > 0}
			onclick={(e) => askTake(e, shiftId, when)}
		>
			{label}
		</Button>
		{#each f.fields.issues() ?? [] as issue (issue.message)}
			<p role="alert" class="mt-2 text-small font-semibold text-danger">
				{errorMessage(issue.message)}
			</p>
		{/each}
	</form>
{/snippet}

{#snippet ownShift(shift: MemberShift)}
	{@const rep = report.for(shift.id)}
	{@const rel = release.for(shift.id)}
	{#if shift.status === 'confirmed'}
		<p class="mt-3">
			<Badge tone="success"
				>{m.task_confirmed_badge({ repros: formatRepros(shift.hoursTenths) })}</Badge
			>
		</p>
	{:else if shift.status === 'reported'}
		<p class="mt-3"><Badge tone="info">{m.task_waiting_confirmation()}</Badge></p>
		{#if shift.notes?.report}
			<p class="mt-2 text-small">
				<span class="font-semibold">{m.task_your_note()}:</span>
				{shift.notes.report}
			</p>
		{/if}
	{:else}
		{#if shift.notes?.sentBack}
			<div role="status" class="mt-3 border-l-4 border-accent pl-3 text-small">
				<p class="font-semibold">{m.task_sent_back_title()}</p>
				<p class="whitespace-pre-line">{shift.notes.sentBack}</p>
			</div>
		{/if}
		<form
			{...rep.enhance(async ({ submit }) => {
				if (await submit()) toast(m.task_reported_toast());
			})}
			class="mt-3 grid gap-2"
		>
			<input {...rep.fields.shiftId.as('hidden', shift.id)} />
			<details class="text-small">
				<summary class="cursor-pointer text-muted">{m.task_report_add_note()}</summary>
				<FormField label={m.task_report_note()} optional class="mt-2">
					<Textarea {...rep.fields.note.as('text')} rows={3} maxlength={1000} />
				</FormField>
			</details>
			<div class="flex flex-wrap gap-2">
				<Button type="submit" size="sm" variant="accent" class="grow" disabled={rep.pending > 0}>
					{m.task_report()} →
				</Button>
				<Button
					type="submit"
					size="sm"
					variant="ghost"
					tone="danger"
					form="{uid}-release-{shift.id}"
					disabled={rel.pending > 0}
				>
					{m.task_give_back()}
				</Button>
			</div>
		</form>
		<!-- the give-back form sits outside the report form; its button above points here -->
		<form
			id="{uid}-release-{shift.id}"
			{...rel.enhance(async ({ submit }) => {
				if (await submit()) toast(m.task_released_toast());
			})}
		>
			<input {...rel.fields.shiftId.as('hidden', shift.id)} />
		</form>
		{#each [...(rep.fields.issues() ?? []), ...(rel.fields.issues() ?? [])] as issue (issue.message)}
			<p role="alert" class="mt-2 text-small font-semibold text-danger">
				{errorMessage(issue.message)}
			</p>
		{/each}
	{/if}
{/snippet}

<a href={resolve('/tasks')} class="inline-flex items-center gap-1.5 text-small font-semibold">
	<ArrowLeft class="size-4" strokeWidth={2} aria-hidden="true" />
	{m.tasks_back()}
</a>

<!-- head: photo left on wide screens, title and facts beside it -->
<div
	class="mt-4 grid gap-x-8 gap-y-5 md:grid-cols-[minmax(0,18.75rem)_1fr] md:grid-rows-[auto_1fr]"
>
	<div class="md:col-start-2">
		<div class="flex flex-wrap gap-1.5">
			{#if task.urgent}<Badge tone="attention">{m.task_urgent()}</Badge>{/if}
			{#if task.summary.together}<Badge tone="success">{m.task_together()}</Badge>{/if}
			{#each task.categories as c (c.id)}<Badge outline>{c.name}</Badge>{/each}
		</div>
		<h1 class="mt-2.5">{task.title}</h1>
		<div class="mt-2.5 flex flex-wrap items-baseline justify-between gap-3">
			<p class="font-semibold">{formatWhenLong(task)}</p>
			<p class="text-h3 font-semibold whitespace-nowrap">{repros}</p>
		</div>
	</div>
	<Thumb
		size="lg"
		class="md:col-start-1 md:row-span-2 md:row-start-1 md:aspect-3/4 md:h-auto md:w-full"
		seed={task.seriesId ?? task.id}
		src={task.image && mediaUrl(task.image.id, 'large')}
		alt={task.image?.alt}
	/>
	<dl
		class="grid content-start gap-x-6 gap-y-2.5 text-small sm:grid-cols-[max-content_1fr] md:col-start-2"
	>
		{#each facts as [label, value] (label)}
			<dt class="font-semibold text-muted">{label}</dt>
			<dd class="whitespace-pre-line">{value}</dd>
		{/each}
	</dl>
</div>

{#if task.descriptionHtml}
	<section class="mt-10 max-w-3xl" aria-labelledby="description-heading">
		<h2 id="description-heading">{m.task_description()}</h2>
		<div class="mt-3"><RichText html={task.descriptionHtml} /></div>
	</section>
{/if}

{#if task.links.length > 0}
	<section class="mt-8 max-w-3xl" aria-labelledby="links-heading">
		<h2 id="links-heading" class="text-h3">{m.task_links_title()}</h2>
		<ul class="mt-2 grid gap-3">
			{#each task.links as link (link.key)}
				{@const t = link.target}
				<li class="border-l-4 border-area-qual pl-3">
					{#if t.kind === 'builtin'}
						<a href={resolve('/wiki/[slug]', { slug: t.slug })} class="font-semibold"
							>{link.title}</a
						>
						{#if link.preview}<p class="mt-0.5 text-small text-muted">{link.preview}</p>{/if}
					{:else if t.kind === 'provider'}
						<a
							href={resolve('/wiki/ext/[provider]/[ref]', { provider: t.provider, ref: t.ref })}
							class="font-semibold">{link.title}</a
						>
						{#if t.label}<p class="mt-0.5 text-small text-muted">{t.label}</p>{/if}
					{:else if t.kind === 'url'}
						<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
						<a href={t.url} target="_blank" rel="noopener noreferrer" class="font-semibold">
							{link.title}
							<ExternalLink class="inline size-3.5" strokeWidth={2} aria-hidden="true" />
							<span class="sr-only">{m.link_opens_new_tab()}</span>
						</a>
						<p class="mt-0.5 text-small text-muted">{t.host}</p>
					{:else}
						<span class="font-semibold text-muted">{link.title}</span>
						<p class="mt-0.5 text-small text-muted">{m.wiki_link_unavailable()}</p>
					{/if}
				</li>
			{/each}
		</ul>
	</section>
{/if}

<section class="mt-10 max-w-3xl" aria-labelledby="shifts-heading">
	<h2 id="shifts-heading">{m.task_shifts_title()}</h2>
	{#if task.selfService}
		<p class="mt-2 border-l-4 border-area-commons pl-3 text-small">{m.task_self_service_info()}</p>
	{/if}
	{#if task.summary.parallel > 1}
		<p class="mt-2 text-small text-muted">{m.task_parallel({ count: task.summary.parallel })}</p>
	{/if}
	<ul class="mt-3 grid gap-3">
		{#each task.shifts as shift, i (shift.id)}
			<li
				class={['border bg-paper p-4', shift.mine ? 'border-2 border-ink bg-sunken' : 'border-ink']}
			>
				<div class="flex items-start justify-between gap-3">
					<div>
						<p>
							<span class="font-semibold">{m.task_shift_n({ n: i + 1 })}</span>
							<span class="text-small text-muted">
								· {formatShiftTime(shift)} · {formatHours(shift.hoursTenths)}
							</span>
						</p>
						<p class="mt-1.5 text-small">
							{#if shift.mine}
								<span class="font-semibold">{m.task_shift_you()}</span>
							{:else if shift.status === 'open'}
								<span class="text-muted">{m.task_shift_still_free()}</span>
							{:else}
								{personName(shift)}
							{/if}
						</p>
					</div>
					<span class="text-h3 font-semibold">{formatRepros(shift.hoursTenths)}</span>
				</div>
				{#if shift.mine}
					{@render ownShift(shift)}
				{:else if shift.status === 'open' && !mine}
					<div class="mt-3">
						{@render takeForm(
							shift.id,
							`${formatWhen(task)}, ${formatShiftTime(shift)}`,
							m.task_take_shift()
						)}
					</div>
				{/if}
			</li>
		{/each}
	</ul>
	{#if others.length > 0}
		<p class="mt-3 text-small text-muted">
			{m.task_already_on_it({ names: others.map(personName).join(', ') })}
		</p>
	{/if}
</section>

{#if task.series}
	<section class="mt-10 max-w-3xl" aria-labelledby="dates-heading">
		<h2 id="dates-heading">{m.task_more_dates()}</h2>
		<p class="mt-2 text-small text-muted">
			{m.task_more_dates_intro({ rule: ruleText(task.series.rule) })}
		</p>
		<ul class="mt-3 border-t border-ink">
			{#each task.series.dates as d (d.taskId)}
				{@render seriesDate(d)}
			{/each}
		</ul>
		<p class="mt-2.5 text-tiny text-muted">{m.task_more_dates_hint()}</p>
	</section>
{/if}

{#snippet seriesDate(d: SeriesDate)}
	{@const names = d.people.map((p) => p.name ?? (p.guest ? m.action_guest() : '—'))}
	<li class="flex flex-wrap items-center justify-between gap-3 border-b border-hair py-3">
		<div>
			{#if d.taskId === task.id}
				<span class="font-semibold">{formatWhenLong(d)}</span>
				<Badge tone="neutral" class="ml-1">{m.task_this_date()}</Badge>
			{:else}
				<a href={resolve('/tasks/[id]', { id: d.taskId })} class="font-semibold"
					>{formatWhenLong(d)}</a
				>
			{/if}
			<p class="text-tiny text-muted">
				{d.free > 0
					? m.task_places_free({ free: d.free, total: d.total })
					: m.task_places_full()}{names.length ? ` · ${names.join(', ')}` : ''}
			</p>
		</div>
		{#if d.mine}
			<Badge tone="success">{m.task_you_are_in()}</Badge>
		{:else if d.firstFreeShiftId && d.taskId !== task.id}
			{@render takeForm(d.firstFreeShiftId, formatWhen(d), m.task_take_date(), false)}
		{:else if !d.firstFreeShiftId}
			<span class="text-tiny text-muted">{m.task_date_full()}</span>
		{/if}
	</li>
{/snippet}

<hr class="mt-10 max-w-3xl border-hair" />
<div class="mt-5 grid max-w-md gap-2">
	{#if mine}
		<form {...chatForm}>
			<input {...chatForm.fields.taskId.as('hidden', task.id)} />
			<Button type="submit" block>{m.task_chat_all()}</Button>
		</form>
		<p class="text-tiny text-muted">
			{others.length === 0
				? m.task_chat_hint_alone()
				: others.length === 1
					? m.task_chat_hint_one()
					: m.task_chat_hint_others({ count: others.length })}
		</p>
	{/if}
	<Button variant="ghost" block href={`${resolve('/messages/admins')}?task=${task.id}`}>
		{m.task_ask_admins()}
	</Button>
	<p class="text-tiny text-muted">{m.task_ask_admins_hint()}</p>
</div>

<Modal
	open={confirmFor !== null}
	onOpenChange={(open) => {
		if (!open) confirmFor = null;
	}}
	title={m.task_take_confirm_title()}
	description={m.task_take_confirm_text({ when: confirmWhen })}
>
	{#snippet actions()}
		<Button variant="ghost" onclick={() => (confirmFor = null)}>{m.ui_cancel()}</Button>
		<Button type="submit" form={confirmFor ? formId(confirmFor) : undefined}>{m.task_take()}</Button
		>
	{/snippet}
</Modal>
