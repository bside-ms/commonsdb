/*
 * KnowledgeProvider for an Outline instance (ARCHITECTURE.md). One API
 * token, limited to one collection; read-only, editing stays in Outline.
 * Markdown → sanitised HTML here; attachments go through our proxy route
 * because Outline URLs need its login. Short in-memory cache.
 */
import { markdownToHtml } from '@commonsdb/richtext';
import type { KnowledgeEntry, KnowledgeHit, KnowledgeProvider } from './provider.ts';

export type OutlineConfig = {
	id: string; // 'outline'
	baseUrl: string;
	token: string;
	collection: string; // uuid or urlId
	attachmentUrl: (attachmentId: string) => string;
	ttlMs?: number;
};

type OutlineDoc = {
	id: string;
	title: string;
	text: string;
	url: string;
	collectionId: string;
	updatedAt: string;
};

export function outlineProvider(config: OutlineConfig): KnowledgeProvider {
	const ttl = config.ttlMs ?? 60_000;
	const cache = new Map<string, { at: number; entry: KnowledgeEntry | null }>();
	let collectionId: Promise<string> | null = null;

	async function api<T>(method: string, body: object): Promise<T | null> {
		const res = await fetch(`${config.baseUrl}/api/${method}`, {
			method: 'POST',
			headers: { authorization: `Bearer ${config.token}`, 'content-type': 'application/json' },
			body: JSON.stringify(body)
		});
		if (res.status === 404 || res.status === 403) return null;
		if (!res.ok) throw new Error(`outline ${method}: ${res.status}`);
		return ((await res.json()) as { data: T }).data;
	}

	const collection = () =>
		(collectionId ??= api<{ id: string }>('collections.info', { id: config.collection }).then(
			(c) => {
				if (!c) throw new Error('outline collection not found');
				return c.id;
			}
		));

	return {
		id: config.id,

		async search(q, limit = 8): Promise<KnowledgeHit[]> {
			const hits = await api<{ context: string; document: OutlineDoc }[]>('documents.search', {
				query: q,
				collectionId: await collection(),
				limit
			});
			return (hits ?? []).map((h) => ({
				provider: config.id,
				ref: h.document.id,
				title: h.document.title,
				snippet: h.context
					? h.context.replace(/<b>(.*?)<\/b>/g, '«$1»').replace(/<[^>]+>/g, '')
					: null
			}));
		},

		async get(ref): Promise<KnowledgeEntry | null> {
			const hit = cache.get(ref);
			if (hit && Date.now() - hit.at < ttl) return hit.entry;
			const doc = await api<OutlineDoc>('documents.info', { id: ref });
			const entry =
				!doc || doc.collectionId !== (await collection())
					? null
					: {
							provider: config.id,
							ref: doc.id,
							title: doc.title,
							html: markdownToHtml(doc.text, {
								rewriteSrc: (src) => {
									const id = /attachments\.redirect\?id=([0-9a-f-]+)/.exec(src)?.[1];
									return id ? config.attachmentUrl(id) : null; // null drops the image
								}
							}),
							updatedAt: new Date(doc.updatedAt),
							url: `${config.baseUrl}${doc.url}`,
							editUrl: `${config.baseUrl}${doc.url}/edit`
						};
			cache.set(ref, { at: Date.now(), entry });
			return entry;
		}
	};
}
