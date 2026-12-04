/*
 * Category management. Superadmin only. Validation, unique names and
 * "in use can't be deleted" live in core; this file only translates.
 */
import { error } from '@sveltejs/kit';
import { form, query } from '$app/server';
import * as v from 'valibot';
import {
	createCategory,
	createSuperCategory,
	deleteCategory,
	deleteSuperCategory,
	listCategoriesForManagement,
	renameSuperCategory,
	updateCategory
} from '@commonsdb/core';
import { db } from '#lib/server/services.ts';
import { requireSuperadmin, toFormIssues } from '#lib/server/guards.ts';

const Id = v.pipe(v.string(), v.uuid());

export const managedCategories = query(async () =>
	listCategoriesForManagement(db, requireSuperadmin())
);

/** New super category; `name` is checked in core. */
export const addSuperCategory = form('unchecked', async (posted: { name: string }) => {
	await createSuperCategory(db, requireSuperadmin(), posted).catch(toFormIssues);
	return { done: true };
});

export const renameSuper = form(
	'unchecked',
	async ({ id, ...posted }: { id: string; name: string }) => {
		if (!v.is(Id, id)) error(400, 'super_category_not_found');
		await renameSuperCategory(db, requireSuperadmin(), id, posted).catch(toFormIssues);
		return { done: true };
	}
);

export const removeSuper = form(v.object({ id: Id }), async ({ id }) => {
	await deleteSuperCategory(db, requireSuperadmin(), id).catch(toFormIssues);
	return { done: true };
});

/** New category in a super category (posted as a hidden field). */
export const addCategory = form(
	'unchecked',
	async (posted: { name: string; superCategoryId: string }) => {
		await createCategory(db, requireSuperadmin(), posted).catch(toFormIssues);
		return { done: true };
	}
);

/** Rename and/or move to another super category, in one form. */
export const saveCategory = form(
	'unchecked',
	async ({ id, ...posted }: { id: string; name: string; superCategoryId: string }) => {
		if (!v.is(Id, id)) error(400, 'category_not_found');
		await updateCategory(db, requireSuperadmin(), id, posted).catch(toFormIssues);
		return { done: true };
	}
);

export const removeCategory = form(v.object({ id: Id }), async ({ id }) => {
	await deleteCategory(db, requireSuperadmin(), id).catch(toFormIssues);
	return { done: true };
});
