import {
	and,
	asc,
	desc,
	eq,
	exists,
	ilike,
	inArray,
	isNotNull,
	isNull,
	ne,
	or,
	sql,
	type SQL
} from 'drizzle-orm';
import type { Db } from '@commonsdb/db';
import {
	capability,
	category,
	profile,
	shift,
	superCategory,
	task,
	taskSeries,
	user,
	type ShiftStatus,
	type WhenKind,
	shiftClaim
} from '@commonsdb/db/schema';
import { DomainError, ValidationError, type FieldErrors } from '../errors.ts';
import {
	listLinks,
	listTaskLinks,
	setLinks,
	type LinkView,
	type TaskLink,
	type LinkInput
} from '../knowledge/links.ts';
import { assertSuperadmin, type Actor } from '../roles.ts';
import { assertUsableImage } from './images.ts';
import type { SeriesRule } from './series/rule.ts';
import { parse } from '../validation.ts';
import {
	assertManagesAny,
	canManageAny,
	manageableCategories,
	responsibleCategories
} from './policy.ts';
import {
	assertAssignable,
	assertManagesTask,
	categoriesOfTasks,
	setTaskCategories,
	taskCategoryIds,
	taskInCategories,
	taskInSuperCategories,
	type CategoryRef
} from './categories.ts';
import {
	AdminTaskFilter,
	ReportInput,
	TaskDraftInput,
	TaskFilter,
	TaskInput,
	type ShiftData,
	type TaskData
} from './schema.ts';
import {
	byWindow,
	hhmm,
	isDoableNow,
	isTogether,
	localToday,
	parallelCount,
	adminTaskState,
	type AdminTaskState,
	type ShiftWindow
} from './shifts.ts';
import { isPublishedAction } from '../actions/service.ts';
import { canUnpublish, draftGaps, liveTask, type DraftGap } from './drafts.ts';

// ---------------------------------------------------------------------------
// Read models. Services return these shapes, never raw rows, so routes only
// see what they're allowed to show (e.g. members never get assignee ids).
// ---------------------------------------------------------------------------

export type CategoryGroup = {
	id: string;
	name: string;
	categories: { id: string; name: string }[];
};

/** A shift's time window as read models hand it out ('HH:MM'). */
export type ShiftTimes = ShiftWindow;

/** What the member list needs to know about a task's shifts. */
export type ShiftSummary = {
	total: number;
	free: number;
	/** Most shifts running at the same time. */
	parallel: number;
	together: boolean;
	doableNow: boolean;
	/** Smallest and largest hours on offer, for "1–2 Std." */
	hoursTenths: { min: number; max: number };
	/** The actor's own shift on this task (at most one), until confirmed. */
	mine: { id: string; status: ShiftStatus; hoursTenths: number } | null;
};

/** A task's photo: the upload to show (`/media/<id>/<variant>`) and its alt text. */
export type TaskImage = { id: string; alt: string | null };

export type TaskListItem = {
	id: string;
	title: string;
	urgent: boolean;
	place: string | null;
	whenKind: WhenKind;
	startsOn: string;
	endsOn: string | null;
	/** One or more, in the order the admin picked them. */
	categories: CategoryRef[];
	/** null: the app shows a placeholder. */
	image: TaskImage | null;
	/** Occurrence of a series (slice 5); occurrences share a look. */
	seriesId: string | null;
	/** Marked for an Aktion (slice 12a). */
	actionId: string | null;
	shifts: ShiftSummary;
};

/**
 * One shift on the member detail page. Names of the people on a task are
 * visible to everyone who may open it: they meet at the shift anyway
 * (ROADMAP, slice 4). Notes only for the actor's own shift.
 */
export type MemberShift = ShiftTimes & {
	id: string;
	hoursTenths: number;
	status: ShiftStatus;
	mine: boolean;
	assigneeName: string | null;
	guest: boolean;
	notes: { report: string | null; sentBack: string | null } | null;
};

export type TaskDetail = Omit<TaskListItem, 'shifts'> & {
	description: TaskData['description'];
	selfService: boolean;
	contact: string | null;
	bring: string | null;
	physicalDemands: string | null;
	summary: ShiftSummary;
	shifts: MemberShift[];
	/** Linked wiki pages (slice 6b). */
	links: TaskLink[];
	/** For an occurrence of a series: the rule and the coming dates. */
	series: { rule: SeriesRule; dates: SeriesDate[] } | null;
};

/** A coming date of a series, on an occurrence's page ("Weitere Termine"). */
export type SeriesDate = {
	taskId: string;
	whenKind: WhenKind;
	startsOn: string;
	endsOn: string | null;
	total: number;
	free: number;
	/** The actor holds a shift there. */
	mine: boolean;
	/** Who is on it (members' display names; guests as null + guest). */
	people: { name: string | null; guest: boolean }[];
	/** Taking "this date" takes its first free shift. */
	firstFreeShiftId: string | null;
};

/** How many coming dates an occurrence's page lists. */
const SERIES_DATES = 6;

/** The series' live occurrences from today on, current one included. */
async function seriesDates(
	db: Db,
	actor: Actor,
	seriesId: string,
	today: string
): Promise<SeriesDate[]> {
	const rows = await db
		.select({
			id: task.id,
			whenKind: task.whenKind,
			startsOn: task.startsOn,
			endsOn: task.endsOn
		})
		.from(task)
		.where(
			and(
				eq(task.seriesId, seriesId),
				liveTask,
				sql`coalesce(${task.endsOn}, ${task.startsOn}) >= ${today}`
			)
		)
		.orderBy(asc(task.startsOn))
		.limit(SERIES_DATES);
	const shifts = await loadShifts(
		db,
		rows.map((r) => r.id)
	);
	return rows.map((r) => {
		const list = shifts.get(r.id) ?? [];
		const free = list.filter((x) => x.status === 'open');
		return {
			taskId: r.id,
			whenKind: r.whenKind,
			startsOn: r.startsOn,
			endsOn: r.endsOn,
			total: list.length,
			free: free.length,
			mine: list.some((x) => x.assigneeId === actor.id),
			people: list
				.filter((x) => x.status !== 'open')
				.map((x) => ({ name: x.guest ? x.guestName : x.assigneeName, guest: x.guest })),
			firstFreeShiftId: free[0]?.id ?? null
		};
	});
}

/** One shift as admins see it, in the list and on the edit page. */
export type AdminShift = ShiftTimes & {
	id: string;
	hoursTenths: number;
	status: ShiftStatus;
	assigneeName: string | null;
	guest: boolean;
};

export type AdminTaskListItem = Omit<TaskListItem, 'shifts'> & {
	deleted: boolean;
	/** The tab it belongs to (shifts.ts); 'draft' for drafts. */
	state: AdminTaskState;
	shifts: AdminShift[];
	/** "Fehlt noch" (drafts.ts); empty for published tasks. */
	gaps: DraftGap[];
	/** Who started it (display name), for drafts from other admins. */
	createdByName: string | null;
	updatedAt: Date;
};

/** TaskData without the date/range narrowing, the shifts and the links. */
type TaskFields = Omit<TaskData, 'whenKind' | 'endsOn' | 'shifts' | 'links'> & {
	whenKind: WhenKind;
	endsOn: string | null;
};

/** The task as the edit form needs it, with every shift and who holds it. */
export type AdminTask = TaskFields & {
	id: string;
	deleted: boolean;
	/** Not published yet (drafts.ts). */
	draft: boolean;
	/** "Fehlt noch"; empty for published tasks. */
	gaps: DraftGap[];
	/** Published, one-off and nobody on it: may go back to drafts. */
	canUnpublish: boolean;
	/** The series this task is an occurrence of; null for one-off tasks. */
	series: { id: string; title: string } | null;
	shifts: AdminShift[];
	links: LinkView[];
};

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

/** All categories, grouped by super category, in display order. */
export async function listCategories(db: Db): Promise<CategoryGroup[]> {
	const rows = await db
		.select({
			superId: superCategory.id,
			superName: superCategory.name,
			id: category.id,
			name: category.name
		})
		.from(category)
		.innerJoin(superCategory, eq(category.superCategoryId, superCategory.id))
		.orderBy(asc(superCategory.position), asc(superCategory.name), asc(category.position));

	const groups = new Map<string, CategoryGroup>();
	for (const r of rows) {
		const g = groups.get(r.superId) ?? { id: r.superId, name: r.superName, categories: [] };
		g.categories.push({ id: r.id, name: r.name });
		groups.set(r.superId, g);
	}
	return [...groups.values()];
}

/** A category on the task form: `mine` = the actor is responsible for it. */
export type AssignableGroup = Omit<CategoryGroup, 'categories'> & {
	categories: { id: string; name: string; mine: boolean }[];
};

/**
 * Every category, for the task and series forms. `mine` marks the
 * actor's own areas (all of them when they have none, and for superadmins).
 */
export async function listAssignableCategories(db: Db, actor: Actor): Promise<AssignableGroup[]> {
	if ((await manageableCategories(db, actor)) !== 'all') throw new DomainError('forbidden');
	const scope = await responsibleCategories(db, actor);
	return (await listCategories(db)).map((g) => ({
		...g,
		categories: g.categories.map((c) => ({
			...c,
			mine: scope === 'all' || scope.includes(c.id)
		}))
	}));
}

/** The categories this actor manages (admin filters). */
export async function listManageableCategories(db: Db, actor: Actor) {
	const scope = await manageableCategories(db, actor);
	const all = await listCategories(db);
	if (scope === 'all') return all;
	return all
		.map((g) => ({ ...g, categories: g.categories.filter((c) => scope.includes(c.id)) }))
		.filter((g) => g.categories.length > 0);
}

// ---------------------------------------------------------------------------
// Shifts of a set of tasks
// ---------------------------------------------------------------------------

type ShiftRow = ShiftTimes & {
	id: string;
	taskId: string;
	hoursTenths: number;
	status: ShiftStatus;
	assigneeId: string | null;
	assigneeName: string | null;
	guestName: string | null;
	guest: boolean;
	reportNote: string | null;
	sendBackNote: string | null;
};

/** Shifts per task id, in display order (by start time, untimed last). */
async function loadShifts(db: Db, taskIds: string[]): Promise<Map<string, ShiftRow[]>> {
	const byTask = new Map<string, ShiftRow[]>();
	if (taskIds.length === 0) return byTask;

	const rows = await db
		.select({
			id: shift.id,
			taskId: shift.taskId,
			startsTime: shift.startsTime,
			endsTime: shift.endsTime,
			endsNextDay: shift.endsNextDay,
			hoursTenths: shift.hoursTenths,
			status: shift.status,
			assigneeId: shift.assigneeId,
			assigneeName: profile.displayName,
			guestName: shiftClaim.guestName,
			guest: sql<boolean>`${shiftClaim.id} is not null and ${shiftClaim.claimedAt} is null`,
			reportNote: shift.reportNote,
			sendBackNote: shift.sendBackNote
		})
		.from(shift)
		.leftJoin(profile, eq(profile.userId, shift.assigneeId))
		.leftJoin(shiftClaim, eq(shiftClaim.shiftId, shift.id))
		.where(inArray(shift.taskId, taskIds))
		.orderBy(asc(shift.position), asc(shift.createdAt));

	for (const r of rows) {
		const row = { ...r, startsTime: hhmm(r.startsTime), endsTime: hhmm(r.endsTime) };
		byTask.set(r.taskId, [...(byTask.get(r.taskId) ?? []), row]);
	}
	for (const list of byTask.values()) list.sort(byWindow); // stable: form order breaks ties
	return byTask;
}

const timesOf = (s: ShiftTimes): ShiftTimes => ({
	startsTime: s.startsTime,
	endsTime: s.endsTime,
	endsNextDay: s.endsNextDay
});

/** A member's own shift on a task, while it's still theirs to act on. */
const isMineActive = (s: ShiftRow, actor: Actor) =>
	s.assigneeId === actor.id && (s.status === 'taken' || s.status === 'reported');

function summarize(
	t: { whenKind: WhenKind; startsOn: string; endsOn: string | null },
	shifts: ShiftRow[],
	actor: Actor,
	today: string
): ShiftSummary {
	const free = shifts.filter((s) => s.status === 'open').length;
	const hours = shifts.map((s) => s.hoursTenths);
	const mine = shifts.find((s) => isMineActive(s, actor));
	return {
		total: shifts.length,
		free,
		parallel: parallelCount(shifts),
		together: isTogether(shifts),
		doableNow: isDoableNow(t, free, today),
		hoursTenths: { min: Math.min(...hours), max: Math.max(...hours) },
		mine: mine ? { id: mine.id, status: mine.status, hoursTenths: mine.hoursTenths } : null
	};
}

// ---------------------------------------------------------------------------
// Member side
// ---------------------------------------------------------------------------

const listColumns = {
	id: task.id,
	title: task.title,
	urgent: task.urgent,
	place: task.place,
	whenKind: task.whenKind,
	startsOn: task.startsOn,
	endsOn: task.endsOn,
	imageId: task.imageId,
	imageAlt: task.imageAlt,
	seriesId: task.seriesId,
	actionId: task.actionId
};

type ListRow = {
	id: string;
	title: string;
	urgent: boolean;
	place: string | null;
	whenKind: WhenKind;
	startsOn: string;
	endsOn: string | null;
	imageId: string | null;
	imageAlt: string | null;
	seriesId: string | null;
	actionId: string | null;
};

const baseItem = (r: ListRow, categories: Map<string, CategoryRef[]>) => ({
	id: r.id,
	title: r.title,
	urgent: r.urgent,
	place: r.place,
	whenKind: r.whenKind,
	startsOn: r.startsOn,
	endsOn: r.endsOn,
	categories: categories.get(r.id) ?? [],
	image: r.imageId ? { id: r.imageId, alt: r.imageAlt } : null,
	seriesId: r.seriesId,
	actionId: r.actionId
});

/** ilike pattern with the user's % and _ taken literally. */
const contains = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** A shift of this task matching `where` exists. */
const hasShift = (db: Db, where: SQL) =>
	exists(
		db
			.select({ one: sql`1` })
			.from(shift)
			.where(and(eq(shift.taskId, task.id), where))
	);

export type MemberListOptions = {
	/** Today's date where the space is; defaults to Berlin. Tests pass it. */
	today?: string;
};

/** In the member list, a series shows once: its first date, plus how many more match. */
export type MemberTaskListItem = TaskListItem & { moreDates: number };

/**
 * What a member sees: live tasks with a free shift that aren't over yet, plus tasks where they
 * hold a shift until it's confirmed (then it lives on the account screen).
 * Urgent first, then by date.
 */
export async function listTasksForMember(
	db: Db,
	actor: Actor,
	filter: TaskFilter = {},
	{
		today = localToday(),
		collapseSeries = false
	}: MemberListOptions & { collapseSeries?: boolean } = {}
): Promise<MemberTaskListItem[]> {
	const f = parse(TaskFilter, filter);
	const own = hasShift(
		db,
		and(eq(shift.assigneeId, actor.id), inArray(shift.status, ['taken', 'reported']))!
	);
	const where: SQL[] = [
		liveTask,
		or(
			// open and not over yet (expired tasks stay with the admins)
			and(
				hasShift(db, eq(shift.status, 'open')),
				sql`coalesce(${task.endsOn}, ${task.startsOn}) >= ${today}`
			),
			own
		)!
	];
	if (f.q) where.push(or(ilike(task.title, contains(f.q)), ilike(task.place, contains(f.q)))!);
	if (f.superCategoryIds.length) where.push(taskInSuperCategories(db, f.superCategoryIds));
	if (f.categoryIds.length) where.push(taskInCategories(db, f.categoryIds));
	if (f.urgent) where.push(eq(task.urgent, true));
	if (f.actionId) where.push(eq(task.actionId, f.actionId));

	const rows = await db
		.select(listColumns)
		.from(task)
		.where(and(...where))
		.orderBy(desc(task.urgent), asc(task.startsOn), asc(task.title));

	const ids = rows.map((r) => r.id);
	const [shifts, categories] = await Promise.all([loadShifts(db, ids), categoriesOfTasks(db, ids)]);
	const items = rows
		.map((r) => ({
			...baseItem(r, categories),
			shifts: summarize(r, shifts.get(r.id) ?? [], actor, today),
			moreDates: 0
		}))
		.filter((t) => (!f.now || t.shifts.doableNow) && (!f.together || t.shifts.together));
	return collapseSeries ? collapse(items) : items;
}

/**
 * One item per series: the first in list order (urgent first, then by
 * date), counting the others as `moreDates`. One-off tasks pass through.
 */
function collapse(items: MemberTaskListItem[]): MemberTaskListItem[] {
	const first = new Map<string, MemberTaskListItem>();
	const out: MemberTaskListItem[] = [];
	for (const item of items) {
		if (!item.seriesId) out.push(item);
		else if (first.has(item.seriesId)) first.get(item.seriesId)!.moreDates++;
		else {
			first.set(item.seriesId, item);
			out.push(item);
		}
	}
	return out;
}

/** A shift the member holds, for the start page. */
export type OwnShift = ShiftTimes & {
	shiftId: string;
	status: 'taken' | 'reported';
	hoursTenths: number;
	task: Pick<TaskListItem, 'id' | 'title' | 'place' | 'whenKind' | 'startsOn' | 'endsOn'>;
	/** The task's day (or range) is over: "Hast du es geschafft?" */
	over: boolean;
	/** An admin sent the report back; the reason is in the shift and the inbox. */
	sentBack: boolean;
	reportedAt: Date | null;
};

/**
 * The member's taken and reported shifts, soonest first: what the start
 * page shows as "Deine Aufgaben". Reported ones' hours are the Repros
 * waiting for confirmation.
 */
export async function listOwnShifts(
	db: Db,
	actor: Actor,
	{ today = localToday() }: MemberListOptions = {}
): Promise<OwnShift[]> {
	const rows = await db
		.select({
			shiftId: shift.id,
			status: shift.status,
			hoursTenths: shift.hoursTenths,
			startsTime: shift.startsTime,
			endsTime: shift.endsTime,
			endsNextDay: shift.endsNextDay,
			reportedAt: shift.reportedAt,
			sendBackNote: shift.sendBackNote,
			id: task.id,
			title: task.title,
			place: task.place,
			whenKind: task.whenKind,
			startsOn: task.startsOn,
			endsOn: task.endsOn
		})
		.from(shift)
		.innerJoin(task, eq(task.id, shift.taskId))
		.where(
			and(eq(shift.assigneeId, actor.id), inArray(shift.status, ['taken', 'reported']), liveTask)
		)
		.orderBy(asc(task.startsOn), asc(shift.startsTime), asc(task.title));
	return rows.map((r) => ({
		shiftId: r.shiftId,
		status: r.status as 'taken' | 'reported',
		hoursTenths: r.hoursTenths,
		...timesOf({ ...r, startsTime: hhmm(r.startsTime), endsTime: hhmm(r.endsTime) }),
		task: {
			id: r.id,
			title: r.title,
			place: r.place,
			whenKind: r.whenKind,
			startsOn: r.startsOn,
			endsOn: r.endsOn
		},
		over: (r.endsOn ?? r.startsOn) < today,
		sentBack: r.status === 'taken' && r.sendBackNote !== null,
		reportedAt: r.reportedAt
	}));
}

/** Free places a member could take now (start page, when they hold nothing). */
export async function countFreePlaces(
	db: Db,
	{ today = localToday() }: MemberListOptions = {}
): Promise<number> {
	const [r] = await db
		.select({ n: sql<number>`count(*)::int` })
		.from(shift)
		.innerJoin(task, eq(task.id, shift.taskId))
		.where(
			and(
				eq(shift.status, 'open'),
				liveTask,
				sql`coalesce(${task.endsOn}, ${task.startsOn}) >= ${today}`
			)
		);
	return r?.n ?? 0;
}

/**
 * A member may open any live task with a free shift, or one where they
 * hold (or held) a shift.
 */
export async function getTaskForMember(
	db: Db,
	actor: Actor,
	taskId: string,
	{ today = localToday() }: MemberListOptions = {}
): Promise<TaskDetail> {
	const [r] = await db
		.select({
			...listColumns,
			description: task.description,
			selfService: task.selfService,
			contact: task.contact,
			bring: task.bring,
			physicalDemands: task.physicalDemands
		})
		.from(task)
		.where(and(eq(task.id, taskId), liveTask))
		.limit(1);
	if (!r) throw new DomainError('task_not_found');

	const shifts = (await loadShifts(db, [taskId])).get(taskId) ?? [];
	const visible =
		shifts.some((s) => s.status === 'open' || s.assigneeId === actor.id) ||
		(r.actionId !== null && (await isPublishedAction(db, r.actionId)));
	if (!visible) throw new DomainError('task_not_found');

	return {
		...baseItem(r, await categoriesOfTasks(db, [taskId])),
		description: r.description,
		selfService: r.selfService,
		contact: r.contact,
		bring: r.bring,
		physicalDemands: r.physicalDemands,
		summary: summarize(r, shifts, actor, today),
		shifts: shifts.map((s) => {
			const mine = s.assigneeId === actor.id;
			return {
				id: s.id,
				...timesOf(s),
				hoursTenths: s.hoursTenths,
				status: s.status,
				mine,
				assigneeName: s.status === 'open' ? null : s.guest ? s.guestName : s.assigneeName,
				guest: s.guest,
				notes: mine ? { report: s.reportNote, sentBack: s.sendBackNote } : null
			};
		}),
		links: await listTaskLinks(db, taskId),
		series: r.seriesId
			? {
					rule: await db.query.taskSeries
						.findFirst({ where: eq(taskSeries.id, r.seriesId), columns: { rule: true } })
						.then((x) => x!.rule),
					dates: await seriesDates(db, actor, r.seriesId, today)
				}
			: null
	};
}

/** Postgres unique violation, however the driver wraps it. */
function isUniqueViolation(e: unknown): boolean {
	for (let err = e; err && typeof err === 'object'; err = (err as { cause?: unknown }).cause) {
		if ((err as { code?: unknown }).code === '23505') return true;
	}
	return false;
}

/**
 * Take an open shift. One conditional UPDATE: if two people press the
 * button at once, exactly one row changes and the other gets an error.
 * One shift per member per task: checked first for a clear code, and
 * guaranteed by shift_one_per_member_idx.
 */
export async function takeShift(db: Db, actor: Actor, shiftId: string) {
	const target = await db.query.shift.findFirst({
		where: eq(shift.id, shiftId),
		columns: { taskId: true }
	});
	if (!target) throw new DomainError('shift_not_open');

	const other = await db.query.shift.findFirst({
		where: and(
			eq(shift.taskId, target.taskId),
			eq(shift.assigneeId, actor.id),
			ne(shift.id, shiftId)
		),
		columns: { id: true }
	});
	if (other) throw new DomainError('shift_one_per_member');

	// drafts count as gone: nobody can be on a draft
	const liveTasks = db.select({ id: task.id }).from(task).where(liveTask);
	try {
		const [row] = await db
			.update(shift)
			.set({ status: 'taken', assigneeId: actor.id, takenAt: new Date() })
			.where(and(eq(shift.id, shiftId), eq(shift.status, 'open'), inArray(shift.taskId, liveTasks)))
			.returning({ id: shift.id });
		if (!row) throw new DomainError('shift_not_open');
	} catch (e) {
		if (isUniqueViolation(e)) throw new DomainError('shift_one_per_member');
		throw e;
	}
}

/** Give a taken shift back. The assignee, or an admin of one of its categories. */
export async function releaseShift(db: Db, actor: Actor, shiftId: string) {
	const s = await db.query.shift.findFirst({
		where: eq(shift.id, shiftId),
		columns: { status: true, assigneeId: true, taskId: true }
	});

	if (!s) throw new DomainError('shift_not_found');
	if (s.status !== 'taken') throw new DomainError('shift_not_taken');
	if (
		s.assigneeId !== actor.id &&
		!(await canManageAny(db, actor, await taskCategoryIds(db, s.taskId)))
	) {
		throw new DomainError('forbidden');
	}

	const [row] = await db
		.update(shift)
		.set({ status: 'open', assigneeId: null, takenAt: null })
		.where(and(eq(shift.id, shiftId), eq(shift.status, 'taken')))
		.returning({ id: shift.id });
	if (!row) throw new DomainError('shift_not_taken');
}

/**
 * The assignee reports a taken shift as done. One conditional UPDATE, so a
 * concurrent release or send-back can't be overwritten.
 */
export async function reportShift(db: Db, actor: Actor, shiftId: string, input: unknown) {
	const { note } = parse(ReportInput, input);
	const [row] = await db
		.update(shift)
		.set({ status: 'reported', reportedAt: new Date(), reportNote: note, sendBackNote: null })
		.where(and(eq(shift.id, shiftId), eq(shift.status, 'taken'), eq(shift.assigneeId, actor.id)))
		.returning({ id: shift.id });
	if (!row) throw new DomainError('shift_not_reportable');
}

// ---------------------------------------------------------------------------
// Admin side
// ---------------------------------------------------------------------------

const toAdminShift = (s: ShiftRow): AdminShift => ({
	id: s.id,
	...timesOf(s),
	hoursTenths: s.hoursTenths,
	status: s.status,
	assigneeName: s.status === 'open' ? null : s.guest ? s.guestName : s.assigneeName,
	guest: s.guest
});

/** Someone on one of the task's shifts (member or guest) matches. */
const personOnTask = (db: Db, pattern: string) =>
	exists(
		db
			.select({ one: sql`1` })
			.from(shift)
			.leftJoin(profile, eq(profile.userId, shift.assigneeId))
			.leftJoin(shiftClaim, eq(shiftClaim.shiftId, shift.id))
			.where(
				and(
					eq(shift.taskId, task.id),
					or(ilike(profile.displayName, pattern), ilike(shiftClaim.guestName, pattern))
				)
			)
	);

/**
 * Tasks in (at least one of) the categories the admin manages; deleted
 * ones on request. Every item carries its `state`; the app splits them
 * into tabs and counts them, so one query serves the whole page.
 */
export async function listTasksForAdmin(
	db: Db,
	actor: Actor,
	filter: AdminTaskFilter = {},
	{ today = localToday() }: { today?: string } = {}
): Promise<AdminTaskListItem[]> {
	const scope = await manageableCategories(db, actor);
	if (scope !== 'all' && scope.length === 0) return [];

	const f = parse(AdminTaskFilter, filter);
	const where: SQL[] = [f.deleted ? isNotNull(task.deletedAt) : isNull(task.deletedAt)];
	if (scope !== 'all') where.push(taskInCategories(db, scope));
	if (f.q) {
		const p = contains(f.q);
		where.push(or(ilike(task.title, p), ilike(task.place, p), personOnTask(db, p))!);
	}
	if (f.superCategoryIds.length) where.push(taskInSuperCategories(db, f.superCategoryIds));
	if (f.categoryIds.length) where.push(taskInCategories(db, f.categoryIds));
	if (f.onlyOnce) where.push(isNull(task.seriesId));
	if (f.mine) {
		const own = await responsibleCategories(db, actor);
		// drafts belong to the whole team: "only mine" leaves them in
		if (own !== 'all') where.push(or(isNull(task.publishedAt), taskInCategories(db, own))!);
	}

	const rows = await db
		.select({
			...listColumns,
			deletedAt: task.deletedAt,
			publishedAt: task.publishedAt,
			description: task.description,
			updatedAt: task.updatedAt,
			createdByName: sql<
				string | null
			>`(select ${profile.displayName} from ${profile} where ${profile.userId} = ${task.createdBy})`
		})
		.from(task)
		.where(and(...where))
		.orderBy(desc(task.urgent), asc(task.startsOn), asc(task.title));

	const ids = rows.map((r) => r.id);
	const [shifts, categories] = await Promise.all([loadShifts(db, ids), categoriesOfTasks(db, ids)]);

	return rows.map((r) => {
		const list = shifts.get(r.id) ?? [];
		const item = baseItem(r, categories);
		return {
			...item,
			deleted: r.deletedAt !== null,
			state: adminTaskState(r, list, today),
			shifts: list.map(toAdminShift),
			gaps:
				r.publishedAt === null
					? draftGaps({ ...r, categoryCount: item.categories.length }, today)
					: [],
			createdByName: r.createdByName,
			updatedAt: r.updatedAt
		};
	});
}

/** The full task for the edit form, deleted or not, draft or not. */
export async function getTaskForAdmin(
	db: Db,
	actor: Actor,
	taskId: string,
	{ today = localToday() }: { today?: string } = {}
): Promise<AdminTask> {
	const t = await db.query.task.findFirst({
		where: eq(task.id, taskId),
		with: { series: { columns: { id: true, title: true } } }
	});
	if (!t) throw new DomainError('task_not_found');
	const categoryIds = await taskCategoryIds(db, taskId);
	await assertManagesAny(db, actor, categoryIds);
	const shifts = (await loadShifts(db, [taskId])).get(taskId) ?? [];

	return {
		id: t.id,
		title: t.title,
		categoryIds,
		description: t.description,
		urgent: t.urgent,
		selfService: t.selfService,
		place: t.place,
		contact: t.contact,
		bring: t.bring,
		physicalDemands: t.physicalDemands,
		imageId: t.imageId,
		imageAlt: t.imageAlt,
		whenKind: t.whenKind,
		startsOn: t.startsOn,
		endsOn: t.endsOn,
		deleted: t.deletedAt !== null,
		draft: t.publishedAt === null,
		gaps:
			t.publishedAt === null ? draftGaps({ ...t, categoryCount: categoryIds.length }, today) : [],
		canUnpublish: t.deletedAt === null && canUnpublish(t, shifts),
		series: t.series ?? null,
		shifts: shifts.map(toAdminShift),
		links: await listLinks(db, { type: 'task', id: taskId })
	};
}

const taskColumns = ({
	shifts: _,
	links: __,
	categoryIds: ___,
	...rest
}: TaskFields & { shifts?: unknown; links?: unknown }) => rest;

/** The columns a shift template sets (no id, no status). */
const shiftValues = (s: Omit<ShiftData, 'id'>, position: number) => ({
	position,
	startsTime: s.startsTime,
	endsTime: s.endsTime,
	endsNextDay: s.endsNextDay,
	hoursTenths: s.hoursTenths
});

export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

async function insertTaskWithShifts(
	tx: Tx,
	actor: Actor,
	fields: TaskFields,
	shifts: Omit<ShiftData, 'id'>[],
	links: (string | LinkInput)[],
	{ draft = false }: { draft?: boolean } = {}
): Promise<string> {
	const [t] = await tx
		.insert(task)
		.values({ ...taskColumns(fields), createdBy: actor.id, publishedAt: draft ? null : new Date() })
		.returning({ id: task.id });
	await setTaskCategories(tx, t.id, fields.categoryIds);
	await tx.insert(shift).values(shifts.map((s, i) => ({ taskId: t.id, ...shiftValues(s, i) })));
	await setLinks(tx, { type: 'task', id: t.id }, links);
	return t.id;
}

export type CreateTaskOptions = {
	/** Save as a draft: categories may be missing, members don't see it (drafts.ts). */
	draft?: boolean;
	/** An upload the actor may use although someone else uploaded it (a suggestion's photo). */
	keepImageId?: string | null;
	/** Runs inside the task's transaction, after the insert; throwing rolls the task back. */
	within?: (tx: Tx, taskId: string) => Promise<void>;
};

/** New task with its shifts, in one transaction. Returns the task id. */
export async function createTask(
	db: Db,
	actor: Actor,
	input: unknown,
	{ draft = false, keepImageId = null, within }: CreateTaskOptions = {}
): Promise<string> {
	const data = parse(draft ? TaskDraftInput : TaskInput, input);
	await assertAssignable(db, actor, data.categoryIds);
	await assertUsableImage(db, actor, data.imageId, keepImageId);
	// ids only mean something when editing
	return db.transaction(async (tx) => {
		const id = await insertTaskWithShifts(tx, actor, data, data.shifts, data.links, { draft });
		await within?.(tx, id);
		return id;
	});
}

/**
 * Edit a task (or draft) and its shifts. The actor must manage one of its current
 * categories and one of the new ones (categories.ts). Editing an occurrence of a series marks it as edited.
 * Shifts are matched by id:
 *
 * - new rows (no id) are added as open shifts
 * - open shifts may change freely or be removed
 * - taken or reported shifts keep their time window and can't be removed;
 *   their hours may still change (release them first to do more)
 * - confirmed shifts are credited: hours locked as well
 *
 * Shifts are read FOR UPDATE inside the transaction, so a member taking a
 * shift at the same moment waits and then sees the edited shift.
 */
export async function updateTask(db: Db, actor: Actor, taskId: string, input: unknown) {
	const current = await db.query.task.findFirst({
		where: eq(task.id, taskId),
		columns: { imageId: true, publishedAt: true }
	});
	if (!current) throw new DomainError('task_not_found');
	// a draft stays a draft (and may still lack categories); publishing is publishTask
	const data = parse(current.publishedAt === null ? TaskDraftInput : TaskInput, input);
	await assertManagesTask(db, actor, taskId);
	await assertAssignable(db, actor, data.categoryIds);
	await assertUsableImage(db, actor, data.imageId, current.imageId);

	await db.transaction(async (tx) => {
		const existing = await tx
			.select({
				id: shift.id,
				status: shift.status,
				startsTime: shift.startsTime,
				endsTime: shift.endsTime,
				hoursTenths: shift.hoursTenths
			})
			.from(shift)
			.where(eq(shift.taskId, taskId))
			.for('update');
		const byId = new Map(existing.map((s) => [s.id, s]));

		const errors: FieldErrors = {};
		const seen = new Set<string>();
		data.shifts.forEach((s, i) => {
			if (s.id === null) return;
			const old = byId.get(s.id);
			if (!old || seen.has(s.id)) {
				errors[`shifts.${i}.id`] = 'shift_not_found';
				return;
			}
			seen.add(s.id);
			const retimed = hhmm(old.startsTime) !== s.startsTime || hhmm(old.endsTime) !== s.endsTime;
			if (old.status !== 'open' && retimed) {
				errors[`shifts.${i}.startsTime`] = 'shift_time_locked';
			}
			// confirmed hours are credited: changing them would leave the ledger wrong
			if (old.status === 'confirmed' && old.hoursTenths !== s.hoursTenths) {
				errors[`shifts.${i}.hours`] = 'shift_hours_locked';
			}
		});
		const removed = existing.filter((s) => !seen.has(s.id));
		if (removed.some((s) => s.status !== 'open')) errors.shifts = 'shift_remove_locked';
		if (Object.keys(errors).length > 0) throw new ValidationError(errors);

		await tx
			.update(task)
			// an occurrence edited on its own: series changes leave it alone from now on
			.set({ ...taskColumns(data), seriesEdited: sql`${task.seriesId} is not null` })
			.where(eq(task.id, taskId));
		await setTaskCategories(tx, taskId, data.categoryIds);
		if (removed.length > 0) {
			await tx.delete(shift).where(
				inArray(
					shift.id,
					removed.map((s) => s.id)
				)
			);
		}
		for (const [i, s] of data.shifts.entries()) {
			if (s.id === null) await tx.insert(shift).values({ taskId, ...shiftValues(s, i) });
			else await tx.update(shift).set(shiftValues(s, i)).where(eq(shift.id, s.id));
		}
		await setLinks(tx, { type: 'task', id: taskId }, data.links);
	});
}

/**
 * Copy of a task with the same shift templates, all open. The copy is a
 * draft: usually its date changes next, and nothing goes online by
 * accident. Returns the new id.
 */
export async function duplicateTask(db: Db, actor: Actor, taskId: string): Promise<string> {
	const {
		id: _,
		deleted: __,
		series: ___,
		draft: _draft,
		gaps: _gaps,
		canUnpublish: _canUnpublish,
		shifts,
		links,
		...source
	} = await getTaskForAdmin(db, actor, taskId);

	return db.transaction((tx) =>
		insertTaskWithShifts(
			tx,
			actor,
			source,
			shifts.map((s) => ({
				startsTime: s.startsTime,
				endsTime: s.endsTime,
				endsNextDay: s.endsNextDay,
				hoursTenths: s.hoursTenths
			})),
			links.map((l) => l.key),
			{ draft: true }
		)
	);
}

async function setDeleted(db: Db, actor: Actor, taskId: string, deletedAt: Date | null) {
	const t = await db.query.task.findFirst({
		where: eq(task.id, taskId),
		columns: { id: true }
	});
	if (!t) throw new DomainError('task_not_found');
	await assertManagesTask(db, actor, taskId);
	await db.update(task).set({ deletedAt }).where(eq(task.id, taskId));
}

/** Soft delete: hidden from members, restorable. A taken shift stays as it is. */
export const deleteTask = (db: Db, actor: Actor, taskId: string) =>
	setDeleted(db, actor, taskId, new Date());

export const restoreTask = (db: Db, actor: Actor, taskId: string) =>
	setDeleted(db, actor, taskId, null);

export type ActionTaskItem = TaskListItem & {
	/** Who's on the shifts; `guest` = no account yet (name optional). */
	people: { name: string | null; guest: boolean }[];
	/** Every shift reported or confirmed. */
	done: boolean;
	/** Only with `drafts: true` (the admin page). */
	draft: boolean;
};

export async function listTasksForAction(
	db: Db,
	actor: Actor,
	actionId: string,
	{ today = localToday(), drafts = false }: MemberListOptions & { drafts?: boolean } = {}
): Promise<ActionTaskItem[]> {
	const rows = await db
		.select({ ...listColumns, publishedAt: task.publishedAt })
		.from(task)
		.where(
			and(
				eq(task.actionId, actionId),
				// the admin page lists marked drafts too; members never see them
				drafts ? isNull(task.deletedAt) : liveTask
			)
		)
		.orderBy(desc(task.urgent), asc(task.title));

	const ids = rows.map((r) => r.id);
	const [shifts, categories] = await Promise.all([loadShifts(db, ids), categoriesOfTasks(db, ids)]);
	return rows.map((r) => {
		const list = shifts.get(r.id) ?? [];
		return {
			...baseItem(r, categories),
			shifts: summarize(r, list, actor, today),
			people: list
				.filter((s) => s.status !== 'open')
				.map((s) => ({ name: s.guest ? s.guestName : s.assigneeName, guest: s.guest })),
			done:
				list.length > 0 && list.every((s) => s.status === 'reported' || s.status === 'confirmed'),
			draft: r.publishedAt === null
		};
	});
}

// ---------------------------------------------------------------------------
// Capabilities (superadmin)
// ---------------------------------------------------------------------------

/** Admins and the category ids each one manages. */
export async function listAdminCapabilities(db: Db, actor: Actor) {
	assertSuperadmin(actor);
	const rows = await db
		.select({
			id: user.id,
			name: sql<string>`coalesce(
            ${profile.displayName},
            ${user.name}
            )`,
			categoryId: capability.categoryId
		})
		.from(user)
		.leftJoin(profile, eq(profile.userId, user.id))
		.leftJoin(capability, eq(capability.userId, user.id))
		.where(eq(user.platformRole, 'admin'))
		.orderBy(asc(sql`2`));

	// one row per (admin, category) → one entry per admin
	const admins = new Map<string, { id: string; name: string; categoryIds: string[] }>();
	for (const r of rows) {
		const a = admins.get(r.id) ?? { id: r.id, name: r.name, categoryIds: [] };
		if (r.categoryId) a.categoryIds.push(r.categoryId);
		admins.set(r.id, a);
	}
	return [...admins.values()];
}

/** Replace an admin's categories in one go (the form posts the full set). */
export async function setCapabilities(db: Db, actor: Actor, userId: string, categoryIds: string[]) {
	assertSuperadmin(actor);
	const unique = [...new Set(categoryIds)];
	await db.transaction(async (tx) => {
		await tx.delete(capability).where(eq(capability.userId, userId));
		if (unique.length > 0) {
			await tx.insert(capability).values(unique.map((categoryId) => ({ userId, categoryId })));
		}
	});
}
