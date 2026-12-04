/*
 * Links to URLs and external providers (ROADMAP 6d). Built-in links stay
 * covered by links.test.ts.
 */
import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, test } from 'node:test';
import { createTestDb, insertCategories, insertUser } from '@commonsdb/db/testing';
import { ValidationError } from '../errors.ts';
import type { Actor } from '../roles.ts';
import {
	createTask,
	duplicateTask,
	getTaskForAdmin,
	getTaskForMember,
	updateTask
} from '../tasks/service.ts';
import { KnowledgeUnavailableError, type KnowledgeProvider } from './provider.ts';
import { clearKnowledgeProviders, registerKnowledgeProvider } from './registry.ts';

const t = await createTestDb();
const { db } = t;
after(() => t.close());

let sa: Actor, kim: Actor;
let cat: Record<string, string>;
let gets: string[];
let down: boolean;

const fake: KnowledgeProvider = {
	id: 'outline',
	label: 'B-Side Wiki',
	search: async () => [],
	get: async (ref) => {
		gets.push(ref);
		if (down) throw new KnowledgeUnavailableError('outline');
		if (ref === 'UdHwp1u7mC' || ref === 'doc-1') {
			return {
				provider: 'outline',
				ref: 'doc-1',
				title: 'Aufbau',
				html: '',
				updatedAt: new Date(),
				url: '',
				editUrl: null
			};
		}
		return null;
	}
};

beforeEach(async () => {
	await t.reset();
	gets = [];
	down = false;
	registerKnowledgeProvider(fake);
	sa = await insertUser(db, { id: 'sa', role: 'superadmin' });
	kim = await insertUser(db, { id: 'kim', name: 'Kim' });
	({ cat } = await insertCategories(db, { 'Haus & Hof': ['Garten'] }));
});
afterEach(() => clearKnowledgeProviders());

const task = (links: unknown) => ({
	title: 'Flohmarkt aufbauen',
	categoryIds: [cat.Garten],
	whenKind: 'date',
	startsOn: '2026-12-05',
	shifts: [{ hours: '2' }],
	links
});

const fieldOf = (code: string) => (e: unknown) =>
	e instanceof ValidationError && e.fields.links === code;

test('url links need a title and http(s)', async () => {
	await assert.rejects(
		createTask(db, sa, task([{ key: 'url:https://b-side.ms' }])),
		fieldOf('link_title_required')
	);
	await assert.rejects(
		createTask(db, sa, task([{ key: 'url:javascript:alert(1)', title: 'x' }])),
		fieldOf('link_url_invalid')
	);
	await assert.rejects(
		createTask(db, sa, task([{ key: 'url:ftp://b-side.ms', title: 'x' }])),
		fieldOf('link_url_invalid')
	);

	const id = await createTask(
		db,
		sa,
		task([{ key: 'url:https://www.b-side.ms/programm', title: 'Programm' }])
	);
	const [link] = (await getTaskForMember(db, kim, id)).links;
	assert.equal(link.title, 'Programm');
	assert.deepEqual(link.target, {
		kind: 'url',
		url: 'https://www.b-side.ms/programm',
		host: 'b-side.ms'
	});
});

test('provider links take their title from the provider, store the canonical id', async () => {
	const id = await createTask(db, sa, task([{ key: 'outline:UdHwp1u7mC', title: 'ignored' }]));
	const [link] = (await getTaskForAdmin(db, sa, id)).links;
	assert.equal(link.key, 'outline:doc-1');
	assert.equal(link.title, 'Aufbau');
	assert.deepEqual(link.target, {
		kind: 'provider',
		provider: 'outline',
		ref: 'doc-1',
		label: 'B-Side Wiki'
	});
});

test('known provider links need no API call (saving again, duplicating)', async () => {
	const id = await createTask(db, sa, task([{ key: 'outline:doc-1' }]));
	gets = [];
	down = true; // Outline is down: saving and duplicating still work
	await updateTask(db, sa, id, task([{ key: 'outline:doc-1' }]));
	await duplicateTask(db, sa, id);
	assert.deepEqual(gets, []);
});

test('unknown entries, unknown providers and an unreachable provider are refused', async () => {
	await assert.rejects(
		createTask(db, sa, task(['outline:nope'])),
		fieldOf('knowledge_link_not_found')
	);
	await assert.rejects(createTask(db, sa, task(['notion:abc'])), fieldOf('knowledge_link_invalid'));
	down = true;
	await assert.rejects(
		createTask(db, sa, task(['outline:doc-1'])),
		fieldOf('knowledge_provider_unavailable')
	);
});

test('links of a provider that is no longer configured show as unavailable', async () => {
	const id = await createTask(db, sa, task(['outline:doc-1']));
	clearKnowledgeProviders();
	const [link] = (await getTaskForMember(db, kim, id)).links;
	assert.equal(link.available, false);
	assert.equal(link.title, 'Aufbau');
});
