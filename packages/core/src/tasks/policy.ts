import { eq } from 'drizzle-orm';
import type { Db } from '@commonsdb/db';
import { capability } from '@commonsdb/db/schema';
import { DomainError } from '../errors.ts';
import { isAdmin, isSuperadmin, type Actor } from '../roles.ts';

/** 'all', or a list of category ids. */
export type CategoryScope = 'all' | string[];

/*
 * Two different questions (ROADMAP, "Admins see everything"):
 *
 * - What may an admin do? Everything: every admin sees and edits every
 *   task, series, suggestion and confirmation (`manageableCategories`,
 *   `canManageAny`). Superadmin-only pages stay superadmin-only.
 * - What is an admin responsible for? Their capabilities
 *   (`responsibleCategories`). That only decides where they get extra
 *   attention: default filters, nav badges, the waiting banner, later
 *   notifications. An admin without capabilities (and every superadmin)
 *   is responsible for everything, so nothing slips past them.
 */

/** What the actor may manage: everything for admins, nothing for members. */
export async function manageableCategories(_db: Db, actor: Actor): Promise<CategoryScope> {
	return isAdmin(actor) ? 'all' : [];
}

/**
 * Where the actor gets the extra attention: their capabilities, or
 * everything when they have none (and for superadmins). Nothing for members.
 */
export async function responsibleCategories(db: Db, actor: Actor): Promise<CategoryScope> {
	if (!isAdmin(actor)) return [];
	if (isSuperadmin(actor)) return 'all';
	const rows = await db
		.select({ id: capability.categoryId })
		.from(capability)
		.where(eq(capability.userId, actor.id));
	return rows.length ? rows.map((r) => r.id) : 'all';
}

/** Is the actor responsible for one of these categories (capabilities only)? */
export async function isResponsibleFor(db: Db, actor: Actor, categoryIds: string[]) {
	const scope = await responsibleCategories(db, actor);
	return scope === 'all' || categoryIds.some((id) => scope.includes(id));
}

/** May the actor manage something in these categories? Every admin may. */
export async function canManageAny(_db: Db, actor: Actor, _categoryIds: string[]) {
	return isAdmin(actor);
}

/** Throws 'forbidden' unless the actor is an admin. */
export async function assertManagesAny(db: Db, actor: Actor, categoryIds: string[]) {
	if (!(await canManageAny(db, actor, categoryIds))) throw new DomainError('forbidden');
}
