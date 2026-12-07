import path from 'node:path';

export const REWRITABLE_TEXT_FILE = /\.(?:html?|css|m?js|cjs|json|svg|webmanifest)$/i;
const DOCUMENT_RELATIVE_URL_FILE = /\.(?:m?js|cjs|json)$/i;
// Keep the existing share matcher. Offline exports also check for unsupported references in the Studio API namespace.
const SHARE_MEDIA_URL = /(?:(https?:\/\/[^/"'`\s<>\\]+))?\/(?:motion-api|cloud-api|api)\/(assets\/[A-Za-z0-9_-]+\/versions\/[A-Za-z0-9_-]+\/(?:file|media))(?:\?[^"'`\s)\\]*)?/g;
const STUDIO_URL = /(?<![\w./:%-])((?:https?:)?\/\/[^/"'`\s<>\\]+)?\/(?:motion-api|cloud-api|api)\/(assets\/[^?#"'`\s<>),\\]*|games\/[^/"'`\s<>\\]+\/play\/[^?#"'`\s<>),\\]*)(?:\?[^#"'`\s<>),\\]*)?/g;
const VERSION_FILE = /^assets\/([A-Za-z0-9_-]+)\/versions\/([A-Za-z0-9_-]+)\/(?:file|media)$/;
const MIME_EXTENSIONS: Record<string, string> = {
  'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif', 'image/svg+xml': '.svg',
  'video/mp4': '.mp4', 'video/webm': '.webm', 'audio/mpeg': '.mp3', 'audio/mp3': '.mp3', 'audio/wav': '.wav',
  'audio/ogg': '.ogg', 'audio/mp4': '.m4a', 'model/gltf-binary': '.glb',
};

export function publishAssetExtension(filename: string, mimeType: string): string {
  const ext = path.extname(filename) || MIME_EXTENSIONS[mimeType] || '';
  return /^\.[A-Za-z0-9]{1,10}$/.test(ext) ? ext.toLowerCase() : '';
}

export function allocatePublishAssetPath(assetId: string, versionId: string, ext: string, paths: Set<string>): string {
  const base = `_shared-assets/${assetId}-${versionId}`;
  let target = base + ext;
  let index = 1;
  while (paths.has(target)) target = `${base}-${index++}${ext}`;
  paths.add(target);
  return target;
}

export function relativePosixPath(fromFilePath: string, targetFilePath: string): string {
  const rel = path.posix.relative(path.posix.dirname(fromFilePath), targetFilePath);
  return rel.startsWith('.') ? rel : `./${rel}`;
}

// Runtime URL strings in JS and JSON resolve against document.baseURI. Stylesheets and markup own their URLs.
export function runtimeUrlBase(file: string, entry: string): string {
  return DOCUMENT_RELATIVE_URL_FILE.test(file) ? entry : file;
}

export async function rewritePublishAssetRefs(text: string, base: string, options: {
  appOrigin?: string;
  modulePath?: string;
  resolveAssetPath(assetId: string, versionId: string): Promise<string | null>;
  unresolved(url: string): void;
  rejectOtherStudioRefs?: boolean;
}): Promise<string> {
  const replacements = new Map<string, string>();
  const matcher = options.rejectOtherStudioRefs ? STUDIO_URL : SHARE_MEDIA_URL;
  for (const [url, authority, route] of text.matchAll(matcher)) {
    if (replacements.has(url)) continue;
    if (authority) {
      const origin = authority.startsWith('//') ? (options.appOrigin?.split(':')[0] ?? 'http') + ':' + authority : authority;
      if (origin !== options.appOrigin && !/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(origin)) {
        if (options.rejectOtherStudioRefs && VERSION_FILE.test(route)) options.unresolved(url);
        continue;
      }
    }
    const version = VERSION_FILE.exec(route);
    if (!version) {
      if (options.rejectOtherStudioRefs) options.unresolved(url);
      continue;
    }
    const target = await options.resolveAssetPath(version[1], version[2]);
    if (target) replacements.set(url, target);
    else options.unresolved(url);
  }
  if (!replacements.size) return text;
  return text.replace(matcher, (url, _origin, _route, offset: number) => {
    const target = replacements.get(url);
    if (!target) return url;
    // A URL literal relative to import.meta.url has an explicit module base.
    const end = offset + url.length;
    if (options.modulePath && /^["'`]\s*,\s*import\.meta\.url\b/.test(text.slice(end, end + 64))) {
      return relativePosixPath(options.modulePath, target);
    }
    return relativePosixPath(base, target);
  });
}
