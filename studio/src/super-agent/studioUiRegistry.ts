/**
 * Frontend StudioUIRegistry powered by declarative StudioSpec.shellGui metadata.
 * Separates shared Studio shell navigation/routes from lazy-loaded studio-specific React Slots
 * so new studios plug in without monolithic switch-case growth.
 */
import type { ComponentType } from 'react';
import { STUDIO_SPECS, getStudioSpec } from '../../../shared/registries/studio-registry.ts';
import type { StudioShellGuiSpec, StudioSpec } from '../../../shared/registries/types.ts';

export type StudioUiSlotLoader<P = Record<string, unknown>> = () => Promise<{ default: ComponentType<P> }>;

export type StudioUiSlots = {
  viewerSlot?: StudioUiSlotLoader;
  composerControlsSlot?: StudioUiSlotLoader;
  deliverableActionsSlot?: StudioUiSlotLoader;
  publishDrawerSlot?: StudioUiSlotLoader;
};

export type StudioUiRegistration = {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly shell: StudioShellGuiSpec;
  readonly workflowStartUri: string;
  readonly slots: StudioUiSlots;
};

const customSlots = new Map<string, StudioUiSlots>();

export function registerStudioUiSlots(studioId: string, slots: StudioUiSlots): void {
  const existing = customSlots.get(studioId) ?? {};
  customSlots.set(studioId, { ...existing, ...slots });
}

function toRegistration(spec: StudioSpec): StudioUiRegistration {
  return {
    id: spec.id,
    title: spec.title,
    summary: spec.summary,
    shell: spec.shellGui,
    workflowStartUri: spec.workflow.startUri,
    slots: customSlots.get(spec.id) ?? {},
  };
}

export function listStudioShellNavItems(): readonly StudioUiRegistration[] {
  return [...STUDIO_SPECS]
    .sort((a, b) => a.shellGui.navOrder - b.shellGui.navOrder)
    .map(toRegistration);
}

export function getStudioUiRegistration(studioId: string): StudioUiRegistration | undefined {
  const spec = getStudioSpec(studioId);
  return spec ? toRegistration(spec) : undefined;
}

export function resolveStudioByArtifactKind(artifactKind: string | undefined): StudioUiRegistration | undefined {
  if (!artifactKind) return undefined;
  const spec = STUDIO_SPECS.find(item => item.shellGui.artifactKind === artifactKind);
  return spec ? toRegistration(spec) : undefined;
}
