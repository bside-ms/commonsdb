import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { createTestDb, insertCategories, insertUser } from '@commonsdb/db/testing';
import type { Actor } from '../roles.ts';
import { createSeries, getSeriesForAdmin } from './series/service.ts';
import { createTask, getTaskForMember, listTasksForMember, takeShift } from './service.ts';

const t = await createTestDb();
const { db } = t;
after(() => t.close());

const today = '2026-12-07'; // a Monday
let sa: Actor, kim: Actor, lou: Actor, cat: Record<string, string>;

beforeEach(async () => {
	await t.reset();
	sa = await insertUser(db, { id: 'sa', role: 'superadmin' });
	kim = await insertUser(db, { id: 'kim', name: 'Kim' });
	lou = await insertUser(db, { id: 'lou', name: 'Lou' });
	({ cat } = await insertCategories(db, { Haus: ['Reinigung'] }));
});

test('an occurrence lists the coming dates of its series', async () => {
	const id = await createSeries(
		db,
		sa,
		{
			title: 'Treppe wischen',
			categoryIds: [cat.Reinigung],
			shifts: [{ hours: '1' }, { hours: '1' }],
			repeat: 'weekly',
			weekday: '0',
			anchor: today
		},
		{ today }
	);
	const { upcoming } = await getSeriesForAdmin(db, sa, id, { today });
	const [first, second] = upcoming;
	const detail = await getTaskForMember(db, kim, first.taskId, { today });
	await takeShift(db, lou, detail.series!.dates[1].firstFreeShiftId!);
	await takeShift(db, kim, detail.series!.dates[0].firstFreeShiftId!);

	const again = await getTaskForMember(db, kim, first.taskId, { today });
	assert.equal(again.series!.rule.repeat, 'weekly');
	const [d1, d2] = again.series!.dates;
	assert.equal(d1.taskId, first.taskId);
	assert.deepEqual([d1.mine, d1.free, d1.total], [true, 1, 2]);
	assert.equal(d2.taskId, second.taskId);
	assert.deepEqual([d2.mine, d2.free, d2.people], [false, 1, [{ name: 'Lou', guest: false }]]);
});

test('a one-off task has no series block', async () => {
	const id = await createTask(db, sa, {
		title: 'Einmal',
		categoryIds: [cat.Reinigung],
		whenKind: 'date',
		startsOn: today,
		shifts: [{ hours: '1' }]
	});
	assert.equal((await getTaskForMember(db, kim, id, { today })).series, null);
});

test('the member list shows a series once, with how many dates follow', async () => {
	await createSeries(
		db,
		sa,
		{
			title: 'Treppe wischen',
			categoryIds: [cat.Reinigung],
			shifts: [{ hours: '1' }],
			repeat: 'weekly',
			weekday: '0',
			anchor: today
		},
		{ today }
	);
	await createTask(db, sa, {
		title: 'Einmal',
		categoryIds: [cat.Reinigung],
		whenKind: 'date',
		startsOn: today,
		shifts: [{ hours: '1' }]
	});
	const all = await listTasksForMember(db, kim, {}, { today });
	const collapsed = await listTasksForMember(db, kim, {}, { today, collapseSeries: true });
	const series = all.filter((x) => x.seriesId);
	assert.ok(series.length > 1);
	assert.deepEqual(
		collapsed.map((x) => [x.title, x.moreDates]),
		[
			['Einmal', 0],
			['Treppe wischen', series.length - 1]
		]
	);
	assert.equal(collapsed[1].id, series[0].id); // the first date
});

test('tasks that are over leave the member list, unless the member holds a shift', async () => {
	const mk = (title: string, startsOn: string) =>
		createTask(db, sa, {
			title,
			categoryIds: [cat.Reinigung],
			whenKind: 'date',
			startsOn,
			shifts: [{ hours: '1' }]
		});
	await mk('Gestern', '2026-12-06');
	await mk('Heute', today);
	const held = await mk('Gestern, meins', '2026-12-06');
	const detail = await getTaskForMember(db, kim, held, { today: '2026-12-06' });
	await takeShift(db, kim, detail.shifts[0].id);

	const titles = async (who: Actor) =>
		(await listTasksForMember(db, who, {}, { today })).map((x) => x.title).sort();
	assert.deepEqual(await titles(lou), ['Heute']);
	assert.deepEqual(await titles(kim), ['Gestern, meins', 'Heute']);
});
