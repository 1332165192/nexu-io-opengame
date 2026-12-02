import type { ConfirmStep } from '../../../../shared/wechat-publish';

const BASE = '/motion-api/publish/wechat';

export class WechatPublishError extends Error {
  constructor(readonly code: string, message: string, readonly status: number) {
    super(message);
    this.name = 'WechatPublishError';
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    credentials: 'same-origin',
    ...init,
    headers: { ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    let code = 'REQUEST_FAILED';
    let message = `Request failed (${res.status})`;
    try {
      const payload = await res.json();
      if (payload?.error?.code) code = String(payload.error.code);
      else if (payload?.code) code = String(payload.code);
      if (payload?.error?.message) message = String(payload.error.message);
      else if (typeof payload?.error === 'string') message = payload.error;
    } catch {
      // Not JSON
    }
    throw new WechatPublishError(code, message, res.status);
  }
  return res.json() as Promise<T>;
}

export type WechatStepKey = 'account' | 'appid' | 'key' | 'ip' | 'port' | 'preview' | 'upload' | 'testers'
  | 'category' | 'review' | 'filing' | 'release';

/** Publish progress the publish service keeps per game; the Agent's openmotion_game_wechat calls update it. */
export interface WechatPublishStatus {
  gameId: string;
  appid: string | null;
  hasKey: boolean;
  /** WeChat refused the saved key since it was saved: the page offers to replace the key file. */
  keyRejected?: boolean;
  steps: Array<{ key: WechatStepKey; status: 'done' | 'todo' | 'blocked' | 'unknown'; later: boolean; at?: string; detail?: string }>;
  current: WechatStepKey | null;
  preview: { createdAt: string; qrcodeUrl: string } | null;
  upload?: { state: 'done' | 'failed' | 'unknown'; version: string; at: string; error?: string };
  uploadedVersion?: string | null;
  nextVersion?: string;
  ipCheck?: { allowed: boolean; ip?: string; checkedAt: string } | null;
}

export const APPID_PATTERN = /^wx[0-9a-f]{16}$/i;

type StateAction =
  | { action: 'appid'; appid: string }
  | { action: 'confirm'; step: ConfirmStep }
  | { action: 'confirm-upload'; present: boolean }
  | { action: 'ip-check' | 'preview' }
  | { action: 'upload'; version: string; desc?: string };

export const wechatClient = {
  action: (gameId: string, { action, ...body }: StateAction) =>
    call<WechatPublishStatus>(`/state/${encodeURIComponent(gameId)}/${action}`, { method: 'POST', body: JSON.stringify(body) }),
  state: (gameId: string) => call<WechatPublishStatus>(`/state/${encodeURIComponent(gameId)}`),
  saveKey: (appid: string, privateKey: string) =>
    call<{ appid: string; hasKey: boolean; savedAt: string }>('/credentials', { method: 'PUT', body: JSON.stringify({ appid, privateKey }) }),
};
