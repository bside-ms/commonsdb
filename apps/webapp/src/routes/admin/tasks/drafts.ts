/*
 * Draft helpers for the admin task pages (docs/task-drafts.md). Core
 * returns gap codes; the labels live in Paraglide as `draft_gap_<code>`.
 */
import type { DraftGap } from '@commonsdb/core';
import { m } from '#lib/paraglide/messages.js';

const labels: Record<DraftGap, () => string> = {
	task_category_required: m.draft_gap_task_category_required,
	task_date_past: m.draft_gap_task_date_past,
	task_place_missing: m.draft_gap_task_place_missing,
	task_description_missing: m.draft_gap_task_description_missing
};

export const gapLabel = (gap: DraftGap) => labels[gap]();
