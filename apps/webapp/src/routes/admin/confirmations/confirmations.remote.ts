/*
 * The confirmation queue. requireAdmin() on every function: remote
 * functions have their own URLs, the /admin guard doesn't cover them.
 * Scope (categories, own shifts) is decided in core.
 */
import { form, query } from '$app/server';
import * as v from 'valibot';
import {
	confirmShift,
	countConfirmations,
	listConfirmations,
	sendBackShift
} from '@commonsdb/core';
import { db } from '#lib/server/services.ts';
import { requireAdmin, toFormIssues, toHttpError } from '#lib/server/guards.ts';

const Id = v.pipe(v.string(), v.uuid());

/** `mine`: only the admin's own areas (the page's default when they have some). */
export const confirmations = query(v.object({ mine: v.boolean() }), async ({ mine }) =>
	listConfirmations(db, requireAdmin(), { mine }).catch(toHttpError)
);

/** Reported shifts this admin can confirm: nav badge and the task list banner. */
export const confirmationCount = query(async () => countConfirmations(db, requireAdmin()));

export const confirm = form(
	v.object({ shiftId: Id, hours: v.string(), note: v.optional(v.string()) }),
	async ({ shiftId, ...input }) => {
		await confirmShift(db, requireAdmin(), shiftId, input).catch(toFormIssues);
		return { done: true };
	}
);

export const sendBack = form(
	v.object({ shiftId: Id, note: v.optional(v.string()) }),
	async ({ shiftId, ...input }) => {
		await sendBackShift(db, requireAdmin(), shiftId, input).catch(toFormIssues);
		return { done: true };
	}
);
