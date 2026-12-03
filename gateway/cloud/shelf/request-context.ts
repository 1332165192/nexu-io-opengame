import { AsyncLocalStorage } from 'node:async_hooks';

const context = new AsyncLocalStorage<Headers>();

export function withGameRequestHeaders<T>(incoming: Headers, run: () => T): T {
  const headers = new Headers();
  for (const name of ['traceparent', 'x-request-id', 'x-open-design-run-id']) {
    const value = incoming.get(name);
    if (value) headers.set(name, value);
  }
  return context.run(headers, run);
}

export const gameServiceFetch: typeof fetch = (url, init) => {
  const headers = new Headers(init?.headers);
  context.getStore()?.forEach((value, key) => headers.set(key, value));
  return fetch(url, { ...init, headers });
};
