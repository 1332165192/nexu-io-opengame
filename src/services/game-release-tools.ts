import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { auditOriginalRemake } from '../../scripts/audit-original-remake.mjs';
import { classifyOriginalRemakeReport } from '../../shared/game-audit-summary.ts';
import { runtimeEnv } from '../../shared/runtime-env.ts';
import { buildChannelExportPackage, getPlayableNetworkSpec, type ChannelExportOptions } from '../../gateway/playable-exporter.ts';
import { CloudError } from '../contracts/errors.ts';
import type { GameBundleFiles } from './game-bundle-files.ts';
import type { GameProjectRecord } from './game-ports.ts';

export async function resolveReleaseRevision(files: GameBundleFiles, game: GameProjectRecord, revision?: string) {
  if (revision !== undefined) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(revision)) throw new CloudError('INVALID_ARGUMENT', 'Invalid game revision.');
    return revision;
  }
  return (await files.inspect(game, true)).revision;
}

export function channelExportOptions(params: URLSearchParams, slug: string): ChannelExportOptions {
  const format = params.get('format');
  if (format !== 'playable' && format !== 'douyin_minigame' && format !== 'taptap') {
    throw new CloudError('INVALID_ARGUMENT', 'Unsupported channel export format.');
  }
  const network = params.get('network') ?? undefined;
  if (network && !getPlayableNetworkSpec(network)) throw new CloudError('INVALID_ARGUMENT', 'Unknown playable network.');
  const orientation = params.get('orientation') ?? 'portrait';
  if (orientation !== 'landscape' && orientation !== 'portrait') throw new CloudError('INVALID_ARGUMENT', 'Unknown game orientation.');
  const start = params.get('startLevel');
  if (start !== null && !/^\d{1,6}$/.test(start)) throw new CloudError('INVALID_ARGUMENT', 'Invalid start level.');
  return {
    format, slug, orientation, network, startLevel: start === null ? undefined : Number(start),
    ios: params.get('ios') ?? undefined, android: params.get('android') ?? undefined,
    ctaText: params.get('ctaText') ?? undefined, mode: params.get('mode') ?? undefined,
    difficulty: params.get('difficulty') ?? undefined, lang: params.get('lang') ?? undefined,
  };
}

export async function exportGameChannel(files: GameBundleFiles, game: GameProjectRecord, revision: string, options: ChannelExportOptions) {
  const entries = await files.entries(game, revision);
  return buildChannelExportPackage(entries.filter(({ name }) => !/^(?:trailer|design|exports|wechat-minigame|assets\/playtests|assets-raw)(?:\/|$)/i.test(name))
    .map(({ name, data }) => ({ path: name, data })), options);
}

export async function auditGameRevision(files: GameBundleFiles, game: GameProjectRecord, revision: string, chinaStore: boolean) {
  const entries = await files.entries(game, revision);
  const workspace = await mkdtemp(path.join(tmpdir(), 'opengame-audit-'));
  try {
    const dir = path.join(workspace, 'games', game.id);
    await mkdir(dir, { recursive: true });
    for (const { name, data } of entries) {
      const target = path.join(dir, name);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, data);
    }
    await writeFile(path.join(dir, 'game.json'), JSON.stringify({
      id: game.id, source: 'mine', title: game.title, description: game.description, genre: game.genre,
      status: game.status, updatedAt: game.updatedAt, style: game.style, multiplayer: false,
    }));
    const result = await auditOriginalRemake({ targetDir: dir, templatesRoot: runtimeEnv.get('prismTemplateDir') || undefined, chinaStore, triage: true });
    return { revision, ...classifyOriginalRemakeReport(result), passed: result.passed,
      checksPassed: result.summary.checksPassed, checksTotal: result.summary.checksTotal };
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}
