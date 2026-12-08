import {
  isDeviceIdRotationDisabled,
  rotateBrowserTrackingDeviceId,
} from './trackingDeviceId.ts';
import {
  isTracertEnabled,
  resetTracertIdentity,
  syncTracertIdentity,
  type TrackingUserIdentity,
} from './tracertClient.ts';
import { clearTrackingV2Queue } from './trackingV2.ts';

export type { TrackingUserIdentity };

interface TrackingIdentityHooks {
  readonly onBeforeSync?: () => void;
  readonly onReset?: () => void;
}

let hasSyncedIdentity = false;
let lastSyncedIdentityKey: string | null = null;
let hooks: TrackingIdentityHooks = {};

export function registerTrackingIdentityHooks(nextHooks: TrackingIdentityHooks): void {
  hooks = nextHooks;
}

function identityKeyFor(identity: TrackingUserIdentity): string | null {
  if (!identity.signedIn) return null;
  const trimmed = typeof identity.userId === 'string' ? identity.userId.trim() : '';
  return trimmed || '__signed_in__';
}

export function syncMotionTrackingIdentity(identity: TrackingUserIdentity): void {
  hooks.onBeforeSync?.();
  const nextIdentityKey = identityKeyFor(identity);
  const signedInAfterGuest = hasSyncedIdentity && nextIdentityKey !== null && lastSyncedIdentityKey === null;
  const signedOutAfterSignIn = nextIdentityKey === null && lastSyncedIdentityKey !== null;
  const switchedAccount =
    nextIdentityKey !== null &&
    lastSyncedIdentityKey !== null &&
    nextIdentityKey !== lastSyncedIdentityKey;
  hasSyncedIdentity = true;
  lastSyncedIdentityKey = nextIdentityKey;

  if (signedInAfterGuest || signedOutAfterSignIn || switchedAccount) {
    // Clear queued browser v2 events and abort in-flight flushes so events queued under one
    // session cannot be flushed under a different account's session cookie.
    clearTrackingV2Queue();
  }

  if (isDeviceIdRotationDisabled()) {
    // Cloud Web v2: keep od_device_id persistent across sign-in / sign-out / account switch.
    if (signedInAfterGuest || signedOutAfterSignIn || switchedAccount) {
      hooks.onReset?.();
    }
    return;
  }

  if (signedOutAfterSignIn || switchedAccount) {
    // Discard pending browser batches and abort in-flight retries before
    // identity or device_id changes so queued events never cross accounts.
    hooks.onReset?.();
  }
  syncTracertIdentity(identity);
  if (signedOutAfterSignIn && !isTracertEnabled()) {
    rotateBrowserTrackingDeviceId();
  }
}

export function resetMotionTrackingIdentity(): void {
  hasSyncedIdentity = true;
  lastSyncedIdentityKey = null;
  clearTrackingV2Queue();
  if (isDeviceIdRotationDisabled()) {
    // Cloud Web v2: clear pending queue, but do NOT rotate od_device_id on sign-out.
    hooks.onReset?.();
    return;
  }
  hooks.onReset?.();
  resetTracertIdentity();
}

export function resetMotionTrackingIdentityStateForTests(): void {
  hasSyncedIdentity = false;
  lastSyncedIdentityKey = null;
}
