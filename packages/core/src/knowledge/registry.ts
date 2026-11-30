/*
 * External knowledge providers (ROADMAP 6d). The composition root
 * registers them once at startup; links and the /wiki/ext routes look
 * them up by id. The built-in wiki is not in here: it lives in our own
 * tables and links.ts joins it directly.
 *
 * A module-level registry instead of passing it through every service:
 * links are set deep inside task and series transactions, and there is
 * one set of providers per process anyway.
 */
import type { KnowledgeProvider } from './provider.ts';

const providers = new Map<string, KnowledgeProvider>();

/** Reserved: our own wiki and plain URLs. */
const RESERVED = new Set(['builtin', 'url']);
const ID = /^[a-z][a-z0-9-]{0,30}$/;

export function registerKnowledgeProvider(provider: KnowledgeProvider) {
	if (!ID.test(provider.id) || RESERVED.has(provider.id)) {
		throw new Error(`invalid knowledge provider id: ${provider.id}`);
	}
	providers.set(provider.id, provider);
}

export function getKnowledgeProvider(id: string): KnowledgeProvider | null {
	return providers.get(id) ?? null;
}

export function listKnowledgeProviders(): KnowledgeProvider[] {
	return [...providers.values()];
}

/** Tests only. */
export function clearKnowledgeProviders() {
	providers.clear();
}
