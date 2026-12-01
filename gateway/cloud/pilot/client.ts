/**
 * Pilot SDK client shared by the cloud conversation modules (OPEND-5964 model list, OPEND-5965 sessions).
 *
 * Configuration:
 * - `PILOT_URLS`: one or more Pilot HTTP addresses, comma-separated. Without it the client is not created
 *   and cloud models are reported as unavailable.
 * - `PILOT_TICKET_FILE` or `PILOT_TICKET`: the ticket sent to Pilot. This is a development stand-in; the
 *   per-user ticket exchange replaces it in a later change.
 */
import { readFile } from 'node:fs/promises';
import { PilotClient, type ClientOptions } from '@powerformer-internal/pilot-sdk';

export function pilotAddresses(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.PILOT_URLS ?? '')
    .split(',')
    .map(item => item.trim())
    .filter(Boolean);
}

function ticketSource(env: NodeJS.ProcessEnv): ClientOptions['getTicket'] {
  return async () => {
    const file = env.PILOT_TICKET_FILE?.trim();
    const value = file ? (await readFile(file, 'utf8')).trim() : env.PILOT_TICKET?.trim();
    if (!value) throw new Error('Pilot ticket is not configured (set PILOT_TICKET_FILE or PILOT_TICKET)');
    return value;
  };
}

/** Creates a client from the environment, or returns null when no Pilot address is configured. */
export function createPilotClient(
  env: NodeJS.ProcessEnv = process.env,
  options: Partial<Omit<ClientOptions, 'addresses' | 'getTicket'>> = {},
): PilotClient | null {
  const addresses = pilotAddresses(env);
  if (!addresses.length) return null;
  return new PilotClient({ ...options, addresses, getTicket: ticketSource(env) });
}

let shared: PilotClient | null | undefined;

/** The process-wide client; created on first use. */
export function pilotClient(): PilotClient | null {
  if (shared === undefined) shared = createPilotClient();
  return shared;
}
