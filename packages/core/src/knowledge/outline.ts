/*
 * KnowledgeProvider for an Outline instance (ROADMAP 6d). One API token,
 * limited to one collection: search is filtered by it, and get() treats
 * documents of other collections as not found. Read-only; editing stays
 * in Outline (editUrl).
 *
 * Markdown → sanitised HTML happens here, so members never need an
 * Outline account: attachments are rewritten to our proxy route, links
 * to other Outline documents to our /wiki/ext route.
 *
 * Results of get() are cached in memory for `ttlMs` (default 60 s),
 * "not found" included.
 */
import { markdownToHtml } from '@commonsdb/richtext';
import {
	KnowledgeUnavailableError,
	type KnowledgeAttachment,
	type KnowledgeEntry,
	type KnowledgeHit,
	type KnowledgeProvider
} from './provider.ts';

export type OutlineConfig = {
	/** Provider id, stored in knowledge_link.provider. */
	id: string;
	label: string;
	/** e.g. https://wiki.b-side.ms, no trailing slash needed. */
	baseUrl: string;
	token: string;
	/** Collection uuid or urlId (the part after the last '-' in its URL). */
	collection: string;
	/** Our URL for an Outline attachment id. */
	attachmentUrl: (attachmentId: string) => string;
	/** Our URL for another Outline document (uuid or urlId). */
	entryUrl: (ref: string) => string;
	ttlMs?: number;
	fetch?: typeof fetch;
};

type OutlineDoc = {
	id: string;
	urlId: string;
	title: string;
	text: string;
	/** Relative, e.g. /doc/aufbau-hansaflohmarkt-UdHwp1u7mC */
	url: string;
	collectionId: string;
	updatedAt: string;
};

const ATTACHMENT = /\/api\/attachments\.redirect\?id=([0-9a-f-]{36})/i;
const DOC_LINK = /^\/doc\/(?:[^/?#]*-)?([A-Za-z0-9]{10})(?:[/?#].*)?$/;

export function outlineProvider(config: OutlineConfig): KnowledgeProvider {
	const base = config.baseUrl.replace(/\/+$/, '');
	const http = config.fetch ?? fetch;
	const ttl = config.ttlMs ?? 60_000;
	const cache = new Map<string, { at: number; entry: KnowledgeEntry | null }>();
	let collectionId: Promise<string> | null = null;

	/** null = not found / no access; throws KnowledgeUnavailableError otherwise. */
	async function api<T>(method: string, body: object): Promise<T | null> {
		let res: Response;
		try {
			res = await http(`${base}/api/${method}`, {
				method: 'POST',
				headers: {
					authorization: `Bearer ${config.token}`,
					'content-type': 'application/json',
					accept: 'application/json'
				},
				body: JSON.stringify(body),
				signal: AbortSignal.timeout(5000)
			});
		} catch (e) {
			throw new KnowledgeUnavailableError(config.id, e);
		}
		// Outline answers 400 for malformed ids, 403/404 for missing or hidden ones
		if ([400, 403, 404].includes(res.status)) return null;
		if (!res.ok) throw new KnowledgeUnavailableError(config.id, `${method}: ${res.status}`);
		return ((await res.json()) as { data: T }).data;
	}

	function collection(): Promise<string> {
		collectionId ??= api<{ id: string }>('collections.info', { id: config.collection }).then(
			(c) => {
				if (!c) throw new Error(`outline collection not found: ${config.collection}`);
				return c.id;
			},
			(e) => {
				collectionId = null; // try again next time
				throw e;
			}
		);
		return collectionId;
	}

	const rewrite = (url: string, kind: 'img' | 'a'): string | null => {
		const attachment = ATTACHMENT.exec(url)?.[1];
		if (attachment) return config.attachmentUrl(attachment.toLowerCase());
		const path = url.startsWith(base) ? url.slice(base.length) : url;
		const doc = kind === 'a' ? DOC_LINK.exec(path)?.[1] : undefined;
		if (doc) return config.entryUrl(doc);
		// other relative Outline URLs need its login: drop images, absolutise links
		if (path.startsWith('/')) return kind === 'img' ? null : `${base}${path}`;
		return url;
	};

	return {
		id: config.id,
		label: config.label,

		async search(q, limit = 8): Promise<KnowledgeHit[]> {
			const hits = await api<{ context: string | null; document: OutlineDoc }[]>(
				'documents.search',
				{ query: q, collectionId: await collection(), limit }
			);
			return (hits ?? []).map((h) => ({
				provider: config.id,
				ref: h.document.id,
				title: h.document.title,
				snippet: h.context
					? h.context
							.replace(/<b>(.*?)<\/b>/g, '«$1»')
							.replace(/<[^>]+>/g, '')
							.replace(/\s+/g, ' ')
							.trim() || null
					: null
			}));
		},

		async get(ref): Promise<KnowledgeEntry | null> {
			const cached = cache.get(ref);
			if (cached && Date.now() - cached.at < ttl) return cached.entry;

			const doc = await api<OutlineDoc>('documents.info', { id: ref });
			const entry: KnowledgeEntry | null =
				!doc || doc.collectionId !== (await collection())
					? null
					: {
							provider: config.id,
							ref: doc.id,
							title: doc.title,
							html: markdownToHtml(doc.text, { rewriteUrl: rewrite }),
							updatedAt: new Date(doc.updatedAt),
							url: `${base}${doc.url}`,
							editUrl: `${base}${doc.url}/edit`
						};
			cache.set(ref, { at: Date.now(), entry });
			return entry;
		},

		async attachment(id): Promise<KnowledgeAttachment | null> {
			let res: Response;
			try {
				// redirects to a signed URL (local storage: same host, S3: elsewhere)
				res = await http(`${base}/api/attachments.redirect?id=${encodeURIComponent(id)}`, {
					headers: { authorization: `Bearer ${config.token}` },
					redirect: 'follow',
					signal: AbortSignal.timeout(15_000)
				});
			} catch (e) {
				throw new KnowledgeUnavailableError(config.id, e);
			}
			if ([400, 403, 404].includes(res.status)) return null;
			if (!res.ok || !res.body) throw new KnowledgeUnavailableError(config.id, res.status);
			return {
				body: res.body,
				contentType: res.headers.get('content-type') ?? 'application/octet-stream',
				contentDisposition: res.headers.get('content-disposition')
			};
		}
	};
}
