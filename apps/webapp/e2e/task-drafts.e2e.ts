/**
 * Task drafts (docs/task-drafts.md): Alex saves a draft without a
 * category; Kim can't see it; Sascha (another admin) finds it under
 * "Entwürfe", is sent to the form because the category is missing, and
 * publishes it; Alex takes it back to drafts while nobody is on it.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';

test.describe.configure({ mode: 'serial' });

/**
 * Open a page and wait until it's hydrated: input filled in before that
 * is reset by hydration, and the form then refuses to submit (required).
 */
async function open(page: Page, path: string) {
	await page.goto(path);
	await page.waitForLoadState('networkidle');
}

const TITLE = 'Kompost umsetzen';
let taskPath = '';

test('Alex saves a draft without a category', async ({ as }) => {
	const alex = await as('admin');
	await open(alex, '/admin/tasks/new');
	await alex.getByLabel('Titel', { exact: true }).fill(TITLE);
	await alex.getByLabel('Datum', { exact: true }).fill('2030-06-01');
	await alex.getByLabel('Stunden').fill('2');
	await alex.getByRole('button', { name: 'Als Entwurf speichern' }).click();

	await expect(alex).toHaveURL('/admin/tasks?tab=draft');
	const row = alex.getByRole('row').filter({ hasText: TITLE });
	await expect(row).toContainText('Angelegt von Alex Admin');
	await expect(row).toContainText('Kategorie');
	await expect(row).toContainText('Ort');
	taskPath = new URL(
		(await row.getByRole('link', { name: TITLE }).getAttribute('href'))!,
		alex.url()
	).pathname;
});

test('Kim sees nothing of it, not even by URL', async ({ as }) => {
	const kim = await as('kim');
	await kim.goto('/tasks');
	await expect(kim.getByRole('link', { name: TITLE })).toHaveCount(0);
	const id = taskPath.split('/').pop()!;
	const res = await kim.goto(`/tasks/${id}`);
	expect(res?.status()).toBe(404);
});

test('Sascha finds it, is told what is missing, and publishes it', async ({ as }) => {
	const sascha = await as('superadmin');
	await open(sascha, '/admin/tasks?tab=draft');
	const row = sascha.getByRole('row').filter({ hasText: TITLE });
	await row.getByRole('button', { name: 'Veröffentlichen' }).click();

	// a category is missing: the draft opens with its "Fehlt noch" box
	await expect(sascha).toHaveURL(taskPath);
	await expect(sascha.getByText('nötig zum Veröffentlichen')).toBeVisible();
	await sascha.waitForLoadState('networkidle');

	await sascha.getByRole('checkbox', { name: 'Garten', exact: true }).check();
	await sascha.getByLabel('Ort (optional)').fill('Hinterhof');
	await sascha.getByRole('button', { name: 'Veröffentlichen' }).click();
	await expect(sascha).toHaveURL('/admin/tasks');

	const kim = await as('kim');
	await kim.goto('/tasks');
	await expect(kim.getByRole('link', { name: TITLE })).toBeVisible();
});

test('Alex takes it back to drafts while nobody is on it', async ({ as }) => {
	const alex = await as('admin');
	await open(alex, taskPath);
	await alex.getByRole('button', { name: 'Zurück zu den Entwürfen' }).click();
	await expect(alex.getByText('Die Aufgabe ist wieder ein Entwurf.')).toBeVisible();
	await expect(alex.getByText('Entwurf bearbeiten')).toBeVisible();

	const kim = await as('kim');
	await kim.goto('/tasks');
	await expect(kim.getByRole('link', { name: TITLE })).toHaveCount(0);

	// leave the lists as the other files expect them
	await open(alex, '/admin/tasks?tab=draft');
	const row = alex.getByRole('row').filter({ hasText: TITLE });
	await row.getByRole('button', { name: 'Löschen' }).click();
	await expect(row).toHaveCount(0);
});
