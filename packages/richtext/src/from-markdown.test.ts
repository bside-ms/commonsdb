import assert from 'node:assert/strict';
import { test } from 'node:test';
import { markdownToHtml } from './from-markdown.ts';

test('headings shift down, the page title is h1', () => {
	const html = markdownToHtml('# Aufbau\n\n## Material');
	assert.match(html, /<h2>Aufbau<\/h2>/);
	assert.match(html, /<h3>Material<\/h3>/);
});

test('scripts, event handlers and javascript: links are removed', () => {
	const html = markdownToHtml(
		'<script>alert(1)</script>\n\n<img src="x" onerror="alert(1)">\n\n[klick](javascript:alert(1))'
	);
	assert.doesNotMatch(html, /script|onerror|javascript/i);
	assert.match(html, /<p>klick<\/p>/);
});

test('urls go through rewriteUrl; null drops images', () => {
	const html = markdownToHtml(
		'![Plan](/api/attachments.redirect?id=1)\n\n![x](/secret.png)\n\n[Doc](/doc/a-b)',
		{
			rewriteUrl: (url, kind) =>
				url.includes('attachments')
					? '/wiki/ext/outline/attachments/1'
					: kind === 'a'
						? '/wiki/ext/outline/b'
						: null
		}
	);
	assert.match(
		html,
		/<img src="\/wiki\/ext\/outline\/attachments\/1" alt="Plan" loading="lazy" \/>/
	);
	assert.doesNotMatch(html, /secret/);
	assert.match(html, /<a href="\/wiki\/ext\/outline\/b">Doc<\/a>/);
});

test('external links open in a new tab', () => {
	assert.match(
		markdownToHtml('[B-Side](https://b-side.ms)'),
		/<a href="https:\/\/b-side.ms" target="_blank" rel="noopener noreferrer nofollow">/
	);
});

test('outline notices become quotes, lone backslashes empty lines', () => {
	const html = markdownToHtml(':::info\nSchlüssel im Büro\n:::\n\\\nweiter');
	assert.match(html, /<blockquote>\s*<p>Schlüssel im Büro<\/p>\s*<\/blockquote>/);
	assert.doesNotMatch(html, /\\/);
});

test('task lists render as disabled checkboxes', () => {
	const html = markdownToHtml('- [x] Tische\n- [ ] Bänke');
	assert.equal((html.match(/type="checkbox"/g) ?? []).length, 2);
	assert.equal((html.match(/disabled/g) ?? []).length, 2);
	assert.equal((html.match(/checked/g) ?? []).length, 1);
});
