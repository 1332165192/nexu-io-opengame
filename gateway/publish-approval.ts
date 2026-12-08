import { buildMediaSettingsHandoff } from './media-use.ts';
import { LocalPublishApprovalStore, PublishApprovals, type PublishIntent } from '../shared/publish-approval.ts';
import type { WebPublishService } from './web-publish.ts';

export const localPublishApprovals = new PublishApprovals(new LocalPublishApprovalStore());

export async function localPublishIdentity(service: WebPublishService) {
  // The local account may still need to adopt a legacy workspace sign-in.
  // isSignedIn reads the connector profile locally.
  if (!await service.account.isSignedIn()) return;
  const session = await service.account.readLocalSessionState?.();
  return session?.signedIn && session.identity ? { user: session.identity, workspace: service.dataDirectory } : undefined;
}

export async function requireLocalPublishApproval(
  service: WebPublishService,
  origin: string,
  intent: Omit<PublishIntent, 'user' | 'workspace'>,
  approvalId: unknown,
) {
  const identity = await localPublishIdentity(service);
  if (!identity) {
    const entry = intent.kind === 'game'
      ? 'agent_game_publish_signed_out'
      : intent.kind === 'design'
        ? 'agent_design_deploy_signed_out'
        : 'agent_media_signed_out';
    throw Object.assign(new Error('OPENDESIGN_SIGN_IN_REQUIRED: Sign in to OpenDesign before requesting publication.'), {
      code: 'OPENDESIGN_SIGN_IN_REQUIRED',
      applied: false,
      settingsHandoff: buildMediaSettingsHandoff(entry),
    });
  }
  const required = await localPublishApprovals.require(origin, { ...intent, ...identity }, approvalId);
  return required ? { required } as const : { identity: identity.user } as const;
}
