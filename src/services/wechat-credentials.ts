import { createCipheriv, createDecipheriv, createHash, createPrivateKey, randomBytes } from 'node:crypto';
import type { AuthContext } from '../contracts/auth.ts';
import type { AppConfig } from '../infra/config.ts';
import { PublishError } from '../../shared/wechat-publish.ts';

export function validateWechatKey(key: unknown): asserts key is string {
  if (typeof key === 'string' && Buffer.byteLength(key) <= 16 * 1024 &&
      /^-----BEGIN (RSA PRIVATE KEY|PRIVATE KEY)-----\r?\n[A-Za-z0-9+/=\r\n]+-----END \1-----$/.test(key.trim())) {
    try {
      if (createPrivateKey(key).asymmetricKeyType === 'rsa') return;
    } catch { /* OpenSSL diagnostics are private. */ }
  }
  throw new PublishError(400, 'INVALID_KEY', 'Choose a PEM-encoded RSA private key.');
}

export class WechatCredentialCipher {
  private readonly key?: Buffer;
  constructor(config: Pick<AppConfig, 'WECHAT_CREDENTIAL_ENCRYPTION_KEY' | 'AUTH_MODE' | 'ALLOW_INSECURE_DEV_AUTH' | 'NODE_ENV'>) {
    let secret = config.WECHAT_CREDENTIAL_ENCRYPTION_KEY;
    if (!secret && config.NODE_ENV !== 'production' && (config.AUTH_MODE === 'dev' || config.ALLOW_INSECURE_DEV_AUTH)) {
      secret = 'opengame-dev-only-wechat-credential-key';
    }
    if (secret) this.key = createHash('sha256').update(secret).digest();
  }

  private requireKey() {
    if (!this.key) throw new PublishError(503, 'WECHAT_KEY_UNCONFIGURED', 'Configure WECHAT_CREDENTIAL_ENCRYPTION_KEY on the server.');
    return this.key;
  }

  private aad(actor: AuthContext, appid: string) {
    return Buffer.from(JSON.stringify(['wechat', 1, actor.workspaceId, actor.userId, appid]));
  }

  seal(actor: AuthContext, appid: string, pem: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.requireKey(), iv);
    cipher.setAAD(this.aad(actor, appid));
    const data = Buffer.concat([cipher.update(pem, 'utf8'), cipher.final()]);
    return { keyVersion: 1, encryptedPrivateKey: Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64') };
  }

  open(actor: AuthContext, appid: string, row: { keyVersion: number; encryptedPrivateKey: string }) {
    const key = this.requireKey();
    try {
      if (row.keyVersion !== 1) throw new Error();
      const bytes = Buffer.from(row.encryptedPrivateKey, 'base64');
      const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
      decipher.setAAD(this.aad(actor, appid));
      decipher.setAuthTag(bytes.subarray(12, 28));
      return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
    } catch {
      throw new PublishError(503, 'WECHAT_KEY_UNREADABLE', 'The saved upload key could not be decrypted.');
    }
  }
}
