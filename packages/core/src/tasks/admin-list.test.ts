import assert from 'node:assert/strict';
import { after, beforeEach, describe, test } from 'node:test';
import { createTestDb, insertCategories, insertUser } from '@commonsdb/db/testing';
import type { Actor } from '../roles.ts';
import { confirmShift, countConfirmations } from './confirmation.ts';
import { createSeries } from './series/service.ts';
import {
	createTask,
	getTaskForAdmin,
	listTasksForAdmin,
	reportShift,
	setCapabilities,
	takeShift
} from './service.ts';
import { adminTaskState } from './shifts.ts';

const t = await createTestDb();
const { db } = t;
after(() => t.close());

const today = '2026-12-10';
let sa: Actor, admin: Actor, kim: Actor;
let cat: Record<string, string>, sup: Record<string, string>;

beforeEach(async () => {
	await t.reset();
	sa = await insertUser(db, { id: 'sa', role: 'superadmin' });
	admin = await insertUser(db, { id: 'ad', role: 'admin' });
	kim = await insertUser(db, { id: 'kim', name: 'Kim Krause' });
	({ cat, sup } = await insertCategories(db, {
		'Haus & Hof': ['Reinigung', 'Garten'],
		Küche: ['Kochen']
	}));
	await setCapabilities(db, sa, admin.id, [cat.Reinigung, cat.Kochen]);
});

const make = (title: string, over: Record<string, unknown> = {}) =>
	createTask(db, sa, {
		title,
		categoryIds: [cat.Reinigung],
		whenKind: 'date',
		startsOn: '2026-12-12',
		shifts: [{ hours: '2' }],
		...over
	});

const firstShift = async (id: string) => (await getTaskForAdmin(db, sa, id)).shifts[0].id;
const list = async (filter: Record<string, unknown> = {}, actor = sa) =>
	listTasksForAdmin(db, actor, filter, { today });
const titles = async (filter: Record<string, unknown> = {}) =>
	(await list(filter)).map((x) => x.title).sort();

describe('adminTaskState', () => {
	const day = { startsOn: '2026-12-01', endsOn: null };
	test('follows the prototype', () => {
		assert.equal(adminTaskState(day, [{ status: 'open' }], '2026-12-01'), 'open');
		assert.equal(adminTaskState(day, [{ status: 'open' }], '2026-12-02'), 'expired');
		assert.equal(
			adminTaskState(day, [{ status: 'open' }, { status: 'taken' }], '2026-12-05'),
			'taken'
		);
		assert.equal(
			adminTaskState(day, [{ status: 'confirmed' }, { status: 'open' }], '2026-12-05'),
			'taken'
		);
		assert.equal(
			adminTaskState(day, [{ status: 'confirmed' }, { status: 'reported' }], today),
			'waiting'
		);
		assert.equal(adminTaskState(day, [{ status: 'confirmed' }], today), 'done');
		// a range runs until its last day
		assert.equal(
			adminTaskState({ startsOn: '2026-12-01', endsOn: '2026-12-10' }, [{ status: 'open' }], today),
			'open'
		);
	});
});

describe('admin task list', () => {
	test('every item carries its state', async () => {
		await make('Offen');
		await make('Vorbei', { startsOn: '2026-12-01' });
		const taken = await make('Angenommen');
		await takeShift(db, kim, await firstShift(taken));
		const waiting = await make('Gemeldet');
		await takeShift(db, kim, await firstShift(waiting));
		await reportShift(db, kim, await firstShift(waiting), {});
		const done = await make('Erledigt');
		await takeShift(db, kim, await firstShift(done));
		await reportShift(db, kim, await firstShift(done), {});
		await confirmShift(db, sa, await firstShift(done), { hours: '2' });

		const states = Object.fromEntries((await list()).map((x) => [x.title, x.state]));
		assert.deepEqual(states, {
			Offen: 'open',
			Vorbei: 'expired',
			Angenommen: 'taken',
			Gemeldet: 'waiting',
			Erledigt: 'done'
		});
		assert.equal(await countConfirmations(db, admin), 1);
	});

	test('search finds title, place and people on a shift', async () => {
		const id = await make('Saal putzen', { place: 'Großer Saal' });
		await make('Hecke schneiden');
		await takeShift(db, kim, await firstShift(id));
		assert.deepEqual(await titles({ q: 'putz' }), ['Saal putzen']);
		assert.deepEqual(await titles({ q: 'großer' }), ['Saal putzen']);
		assert.deepEqual(await titles({ q: 'krause' }), ['Saal putzen']);
		assert.deepEqual(await titles({ q: '100%' }), []);
	});

	test('areas and categories combine, several at once', async () => {
		await make('Putzen');
		await make('Garten', { categoryIds: [cat.Garten] });
		await make('Kochen', { categoryIds: [cat.Kochen] });
		await make('Beides', { categoryIds: [cat.Garten, cat.Kochen] });

		assert.deepEqual(await titles({ superCategoryIds: [sup.Küche] }), ['Beides', 'Kochen']);
		assert.deepEqual(await titles({ categoryIds: [cat.Reinigung, cat.Garten] }), [
			'Beides',
			'Garten',
			'Putzen'
		]);
		assert.deepEqual(
			await titles({ superCategoryIds: [sup['Haus & Hof']], categoryIds: [cat.Garten] }),
			['Beides', 'Garten']
		);
		// a single value (one chip in the URL) and junk ids
		assert.deepEqual(await titles({ categoryIds: cat.Kochen }), ['Beides', 'Kochen']);
		assert.equal((await titles({ categoryIds: ['nope'] })).length, 4);
	});

	test('every admin sees everything; "mine" narrows to the own areas', async () => {
		await make('Garten', { categoryIds: [cat.Garten] });
		await make('Putzen');
		const names = async (actor: Actor, f = {}) => (await list(f, actor)).map((x) => x.title).sort();
		assert.deepEqual(await names(admin), ['Garten', 'Putzen']);
		assert.deepEqual(await names(admin, { mine: 'on' }), ['Putzen']);
		// no capabilities: responsible for everything
		const plain = await insertUser(db, { id: 'plain', role: 'admin' });
		assert.deepEqual(await names(plain, { mine: 'on' }), ['Garten', 'Putzen']);
	});

	test('"only once" hides series occurrences', async () => {
		await make('Einmal');
		await createSeries(
			db,
			sa,
			{
				title: 'Jede Woche',
				categoryIds: [cat.Reinigung],
				shifts: [{ hours: '1' }],
				repeat: 'weekly',
				weekday: '1',
				anchor: today
			},
			{ today }
		);
		assert.ok((await titles()).includes('Jede Woche'));
		assert.deepEqual(await titles({ onlyOnce: 'on' }), ['Einmal']);
	});
});
