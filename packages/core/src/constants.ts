/**
 * Plain values shared with the browser. Svelte components import these
 * from `@commonsdb/core/constants`, never from `@commonsdb/core`: the main
 * entry pulls in server code (e.g. node:crypto) that can't be bundled.
 * No imports here.
 */

export const PLATFORM_ROLES = ['member', 'admin', 'superadmin'] as const;

/** How deep wiki pages may nest: top level + two below. */
export const WIKI_MAX_DEPTH = 3;
