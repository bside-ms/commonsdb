import assert from 'node:assert/strict';
import { after, beforeEach, describe, test } from 'node:test';
import { createTestDb, insertCategories, insertUser } from '@commonsdb/db/testing';
import { DomainError, ValidationError } from '../errors.ts';
import type { Actor } from '../roles.ts';
import {
	createCategory,
	createSuperCategory,
	deleteCategory,
	deleteSuperCategory,
	listCategoriesForManagement,
	renameSuperCategory,
	updateCategory
} from './categories.ts';
import { confirmShift, listConfirmations } from './confirmation.ts';
import { createSeries, getSeriesForAdmin } from './series/service.ts';
import {
	createTask,
	getTaskForAdmin,
	listTasksForAdmin,
	listTasksForMember,
	reportShift,
	setCapabilities,
	takeShift,
	updateTask
} from './service.ts';

/** Member lists hide tasks that are over; pin the day before all test dates. */
const LIST_DAY = '2026-11-01';
const t = await createTestDb();
const { db } = t;
after(() => t.close());

let sa: Actor, cleaning: Actor, events: Actor, kim: Actor;
let cat: Record<string, string>, sup: Record<string, string>;

beforeEach(async () => {
	await t.reset();
	sa = await insertUser(db, { id: 'sa', role: 'superadmin' });
	cleaning = await insertUser(db, { id: 'cl', role: 'admin' });
	events = await insertUser(db, { id: 'ev', role: 'admin' });
	kim = await insertUser(db, { id: 'kim', name: 'Kim' });
	({ cat, sup } = await insertCategories(db, {
		'Haus & Hof': ['Reinigung', 'Garten'],
		Veranstaltungen: ['Aufbau'],
		Küche: ['Kochen']
	}));
	await setCapabilities(db, sa, cleaning.id, [cat.Reinigung]);
	await setCapabilities(db, sa, events.id, [cat.Aufbau]);
});

const input = (over: Record<string, unknown> = {}) => ({
	title: 'Saal putzen nach dem Konzert',
	categoryIds: [cat.Reinigung, cat.Aufbau],
	whenKind: 'date',
	startsOn: '2026-12-01',
	shifts: [{ hours: '2' }],
	...over
});

async function codeOf(fn: () => Promise<unknown>) {
	try {
		await fn();
	} catch (e) {
		if (e instanceof ValidationError) return { code: e.code, fields: e.fields };
		if (e instanceof DomainError) return { code: e.code };
		throw e;
	}
	return null;
}

describe('a task in several categories', () => {
	test('keeps them in the order picked, without duplicates', async () => {
		const id = await createTask(
			db,
			sa,
			input({ categoryIds: [cat.Aufbau, cat.Reinigung, cat.Aufbau] })
		);
		assert.deepEqual((await getTaskForAdmin(db, sa, id)).categoryIds, [cat.Aufbau, cat.Reinigung]);
		const [item] = await listTasksForMember(db, kim, {}, { today: LIST_DAY });
		assert.deepEqual(
			item.categories.map((c) => c.name),
			['Aufbau', 'Reinigung']
		);
	});

	test('needs one to three categories, all existing', async () => {
		assert.deepEqual((await codeOf(() => createTask(db, sa, input({ categoryIds: [] }))))?.fields, {
			categoryIds: 'task_category_required'
		});
		const four = [cat.Reinigung, cat.Garten, cat.Aufbau, cat.Kochen];
		assert.deepEqual(
			(await codeOf(() => createTask(db, sa, input({ categoryIds: four }))))?.fields,
			{ categoryIds: 'task_categories_too_many' }
		);
		assert.deepEqual(
			(await codeOf(() => createTask(db, sa, input({ categoryIds: [crypto.randomUUID()] }))))
				?.fields,
			{ categoryIds: 'category_not_found' }
		);
	});

	test('a single checkbox value is fine too', async () => {
		const id = await createTask(db, sa, input({ categoryIds: cat.Kochen }));
		assert.deepEqual((await getTaskForAdmin(db, sa, id)).categoryIds, [cat.Kochen]);
	});

	test('admins of each category see it and may edit it', async () => {
		const id = await createTask(db, cleaning, input());
		for (const admin of [cleaning, events]) {
			assert.deepEqual(
				(await listTasksForAdmin(db, admin)).map((x) => x.id),
				[id]
			);
			await updateTask(db, admin, id, input({ title: `von ${admin.id}` }));
		}
	});

	test('saving needs at least one category the actor manages', async () => {
		// adding a category of someone else is fine
		const id = await createTask(db, cleaning, input({ categoryIds: [cat.Reinigung, cat.Kochen] }));
		// but not a set without any of the own ones
		assert.deepEqual(
			await codeOf(() => createTask(db, cleaning, input({ categoryIds: [cat.Kochen] }))),
			{
				code: 'forbidden'
			}
		);
		assert.deepEqual(
			await codeOf(() => updateTask(db, cleaning, id, input({ categoryIds: [cat.Aufbau] }))),
			{ code: 'forbidden' }
		);
		// and nobody edits a task outside their categories
		const kitchenOnly = await createTask(db, sa, input({ categoryIds: [cat.Kochen] }));
		assert.deepEqual(await codeOf(() => updateTask(db, events, kitchenOnly, input())), {
			code: 'forbidden'
		});
	});

	test('either category admin may confirm', async () => {
		for (const admin of [cleaning, events]) {
			const id = await createTask(db, sa, input());
			const { shifts } = await getTaskForAdmin(db, sa, id);
			await takeShift(db, kim, shifts[0].id);
			await reportShift(db, kim, shifts[0].id, {});
			assert.equal((await listConfirmations(db, admin)).length, 1);
			await confirmShift(db, admin, shifts[0].id, { hours: '2' });
		}
	});

	test('filters match any of the categories', async () => {
		await createTask(db, sa, input());
		const titles = async (f: Record<string, string | string[]>) =>
			(await listTasksForMember(db, kim, f, { today: LIST_DAY })).map((x) => x.title);
		assert.equal((await titles({ categoryIds: cat.Aufbau })).length, 1);
		assert.equal((await titles({ categoryIds: cat.Reinigung })).length, 1);
		assert.equal((await titles({ superCategoryIds: sup.Veranstaltungen })).length, 1);
		assert.equal((await titles({ categoryIds: cat.Kochen })).length, 0);
	});

	test('series pass their categories on to occurrences', async () => {
		const id = await createSeries(
			db,
			cleaning,
			{
				...input(),
				repeat: 'weekly',
				weekday: '1',
				anchor: '2026-12-01'
			},
			{ today: '2026-12-01' }
		);
		const s = await getSeriesForAdmin(db, events, id, { today: '2026-12-01' });
		assert.deepEqual(s.categoryIds, [cat.Reinigung, cat.Aufbau]);
		const occurrence = await getTaskForAdmin(db, events, s.upcoming[0].taskId);
		assert.deepEqual(occurrence.categoryIds, [cat.Reinigung, cat.Aufbau]);
	});
});

describe('category management', () => {
	test('superadmins only', async () => {
		assert.deepEqual(await codeOf(() => listCategoriesForManagement(db, cleaning)), {
			code: 'forbidden'
		});
		assert.deepEqual(await codeOf(() => createSuperCategory(db, cleaning, { name: 'X' })), {
			code: 'forbidden'
		});
	});

	test('create, rename and move, with usage counts', async () => {
		const garden = await createSuperCategory(db, sa, { name: 'Garten & Hof' });
		const id = await createCategory(db, sa, { name: 'Hecke', superCategoryId: garden });
		await createTask(db, sa, input({ categoryIds: [id] }));
		await updateCategory(db, sa, id, { name: 'Hecken', superCategoryId: sup['Haus & Hof'] });
		await renameSuperCategory(db, sa, garden, { name: 'Draußen' });

		const all = await listCategoriesForManagement(db, sa);
		const house = all.find((s) => s.id === sup['Haus & Hof'])!;
		assert.deepEqual(
			house.categories.map((c) => [c.name, c.tasks, c.admins]),
			[
				['Reinigung', 0, 1],
				['Garten', 0, 0],
				['Hecken', 1, 0] // moved: last
			]
		);
		assert.deepEqual(all.find((s) => s.id === garden)?.categories, []);
		assert.equal(all.find((s) => s.id === garden)?.name, 'Draußen');
	});

	test('names are unique (case-insensitive) within their level', async () => {
		assert.deepEqual((await codeOf(() => createSuperCategory(db, sa, { name: 'küche' })))?.fields, {
			name: 'category_name_taken'
		});
		assert.deepEqual(
			(
				await codeOf(() =>
					createCategory(db, sa, { name: 'garten', superCategoryId: sup['Haus & Hof'] })
				)
			)?.fields,
			{ name: 'category_name_taken' }
		);
		// the same name under another super category is fine
		await createCategory(db, sa, { name: 'Garten', superCategoryId: sup.Küche });
		assert.deepEqual((await codeOf(() => createSuperCategory(db, sa, { name: ' ' })))?.fields, {
			name: 'category_name_required'
		});
	});

	test('a category in use stays; an unused one goes with its capabilities', async () => {
		const id = await createTask(db, sa, input({ categoryIds: [cat.Garten] }));
		assert.ok(id);
		assert.deepEqual(await codeOf(() => deleteCategory(db, sa, cat.Garten)), {
			code: 'category_in_use'
		});
		await deleteCategory(db, sa, cat.Reinigung); // cleaning admin's capability goes too
		assert.deepEqual(await listTasksForAdmin(db, cleaning), []);
	});

	test('a super category must be empty to be deleted', async () => {
		assert.deepEqual(await codeOf(() => deleteSuperCategory(db, sa, sup.Küche)), {
			code: 'super_category_not_empty'
		});
		await deleteCategory(db, sa, cat.Kochen);
		await deleteSuperCategory(db, sa, sup.Küche);
		assert.equal((await listCategoriesForManagement(db, sa)).length, 2);
	});
});
