import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { outlineProvider } from './outline.ts';
import { KnowledgeUnavailableError } from './provider.ts';

const COLLECTION = '11111111-1111-4111-8111-111111111111';
const DOC = '22222222-2222-4222-8222-222222222222';

type Call = { method: string; body: Record<string, unknown> };
let calls: Call[];
let docs: Record<string, object>;
let down: boolean;

const fakeFetch = (async (url: string | URL, init?: RequestInit) => {
	if (down) throw new TypeError('fetch failed');
	const method = String(url).split('/api/')[1];
	const body = JSON.parse(String(init?.body ?? '{}'));
	calls.push({ method, body });
	const json = (data: unknown, status = 200) =>
		new Response(JSON.stringify({ data }), {
			status,
			headers: { 'content-type': 'application/json' }
		});
	if (method === 'collections.info') return json({ id: COLLECTION });
	if (method === 'documents.info') return docs[body.id] ? json(docs[body.id]) : json(null, 404);
	if (method === 'documents.search') {
		return json([{ context: 'Die <b>Bänke</b> stehen im Keller', document: docs[DOC] }]);
	}
	return json(null, 500);
}) as typeof fetch;

const provider = () =>
	outlineProvider({
		id: 'outline',
		label: 'B-Side Wiki',
		baseUrl: 'https://wiki.example/',
		token: 'ol_api_test',
		collection: 'y1TGAZB5hK',
		attachmentUrl: (id) => `/wiki/ext/outline/attachments/${id}`,
		entryUrl: (ref) => `/wiki/ext/outline/${ref}`,
		fetch: fakeFetch
	});

beforeEach(() => {
	calls = [];
	down = false;
	docs = {
		[DOC]: {
			id: DOC,
			urlId: 'UdHwp1u7mC',
			title: 'Aufbau Hansaflohmarkt',
			text: '![Plan](/api/attachments.redirect?id=33333333-3333-4333-8333-333333333333)\n\nSiehe [Abbau](/doc/abbau-hansaflohmarkt-bcgfuuDEQi).',
			url: '/doc/aufbau-hansaflohmarkt-UdHwp1u7mC',
			collectionId: COLLECTION,
			updatedAt: '2026-11-29T18:00:00.000Z'
		},
		other: {
			id: 'other',
			title: 'Geheim',
			text: '',
			url: '/doc/x',
			collectionId: 'elsewhere',
			updatedAt: '2026-11-29T18:00:00.000Z'
		}
	};
});

test('search is limited to the collection and marks hits', async () => {
	const [hit] = await provider().search('Bänke');
	const search = calls.find((c) => c.method === 'documents.search')!;
	assert.equal(search.body.collectionId, COLLECTION);
	assert.deepEqual(hit, {
		provider: 'outline',
		ref: DOC,
		title: 'Aufbau Hansaflohmarkt',
		snippet: 'Die «Bänke» stehen im Keller'
	});
});

test('get renders HTML with our attachment and document routes', async () => {
	const entry = (await provider().get(DOC))!;
	assert.equal(entry.title, 'Aufbau Hansaflohmarkt');
	assert.match(
		entry.html,
		/src="\/wiki\/ext\/outline\/attachments\/33333333-3333-4333-8333-333333333333"/
	);
	assert.match(entry.html, /href="\/wiki\/ext\/outline\/bcgfuuDEQi"/);
	assert.equal(entry.url, 'https://wiki.example/doc/aufbau-hansaflohmarkt-UdHwp1u7mC');
	assert.equal(entry.editUrl, 'https://wiki.example/doc/aufbau-hansaflohmarkt-UdHwp1u7mC/edit');
});

test('documents of other collections and unknown ones are not found', async () => {
	const p = provider();
	assert.equal(await p.get('other'), null);
	assert.equal(await p.get('missing'), null);
});

test('get is cached', async () => {
	const p = provider();
	await p.get(DOC);
	await p.get(DOC);
	assert.equal(calls.filter((c) => c.method === 'documents.info').length, 1);
});

test('network errors are "unavailable", not "not found"', async () => {
	down = true;
	await assert.rejects(provider().get(DOC), KnowledgeUnavailableError);
});
