/**
 * Categories of tasks and series (n:m), and the superadmin's category
 * management.
 *
 * A task has one to MAX_CATEGORIES categories, in form order. Every admin
 * of any of them manages the task: edits it, confirms its shifts. Saving
 * needs at least one category the actor manages, so nobody can lock
 * themselves out; the others may be any category (ROADMAP, "Tasks in
 * several categories").
 */
import * as v from 'valibot';
import { and, asc, count, eq, exists, inArray, ne, sql, type SQL } from 'drizzle-orm';
import type { Db } from '@commonsdb/db';
import {
	capability,
	category,
	superCategory,
	task,
	taskCategory,
	taskSeries,
	taskSeriesCategory
} from '@commonsdb/db/schema';
import { DomainError, ValidationError } from '../errors.ts';
import { assertSuperadmin, type Actor } from '../roles.ts';
import { parse } from '../validation.ts';
import { assertManagesAny } from './policy.ts';

/** At most this many categories per task or series. */
export const MAX_CATEGORIES = 3;

export type CategoryRef = { id: string; name: string };

/** Anything that can run queries: the db or a transaction. */
type Executor = Pick<Db, 'select' | 'insert' | 'update' | 'delete'>;

// ---- reading ---------------------------------------------------------------

/** Categories per task id, in form order. */
export async function categoriesOfTasks(
	db: Executor,
	taskIds: string[]
): Promise<Map<string, CategoryRef[]>> {
	const out = new Map<string, CategoryRef[]>();
	if (taskIds.length === 0) return out;
	const rows = await db
		.select({ ownerId: taskCategory.taskId, id: category.id, name: category.name })
		.from(taskCategory)
		.innerJoin(category, eq(category.id, taskCategory.categoryId))
		.where(inArray(taskCategory.taskId, taskIds))
		.orderBy(asc(taskCategory.position));
	for (const { ownerId, ...c } of rows) out.set(ownerId, [...(out.get(ownerId) ?? []), c]);
	return out;
}

/** Categories per series id, in form order. */
export async function categoriesOfSeries(
	db: Executor,
	seriesIds: string[]
): Promise<Map<string, CategoryRef[]>> {
	const out = new Map<string, CategoryRef[]>();
	if (seriesIds.length === 0) return out;
	const rows = await db
		.select({ ownerId: taskSeriesCategory.seriesId, id: category.id, name: category.name })
		.from(taskSeriesCategory)
		.innerJoin(category, eq(category.id, taskSeriesCategory.categoryId))
		.where(inArray(taskSeriesCategory.seriesId, seriesIds))
		.orderBy(asc(taskSeriesCategory.position));
	for (const { ownerId, ...c } of rows) out.set(ownerId, [...(out.get(ownerId) ?? []), c]);
	return out;
}

/** One task's category ids, in form order. */
export async function taskCategoryIds(db: Executor, taskId: string): Promise<string[]> {
	return (await categoriesOfTasks(db, [taskId])).get(taskId)?.map((c) => c.id) ?? [];
}

/** One series' category ids, in form order. */
export async function seriesCategoryIds(db: Executor, seriesId: string): Promise<string[]> {
	return (await categoriesOfSeries(db, [seriesId])).get(seriesId)?.map((c) => c.id) ?? [];
}

// ---- filters (for WHERE clauses on `task` / `task_series`) -------------------

/** The task (as joined in the outer query) is in one of these categories. */
export const taskInCategories = (db: Db, categoryIds: string[]): SQL =>
	exists(
		db
			.select({ one: sql`1` })
			.from(taskCategory)
			.where(and(eq(taskCategory.taskId, task.id), inArray(taskCategory.categoryId, categoryIds)))
	);

/** The task has a category under this super category. */
export const taskInSuperCategory = (db: Db, superCategoryId: string): SQL =>
	exists(
		db
			.select({ one: sql`1` })
			.from(taskCategory)
			.innerJoin(category, eq(category.id, taskCategory.categoryId))
			.where(and(eq(taskCategory.taskId, task.id), eq(category.superCategoryId, superCategoryId)))
	);

/** The task has a category under one of these super categories. */
export const taskInSuperCategories = (db: Db, superCategoryIds: string[]): SQL =>
	exists(
		db
			.select({ one: sql`1` })
			.from(taskCategory)
			.innerJoin(category, eq(category.id, taskCategory.categoryId))
			.where(
				and(eq(taskCategory.taskId, task.id), inArray(category.superCategoryId, superCategoryIds))
			)
	);

/** The series is in one of these categories. */
export const seriesInCategories = (db: Db, categoryIds: string[]): SQL =>
	exists(
		db
			.select({ one: sql`1` })
			.from(taskSeriesCategory)
			.where(
				and(
					eq(taskSeriesCategory.seriesId, taskSeries.id),
					inArray(taskSeriesCategory.categoryId, categoryIds)
				)
			)
	);

// ---- permissions --------------------------------------------------------------

/** Throws 'forbidden' unless the actor manages one of the task's categories. */
export async function assertManagesTask(db: Db, actor: Actor, taskId: string) {
	await assertManagesAny(db, actor, await taskCategoryIds(db, taskId));
}

/**
 * Categories for a task or series being saved: they must exist, and the
 * actor must manage at least one of them.
 */
export async function assertAssignable(db: Db, actor: Actor, categoryIds: string[]) {
	const found = await db
		.select({ id: category.id })
		.from(category)
		.where(inArray(category.id, categoryIds));
	if (found.length !== categoryIds.length) {
		throw new ValidationError({ categoryIds: 'category_not_found' });
	}
	await assertManagesAny(db, actor, categoryIds);
}

// ---- writing ---------------------------------------------------------------------

/** Replace a task's categories (inside the caller's transaction). */
export async function setTaskCategories(db: Executor, taskId: string, categoryIds: string[]) {
	await db.delete(taskCategory).where(eq(taskCategory.taskId, taskId));
	await db
		.insert(taskCategory)
		.values(categoryIds.map((categoryId, position) => ({ taskId, categoryId, position })));
}

/** Replace a series' categories (inside the caller's transaction). */
export async function setSeriesCategories(db: Executor, seriesId: string, categoryIds: string[]) {
	await db.delete(taskSeriesCategory).where(eq(taskSeriesCategory.seriesId, seriesId));
	await db
		.insert(taskSeriesCategory)
		.values(categoryIds.map((categoryId, position) => ({ seriesId, categoryId, position })));
}

/** A new occurrence gets the series' categories. */
export async function copySeriesCategories(db: Executor, seriesId: string, taskId: string) {
	await setTaskCategories(db, taskId, await seriesCategoryIds(db, seriesId));
}

// ---- management (superadmin) -------------------------------------------------------

const Name = (code: string) =>
	v.pipe(
		v.string(`${code}_required`),
		v.trim(),
		v.nonEmpty(`${code}_required`),
		v.maxLength(60, `${code}_too_long`)
	);

export const SuperCategoryInput = v.object({ name: Name('category_name') });

export const CategoryInput = v.object({
	name: Name('category_name'),
	superCategoryId: v.pipe(v.string('super_category_not_found'), v.uuid('super_category_not_found'))
});

export const RenameInput = v.object({ name: Name('category_name') });

export type ManagedCategory = CategoryRef & {
	/** Tasks (also deleted ones) and series using it. In use = can't be deleted. */
	tasks: number;
	series: number;
	/** Admins responsible for it. */
	admins: number;
};

export type ManagedSuperCategory = CategoryRef & { categories: ManagedCategory[] };

/** Everything, with usage counts, for the category page. */
export async function listCategoriesForManagement(
	db: Db,
	actor: Actor
): Promise<ManagedSuperCategory[]> {
	assertSuperadmin(actor);
	const supers = await db
		.select({ id: superCategory.id, name: superCategory.name })
		.from(superCategory)
		.orderBy(asc(superCategory.position), asc(superCategory.name));
	const usage = (table: typeof taskCategory | typeof taskSeriesCategory | typeof capability) =>
		db
			.select({ id: table.categoryId, n: count() })
			.from(table)
			.groupBy(table.categoryId)
			.then((rows) => new Map(rows.map((r) => [r.id, r.n])));
	const [cats, tasks, series, admins] = await Promise.all([
		db
			.select({ id: category.id, name: category.name, superId: category.superCategoryId })
			.from(category)
			.orderBy(asc(category.position), asc(category.name)),
		usage(taskCategory),
		usage(taskSeriesCategory),
		usage(capability)
	]);
	return supers.map((s) => ({
		...s,
		categories: cats
			.filter((c) => c.superId === s.id)
			.map((c) => ({
				id: c.id,
				name: c.name,
				tasks: tasks.get(c.id) ?? 0,
				series: series.get(c.id) ?? 0,
				admins: admins.get(c.id) ?? 0
			}))
	}));
}

/**
 * Still referenced: Postgres raises 23001 for ON DELETE RESTRICT and
 * 23503 for NO ACTION, however the driver wraps it.
 */
function isStillReferenced(e: unknown): boolean {
	for (let err = e; err && typeof err === 'object'; err = (err as { cause?: unknown }).cause) {
		const code = (err as { code?: unknown }).code;
		if (code === '23001' || code === '23503') return true;
	}
	return false;
}

async function assertSuperNameFree(db: Db, name: string, exceptId?: string) {
	const where = [sql`lower(${superCategory.name}) = lower(${name})`];
	if (exceptId) where.push(ne(superCategory.id, exceptId));
	const hit = await db.query.superCategory.findFirst({
		where: and(...where),
		columns: { id: true }
	});
	if (hit) throw new ValidationError({ name: 'category_name_taken' });
}

async function assertCategoryNameFree(
	db: Db,
	superCategoryId: string,
	name: string,
	exceptId?: string
) {
	const where = [
		eq(category.superCategoryId, superCategoryId),
		sql`lower(${category.name}) = lower(${name})`
	];
	if (exceptId) where.push(ne(category.id, exceptId));
	const hit = await db.query.category.findFirst({ where: and(...where), columns: { id: true } });
	if (hit) throw new ValidationError({ name: 'category_name_taken' });
}

const nextPosition = async (db: Db, table: typeof category | typeof superCategory, where?: SQL) => {
	const [r] = await db
		.select({ max: sql<number | null>`max(${table.position})` })
		.from(table)
		.where(where);
	return (r?.max ?? -1) + 1;
};

/** New super category, last in order. Returns its id. */
export async function createSuperCategory(db: Db, actor: Actor, input: unknown) {
	assertSuperadmin(actor);
	const { name } = parse(SuperCategoryInput, input);
	await assertSuperNameFree(db, name);
	const [s] = await db
		.insert(superCategory)
		.values({ name, position: await nextPosition(db, superCategory) })
		.returning({ id: superCategory.id });
	return s.id;
}

export async function renameSuperCategory(db: Db, actor: Actor, id: string, input: unknown) {
	assertSuperadmin(actor);
	const { name } = parse(RenameInput, input);
	await assertSuperNameFree(db, name, id);
	const [row] = await db
		.update(superCategory)
		.set({ name })
		.where(eq(superCategory.id, id))
		.returning({ id: superCategory.id });
	if (!row) throw new DomainError('super_category_not_found');
}

/** Only empty super categories can go: move or delete their categories first. */
export async function deleteSuperCategory(db: Db, actor: Actor, id: string) {
	assertSuperadmin(actor);
	try {
		const [row] = await db
			.delete(superCategory)
			.where(eq(superCategory.id, id))
			.returning({ id: superCategory.id });
		if (!row) throw new DomainError('super_category_not_found');
	} catch (e) {
		if (isStillReferenced(e)) throw new DomainError('super_category_not_empty');
		throw e;
	}
}

/** New category, last in its super category. Returns its id. */
export async function createCategory(db: Db, actor: Actor, input: unknown) {
	assertSuperadmin(actor);
	const { name, superCategoryId } = parse(CategoryInput, input);
	const parent = await db.query.superCategory.findFirst({
		where: eq(superCategory.id, superCategoryId),
		columns: { id: true }
	});
	if (!parent) throw new ValidationError({ superCategoryId: 'super_category_not_found' });
	await assertCategoryNameFree(db, superCategoryId, name);
	const [c] = await db
		.insert(category)
		.values({
			name,
			superCategoryId,
			position: await nextPosition(db, category, eq(category.superCategoryId, superCategoryId))
		})
		.returning({ id: category.id });
	return c.id;
}

/** Rename and/or move to another super category (it goes last there). */
export async function updateCategory(db: Db, actor: Actor, id: string, input: unknown) {
	assertSuperadmin(actor);
	const { name, superCategoryId } = parse(CategoryInput, input);
	const current = await db.query.category.findFirst({
		where: eq(category.id, id),
		columns: { superCategoryId: true }
	});
	if (!current) throw new DomainError('category_not_found');
	const parent = await db.query.superCategory.findFirst({
		where: eq(superCategory.id, superCategoryId),
		columns: { id: true }
	});
	if (!parent) throw new ValidationError({ superCategoryId: 'super_category_not_found' });
	await assertCategoryNameFree(db, superCategoryId, name, id);
	const moved = superCategoryId !== current.superCategoryId;
	await db
		.update(category)
		.set({
			name,
			superCategoryId,
			...(moved && {
				position: await nextPosition(db, category, eq(category.superCategoryId, superCategoryId))
			})
		})
		.where(eq(category.id, id));
}

/**
 * Delete an unused category. Used by a task (deleted ones too) or a
 * series: 'category_in_use'; rename or move it instead. Capabilities on
 * it go with it, a suggestion's guess falls back to "no category".
 */
export async function deleteCategory(db: Db, actor: Actor, id: string) {
	assertSuperadmin(actor);
	try {
		const [row] = await db
			.delete(category)
			.where(eq(category.id, id))
			.returning({ id: category.id });
		if (!row) throw new DomainError('category_not_found');
	} catch (e) {
		if (isStillReferenced(e)) throw new DomainError('category_in_use');
		throw e;
	}
}
