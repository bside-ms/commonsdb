/*
 * Admin task management as remote functions.
 *
 * query → read, called with `await` in components; runs on the server
 *         during SSR, then over fetch when its arguments change.
 * form  → write, spread onto a <form>. Works without JS (plain POST);
 *         with JS it submits in place and refreshes the queries on the page.
 *
 * Every function starts with requireAdmin(): remote functions have their
 * own URLs, so the /admin guard in hooks.server.ts doesn't cover them.
 * Validation and category scope live in core; this file only translates.
 */
import { error, redirect } from '@sveltejs/kit';
import { form, query } from '$app/server';
import * as v from 'valibot';
import {
	convertSuggestion,
	createTask,
	deleteTask,
	duplicateTask,
	getTaskForAdmin,
	listAssignableCategories,
	listKnowledgeProviders,
	listManageableCategories,
	listTasksForAdmin,
	publishTask,
	releaseShift,
	restoreTask,
	searchWiki,
	TaskDraftInput,
	TaskInput,
	unpublishTask,
	updateTask,
	ValidationError
} from '@commonsdb/core';
import { toHtml } from '@commonsdb/richtext';
import { db } from '#lib/server/services.ts';
import { requireAdmin, toFormIssues, toHttpError } from '#lib/server/guards.ts';
import { topUpSeries } from '#lib/server/series.ts';
import { withImage } from '#lib/server/template-image.ts';
import type { TemplateFormData } from './template.ts';

// ---- reads ----------------------------------------------------------------

const Id = v.pipe(v.string(), v.uuid());

/** Categories this admin manages (all of them for superadmins): list filters. */
export const manageableCategories = query(async () => listManageableCategories(db, requireAdmin()));

/** Every category, own ones flagged: the task and series forms. */
export const assignableCategories = query(async () =>
	listAssignableCategories(db, requireAdmin()).catch(toHttpError)
);

export const adminTasks = query(
	v.object({
		q: v.optional(v.string()),
		superCategoryIds: v.optional(v.array(v.string())),
		categoryIds: v.optional(v.array(v.string())),
		onlyOnce: v.optional(v.boolean()),
		mine: v.optional(v.boolean()),
		deleted: v.optional(v.boolean())
	}),
	async (filter) => {
		const actor = requireAdmin();
		await topUpSeries();
		// straight from the URL: core drops ids that aren't uuids
		return listTasksForAdmin(db, actor, filter).catch(toHttpError);
	}
);

/** One task for the edit page, with its description pre-rendered. */
export const adminTask = query(Id, async (id) => {
	const task = await getTaskForAdmin(db, requireAdmin(), id).catch(toHttpError);
	return { ...task, descriptionHtml: toHtml('description', task.description) };
});

/**
 * Search for the link picker of the task and series forms: our wiki and
 * every connected one, in parallel. A source that fails or is slow shows
 * as `failed`, the others still answer.
 */
export const linkSearch = query(v.string(), async (q) => {
	requireAdmin();
	if (q.trim().length < 2) return [];
	const plain = (s: string | null) => s?.replace(/[«»]/g, '') ?? null;

	const builtin = searchWiki(db, q, 8).then((hits) => ({
		provider: 'builtin',
		label: null as string | null,
		failed: false,
		hits: hits.map((h) => ({ key: `builtin:${h.id}`, title: h.title, snippet: plain(h.snippet) }))
	}));
	const external = listKnowledgeProviders().map((p) =>
		p.search(q, 8).then(
			(hits) => ({
				provider: p.id,
				label: p.label ?? p.id,
				failed: false,
				hits: hits.map((h) => ({
					key: `${p.id}:${h.ref}`,
					title: h.title,
					snippet: plain(h.snippet)
				}))
			}),
			() => ({ provider: p.id, label: p.label ?? p.id, failed: true, hits: [] })
		)
	);
	return Promise.all([builtin, ...external]);
});

// ---- writes ---------------------------------------------------------------

/**
 * The fields the task form posts. 'unchecked' means: no schema here, the
 * type only shapes `fields.*` for the component. core's TaskInput is the
 * one place that validates (and turns "1,5" into 15 tenths).
 */
export type TaskFormData = TemplateFormData & {
	id?: string;
	/**
	 * Which button: 'draft' saves as (or keeps) a draft, 'publish' saves a
	 * draft and puts it online. Missing = the plain button: create
	 * published, or save a published task.
	 */
	intent?: 'draft' | 'publish';
	/** Set when the form converts a suggestion. */
	suggestionId?: string;
	whenKind: 'date' | 'range';
	startsOn: string;
	endsOn?: string;
};

/** One shift row: id for existing shifts, '' for new ones; times '' = none. */
export type ShiftFormData = {
	id: string;
	startsTime: string;
	endsTime: string;
	hours: string;
};

/**
 * Create (no id) or update (with id). Back to the list on success: to
 * "Entwürfe" for drafts. Drafts (docs/task-drafts.md) are validated by
 * core with the draft rules; "Veröffentlichen" saves first, then
 * publishes, so a missing category comes back as a field error on the
 * form that's still filled in.
 */
export const saveTask = form(
	'unchecked',
	async ({ id, suggestionId, intent: postedIntent, ...posted }: TaskFormData) => {
		const actor = requireAdmin();
		if (id !== undefined && !v.is(Id, id)) error(400, 'task_not_found');
		if (suggestionId !== undefined && !v.is(Id, suggestionId)) error(400, 'suggestion_not_found');
		const intent =
			postedIntent === 'draft' || postedIntent === 'publish' ? postedIntent : undefined;
		// any intent means a draft is involved: only then may categories be missing
		const draftRules = intent !== undefined && !suggestionId;
		try {
			const input = await withImage(actor, posted, draftRules ? TaskDraftInput : TaskInput);
			if (id) {
				await updateTask(db, actor, id, input);
				if (intent === 'publish') await publishTask(db, actor, id);
			} else if (suggestionId) await convertSuggestion(db, actor, suggestionId, input);
			else await createTask(db, actor, input, { draft: intent === 'draft' });
		} catch (e) {
			toFormIssues(e);
		}
		if (suggestionId) redirect(303, '/admin/suggestions');
		redirect(303, intent === 'draft' ? '/admin/tasks?tab=draft' : '/admin/tasks');
	}
);

/**
 * The small row actions only post an id, so they get a real schema: a
 * malformed id is rejected by SvelteKit before our code runs. Compare
 * saveTask, where core does the validating.
 */
const ById = v.object({ id: Id });

/** Copy (a draft, see core), then open it: usually the date needs changing next. */
export const duplicate = form(ById, async ({ id }) => {
	const copyId = await duplicateTask(db, requireAdmin(), id).catch(toFormIssues);
	redirect(303, `/admin/tasks/${copyId}`);
});

export const remove = form(ById, async ({ id }) => {
	await deleteTask(db, requireAdmin(), id).catch(toFormIssues);
	return { done: true };
});

/**
 * "Veröffentlichen" from the list or the edit page's header. If something
 * required is missing, open the draft: its "Fehlt noch" box says what.
 */
export const publish = form(ById, async ({ id }) => {
	try {
		await publishTask(db, requireAdmin(), id);
	} catch (e) {
		if (e instanceof ValidationError) redirect(303, `/admin/tasks/${id}`);
		toFormIssues(e);
	}
	return { done: true };
});

/** Back to drafts: only while nobody is on a shift (core checks). */
export const unpublish = form(ById, async ({ id }) => {
	await unpublishTask(db, requireAdmin(), id).catch(toFormIssues);
	return { done: true };
});

export const restore = form(ById, async ({ id }) => {
	await restoreTask(db, requireAdmin(), id).catch(toFormIssues);
	return { done: true };
});

/** Take the assignee off a shift; it is open for everyone again. */
export const releaseAssignee = form(ById, async ({ id }) => {
	await releaseShift(db, requireAdmin(), id).catch(toFormIssues);
	return { done: true };
});
