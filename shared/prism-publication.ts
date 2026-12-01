import { RuntimeEnv, runtimeEnv } from './runtime-env.ts';
export function prismCatalogUrl(environment: string, resourceId: string) {
  const origin = environment === 'dev' ? 'https://r.powerformer.net' : 'https://r.open-design.ai';
  return `${origin}/resources/${encodeURIComponent(resourceId)}/channels/default/main.json`;
}

type Identity = { resourceId: string; environment: string; channel: string; publicationId: string };
export function matchesPrismPublication(publication: Identity, environment: string, resourceId: string) {
  return publication.resourceId === resourceId && publication.environment === environment
    && publication.channel === 'default' && Boolean(publication.publicationId);
}

export function prismInternalOrigin() {
  const configured = runtimeEnv.raw('prismInternalOrigin');
  if (!configured) throw new Error(`Set ${RuntimeEnv.nameOf('prismInternalOrigin')} to the internal Prism HTTPS origin`);
  const url = new URL(configured);
  if (url.protocol !== 'https:' || url.href !== url.origin + '/') throw new Error(`Invalid ${RuntimeEnv.nameOf('prismInternalOrigin')}`);
  return url.origin;
}
