// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { activeAccountOffer, buildCloudSubscriptionUrl, type AccountOffer } from './accountOffer';

const campaign: AccountOffer = { title: 'Multimodal from $14/mo', detail: 'detail', startsAt: '2026-11-27T00:00:00Z', endsAt: '2026-12-04T23:59:59Z' };

it('shows a campaign only inside its window, including both boundaries', () => {
  expect(activeAccountOffer(Date.parse('2026-11-26T23:59:59Z'), campaign)).toBeNull();
  expect(activeAccountOffer(Date.parse('2026-11-27T00:00:00Z'), campaign)).toBe(campaign);
  expect(activeAccountOffer(Date.parse('2026-12-04T23:59:59Z'), campaign)).toBe(campaign);
  expect(activeAccountOffer(Date.parse('2026-12-05T00:00:00Z'), campaign)).toBeNull();
});

it('keeps a standing offer without an end date and hides a disabled one', () => {
  const standing = { ...campaign, endsAt: undefined };
  expect(activeAccountOffer(Date.parse('2030-01-01T00:00:00Z'), standing)).toBe(standing);
  expect(activeAccountOffer(Date.parse('2026-12-01T00:00:00Z'), null)).toBeNull();
});

// Cloud subscription and upgrade links route through the same-origin handoff; `requireAuth` makes that handoff sign a
// guest in first so one click lands the plans page whether the browser already holds a session or not.
it('asks the cloud upgrade handoff to sign a guest in when the caller requires an authenticated landing', () => {
  const attribution = {
    hookId: 'header_pricing' as const,
    entryId: '00000000-0000-4000-8000-000000000003',
    studioId: 'header',
    modality: 'all' as const,
  };
  const guest = new URL(buildCloudSubscriptionUrl(attribution, { state: 'signed-out', authMode: 'oidc' }, { requireAuth: true }));
  expect(guest.pathname).toBe('/auth/upgrade-handoff');
  expect(guest.searchParams.get('requireAuth')).toBe('1');
  expect(guest.searchParams.get('targetPath')).toBe('/dashboard');
  expect(guest.searchParams.get('od_placement_id')).toBe('gui__studio__header__all');
  // Nothing to bind to yet: the handoff binds whatever session the sign-in ends with.
  expect(guest.searchParams.get('expectedAppUserId')).toBeNull();

  // A known account binds the landing to that account, so an upgrade never lands on someone else's console session.
  const known = new URL(buildCloudSubscriptionUrl(attribution, { state: 'signed-in', appUserId: 'usr_1', authMode: 'oidc' }, { requireAuth: true }));
  expect(known.searchParams.get('requireAuth')).toBe('1');
  expect(known.searchParams.get('expectedAppUserId')).toBe('usr_1');
});
