import type { SuperAgentArtifact, SuperAgentMessage } from '../../../../shared/super-agent';

const storeImageSlots = ['screenshot-1', 'screenshot-2', 'screenshot-3', 'promo-1920x1080'];

export function taptapStoreImages(
  workItems: readonly SuperAgentMessage[],
  artifacts: readonly SuperAgentArtifact[],
): SuperAgentArtifact[] | undefined {
  const images = new Map(artifacts.filter(a => a.kind === 'asset-image').map(a => [a.id, a]));
  const bundles = new Map<string, Map<string, SuperAgentArtifact>>();
  let hasStoreImageDirectory = false;
  for (const { toolEvent } of workItems) {
    if (!toolEvent?.artifactId || toolEvent.status !== 'completed' || !toolEvent.inputPreview
      || !/(?:^|[._])openmotion_assets(?:_use)?$/.test(toolEvent.tool)) continue;
    const image = images.get(toolEvent.artifactId);
    if (!image) continue;
    // The saved import input also identifies store images in conversations created before this convention.
    let input: { action?: unknown; sourcePath?: unknown } | null;
    try { input = JSON.parse(toolEvent.inputPreview); } catch { continue; }
    if (input?.action !== 'import' || typeof input.sourcePath !== 'string') continue;
    const sourcePath = input.sourcePath.replaceAll('\\', '/');
    const separator = sourcePath.lastIndexOf('/');
    const directory = sourcePath.slice(0, separator);
    const isStoreImageDirectory = /(?:^|\/)taptap-store-images$/.test(directory);
    if (isStoreImageDirectory) hasStoreImageDirectory = true;
    if (!isStoreImageDirectory && !/(?:^|\/)taptap-[^/]+(?:\/|$)/.test(directory)) continue;
    const filename = sourcePath.slice(separator + 1);
    const slot = /^(screenshot-[1-3])\.(?:png|jpe?g)$/i.exec(filename)?.[1].toLowerCase()
      ?? (filename === 'promo-1920x1080.jpg' ? 'promo-1920x1080' : undefined);
    if (!slot) continue;
    const bundle = bundles.get(directory) ?? new Map<string, SuperAgentArtifact>();
    bundle.set(slot, image);
    bundles.delete(directory);
    bundles.set(directory, bundle);
  }
  for (const bundle of [...bundles.values()].reverse()) {
    const ordered = storeImageSlots.map(slot => bundle.get(slot));
    if (ordered.every((image): image is SuperAgentArtifact => Boolean(image))
      && new Set(ordered.map(image => image.id)).size === storeImageSlots.length) return ordered;
  }
  return hasStoreImageDirectory ? [] : undefined;
}
