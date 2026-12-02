import type { PilotClient } from '@powerformer-internal/pilot-sdk';
import type { AmrPilotAuthClient, AmrPilotSession } from '../../../src/auth/amr-pilot-auth.ts';
import { createPilotClient, pilotAddresses } from './client.ts';
import { CloudTurnError } from './models.ts';

export interface PilotGrantLease {
  client: PilotClient;
  revoke(): Promise<void>;
}

export interface PilotAccess {
  sessionKey?: string;
  open(): Promise<PilotGrantLease>;
}

export function createPilotAuthorization(auth: AmrPilotAuthClient, env: NodeJS.ProcessEnv) {
  const active = new Map<string, Set<() => Promise<void>>>();
  const sessionRequired = () => new CloudTurnError(401, 'AMR_SESSION_REQUIRED', 'Sign in again to use cloud models.');

  async function open(session: AmrPilotSession | undefined): Promise<PilotGrantLease> {
    if (!session) throw sessionRequired();
    const readIdentity = () => session.readIdentity().catch(() => {
      throw new CloudTurnError(503, 'PILOT_AUTH_UNAVAILABLE', 'Unable to verify your cloud session.');
    });
    const identity = await readIdentity();
    if (!identity) throw sessionRequired();
    const addresses = pilotAddresses(env);
    if (!addresses.length) {
      throw new CloudTurnError(503, 'PILOT_UNAVAILABLE', 'The cloud Agent is unavailable.');
    }
    const grant = await auth.issuePilotGrant(identity).catch(async error => {
      const { AmrPilotAuthError } = await import('../../../src/auth/amr-pilot-auth.ts');
      if (error instanceof AmrPilotAuthError && error.status === 403) {
        throw new CloudTurnError(403, 'PILOT_AUTH_FORBIDDEN', 'Your AMR account cannot use this cloud workspace.');
      }
      throw new CloudTurnError(503, 'PILOT_AUTH_UNAVAILABLE', 'Unable to authorize the cloud Agent.');
    });

    let leases = active.get(session.key);
    if (!leases) {
      leases = new Set();
      active.set(session.key, leases);
    }
    const tracked = leases;
    let revocation: Promise<void> | undefined;
    const revoke = () => revocation ??= auth.revokePilotGrant(grant)
      .catch(() => console.warn('[pilot-auth] Could not revoke a Pilot grant'))
      .finally(() => {
        tracked.delete(revoke);
        if (!tracked.size) active.delete(session.key);
      });
    tracked.add(revoke);

    try {
      // Logout can race issuance or the session recheck. Revoke the late grant in both cases.
      if (!await readIdentity() || revocation) throw sessionRequired();
      const client = createPilotClient(env, {
        getTicket: async () => {
          if (revocation) throw new Error('The Pilot grant has been revoked.');
          return grant.token;
        },
      }, addresses)!;
      return { client, revoke };
    } catch (error) {
      await revoke();
      throw error;
    }
  }

  return {
    access(session: AmrPilotSession | undefined): PilotAccess {
      return { sessionKey: session?.key, open: () => open(session) };
    },
    async revokeSession(sessionKey: string): Promise<void> {
      await Promise.all([...active.get(sessionKey) ?? []].map(revoke => revoke()));
    },
  };
}

export async function withPilotGrant<T>(
  access: PilotAccess,
  run: (client: PilotClient) => Promise<T>,
): Promise<T> {
  const grant = await access.open();
  try {
    return await run(grant.client);
  } finally {
    await grant.revoke();
  }
}
