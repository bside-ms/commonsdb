/*
 * Attachments of external wiki entries (images, PDFs), fetched with our
 * token and streamed back, so members need no account at the source.
 * Everyone signed in may read, like the entries themselves.
 *
 * Only images and PDFs are shown inline; anything else is a download, so
 * an uploaded HTML file can never run on our origin.
 */
import { error } from '@sveltejs/kit';
import { getKnowledgeProvider, KnowledgeUnavailableError } from '@commonsdb/core';
import { requireActor } from '#lib/server/guards.ts';
import type { RequestHandler } from './$types';

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INLINE = /^(image\/(png|jpeg|gif|webp|avif)|application\/pdf)$/;

export const GET: RequestHandler = async ({ params }) => {
	requireActor();
	const provider = getKnowledgeProvider(params.provider);
	if (!provider?.attachment || !ID.test(params.id)) error(404, 'knowledge_entry_not_found');

	const file = await provider.attachment(params.id).catch((e) => {
		if (e instanceof KnowledgeUnavailableError) error(503, 'knowledge_provider_unavailable');
		throw e;
	});
	if (!file) error(404, 'knowledge_entry_not_found');

	const type = file.contentType.split(';')[0].trim().toLowerCase();
	const inline = INLINE.test(type);
	return new Response(file.body, {
		headers: {
			'content-type': inline ? type : 'application/octet-stream',
			'content-disposition': inline ? 'inline' : (file.contentDisposition ?? 'attachment'),
			'cache-control': 'private, max-age=300',
			'x-content-type-options': 'nosniff',
			'content-security-policy': "default-src 'none'; sandbox"
		}
	});
};
