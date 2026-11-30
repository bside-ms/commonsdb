/*
 * Links from tasks and series (ROADMAP 6b step 3, 6d). Forms post them as
 * `links[i].key` (+ `links[i].title` for URLs):
 *
 *   builtin:<page id>      a page of our wiki
 *   <provider>:<ref>       an entry of a registered provider ('outline:<doc id>')
 *   url:<http(s) url>      any web page, titled by the admin
 *
 * Links belong to their entity: set in the same transaction as the task
 * or series, copied from a series to each new occurrence, removed when
 * a task is deleted for good (soft-deleted tasks keep them for restore).
 */
import * as v from 'valibot';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Db } from '@commonsdb/db';
import { knowledgeLink, wikiPage, type KnowledgeEntityType } from '@commonsdb/db/schema';
import { isAllowedHref } from '@commonsdb/richtext';
import { ValidationError } from '../errors.ts';
import { KnowledgeUnavailableError } from './provider.ts';
import { getKnowledgeProvider } from './registry.ts';

/** A db or a transaction. */
type Executor = Pick<Db, 'select' | 'insert' | 'update' | 'delete'>;

export const MAX_KNOWLEDGE_LINKS = 10;
export const MAX_LINK_TITLE = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PROVIDER = /^[a-z][a-z0-9-]{0,30}$/;
const PREVIEW_LENGTH = 160;

/** A link as forms post it, normalised. */
export type LinkInput = { key: string; title?: string };

const splitKey = (key: string) => {
	const i = key.indexOf(':');
	return i < 1 ? null : { provider: key.slice(0, i), ref: key.slice(i + 1) };
};

/** Lowercase what is case-insensitive; null if the key can't be a link. */
function normaliseKey(raw: string): string | null {
	const parts = splitKey(raw.trim());
	if (!parts) return null;
	const provider = parts.provider.toLowerCase();
	const ref = parts.ref.trim();
	if (provider === 'builtin') return UUID.test(ref) ? `builtin:${ref.toLowerCase()}` : null;
	if (provider === 'url') return isAllowedHref(ref) && /^https?:/i.test(ref) ? `url:${ref}` : null;
	if (!PROVIDER.test(provider) || ref.length === 0 || ref.length > 200) return null;
	return `${provider}:${ref}`;
}

const Link = v.union(
	[v.string(), v.object({ key: v.string(), title: v.optional(v.string()) })],
	'knowledge_link_invalid'
);

/** The links field of the task and series forms. Strings (old form) or objects. */
export const LinksInput = v.pipe(
	v.optional(v.array(Link, 'knowledge_link_invalid'), []),
	v.rawTransform(({ dataset, addIssue, NEVER }) => {
		const out = new Map<string, LinkInput>();
		for (const item of dataset.value) {
			const raw = typeof item === 'string' ? { key: item } : item;
			if (!raw.key.trim()) continue; // empty rows from the form
			const key = normaliseKey(raw.key);
			if (!key) {
				addIssue({
					message:
						key === null && raw.key.startsWith('url:')
							? 'link_url_invalid'
							: 'knowledge_link_invalid'
				});
				return NEVER;
			}
			const title = raw.title?.trim() || undefined;
			if (title && title.length > MAX_LINK_TITLE) {
				addIssue({ message: 'link_title_too_long' });
				return NEVER;
			}
			if (!out.has(key)) out.set(key, { key, title });
		}
		return [...out.values()];
	}),
	v.maxLength(MAX_KNOWLEDGE_LINKS, 'knowledge_links_too_many')
);

const keyOf = (l: { provider: string; ref: string }) => `${l.provider}:${l.ref}`;

/** Where a link leads; the UI builds the href. */
export type LinkTarget =
	| { kind: 'builtin'; slug: string }
	| { kind: 'provider'; provider: string; ref: string; label: string | null }
	| { kind: 'url'; url: string; host: string }
	| { kind: 'gone' };

/** A link as the admin form shows it. */
export type LinkView = { key: string; title: string; available: boolean; target: LinkTarget };

/** A link as members see it on a task. Preview only for built-in pages. */
export type TaskLink = LinkView & { preview: string | null };

type Entity = { type: KnowledgeEntityType; id: string };

async function load(db: Executor, type: KnowledgeEntityType, ids: string[]) {
	if (ids.length === 0) return [];
	return db
		.select({
			entityId: knowledgeLink.entityId,
			provider: knowledgeLink.provider,
			ref: knowledgeLink.ref,
			cachedTitle: knowledgeLink.cachedTitle,
			// live built-in page, if there is one
			slug: wikiPage.slug,
			title: wikiPage.title,
			searchText: wikiPage.searchText
		})
		.from(knowledgeLink)
		.leftJoin(
			wikiPage,
			and(
				eq(knowledgeLink.provider, 'builtin'),
				sql`${knowledgeLink.ref} = ${wikiPage.id}::text`,
				isNull(wikiPage.deletedAt)
			)
		)
		.where(and(eq(knowledgeLink.entityType, type), inArray(knowledgeLink.entityId, ids)))
		.orderBy(asc(knowledgeLink.position));
}

type Row = Awaited<ReturnType<typeof load>>[number];

/**
 * External entries count as available as long as their provider is
 * configured: checking each one would mean an API call per link and
 * page view. A gone Outline document shows up when it is opened.
 */
function view(r: Row): LinkView {
	const title = r.title ?? r.cachedTitle;
	if (r.provider === 'builtin') {
		return r.slug
			? { key: keyOf(r), title, available: true, target: { kind: 'builtin', slug: r.slug } }
			: { key: keyOf(r), title, available: false, target: { kind: 'gone' } };
	}
	if (r.provider === 'url') {
		return {
			key: keyOf(r),
			title,
			available: true,
			target: { kind: 'url', url: r.ref, host: new URL(r.ref).host.replace(/^www\./, '') }
		};
	}
	const provider = getKnowledgeProvider(r.provider);
	return provider
		? {
				key: keyOf(r),
				title,
				available: true,
				target: {
					kind: 'provider',
					provider: r.provider,
					ref: r.ref,
					label: provider.label ?? null
				}
			}
		: { key: keyOf(r), title, available: false, target: { kind: 'gone' } };
}

/** For the edit form. */
export async function listLinks(db: Executor, { type, id }: Entity): Promise<LinkView[]> {
	return (await load(db, type, [id])).map(view);
}

/** For the member's task page: plus a short preview of built-in pages. */
export async function listTaskLinks(db: Executor, taskId: string): Promise<TaskLink[]> {
	return (await load(db, 'task', [taskId])).map((r) => {
		const text = (r.searchText ?? '').replace(/\s+/g, ' ').trim();
		return {
			...view(r),
			preview: !text
				? null
				: text.length <= PREVIEW_LENGTH
					? text
					: `${text.slice(0, PREVIEW_LENGTH).replace(/\s+\S*$/, '')} …`
		};
	});
}

/** The title we already know for an external entry, from any entity linking it. */
async function knownTitle(db: Executor, provider: string, ref: string) {
	const [row] = await db
		.select({ title: knowledgeLink.cachedTitle })
		.from(knowledgeLink)
		.where(and(eq(knowledgeLink.provider, provider), eq(knowledgeLink.ref, ref)))
		.limit(1);
	return row?.title;
}

/**
 * Replace an entity's links (already parsed by LinksInput; bare keys are
 * accepted too). Titles:
 *
 *   builtin   the live page's title; new links must point at a live page
 *   url       the posted title, else the stored one (this entity, else any
 *             other: duplicates post bare keys); one of them is required
 *   provider  stored for this entity or any other (no API call), else
 *             fetched from the provider; must exist in its collection
 *
 * Links the entity already has stay even if their entry is gone
 * meanwhile, so saving a task never fails because a page was deleted.
 */
export async function setLinks(db: Executor, { type, id }: Entity, input: (string | LinkInput)[]) {
	const links = input.map((l) => (typeof l === 'string' ? { key: l } : l));
	const existing = new Map((await load(db, type, [id])).map((r) => [keyOf(r), r]));

	const builtinRefs = links.map((l) => splitKey(l.key)!).filter((p) => p.provider === 'builtin');
	const pages = builtinRefs.length
		? await db
				.select({ id: wikiPage.id, title: wikiPage.title })
				.from(wikiPage)
				.where(
					and(
						inArray(
							wikiPage.id,
							builtinRefs.map((p) => p.ref)
						),
						isNull(wikiPage.deletedAt)
					)
				)
		: [];
	const live = new Map(pages.map((p) => [p.id, p.title]));

	const rows = [];
	for (const [position, link] of links.entries()) {
		const { provider, ref } = splitKey(link.key)!;
		const stored = existing.get(link.key)?.cachedTitle;
		let title: string | undefined;

		if (provider === 'builtin') {
			title = live.get(ref) ?? stored;
			if (title === undefined) throw new ValidationError({ links: 'knowledge_link_not_found' });
		} else if (provider === 'url') {
			// duplicates and series occurrences post bare keys: reuse a known title
			title = link.title ?? stored ?? (await knownTitle(db, provider, ref));
			if (!title) throw new ValidationError({ links: 'link_title_required' });
		} else {
			title = stored ?? (await knownTitle(db, provider, ref));
			if (title === undefined) {
				const source = getKnowledgeProvider(provider);
				if (!source) throw new ValidationError({ links: 'knowledge_link_invalid' });
				const entry = await source.get(ref).catch((e) => {
					if (e instanceof KnowledgeUnavailableError) {
						throw new ValidationError({ links: 'knowledge_provider_unavailable' });
					}
					throw e;
				});
				if (!entry) throw new ValidationError({ links: 'knowledge_link_not_found' });
				// store the canonical id, even if the form posted a urlId
				if (entry.ref !== ref && links.some((l) => l.key === `${provider}:${entry.ref}`)) continue;
				rows.push(row(type, id, provider, entry.ref, entry.title, position));
				continue;
			}
		}
		rows.push(row(type, id, provider, ref, title, position));
	}

	await deleteLinks(db, type, [id]);
	if (rows.length > 0) await db.insert(knowledgeLink).values(rows);
}

const row = (
	entityType: KnowledgeEntityType,
	entityId: string,
	provider: string,
	ref: string,
	cachedTitle: string,
	position: number
) => ({
	entityType,
	entityId,
	provider,
	ref,
	cachedTitle: cachedTitle.slice(0, MAX_LINK_TITLE),
	position
});

/** Copy all links of one entity to another (series → new occurrence). */
export async function copyLinks(db: Executor, from: Entity, to: Entity) {
	const rows = await db
		.select()
		.from(knowledgeLink)
		.where(and(eq(knowledgeLink.entityType, from.type), eq(knowledgeLink.entityId, from.id)));
	if (rows.length === 0) return;
	await db
		.insert(knowledgeLink)
		.values(
			rows.map(({ id: _, createdAt: __, ...r }) => ({ ...r, entityType: to.type, entityId: to.id }))
		)
		.onConflictDoNothing();
}

export async function deleteLinks(db: Executor, type: KnowledgeEntityType, ids: string[]) {
	if (ids.length === 0) return;
	await db
		.delete(knowledgeLink)
		.where(and(eq(knowledgeLink.entityType, type), inArray(knowledgeLink.entityId, ids)));
}
