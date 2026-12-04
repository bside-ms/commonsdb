<script lang="ts">
	import '@fontsource/archivo/400.css';
	import '@fontsource/archivo/500.css';
	import '@fontsource/archivo/600.css';
	import archivo400 from '@fontsource/archivo/files/archivo-latin-400-normal.woff2?url';

	import '../app.css';
	import favicon from '#lib/assets/favicon-192.png';
	import { m } from '#lib/paraglide/messages.js';
	import { mediaUrl } from '#lib/media.ts';
	import { AppShell, Avatar, Button, Toaster } from '#lib/ui';
	import { adminNav, memberNav, memberMoreNav } from '#lib/navigation.ts';
	import type { LayoutProps } from './$types';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { unreadCount } from './messages/messages.remote';
	import { adminUnread } from './admin/messages/messages.remote';
	import { openSuggestionCount } from './admin/suggestions/suggestions.remote';
	import { confirmationCount } from './admin/confirmations/confirmations.remote';
	import LogoutButton from '#lib/components/LogoutButton.svelte';

	let { children, data }: LayoutProps = $props();

	const path = $derived(page.url.pathname);
	const inAdmin = $derived(path === resolve('/admin') || path.startsWith(`${resolve('/admin')}/`));
	// during onboarding every other page redirects back, so no nav there
	const inOnboarding = $derived(path.startsWith(resolve('/onboarding')));
	const photo = $derived(data.user?.photoId ? mediaUrl(data.user.photoId, 'thumb') : null);

	// Unread messages for the nav badges. Loaded after each navigation and
	// kept in plain state, deliberately not awaited in the markup: an
	// awaited query here would hold up (and on refresh re-suspend) every
	// page below this layout, e.g. while a form is being submitted.
	const showMemberNav = $derived(Boolean(data.user) && !inAdmin && !inOnboarding);
	const showAdminNav = $derived(Boolean(data.user?.isAdmin) && inAdmin);
	let unread = $state(0);
	let adminUnreadCount = $state(0);
	let openSuggestions = $state(0);
	let toConfirm = $state(0);
	// re-read on every page change (path), so opening a conversation clears it
	$effect(() => {
		void page.url.pathname;
		void loadBadges(showMemberNav, showAdminNav);
	});

	async function loadBadges(member: boolean, admin: boolean) {
		if (member) {
			const q = unreadCount();
			await q.refresh();
			unread = await q;
		}
		if (admin) {
			const counts = [adminUnread(), openSuggestionCount(), confirmationCount()] as const;
			await Promise.all(counts.map((q) => q.refresh()));
			[adminUnreadCount, openSuggestions, toConfirm] = await Promise.all(counts);
		}
	}
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<title>{m.app_name()}</title>
	<link rel="preload" href={archivo400} as="font" type="font/woff2" crossorigin="anonymous" />
</svelte:head>

{#if data.user && inAdmin}
	{@const user = data.user}
	<AppShell
		variant="admin"
		items={adminNav(user, {
			confirmations: toConfirm,
			unread: adminUnreadCount,
			suggestions: openSuggestions
		})}
		homeHref={resolve('/admin')}
		title={m.nav_admin()}
		stage={{ label: m.app_stage(), srLabel: m.app_stage_label(), href: resolve('/about') }}
	>
		{#snippet footer()}
			<div class="grid gap-3">
				<a
					href={resolve('/profile')}
					class="flex items-center gap-2 text-small font-semibold no-underline"
				>
					<Avatar name={user.displayName} src={photo} size="sm" decorative />
					{user.displayName}
				</a>
				<a href={resolve('/')} class="text-small font-semibold underline underline-offset-3"
					>{m.nav_back_to_app()}</a
				>
				<p class="text-tiny text-muted">
					{user.isSuperadmin ? m.admin_role_superadmin() : m.admin_role_admin()}
				</p>
				<LogoutButton />
			</div>
		{/snippet}
		{@render children()}
	</AppShell>
{:else if data.user}
	{@const user = data.user}
	<AppShell
		variant="member"
		items={inOnboarding ? [] : memberNav()}
		more={inOnboarding ? [] : memberMoreNav({ unread })}
		homeHref={resolve('/')}
		title={m.app_name()}
		stage={{ label: m.app_stage(), srLabel: m.app_stage_label(), href: resolve('/about') }}
	>
		{#snippet footer()}
			<LogoutButton />
		{/snippet}
		{#snippet actions()}
			{#if user.isAdmin && !inOnboarding}
				<Button size="sm" variant="ghost" href={resolve('/admin')}>{m.nav_admin()}</Button>
			{/if}
			{#if !inOnboarding}
				<a
					href={resolve('/profile')}
					class="flex items-center gap-2 border border-transparent p-0.5 font-semibold no-underline hover:border-ink"
				>
					<Avatar name={user.displayName} src={photo} decorative />
					<span class="hidden sm:inline">{user.displayName}</span>
					<span class="sr-only sm:hidden">{user.displayName}</span>
				</a>
			{/if}
		{/snippet}
		{@render children()}
	</AppShell>
{:else}
	<main id="main" class="mx-auto max-w-lg px-4 py-10">
		{@render children()}
	</main>
{/if}

<Toaster />
