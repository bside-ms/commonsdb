/*
 * Task drafts (docs/task-drafts.md).
 *
 * A draft is a task with `published_at` null. Every admin sees every
 * draft (policy.ts: admins manage everything); members and guests never
 * do. The one rule for "members may see it" is `liveTask`: every reader
 * that serves members or guests uses it instead of a bare deleted check.
 */
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import type { Db } from '@commonsdb/db';
import { shift, task } from '@commonsdb/db/schema';
import type { RichTextDoc } from '@commonsdb/richtext';
import { DomainError, ValidationError, type FieldErrors } from '../errors.ts';
import type { Actor } from '../roles.ts';
import { assertManagesTask, taskCategoryIds } from './categories.ts';
import { localToday } from './shifts.ts';

/** Not deleted and published: what members and guests may see. */
export const liveTask = and(isNull(task.deletedAt), isNotNull(task.publishedAt))!;

/**
 * What a draft still lacks ("Fehlt noch"). The first two block
 * publishing; place and description are only hints.
 */
export type DraftGap =
	'task_category_required' | 'task_date_past' | 'task_place_missing' | 'task_description_missing';

/** Gaps that stop publishing, and the form field each one belongs to. */
export const BLOCKING_GAPS: Partial<Record<DraftGap, string>> = {
	task_category_required: 'categoryIds',
	task_date_past: 'startsOn'
};

export const isBlocking = (gap: DraftGap) => gap in BLOCKING_GAPS;

/** Does the description hold any text? The editor may post an empty paragraph. */
function hasText(node: unknown): boolean {
	if (!node || typeof node !== 'object') return false;
	const n = node as { text?: unknown; content?: unknown };
	if (typeof n.text === 'string' && n.text.trim() !== '') return true;
	return Array.isArray(n.content) && n.content.some(hasText);
}

export function draftGaps(
	t: {
		categoryCount: number;
		place: string | null;
		description: RichTextDoc | null;
		startsOn: string;
		endsOn: string | null;
	},
	today: string
): DraftGap[] {
	const gaps: DraftGap[] = [];
	if (t.categoryCount === 0) gaps.push('task_category_required');
	// a draft left lying around: it needs a new date before it can go online
	if ((t.endsOn ?? t.startsOn) < today) gaps.push('task_date_past');
	if (!t.place) gaps.push('task_place_missing');
	if (!hasText(t.description)) gaps.push('task_description_missing');
	return gaps;
}

/**
 * Put a draft online. Blocking gaps come back as field errors, so the
 * app can open the form with them marked. Publishing a published task
 * changes nothing.
 */
export async function publishTask(
	db: Db,
	actor: Actor,
	taskId: string,
	{ today = localToday() }: { today?: string } = {}
) {
	const t = await db.query.task.findFirst({
		where: and(eq(task.id, taskId), isNull(task.deletedAt)),
		columns: { publishedAt: true, place: true, description: true, startsOn: true, endsOn: true }
	});
	if (!t) throw new DomainError('task_not_found');
	await assertManagesTask(db, actor, taskId);
	if (t.publishedAt) return;

	const categoryCount = (await taskCategoryIds(db, taskId)).length;
	const errors: FieldErrors = {};
	for (const gap of draftGaps({ ...t, categoryCount }, today)) {
		const field = BLOCKING_GAPS[gap];
		if (field) errors[field] = gap;
	}
	if (Object.keys(errors).length) throw new ValidationError(errors);

	await db
		.update(task)
		.set({ publishedAt: new Date() })
		.where(and(eq(task.id, taskId), isNull(task.publishedAt)));
}

/**
 * Take a published task back to drafts. Only while nobody is on it
 * (every shift open), and not for series occurrences, which follow
 * their series. The check and the update run in one transaction with
 * the shifts locked, so nobody can take a shift in between.
 */
export async function unpublishTask(db: Db, actor: Actor, taskId: string) {
	const t = await db.query.task.findFirst({
		where: and(eq(task.id, taskId), isNull(task.deletedAt)),
		columns: { publishedAt: true, seriesId: true }
	});
	if (!t) throw new DomainError('task_not_found');
	await assertManagesTask(db, actor, taskId);
	if (!t.publishedAt) return;
	if (t.seriesId) throw new DomainError('task_unpublish_series');

	await db.transaction(async (tx) => {
		const shifts = await tx
			.select({ status: shift.status })
			.from(shift)
			.where(eq(shift.taskId, taskId))
			.for('update');
		if (shifts.some((s) => s.status !== 'open')) throw new DomainError('task_unpublish_taken');
		await tx.update(task).set({ publishedAt: null }).where(eq(task.id, taskId));
	});
}

/** May this published task go back to drafts? Same rule as unpublishTask, for the UI. */
export const canUnpublish = (
	t: { publishedAt: Date | null; seriesId: string | null },
	shifts: { status: string }[]
) => t.publishedAt !== null && t.seriesId === null && shifts.every((s) => s.status === 'open');
