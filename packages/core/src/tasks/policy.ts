import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '@commonsdb/db';
import { capability } from '@commonsdb/db/schema';
import { DomainError } from '../errors.ts';
import { isAdmin, isSuperadmin, type Actor } from '../roles.ts';

/** 'all' for superadmins, otherwise the category ids from capabilities. */
export type CategoryScope = 'all' | string[];

export async function manageableCategories(db: Db, actor: Actor): Promise<CategoryScope> {
	if (isSuperadmin(actor)) return 'all';
	if (!isAdmin(actor)) return [];
	const rows = await db
		.select({ id: capability.categoryId })
		.from(capability)
		.where(eq(capability.userId, actor.id));
	return rows.map((r) => r.id);
}

/**
 * Does the actor manage at least one of these categories? A task in
 * several categories belongs to the admins of each of them.
 */
export async function canManageAny(db: Db, actor: Actor, categoryIds: string[]) {
	if (isSuperadmin(actor)) return true;
	if (!isAdmin(actor) || categoryIds.length === 0) return false;
	const row = await db.query.capability.findFirst({
		where: and(eq(capability.userId, actor.id), inArray(capability.categoryId, categoryIds)),
		columns: { userId: true }
	});
	return row !== undefined;
}

/** Throws 'forbidden' unless the actor manages one of these categories. */
export async function assertManagesAny(db: Db, actor: Actor, categoryIds: string[]) {
	if (!(await canManageAny(db, actor, categoryIds))) throw new DomainError('forbidden');
}
