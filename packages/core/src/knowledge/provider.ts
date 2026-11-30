/**
 * The KnowledgeProvider port (ARCHITECTURE.md): where wiki entries live.
 * Entities link to entries by `{ provider, ref }`; they never own content.
 *
 * Everything a reader needs comes back as sanitised HTML, so the app can
 * show an entry without knowing where it lives: the built-in wiki renders
 * its TipTap JSON, the Outline adapter renders Outline's Markdown and
 * routes attachments through our server.
 */
export type KnowledgeHit = {
	provider: string;
	ref: string;
	title: string;
	/** Short text around the match, plain text with «…» around hits. */
	snippet: string | null;
};

export type KnowledgeEntry = {
	provider: string;
	ref: string;
	title: string;
	/** Sanitised HTML, ready to render. */
	html: string;
	updatedAt: Date;
	/** Where to read it in the app (built-in) or outside (Outline). */
	url: string;
	/** Set when the content is edited somewhere else (Outline). */
	editUrl: string | null;
};

/** A file behind an entry (images, PDFs), streamed through our server. */
export type KnowledgeAttachment = {
	body: ReadableStream<Uint8Array>;
	contentType: string;
	/** As the provider sent it, if any. */
	contentDisposition: string | null;
};

export interface KnowledgeProvider {
	/** Stored in knowledge_link.provider, e.g. 'builtin', 'outline'. */
	readonly id: string;
	/** Name of the source as members see it, e.g. "B-Side Wiki". Config, not UI text. */
	readonly label?: string;
	search(q: string, limit?: number): Promise<KnowledgeHit[]>;
	/** null when the entry is gone (deleted, no access, other collection). */
	get(ref: string): Promise<KnowledgeEntry | null>;
	/** Only external providers; null when the file is gone. */
	attachment?(id: string): Promise<KnowledgeAttachment | null>;
}

/** The provider could not be reached (network, 5xx). Not "not found". */
/** The provider could not be reached (network, 5xx). Not "not found". */
export class KnowledgeUnavailableError extends Error {
	readonly provider: string;

	constructor(provider: string, cause?: unknown) {
		super(`knowledge provider ${provider} unavailable`, { cause });
		this.provider = provider;
	}
}
