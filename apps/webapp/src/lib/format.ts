import { getLocale } from '#lib/paraglide/runtime.js';
import { m } from '#lib/paraglide/messages.js';

/*
 * Display formatting shared by admin and member views. Runs on server and
 * client alike: dates are calendar days ('2026-11-10'), built as local
 * dates and formatted locally, so no time zone can shift them.
 */

const day = (iso: string) => {
	const [y, mo, d] = iso.split('-').map(Number);
	return new Date(y, mo - 1, d);
};

function formatDay(iso: string, withWeekday: boolean) {
	const date = day(iso);
	const sameYear = date.getFullYear() === new Date().getFullYear();
	return new Intl.DateTimeFormat(getLocale(), {
		weekday: withWeekday ? 'short' : undefined,
		day: '2-digit',
		month: '2-digit',
		year: sameYear ? undefined : 'numeric'
	}).format(date);
}

/** "Mo., 10.11." or "10.11. – 12.11." */
export function formatWhen(t: {
	whenKind: 'date' | 'range';
	startsOn: string;
	endsOn: string | null;
}) {
	if (t.whenKind === 'date' || !t.endsOn) return formatDay(t.startsOn, true);
	return `${formatDay(t.startsOn, false)} – ${formatDay(t.endsOn, false)}`;
}

function formatDayLong(iso: string, withWeekday: boolean) {
	const date = day(iso);
	return new Intl.DateTimeFormat(getLocale(), {
		weekday: withWeekday ? 'long' : undefined,
		day: 'numeric',
		month: 'long',
		year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric'
	}).format(date);
}

/** "Samstag, 12. Dezember" or "1. Dezember bis 20. Dezember" (task pages). */
export function formatWhenLong(t: {
	whenKind: 'date' | 'range';
	startsOn: string;
	endsOn: string | null;
}) {
	if (t.whenKind === 'date' || !t.endsOn) return formatDayLong(t.startsOn, true);
	return m.ui_range({ from: formatDayLong(t.startsOn, false), to: formatDayLong(t.endsOn, false) });
}

/** A point in time as a calendar day: "15.11." or "15.11.2025". */
export function formatDate(date: Date) {
	const sameYear = date.getFullYear() === new Date().getFullYear();
	return new Intl.DateTimeFormat(getLocale(), {
		day: '2-digit',
		month: '2-digit',
		year: sameYear ? undefined : 'numeric'
	}).format(date);
}

/** A task's categories as one line: "Reinigung, Aufbau". */
export const categoryNames = (categories: { name: string }[]) =>
	categories.map((c) => c.name).join(', ');

/** 15 → "1,5" (for inputs) */
export const hoursValue = (tenths: number) =>
	(tenths / 10).toLocaleString(getLocale(), { maximumFractionDigits: 1 });

/** 15 → "1,5 Std." */
export const formatHours = (tenths: number) => m.ui_hours({ hours: hoursValue(tenths) });

/** { min: 15, max: 40 } → "1,5–4 Std."; equal ends → "1,5 Std." */
export const formatHoursRange = ({ min, max }: { min: number; max: number }) =>
	min === max ? formatHours(min) : m.ui_hours({ hours: `${hoursValue(min)}–${hoursValue(max)}` });

/** 15 → "1,5", -20 → "−2" (typographic minus) */
export const formatRepros = (tenths: number) =>
	(tenths / 10).toLocaleString(getLocale(), { maximumFractionDigits: 1 }).replace('-', '−');

/** 15 → "+1,5", -20 → "−2" (ledger entries) */
export const formatReproChange = (tenths: number) => (tenths > 0 ? '+' : '') + formatRepros(tenths);

/** A shift's window: "10:00–12:00", "22:00–02:00 (+1 Tag)", or "Ohne feste Uhrzeit". */
export function formatShiftTime(s: {
	startsTime: string | null;
	endsTime: string | null;
	endsNextDay: boolean;
}) {
	if (!s.startsTime || !s.endsTime) return m.task_shift_any_time();
	const window = `${s.startsTime}–${s.endsTime}`;
	return s.endsNextDay ? `${window} ${m.task_shift_next_day_short()}` : window;
}

/** Weekday name, 0 = Monday: "Mittwoch" (long) or "Mi." (short). */
export function weekdayName(weekday: number, style: 'long' | 'short' = 'long') {
	// 2024-01-01 was a Monday
	const day = new Date(Date.UTC(2024, 0, 1 + weekday));
	return new Intl.DateTimeFormat(getLocale(), { weekday: style, timeZone: 'UTC' }).format(day);
}

/** Today where the space is, as 'YYYY-MM-DD' (form defaults). */
export const todayIso = () =>
	new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date());

/** A message time: "14:05" today, "15.11., 14:05" otherwise (year if not this one). */
export function formatStamp(date: Date) {
	const now = new Date();
	const today = date.toDateString() === now.toDateString();
	return new Intl.DateTimeFormat(getLocale(), {
		day: today ? undefined : '2-digit',
		month: today ? undefined : '2-digit',
		year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
		hour: '2-digit',
		minute: '2-digit'
	}).format(date);
}
