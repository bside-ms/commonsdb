/*
 * The member side of tasks: browse, read, take, give back.
 * Any signed-in member may call these; what they see is decided in core
 * (tasks with a free shift plus their own).
 */
import { form, query } from '$app/server';
import * as v from 'valibot';
import {
	countFreePlaces,
	getTaskForMember,
	listOwnShifts,
	listCategories,
	listTasksForMember,
	releaseShift,
	reportShift,
	takeShift
} from '@commonsdb/core';
import { toHtml } from '@commonsdb/richtext';
import { db } from '#lib/server/services.ts';
import { topUpSeries } from '#lib/server/series.ts';
import { requireActor, toFormIssues, toHttpError } from '#lib/server/guards.ts';

const Id = v.pipe(v.string(), v.uuid());

export const taskCategories = query(async () => {
	requireActor();
	return listCategories(db);
});

export const memberTasks = query(
	v.object({
		q: v.optional(v.string()),
		superCategoryIds: v.optional(v.array(v.string())),
		categoryIds: v.optional(v.array(v.string())),
		urgent: v.optional(v.boolean()),
		now: v.optional(v.boolean()),
		together: v.optional(v.boolean())
	}),
	async (filter) => {
		const actor = requireActor();
		await topUpSeries();
		// straight from the URL: core drops ids that aren't uuids
		return listTasksForMember(db, actor, filter, { collapseSeries: true }).catch(toHttpError);
	}
);

/** The member's taken and reported shifts (start page). */
export const ownShifts = query(async () => {
	const actor = requireActor();
	return listOwnShifts(db, actor).catch(toHttpError);
});

/** Free places overall, for the start page when the member holds nothing. */
export const freePlaces = query(async () => {
	requireActor();
	return countFreePlaces(db);
});

export const memberTask = query(Id, async (id) => {
	const task = await getTaskForMember(db, requireActor(), id).catch(toHttpError);
	return { ...task, descriptionHtml: toHtml('description', task.description) };
});

const ByShift = v.object({ shiftId: Id });

export const take = form(ByShift, async ({ shiftId }) => {
	await takeShift(db, requireActor(), shiftId).catch(toFormIssues);
	return { done: true };
});

export const release = form(ByShift, async ({ shiftId }) => {
	await releaseShift(db, requireActor(), shiftId).catch(toFormIssues);
	return { done: true };
});

export const report = form(
	v.object({ shiftId: Id, note: v.optional(v.string()) }),
	async ({ shiftId, note }) => {
		await reportShift(db, requireActor(), shiftId, { note }).catch(toFormIssues);
		return { done: true };
	}
);
