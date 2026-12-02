export type ConfirmStep = 'account' | 'testers' | 'category' | 'review' | 'filing' | 'release';
type StepKey = ConfirmStep | 'appid' | 'key' | 'ip' | 'port' | 'preview' | 'upload';
export type PublishState = {
  appid?: string;
  confirmed: Partial<Record<ConfirmStep, string>>;
  ipCheck?: { allowed: boolean; ip?: string; checkedAt: string };
  preview?: { createdAt: string };
  upload?: { state: 'done' | 'failed' | 'unknown'; version: string; desc: string; at: string; error?: string };
  uploadedVersion?: string;
  /** WeChat refused the saved key (wrong file, or a key for another AppID). Cleared by a later success; a key saved after it also clears it. */
  keyRejected?: { at: string };
  updatedAt: string;
};
const confirmSteps: ConfirmStep[] = ['account', 'testers', 'category', 'review', 'filing', 'release'];
const stepKeys: StepKey[] = ['account', 'appid', 'key', 'ip', 'port', 'preview', 'upload', 'testers', 'category', 'review', 'filing', 'release'];
/** WeChat's answers when the key does not match the AppID or cannot be read (signature/decoding failures). */
export const keyRejection = /signature|private ?key|PEM|decod|asn1|bad key|key.*(invalid|mismatch)|(invalid|mismatch).*key|签名|密钥|私钥/i;
export const unknownUpload = /did not answer in time|ETIMEDOUT|ECONNRESET|socket hang up|socket closed|connection (?:closed|reset)|network timeout|timed? ?out|disconnect|EPIPE|ECONNABORTED|exited without a result|Invalid WeChat worker result/i;
/**
 * A newly uploaded package is a development version again: the trial-version choice, review and release confirmed
 * for the previous upload no longer apply. Category and filing belong to the Mini Game and stay.
 */
export function newVersionUploaded(state: PublishState, version: string) {
  // Any accepted upload is new code (even under the same version number), so these must be confirmed again.
  for (const step of ['testers', 'review', 'release'] as const) delete state.confirmed[step];
  state.uploadedVersion = version;
}

export class PublishError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}
export const validAppid = /^wx[0-9a-f]{16}$/i;
export function appId(value: unknown): string {
  if (typeof value !== 'string' || !validAppid.test(value)) throw new PublishError(400, 'INVALID_APPID', 'Invalid WeChat appid');
  return value.toLowerCase();
}

export function previewUrl(id: string) {
  return `/motion-api/publish/wechat/preview-image/${encodeURIComponent(id)}`;
}

export type WechatAction = {
  id: string; action: 'status' | 'set_appid' | 'confirm' | 'confirm_upload' | 'ip_check' | 'preview' | 'upload';
  appid?: string; step?: ConfirmStep; present?: boolean; version?: string; desc?: string; confirmMissing?: boolean;
};

export function validateWechatAction(input: any): asserts input is WechatAction {
  const actions = ['status', 'set_appid', 'confirm', 'confirm_upload', 'ip_check', 'preview', 'upload'];
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).some(key => !['id', 'action', 'appid', 'step', 'version', 'desc', 'confirmMissing', 'present'].includes(key))
    || !actions.includes(input.action)
    || typeof input.id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$/.test(input.id)) {
    throw new PublishError(400, 'INVALID_REQUEST', 'A game id and valid WeChat action are required');
  }
  if (input.appid !== undefined) appId(input.appid);
  if (input.version !== undefined && (typeof input.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(input.version))) throw new PublishError(400, 'INVALID_VERSION', 'Version must have the form 1.0.0');
  if (input.desc !== undefined && (typeof input.desc !== 'string' || input.desc.length > 200)) throw new PublishError(400, 'INVALID_DESC', 'Description must be at most 200 characters');
  if (input.step !== undefined && !confirmSteps.includes(input.step)) throw new PublishError(400, 'INVALID_STEP', 'Invalid confirmation step');
  for (const field of ['present', 'confirmMissing']) if (input[field] !== undefined && typeof input[field] !== 'boolean') throw new PublishError(400, 'INVALID_REQUEST', `${field} must be a boolean`);
}

export function updateManualSteps(state: PublishState, input: WechatAction, now: string) {
  if (input.action === 'set_appid') {
    const appid = appId(input.appid);
    if (appid !== state.appid) {
      state.appid = appid;
      delete state.ipCheck; delete state.preview; delete state.upload; delete state.uploadedVersion; delete state.keyRejected;
      // A different AppID is a different Mini Game: steps confirmed for the old one (testers, review, filing…) do not carry over.
      // The account itself stays confirmed, since the user has one.
      state.confirmed = state.confirmed.account ? { account: state.confirmed.account } : {};
    }
  } else if (input.action === 'confirm') {
    if (!input.step || !confirmSteps.includes(input.step)) throw new PublishError(400, 'INVALID_STEP', 'A confirmation step is required');
    if (['testers', 'review', 'release'].includes(input.step) && state.upload?.state !== 'done') throw new PublishError(409, 'UPLOAD_REQUIRED', 'Confirm a successful upload before this step');
    state.confirmed[input.step] = now;
  } else if (input.action === 'confirm_upload') {
    if (typeof input.present !== 'boolean') throw new PublishError(400, 'INVALID_REQUEST', 'present must be a boolean');
    if (state.upload?.state !== 'unknown') throw new PublishError(409, 'UPLOAD_NOT_UNKNOWN', 'There is no uncertain upload to confirm');
    state.upload.state = input.present ? 'done' : 'failed';
    if (input.present) { newVersionUploaded(state, state.upload.version); delete state.upload.error; }
    else state.upload.error = 'Not in Version management';
    return { outcome: state.upload.state, version: state.upload.version };
  }
}

export type WechatProjectStatus = {
  exists: boolean; hasGameJs: boolean; hasGameJson: boolean; totalBytes: number; mainPackageLimitBytes: number; portReady: boolean;
};

export function deriveWechatGuidance(id: string, state: PublishState, project: WechatProjectStatus,
  game: { title: string; description: string; controls?: string }, hasKey: boolean, keyRejected: boolean) {
  const steps = stepKeys.map(key => {
    let status: 'done' | 'todo' | 'blocked' | 'unknown' = 'todo';
    let at: string | undefined, detail: string | undefined;
    if (key === 'appid' && state.appid || key === 'key' && hasKey || key === 'port' && project.portReady) status = 'done';
    if (confirmSteps.includes(key as ConfirmStep)) {
      at = state.confirmed[key as ConfirmStep];
      if (at || key === 'account' && state.appid) status = 'done';
    }
    if (key === 'ip' && state.ipCheck) {
      status = state.ipCheck.allowed ? 'done' : 'blocked'; at = state.ipCheck.checkedAt;
      if (!state.ipCheck.allowed) detail = state.ipCheck.ip;
    }
    if (key === 'preview' && state.preview) { status = 'done'; at = state.preview.createdAt; }
    if (key === 'upload' && state.upload) {
      status = state.upload.state === 'failed' ? 'blocked' : state.upload.state; at = state.upload.at;
      if (state.upload.state === 'failed') detail = state.upload.error;
    }
    return { key, status, later: ['category', 'review', 'filing', 'release'].includes(key), ...(at ? { at } : {}), ...(detail ? { detail } : {}) };
  });
  const version = state.uploadedVersion?.split('.');
  const nextVersion = version ? `${version[0]}.${version[1]}.${BigInt(version[2]) + 1n}` : '1.0.0';
  return {
    gameId: id, appid: state.appid ?? null, hasKey, keyRejected,
    project: { exists: project.exists, hasGameJs: project.hasGameJs, hasGameJson: project.hasGameJson,
      totalBytes: project.totalBytes, mainPackageLimitBytes: project.mainPackageLimitBytes, portReady: project.portReady },
    steps, current: steps.find(step => !step.later && step.status !== 'done')?.key ?? steps.find(step => step.later && step.status !== 'done')?.key ?? null,
    ipCheck: state.ipCheck ?? null, preview: state.preview ? { createdAt: state.preview.createdAt, qrcodeUrl: previewUrl(id) } : null,
    upload: state.upload ?? null, uploadedVersion: state.uploadedVersion ?? null, nextVersion,
    game: { title: game.title, description: game.description, controls: game.controls },
  };
}
