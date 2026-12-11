/*
 * Guest credit (slice 12b). On an Aktion, people without an account can
 * do tasks; whoever runs the day confirms the work and hands out a code.
 * The repros are credited when someone redeems it (or an admin assigns
 * it). Codes run out after CLAIM_VALID_MONTHS; admins can still assign.
 */
import { and, desc, eq, isNull, sql, type SQL } from 'drizzle-orm';
import type { Db } from '@commonsdb/db';
import { action, profile, shift, shiftClaim, task } from '@commonsdb/db/schema';
import { DomainError } from '../errors.ts';
import { isAdmin, type Actor } from '../roles.ts';
import { parse } from '../validation.ts';
import { isActionLead } from '../actions/service.ts';
import { canManageAny, manageableCategories } from '../tasks/policy.ts';
import { assertManagesTask, taskCategoryIds, taskInCategories } from '../tasks/categories.ts';
import { localToday } from '../tasks/shifts.ts';
import { confirmGuestShift, creditGuestShift } from '../tasks/guest-shifts.ts';
import { isLeadInWindow } from '../actions/service.ts';
import { hashCode, newClaimCode } from './code.ts';
import { AssignClaimInput, CLAIM_VALID_MONTHS, GuestWorkInput, RedeemInput } from './schema.ts';

const expiry = () => sql`now() + ${`${CLAIM_VALID_MONTHS} months`}::interval`;

// ---- who may record ---------------------------------------------------------

/** Admin of one of the task's categories, or a lead of its published Aktion in the lead window. */
async function canRecordForTask(db: Db, actor: Actor, taskId: string, today: string) {
	const t = await db.query.task.findFirst({
		where: eq(task.id, taskId),
		columns: { deletedAt: true, publishedAt: true, actionId: true }
	});
	// a draft counts as not there: nobody works on it yet
	if (!t || t.deletedAt || !t.publishedAt) throw new DomainError('task_not_found');
	if (await canManageAny(db, actor, await taskCategoryIds(db, taskId))) return true;
	return t.actionId !== null && isLeadInWindow(db, actor, t.actionId, today);
}

/**
 * For the Aktion page: show "Gast eintragen"? Admins: yes (category is
 * checked per task). Leads: on the day until LEAD_DAYS_AFTER.
 */
export async function canRecordGuestsForAction(
	db: Db,
	actor: Actor,
	actionId: string,
	{ today = localToday() }: { today?: string } = {}
) {
	return isAdmin(actor) || isLeadInWindow(db, actor, actionId, today);
}

// ---- recording --------------------------------------------------------------

/** Confirm guest work on a task and issue its code. The code is only returned here. */
export async function recordGuestWork(
	db: Db,
	actor: Actor,
	input: unknown,
	{ today = localToday() }: { today?: string } = {}
): Promise<{ code: string; expiresAt: Date }> {
	const { taskId, hours, guestName } = parse(GuestWorkInput, input);
	if (!(await canRecordForTask(db, actor, taskId, today))) throw new DomainError('forbidden');

	const code = newClaimCode();
	return db.transaction(async (tx) => {
		const shiftId = await confirmGuestShift(tx, { taskId, hoursTenths: hours, actorId: actor.id });
		const [claim] = await tx
			.insert(shiftClaim)
			.values({
				shiftId,
				codeHash: hashCode(code),
				guestName,
				expiresAt: expiry(),
				createdBy: actor.id
			})
			.returning({ expiresAt: shiftClaim.expiresAt });
		return { code, expiresAt: claim.expiresAt };
	});
}

// ---- redeeming --------------------------------------------------------------

export type RedeemResult = { taskId: string; taskTitle: string; hoursTenths: number };

async function claimInto(
	db: Db,
	c: { id: string; shiftId: string; createdBy: string },
	userId: string
) {
	await db.transaction(async (tx) => {
		const [row] = await tx
			.update(shiftClaim)
			.set({ claimedBy: userId, claimedAt: new Date() })
			.where(and(eq(shiftClaim.id, c.id), isNull(shiftClaim.claimedAt)))
			.returning({ id: shiftClaim.id });
		if (!row) throw new DomainError('claim_used');
		await creditGuestShift(tx, { shiftId: c.shiftId, userId, confirmedBy: c.createdBy });
	});
}

/** A member redeems a code: the shift becomes theirs and is credited. */
export async function redeemGuestCode(db: Db, actor: Actor, input: unknown): Promise<RedeemResult> {
	const { code } = parse(RedeemInput, input);
	const [c] = await db
		.select({
			id: shiftClaim.id,
			shiftId: shiftClaim.shiftId,
			createdBy: shiftClaim.createdBy,
			expiresAt: shiftClaim.expiresAt,
			claimedAt: shiftClaim.claimedAt,
			taskId: task.id,
			taskTitle: task.title,
			hoursTenths: shift.hoursTenths
		})
		.from(shiftClaim)
		.innerJoin(shift, eq(shift.id, shiftClaim.shiftId))
		.innerJoin(task, eq(task.id, shift.taskId))
		.where(eq(shiftClaim.codeHash, hashCode(code)));
	if (!c) throw new DomainError('claim_not_found');
	if (c.claimedAt) throw new DomainError('claim_used');
	if (c.expiresAt < new Date()) throw new DomainError('claim_expired');

	await claimInto(db, c, actor.id);
	return { taskId: c.taskId, taskTitle: c.taskTitle, hoursTenths: c.hoursTenths };
}

// ---- admins -----------------------------------------------------------------

export type GuestClaimItem = {
	id: string;
	guestName: string | null;
	hoursTenths: number;
	task: { id: string; title: string };
	actionTitle: string | null;
	createdBy: string | null;
	createdAt: Date;
	expiresAt: Date;
	claimedBy: string | null;
	claimedAt: Date | null;
	state: 'open' | 'expired' | 'claimed';
};

/** Claims in the admin's categories: open and expired first, then the latest claimed. */
export async function listGuestClaimsForAdmin(db: Db, actor: Actor): Promise<GuestClaimItem[]> {
	const scope = await manageableCategories(db, actor);
	if (scope !== 'all' && scope.length === 0) return [];
	const where: SQL[] = [];
	if (scope !== 'all') where.push(taskInCategories(db, scope));

	const creator = sql<
		string | null
	>`(select display_name from profile where user_id = ${shiftClaim.createdBy})`;
	const claimer = sql<
		string | null
	>`(select display_name from profile where user_id = ${shiftClaim.claimedBy})`;

	const rows = await db
		.select({
			id: shiftClaim.id,
			guestName: shiftClaim.guestName,
			hoursTenths: shift.hoursTenths,
			taskId: task.id,
			taskTitle: task.title,
			actionTitle: action.title,
			createdBy: creator,
			createdAt: shiftClaim.createdAt,
			expiresAt: shiftClaim.expiresAt,
			claimedBy: claimer,
			claimedAt: shiftClaim.claimedAt
		})
		.from(shiftClaim)
		.innerJoin(shift, eq(shift.id, shiftClaim.shiftId))
		.innerJoin(task, eq(task.id, shift.taskId))
		.leftJoin(action, eq(action.id, task.actionId))
		.where(where.length ? and(...where) : undefined)
		.orderBy(sql`${shiftClaim.claimedAt} is not null`, desc(shiftClaim.createdAt))
		.limit(200);

	const now = new Date();
	return rows.map((r) => ({
		id: r.id,
		guestName: r.guestName,
		hoursTenths: r.hoursTenths,
		task: { id: r.taskId, title: r.taskTitle },
		actionTitle: r.actionTitle,
		createdBy: r.createdBy,
		createdAt: r.createdAt,
		expiresAt: r.expiresAt,
		claimedBy: r.claimedBy,
		claimedAt: r.claimedAt,
		state: r.claimedAt ? 'claimed' : r.expiresAt < now ? 'expired' : 'open'
	}));
}

/** An unclaimed claim in a category the actor manages. */
async function loadManagedClaim(db: Db, actor: Actor, claimId: string) {
	const [c] = await db
		.select({
			id: shiftClaim.id,
			shiftId: shiftClaim.shiftId,
			createdBy: shiftClaim.createdBy,
			claimedAt: shiftClaim.claimedAt,
			taskId: shift.taskId
		})
		.from(shiftClaim)
		.innerJoin(shift, eq(shift.id, shiftClaim.shiftId))
		.innerJoin(task, eq(task.id, shift.taskId))
		.where(eq(shiftClaim.id, claimId));
	if (!c) throw new DomainError('claim_not_found');
	await assertManagesTask(db, actor, c.taskId);
	if (c.claimedAt) throw new DomainError('claim_used');
	return c;
}

/** Assign by hand, e.g. after the guest registered. Works after expiry too. */
export async function assignGuestClaim(db: Db, actor: Actor, claimId: string, input: unknown) {
	const { userId } = parse(AssignClaimInput, input);
	const c = await loadManagedClaim(db, actor, claimId);
	const member = await db.query.profile.findFirst({
		where: eq(profile.userId, userId),
		columns: { userId: true }
	});
	if (!member) throw new DomainError('user_not_found');
	await claimInto(db, c, userId);
}

/** Slip lost: a new code, valid for CLAIM_VALID_MONTHS again; the old one stops working. */
export async function reissueGuestCode(
	db: Db,
	actor: Actor,
	claimId: string
): Promise<{ code: string; expiresAt: Date }> {
	await loadManagedClaim(db, actor, claimId);
	const code = newClaimCode();
	const [row] = await db
		.update(shiftClaim)
		.set({ codeHash: hashCode(code), expiresAt: expiry() })
		.where(and(eq(shiftClaim.id, claimId), isNull(shiftClaim.claimedAt)))
		.returning({ expiresAt: shiftClaim.expiresAt });
	if (!row) throw new DomainError('claim_used');
	return { code, expiresAt: row.expiresAt };
}
