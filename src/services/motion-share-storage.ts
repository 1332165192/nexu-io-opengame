import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { PublishBundle } from '../../gateway/web-publish-bundle.ts';
import { isSha256Hex } from '../../shared/project-validation.ts';
import { CloudError } from '../contracts/errors.ts';
import type { StoragePort } from '../contracts/storage.ts';
import { getMimeType } from '../studio/etag.ts';

const prefix = 'motion-share-snapshots';
const missing = () => new CloudError('NOT_FOUND', 'Motion preview file was not found.');

// Opaque keys keep object names, including case and Unicode, identical on S3 and local filesystems.
const fileKey = (name: string) => createHash('sha256').update(name).digest('hex');

type SnapshotBackend = { storage: Pick<StoragePort, 'putBlobIfAbsent' | 'getObjectBuffer' | 'headObject'> } | { dataDir: string };

export class MotionShareStorage {
  private readonly backend: SnapshotBackend;
  constructor(backend: SnapshotBackend) { this.backend = backend; }

  async save(bundle: PublishBundle) {
    const revision = bundle.contentFingerprint;
    if (!isSha256Hex(revision)) throw new Error('Invalid Motion snapshot digest.');
    if ('storage' in this.backend) {
      for (const file of bundle.files) {
        await this.backend.storage.putBlobIfAbsent([prefix, revision, fileKey(file.file)].join('/'), file.data, getMimeType(file.file), '*');
      }
      return;
    }
    const root = path.join(this.backend.dataDir, prefix);
    await mkdir(root, { recursive: true });
    const temp = await mkdtemp(path.join(root, '.staging-'));
    try {
      for (const file of bundle.files) await writeFile(path.join(temp, fileKey(file.file)), file.data, { flag: 'wx' });
      try { await rename(temp, path.join(root, revision)); }
      catch (e) {
        if (!['ENOTEMPTY', 'EEXIST'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
      }
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  }

  async read(revision: string, name: string) {
    if (!isSha256Hex(revision)) throw missing();
    const key = [prefix, revision, fileKey(name)].join('/');
    if ('storage' in this.backend) {
      if (!await this.backend.storage.headObject(key)) throw missing();
      return this.backend.storage.getObjectBuffer(key);
    }
    try { return await readFile(path.join(this.backend.dataDir, key)); }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw missing();
      throw e;
    }
  }
}
