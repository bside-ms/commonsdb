/**
 * Task drafts (docs/task-drafts.md): invisible to members and guests,
 * shared by all admins; publish, back to drafts, duplicate as draft.
 */
import assert from 'node:assert/strict';
import { after, beforeEach, describe, test } from 'node:test';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { createTestDb, insertCategories, insertUser } from '@commonsdb/db/testing';
import { task } from '@commonsdb/db/schema';
import { createMemoryStorage } from '@commonsdb/media';
import { createAction, markTaskForAction } from '../actions/service.ts';
import { DomainError, ValidationError } from '../errors.ts';
import { recordGuestWork } from '../guests/service.ts';
import type { Actor } from '../roles.ts';
import { canViewUpload, storeUpload } from '../uploads/service.ts';
import { publishTask, unpublishTask } from './drafts.ts';
import {
	countFreePlaces,
	createTask,
	duplicateTask,
	getTaskForAdmin,
	getTaskForMember,
	listTasksForAction,
	listTasksForAdmin,
	listTasksForMember,
	setCapabilities,
	takeShift,
	updateTask
} from './service.ts';

/** Member lists hide tasks that are over; pin a day before the test dates. */
const TODAY = '2026-11-01';
const t = await createTestDb();
const { db } = t;
after(() => t.close());

let superadmin: Actor, alex: Actor, sam: Actor, kim: Actor;
let cat: Record<string, string>;

beforeEach(async () => {
	await t.reset();
	superadmin = await insertUser(db, { id: 'sa', role: 'superadmin' });
	alex = await insertUser(db, { id: 'ad', name: 'Alex', role: 'admin' });
	sam = await insertUser(db, { id: 'ad2', name: 'Sam', role: 'admin' });
	kim = await insertUser(db, { id: 'kim', name: 'Kim' });
	({ cat } = await insertCategories(db, { 'Haus & Hof': ['Garten'], Küche: ['Kochen'] }));
	// Alex looks after the garden only; Sam has no focus (= everything)
	await setCapabilities(db, superadmin, alex.id, [cat.Garten]);
});

const input = (over: Record<string, unknown> = {}) => ({
	title: 'Hecke schneiden',
	categoryIds: [cat.Garten],
	whenKind: 'date',
	startsOn: '2026-11-20',
	place: 'Hof',
	description: {
		type: 'doc',
		content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Schere liegt im Schuppen.' }] }]
	},
	shifts: [{ hours: '2' }],
	...over
});

const draft = (over: Record<string, unknown> = {}) =>
	createTask(db, alex, input(over), { draft: true });

async function codeOf(fn: () => Promise<unknown>) {
	try {
		await fn();
	} catch (e) {
		if (e instanceof ValidationError) return { code: e.code, fields: e.fields };
		if (e instanceof DomainError) return { code: e.code };
		throw e;
	}
	assert.fail('expected an error');
}

const memberIds = async () =>
	(await listTasksForMember(db, kim, {}, { today: TODAY })).map((x) => x.id);

describe('members never see a draft', () => {
	test('not in the list, not by URL, not in the free-place count, not takeable', async () => {
		const id = await draft();
		const shiftId = (await getTaskForAdmin(db, alex, id)).shifts[0].id;

		assert.deepEqual(await memberIds(), []);
		assert.equal(await countFreePlaces(db, { today: TODAY }), 0);
		assert.deepEqual(await codeOf(() => getTaskForMember(db, kim, id, { today: TODAY })), {
			code: 'task_not_found'
		});
		await assert.rejects(takeShift(db, kim, shiftId), { code: 'shift_not_open' });

		await publishTask(db, sam, id, { today: TODAY });
		assert.deepEqual(await memberIds(), [id]);
		assert.equal(await countFreePlaces(db, { today: TODAY }), 1);
		await takeShift(db, kim, shiftId);
	});

	test('on an Aktion: only the admin view lists the marked draft', async () => {
		const actionId = await createAction(db, alex, {
			title: 'Repro-Arbeitstag',
			date: '2026-11-20',
			startsTime: '10:00',
			endsTime: '16:00',
			place: 'Innenhof',
			published: 'on',
			leadIds: [kim.id]
		});
		const id = await draft();
		await markTaskForAction(db, alex, id, actionId);

		assert.deepEqual(await listTasksForAction(db, kim, actionId, { today: TODAY }), []);
		const forAdmins = await listTasksForAction(db, alex, actionId, { today: TODAY, drafts: true });
		assert.deepEqual(
			forAdmins.map((x) => [x.id, x.draft]),
			[[id, true]]
		);
	});

	test('no guest work on a draft', async () => {
		const id = await draft();
		assert.deepEqual(
			await codeOf(() => recordGuestWork(db, alex, { taskId: id, hours: '1', guestName: 'Mo' })),
			{ code: 'task_not_found' }
		);
	});

	test("a draft's photo: admins yes, members only once it's published", async () => {
		const storage = createMemoryStorage();
		const data = new Uint8Array(
			await sharp({ create: { width: 400, height: 300, channels: 3, background: '#7fb069' } })
				.jpeg()
				.toBuffer()
		);
		const { id: imageId } = await storeUpload(
			db,
			storage,
			alex,
			{ data, name: 'hecke.jpg' },
			{ allow: ['image'] }
		);
		const id = await draft({ imageId });

		assert.equal(await canViewUpload(db, sam, imageId), true);
		assert.equal(await canViewUpload(db, kim, imageId), false);
		await publishTask(db, alex, id, { today: TODAY });
		assert.equal(await canViewUpload(db, kim, imageId), true);
	});
});

describe('every admin shares the drafts', () => {
	test("Sam sees Alex's draft, with who started it and what's missing", async () => {
		const id = await draft({ categoryIds: [], place: '', description: null });
		const [item] = await listTasksForAdmin(db, sam, {}, { today: TODAY });
		assert.equal(item.id, id);
		assert.equal(item.state, 'draft');
		assert.equal(item.createdByName, 'Alex');
		assert.deepEqual(item.gaps, [
			'task_category_required',
			'task_place_missing',
			'task_description_missing'
		]);

		const full = await getTaskForAdmin(db, sam, id, { today: TODAY });
		assert.equal(full.draft, true);
		assert.equal(full.canUnpublish, false);
	});

	test('"only mine" keeps drafts outside my categories', async () => {
		const kitchen = await draft({ categoryIds: [cat.Kochen] });
		const published = await createTask(db, alex, input({ categoryIds: [cat.Kochen] }));
		const mine = (await listTasksForAdmin(db, alex, { mine: true }, { today: TODAY })).map(
			(x) => x.id
		);
		assert.ok(mine.includes(kitchen), 'a draft belongs to the whole team');
		assert.ok(!mine.includes(published), 'published kitchen task: not my focus');
	});

	test('a published task is never in the draft state', async () => {
		await createTask(db, alex, input());
		const [item] = await listTasksForAdmin(db, alex, {}, { today: TODAY });
		assert.equal(item.state, 'open');
		assert.deepEqual(item.gaps, []);
	});
});

describe('saving and publishing', () => {
	test('a draft may lack categories; a published task may not', async () => {
		const id = await draft({ categoryIds: [] });
		await updateTask(db, sam, id, input({ categoryIds: [], title: 'Hecke + Beet' }));
		assert.equal((await getTaskForAdmin(db, sam, id)).title, 'Hecke + Beet');

		assert.deepEqual(await codeOf(() => createTask(db, alex, input({ categoryIds: [] }))), {
			code: 'validation_failed',
			fields: { categoryIds: 'task_category_required' }
		});
	});

	test('a draft still needs title, date and a shift', async () => {
		const res = await codeOf(() => draft({ title: '', shifts: [] }));
		assert.equal(res.fields?.title, 'task_title_required');
		assert.equal(res.fields?.shifts, 'task_shifts_required');
	});

	test('publishing stops at a missing category or a past date, as field errors', async () => {
		const id = await draft({ categoryIds: [], startsOn: '2026-10-20' });
		assert.deepEqual(await codeOf(() => publishTask(db, alex, id, { today: TODAY })), {
			code: 'validation_failed',
			fields: { categoryIds: 'task_category_required', startsOn: 'task_date_past' }
		});
		assert.equal((await getTaskForAdmin(db, alex, id)).draft, true);

		await updateTask(db, alex, id, input({ startsOn: '2026-11-20' }));
		await publishTask(db, alex, id, { today: TODAY });
		assert.equal((await getTaskForAdmin(db, alex, id)).draft, false);
	});

	test('place and description are only hints', async () => {
		const id = await draft({ place: '', description: null });
		await publishTask(db, alex, id, { today: TODAY });
		assert.deepEqual(await memberIds(), [id]);
	});

	test('a past draft stays in Entwürfe with the date as a gap', async () => {
		await draft({ startsOn: '2026-10-20' });
		const [item] = await listTasksForAdmin(db, alex, {}, { today: TODAY });
		assert.equal(item.state, 'draft', 'not "expired"');
		assert.ok(item.gaps.includes('task_date_past'));
	});

	test('publishing twice changes nothing; members cannot publish', async () => {
		const id = await draft();
		await publishTask(db, alex, id, { today: TODAY });
		const [{ publishedAt }] = await db
			.select({ publishedAt: task.publishedAt })
			.from(task)
			.where(eq(task.id, id));
		await publishTask(db, sam, id, { today: TODAY });
		const [again] = await db
			.select({ publishedAt: task.publishedAt })
			.from(task)
			.where(eq(task.id, id));
		assert.deepEqual(again.publishedAt, publishedAt);

		await assert.rejects(publishTask(db, kim, await draft(), { today: TODAY }), {
			code: 'forbidden'
		});
	});

	test('a duplicate starts as a draft', async () => {
		const id = await createTask(db, alex, input());
		const copy = await duplicateTask(db, alex, id);
		assert.equal((await getTaskForAdmin(db, alex, copy)).draft, true);
		assert.deepEqual(await memberIds(), [id]);
	});
});

describe('back to drafts', () => {
	test('while nobody is on it', async () => {
		const id = await createTask(db, alex, input());
		assert.equal((await getTaskForAdmin(db, alex, id)).canUnpublish, true);
		await unpublishTask(db, sam, id);
		assert.deepEqual(await memberIds(), []);
		assert.equal((await getTaskForAdmin(db, alex, id)).draft, true);
	});

	test('not once a shift is taken', async () => {
		const id = await createTask(db, alex, input());
		await takeShift(db, kim, (await getTaskForAdmin(db, alex, id)).shifts[0].id);
		assert.equal((await getTaskForAdmin(db, alex, id)).canUnpublish, false);
		assert.deepEqual(await codeOf(() => unpublishTask(db, alex, id)), {
			code: 'task_unpublish_taken'
		});
		assert.deepEqual(await memberIds(), [id]);
	});

	test('members cannot', async () => {
		const id = await createTask(db, alex, input());
		await assert.rejects(unpublishTask(db, kim, id), { code: 'forbidden' });
	});
});
