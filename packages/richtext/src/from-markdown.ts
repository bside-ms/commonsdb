/*
 * Markdown from external knowledge sources (Outline) → sanitised HTML.
 * The opposite direction of markdown.ts, and deliberately separate from
 * the TipTap profiles: external content is never edited here, only shown.
 *
 * Allowed output is a little wider than the 'wiki' profile (images,
 * tables, task lists), because that is what Outline pages contain.
 * Headings shift down one level: the page title is our h1.
 */
import { Marked } from 'marked';
import sanitizeHtml from 'sanitize-html';
import { isAllowedHref } from './profiles.ts';

export type MarkdownToHtmlOptions = {
	/**
	 * Called for every link href and image src. Return the URL to use, or
	 * null to drop it (images disappear, links become plain text).
	 */
	rewriteUrl?: (url: string, kind: 'img' | 'a') => string | null;
};

const marked = new Marked({ gfm: true, breaks: false, async: false });

/** Outline quirks: a lone backslash is an empty line; :::info/:::warning notices. */
function preprocess(md: string): string {
	return md
		.replace(/\r\n?/g, '\n')
		.replace(/^\\$/gm, '')
		.replace(
			/^:::\s*(\w+)?\s*\n([\s\S]*?)\n:::\s*$/gm,
			(_, _kind, body: string) =>
				body
					.split('\n')
					.map((line) => `> ${line}`)
					.join('\n') + '\n'
		)
		.replace(/==([^=\n]+)==/g, '<mark>$1</mark>');
}

const HEADING = { h1: 'h2', h2: 'h3', h3: 'h4', h4: 'h4', h5: 'h4', h6: 'h4' } as const;

export function markdownToHtml(markdown: string, options: MarkdownToHtmlOptions = {}): string {
	const rewrite = options.rewriteUrl ?? ((url: string) => url);
	const raw = marked.parse(preprocess(markdown)) as string;

	return sanitizeHtml(raw, {
		allowedTags: [
			'p',
			'br',
			'h2',
			'h3',
			'h4',
			'strong',
			'em',
			'del',
			's',
			'mark',
			'code',
			'pre',
			'blockquote',
			'ul',
			'ol',
			'li',
			'a',
			'hr',
			'img',
			'input',
			'table',
			'thead',
			'tbody',
			'tr',
			'th',
			'td'
		],
		allowedAttributes: {
			a: ['href', 'target', 'rel'],
			img: ['src', 'alt', 'loading'],
			input: ['type', 'checked', 'disabled'],
			ol: ['start']
		},
		// our rewrite decides; relative URLs (our routes) must survive
		allowedSchemes: ['http', 'https', 'mailto', 'tel'],
		allowProtocolRelative: false,
		transformTags: {
			...Object.fromEntries(
				Object.entries(HEADING).map(([from, to]) => [from, sanitizeHtml.simpleTransform(to, {})])
			),
			a: (_tag, attribs): sanitizeHtml.Tag => {
				const href = attribs.href ? rewrite(attribs.href, 'a') : null;
				if (!href || (!href.startsWith('/') && !isAllowedHref(href))) {
					return { tagName: 'span', attribs: {} };
				}
				return href.startsWith('/')
					? { tagName: 'a', attribs: { href } }
					: {
							tagName: 'a',
							attribs: { href, target: '_blank', rel: 'noopener noreferrer nofollow' }
						};
			},
			img: (_tag, attribs): sanitizeHtml.Tag => {
				const src = attribs.src ? rewrite(attribs.src, 'img') : null;
				const ok = src && (src.startsWith('/') || /^https:/.test(src));
				return {
					tagName: 'img',
					attribs: ok ? { src, alt: attribs.alt ?? '', loading: 'lazy' } : {}
				};
			},
			input: (_tag, attribs) =>
				attribs.type === 'checkbox'
					? {
							tagName: 'input',
							attribs: {
								type: 'checkbox',
								disabled: '',
								...(attribs.checked !== undefined ? { checked: '' } : {})
							}
						}
					: { tagName: 'span', attribs: {} }
		},
		exclusiveFilter: (frame) => frame.tag === 'img' && !frame.attribs.src
	});
}
