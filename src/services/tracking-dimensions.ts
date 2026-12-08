import { desc, eq } from 'drizzle-orm';
import type { Database } from '../db/client.ts';
import { users } from '../db/schema/auth.ts';
import { gameWebPublications } from '../db/schema/game-publications.ts';
import { internalPrincipals, trackingWorks } from '../db/schema/tracking-v2.ts';
import { wechatPublishStates } from '../db/schema/wechat-publish.ts';
import { V2_CONTRACT_ENUM_ROWS } from '../../tracking/v2/enums.ts';
import type { V2ContractEnumRow } from '../../tracking/v2/enums.ts';
import { InternalPrincipalsMatcher } from '../../tracking/v2/ingest-helpers.ts';
import type { InternalPrincipalEntry } from '../../tracking/v2/ingest-helpers.ts';

export interface WorksDimensionRow {
  work_id: string;
  work_type: string;
  studio: string;
  author_account_id: string | null;
  workspace_id: string | null;
  created_at: string;
  create_mode: string;
  template_id: string | null;
  source_work_id: string | null;
  work_sub_category: string | null;
  first_usable_at: string | null;
  usable_count: number;
  has_manual_edit: boolean;
}

export interface SharesDimensionRow {
  share_id: string;
  work_id: string;
  work_type: string;
  author_account_id: string | null;
  share_target: string;
  created_at: string;
  status: 'active' | 'stopped';
}

export interface InternalPrincipalDimensionRow {
  principal_type: 'account' | 'device' | 'email_domain';
  principal_id: string;
  note: string | null;
  updated_at: string;
}

export async function exportWorksDimension(db: Database): Promise<WorksDimensionRow[]> {
  const rows = await db
    .select()
    .from(trackingWorks)
    .orderBy(desc(trackingWorks.createdAt));

  return rows.map((row) => ({
    work_id: row.workId,
    work_type: row.workType,
    studio: row.studio,
    author_account_id: row.authorAccountId ?? null,
    workspace_id: row.workspaceId ?? null,
    created_at: row.createdAt.toISOString(),
    create_mode: row.createMode,
    template_id: row.templateId ?? null,
    source_work_id: row.sourceWorkId ?? null,
    work_sub_category: row.workSubCategory ?? null,
    first_usable_at: row.firstUsableAt ? row.firstUsableAt.toISOString() : null,
    usable_count: row.usableCount,
    has_manual_edit: row.hasManualEdit,
  }));
}

export async function exportSharesDimension(db: Database): Promise<SharesDimensionRow[]> {
  const webRows = await db
    .select({
      slug: gameWebPublications.slug,
      gameId: gameWebPublications.gameId,
      targetKind: gameWebPublications.targetKind,
      status: gameWebPublications.status,
      publishedAt: gameWebPublications.publishedAt,
      appUserId: users.appUserId,
      ownerId: gameWebPublications.ownerId,
    })
    .from(gameWebPublications)
    .leftJoin(users, eq(gameWebPublications.ownerId, users.id));

  const wechatRows = await db
    .select({
      id: wechatPublishStates.id,
      gameId: wechatPublishStates.gameId,
      uploadInfo: wechatPublishStates.uploadInfo,
      updatedAt: wechatPublishStates.updatedAt,
      appUserId: users.appUserId,
      ownerId: wechatPublishStates.ownerId,
    })
    .from(wechatPublishStates)
    .leftJoin(users, eq(wechatPublishStates.ownerId, users.id));

  const out: SharesDimensionRow[] = [];
  for (const row of webRows) {
    out.push({
      share_id: row.slug,
      work_id: row.gameId,
      work_type: row.targetKind === 'motion' ? 'motion' : 'game',
      author_account_id: row.appUserId ?? row.ownerId,
      share_target: 'cloud_link',
      created_at: row.publishedAt.toISOString(),
      status: row.status === 'published' ? 'active' : 'stopped',
    });
  }

  for (const row of wechatRows) {
    if (!row.uploadInfo) continue;
    const uploadVersion =
      typeof row.uploadInfo.version === 'string' && row.uploadInfo.version.trim()
        ? row.uploadInfo.version.trim()
        : undefined;
    out.push({
      share_id: uploadVersion ? `wechat:${row.gameId}:${uploadVersion}` : `wechat:${row.id}`,
      work_id: row.gameId,
      work_type: 'game',
      author_account_id: row.appUserId ?? row.ownerId,
      share_target: 'wechat_minigame',
      created_at: row.uploadInfo.at ?? row.updatedAt.toISOString(),
      status: 'active',
    });
  }

  return out;
}

export async function exportInternalPrincipalsDimension(
  db: Database,
): Promise<InternalPrincipalDimensionRow[]> {
  const rows = await db.select().from(internalPrincipals);
  return rows.map((row) => ({
    principal_type: row.principalType as 'account' | 'device' | 'email_domain',
    principal_id: row.principalId,
    note: row.note ?? null,
    updated_at: row.updatedAt.toISOString(),
  }));
}

export function exportContractEnumsDimension(): readonly V2ContractEnumRow[] {
  return V2_CONTRACT_ENUM_ROWS;
}

export async function loadInternalPrincipalsMatcher(
  db: Database | null | undefined,
  env: Record<string, string | undefined> = process.env,
): Promise<InternalPrincipalsMatcher> {
  const entries: InternalPrincipalEntry[] = [];
  if (db) {
    try {
      const rows = await db.select().from(internalPrincipals);
      for (const row of rows) {
        if (
          row.principalType === 'account' ||
          row.principalType === 'device' ||
          row.principalType === 'email_domain'
        ) {
          entries.push({
            principalType: row.principalType,
            principalId: row.principalId,
          });
        }
      }
    } catch {
      // Allow graceful startup even if table hasn't been migrated yet in isolated tests
    }
  }
  const matcher = new InternalPrincipalsMatcher(entries);
  matcher.addSeedFromEnv(env);
  return matcher;
}
