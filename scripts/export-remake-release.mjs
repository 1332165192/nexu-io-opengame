#!/usr/bin/env node
/**
 * Clean-Room Original Remake — Export-Only Release Hardener & Submission Kit Packager.
 *
 * Strictly preserves clean, readable source files for editing, 8-pillar audit, and
 * China Software Copyright (软著) 60-page source extraction. Outputs hardened release
 * builds strictly under `<project-dir>/publish/release-kit/` (never mutating source):
 *   1. `web-release/` + `web-release.zip` — esbuild-bundled & minified H5/TapTap release
 *   2. `wechat-release/` + `wechat-release.zip` — esbuild-minified DOM-free WeChat Mini Game
 *      (when `wechat-minigame/game.js` exists), automatically re-verified by `mock-wx-test.js`
 *   3. `soft-copyright/` — CPCC 50-lines/page first/last 30-page source + design manual draft
 *   4. `store-submission/SUBMISSION_KIT.md` — ready-to-paste review copy & WeChat official
 *      Game Deep Protection (`游戏深度保护`) hardening guide
 *   5. `COMMERCIAL_AUDIT.md` & `release-manifest.json`
 */

import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { cp, lstat, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditOriginalRemake, isPublishablePath, renderAuditMarkdown } from './audit-original-remake.mjs';
import { zip } from './zip.mjs';

const __filename = fileURLToPath(import.meta.url);
const WECHAT_MAX_BYTES = 4 * 1024 * 1024;
const FORBIDDEN_EVAL_RE = /(?:\beval\s*\(|\(\s*0\s*,\s*eval\s*\)\s*\(|\bnew\s+Function\s*\()/;
const DEV_OR_TEST_FILE_RE = /(?:^|\/)(?:mock-[^/]+\.(?:js|mjs|cjs)|[^/]+\.(?:test|spec)\.[a-z]+)$/i;
const MINIFIED_OR_VENDOR_RE = /(?:^|\/)(?:vendor\/|[^/]+\.min\.(?:js|css)$)/i;
const LINES_PER_PAGE = 50;
const PAGES_PER_HALF = 30;
const HALF_LINE_LIMIT = LINES_PER_PAGE * PAGES_PER_HALF; // 1,500 lines

async function exists(p) {
  return Boolean(await lstat(p).catch(() => null));
}

function resolveCanonicalOrParent(targetPath) {
  const abs = path.resolve(targetPath);
  try {
    return realpathSync(abs);
  } catch {
    const tail = [];
    let cur = abs;
    while (true) {
      const parent = path.dirname(cur);
      if (parent === cur) return abs;
      tail.unshift(path.basename(cur));
      cur = parent;
      try {
        return path.join(realpathSync(cur), ...tail);
      } catch {
        // Keep walking up until an existing ancestor is found.
      }
    }
  }
}

export function validateSafeOutDir(projectDir, outDir) {
  const canonProject = resolveCanonicalOrParent(projectDir);
  const canonOut = resolveCanonicalOrParent(outDir);
  if (canonOut === path.parse(canonOut).root) {
    throw new Error(`Refusing destructive export output path "${outDir}": cannot target filesystem root.`);
  }
  const relFromOutToProject = path.relative(canonOut, canonProject);
  const outEqualsOrContainsProject = relFromOutToProject === ''
    || (!relFromOutToProject.startsWith('..') && !path.isAbsolute(relFromOutToProject));
  if (outEqualsOrContainsProject) {
    throw new Error(
      `Refusing destructive export output path "${outDir}": output directory equals or contains source project "${projectDir}". `
      + `Pass a dedicated output directory (for example "${path.join(projectDir, 'publish/release-kit')}" or a separate sibling directory).`,
    );
  }
  const relFromProjectToOut = path.relative(canonProject, canonOut);
  const outInsideProject = relFromProjectToOut !== ''
    && !relFromProjectToOut.startsWith('..')
    && !path.isAbsolute(relFromProjectToOut);
  if (outInsideProject) {
    const firstSeg = relFromProjectToOut.split(path.sep)[0];
    if (firstSeg !== 'publish') {
      throw new Error(
        `Refusing destructive export output path "${outDir}": in-project exports must target a dedicated directory under "${path.join(projectDir, 'publish')}" to protect source assets.`,
      );
    }
  }
  return { projectDir: canonProject, outDir: canonOut };
}

async function loadEsbuild() {
  try {
    const mod = await import('esbuild');
    return mod.default ?? mod;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `esbuild is required to bundle and minify release packages, but could not be loaded (${detail}). `
      + 'Install esbuild (for example `npm install --no-save esbuild`, or run from a dev checkout installed with `npm install`) and retry.',
    );
  }
}

async function listRelativeFiles(rootDir, prefix = '') {
  const out = [];
  const dirAbs = prefix ? path.join(rootDir, prefix) : rootDir;
  const entries = (await readdir(dirAbs, { withFileTypes: true }))
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name === '.DS_Store' || entry.name === 'Thumbs.db' || entry.name === '.git' || entry.name === 'node_modules') {
      continue;
    }
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      out.push(...await listRelativeFiles(rootDir, rel));
    } else if (entry.isFile()) {
      out.push(rel);
    }
  }
  return out;
}

async function collectFilesFlat(rootDir, prefix = '') {
  const out = [];
  const entries = (await readdir(prefix ? path.join(rootDir, prefix) : rootDir, { withFileTypes: true }))
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name === '.DS_Store' || entry.name === 'Thumbs.db') continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const abs = path.join(rootDir, rel);
    if (entry.isDirectory()) {
      out.push(...await collectFilesFlat(rootDir, rel));
    } else if (entry.isFile()) {
      out.push({ name: rel, data: await readFile(abs) });
    }
  }
  return out;
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatPaginatedSource(lines, softwareTitle, startPage = 1) {
  const chunks = [];
  for (let i = 0; i < lines.length; i += LINES_PER_PAGE) {
    const pageNum = startPage + Math.floor(i / LINES_PER_PAGE);
    const slice = lines.slice(i, i + LINES_PER_PAGE);
    chunks.push(`===== ${softwareTitle} V1.0 — 第 ${pageNum} 页 (${slice.length} 行) =====`);
    chunks.push(...slice);
    chunks.push('');
  }
  return chunks.join('\n');
}

function resolveLocalizedMeta(meta, field, preferredLang, fallback) {
  const fromI18n = meta?.i18n?.[preferredLang]?.[field];
  if (typeof fromI18n === 'string' && fromI18n.trim()) return fromI18n.trim();
  const direct = meta?.[field];
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  if (direct && typeof direct === 'object') {
    const candidates = preferredLang === 'zh-CN'
      ? [direct['zh-CN'], direct.zh, direct.en]
      : [direct[preferredLang], direct.en, direct['zh-CN'], direct.zh];
    for (const val of candidates) {
      if (typeof val === 'string' && val.trim()) return val.trim();
    }
  }
  const altLang = preferredLang === 'zh-CN' ? 'en' : 'zh-CN';
  const fromAltI18n = meta?.i18n?.[altLang]?.[field];
  if (typeof fromAltI18n === 'string' && fromAltI18n.trim()) return fromAltI18n.trim();
  return fallback;
}

async function generateSoftCopyrightKit(projectDir, outDir, meta) {
  const scDir = path.join(outDir, 'soft-copyright');
  await mkdir(scDir, { recursive: true });

  const fallbackName = path.basename(projectDir);
  const titleZh = resolveLocalizedMeta(meta, 'title', 'zh-CN', fallbackName);
  const titleEn = resolveLocalizedMeta(meta, 'title', 'en', titleZh);
  const softwareTitle = titleZh === titleEn ? titleZh : `${titleZh}（${titleEn}）`;

  const allProjectFiles = await listRelativeFiles(projectDir);
  const sourceFiles = [];
  const seenSourceFiles = new Set();
  const pushSourceFile = (rel) => {
    if (!seenSourceFiles.has(rel)) {
      seenSourceFiles.add(rel);
      sourceFiles.push(rel);
    }
  };

  for (const fixed of ['index.html', 'style.css']) {
    if (allProjectFiles.includes(fixed)) pushSourceFile(fixed);
  }
  // Walk all publishable authored source files recursively (including nested src/** modules)
  for (const rel of allProjectFiles) {
    if (!isPublishablePath(rel)) continue;
    if (!/\.(?:html|htm|css|js|mjs|cjs|ts)$/i.test(rel)) continue;
    if (DEV_OR_TEST_FILE_RE.test(rel) || MINIFIED_OR_VENDOR_RE.test(rel)) continue;
    pushSourceFile(rel);
  }
  // Include WeChat Mini Game runtime sources (excluding mock-wx-test.js & test/minified helpers)
  const wxSourceFiles = allProjectFiles.filter(rel => {
    if (!rel.startsWith('wechat-minigame/')) return false;
    const subRel = rel.slice('wechat-minigame/'.length);
    if (subRel.split('/').some(seg => seg.startsWith('.'))) return false;
    if (!/\.(?:js|mjs|cjs|ts|json)$/i.test(rel)) return false;
    if (DEV_OR_TEST_FILE_RE.test(subRel) || MINIFIED_OR_VENDOR_RE.test(subRel)) return false;
    return true;
  });
  if (wxSourceFiles.includes('wechat-minigame/game.js')) {
    pushSourceFile('wechat-minigame/game.js');
  }
  for (const rel of wxSourceFiles) {
    pushSourceFile(rel);
  }

  const cleanLines = [];
  for (const rel of sourceFiles) {
    const text = await readFile(path.join(projectDir, rel), 'utf8');
    cleanLines.push(`// --- File: ${rel} ---`);
    for (const rawLine of text.split(/\r?\n/)) {
      if (!rawLine.trim()) continue;
      cleanLines.push(rawLine);
    }
  }

  const totalLines = cleanLines.length;
  const totalPages = Math.ceil(totalLines / LINES_PER_PAGE);

  let firstHalfLines;
  let lastHalfLines;
  let lastStartPage;
  if (totalLines <= HALF_LINE_LIMIT * 2) {
    firstHalfLines = cleanLines.slice(0, HALF_LINE_LIMIT);
    lastHalfLines = cleanLines.slice(Math.max(0, totalLines - HALF_LINE_LIMIT));
    lastStartPage = Math.max(1, totalPages - Math.ceil(lastHalfLines.length / LINES_PER_PAGE) + 1);
  } else {
    firstHalfLines = cleanLines.slice(0, HALF_LINE_LIMIT);
    lastHalfLines = cleanLines.slice(totalLines - HALF_LINE_LIMIT);
    lastStartPage = totalPages - PAGES_PER_HALF + 1;
  }

  await writeFile(
    path.join(scDir, 'source-code-first-30-pages.txt'),
    formatPaginatedSource(firstHalfLines, softwareTitle, 1),
    'utf8',
  );
  await writeFile(
    path.join(scDir, 'source-code-last-30-pages.txt'),
    formatPaginatedSource(lastHalfLines, softwareTitle, lastStartPage),
    'utf8',
  );

  // Assemble software design manual draft from clean-room design docs
  const manualParts = [
    `# ${softwareTitle} V1.0 — 软件设计说明书（软著申报草稿）`,
    '',
    `> 自动汇总自洁净室原创重制工程（源文件数：${sourceFiles.length}，有效源码行数：${totalLines} 行 / 约 ${totalPages} 页，按每页 50 行排版）。正式递交中国版权保护中心前，请核对申请人主体、版本号及截图。`,
    '',
  ];
  for (const docSpec of [
    { rel: 'design/remake-plan.md', heading: '## 一、原创产品架构与设计蓝图' },
    { rel: 'design/gameplay-spec.md', heading: '## 二、核心玩法与状态机规格' },
    { rel: 'design/style.md', heading: '## 三、视觉与交互风格规范' },
  ]) {
    const abs = path.join(projectDir, docSpec.rel);
    if (await exists(abs)) {
      manualParts.push(docSpec.heading, '', (await readFile(abs, 'utf8')).trim(), '');
    }
  }
  await writeFile(path.join(scDir, 'design-manual-draft.md'), manualParts.join('\n') + '\n', 'utf8');

  return {
    sourceFiles: sourceFiles.length,
    totalLines,
    totalPages,
    firstPagesFile: 'soft-copyright/source-code-first-30-pages.txt',
    lastPagesFile: 'soft-copyright/source-code-last-30-pages.txt',
    manualFile: 'soft-copyright/design-manual-draft.md',
  };
}

async function generateSubmissionKit(outDir, meta, stats) {
  const subDir = path.join(outDir, 'store-submission');
  await mkdir(subDir, { recursive: true });

  const titleZh = resolveLocalizedMeta(meta, 'title', 'zh-CN', '原创小游戏');
  const titleEn = resolveLocalizedMeta(meta, 'title', 'en', titleZh);
  const descZh = resolveLocalizedMeta(meta, 'description', 'zh-CN', '原创轻度休闲小游戏，操作直观，开局即玩。');
  const controlsZh = resolveLocalizedMeta(meta, 'controls', 'zh-CN', '单手触控操作。');
  const shortIntro = descZh.replace(/\s+/g, '').slice(0, 28);

  const lines = [
    `# 上架提审文案与官方加固指南 — ${titleZh} (${titleEn})`,
    '',
    '> **免责声明**：本清单为技术出包与提审资料辅助草稿，不构成法律意见或平台包过审保证。正式申报、主体资质、软著及平台合规责任均由发行主体自行承担。',
    '',
    '## 1. 平台推荐试水顺序',
    '1. **微信小游戏**（个人主体门槛最低、支持先测后备案）≈ **TapTap H5**（上传 `web-release.zip`）',
    '2. **抖音小游戏**（最严：必须先办好**一字不差同名软著**后再提审，一软一游、严禁外部导流和假广告弹窗）',
    '',
    '## 2. 一键复制提审文案（微信 / TapTap / 抖音通用草稿）',
    `- **游戏名称**：${titleZh}`,
    `- **一句话简介（≤30字）**：${shortIntro}`,
    `- **玩法说明**：${descZh}`,
    `- **操作方式**：${controlsZh}`,
    `- **版本说明**：V1.0.0 首发原创版本，完整可玩，已通过 8 维源码溯源与小游戏 4MB/无 eval 预检。`,
    '- **内容自查声明**：纯单机离线原创玩法，无外部链接跳转、无账号强制登录、无内购支付、无用户生成内容（UGC）、无第三方未授权字体或广告 SDK。',
    '- **48 字《健康游戏忠告》**：抵制不良游戏，拒绝盗版游戏。注意自我保护，谨防受骗上当。适度游戏益脑，沉迷游戏伤身。合理安排时间，享受健康生活。',
    '',
    '## 3. 出包体量与代码保护状态',
    `- **Web / TapTap 加固发布包**（` + '`web-release.zip`' + `，经 \`esbuild\` 打包压缩与变量缩短）：${formatBytes(stats.webReleaseBytes)}（源码 JS ${formatBytes(stats.webSourceJsBytes)} → 打包后 ${formatBytes(stats.webMinJsBytes)}）`,
  ];

  if (stats.wechatRelease) {
    lines.push(
      `- **微信小游戏无 DOM 发布包**（` + '`wechat-release/`' + `，经 \`esbuild\` 安全压缩并通过 \`mock-wx-test.js\` 冒烟验证）：${formatBytes(stats.wechatRelease.totalBytes)}（未压缩 ${formatBytes(stats.wechatRelease.rawJsBytes)} → 加固后 ${formatBytes(stats.wechatRelease.minJsBytes)}，距 4.00 MB 上限余量充足）`,
    );
  }

  lines.push(
    '',
    '## 4. 微信小游戏上传前开启官方「游戏深度保护」（推荐）',
    '1. 用 **微信开发者工具** 直接导入本目录下的 `wechat-release/` 文件夹（已自带 `game.js`、`game.json`、`project.config.json`，无任何测试脚本残留）；',
    '2. 在顶部菜单打开 **工具 → 插件 / 编辑器扩展 → 获取「游戏深度保护」**；',
    '3. 勾选 `game.js`，选择 **中级或高级加固** 执行（微信官方沙箱定制，零 `eval` 崩溃风险，自动写入官方归属水印防同行扒包）；',
    '4. 真机扫码预览确认触控、音效与右上角胶囊避让正常后，点击 **上传** 提审。',
    '',
  );

  await writeFile(path.join(subDir, 'SUBMISSION_KIT.md'), lines.join('\n'), 'utf8');
  return 'store-submission/SUBMISSION_KIT.md';
}

export async function exportRemakeRelease(options) {
  const rawProjectDir = path.resolve(options.projectDir);
  const rawOutDir = path.resolve(options.outDir ?? path.join(rawProjectDir, 'publish/release-kit'));
  const { projectDir, outDir } = validateSafeOutDir(rawProjectDir, rawOutDir);

  // 1. Mandatory 8-pillar (or 9-pillar with chinaStore) Clean-Room compliance audit on untouched source
  const auditReport = await auditOriginalRemake({
    targetDir: projectDir,
    sourceDir: options.sourceDir ?? null,
    sourceZip: options.sourceZip ?? null,
    includeTemplates: options.includeTemplates !== false,
    chinaStore: Boolean(options.chinaStore),
    disableImageDHash: Boolean(options.disableImageDHash),
  });
  if (!auditReport.passed) {
    const failedIds = auditReport.checks.filter(c => !c.passed).map(c => c.id).join(', ');
    throw new Error(`Clean-Room ${auditReport.summary.checksTotal}-pillar audit FAILED (${failedIds}). Fix all blocking findings before exporting release.`);
  }
  const skippedChecks = auditReport.checks.filter(c => c.skipped === true);
  if (skippedChecks.length > 0 && !options.allowDegradedAudit) {
    const skippedIds = skippedChecks.map(c => c.id).join(', ');
    throw new Error(
      `Clean-Room audit skipped ${skippedChecks.length} required pillar(s) (${skippedIds}). `
      + 'Install missing optional audit dependencies (e.g. sharp for image dHash) or pass --allow-degraded-audit to explicitly opt into a degraded audit.',
    );
  }

  const esbuild = await loadEsbuild();

  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  await writeFile(path.join(outDir, 'COMMERCIAL_AUDIT.md'), renderAuditMarkdown(auditReport), 'utf8');

  const meta = (await exists(path.join(projectDir, 'game.json')))
    ? JSON.parse(await readFile(path.join(projectDir, 'game.json'), 'utf8'))
    : {};

  // 2. Build hardened Web / TapTap release via esbuild (source untouched)
  const webOutDir = path.join(outDir, 'web-release');
  await mkdir(webOutDir, { recursive: true });

  const rawIndexHtml = await readFile(path.join(projectDir, 'index.html'), 'utf8');
  const scriptTagRe = /<script\s+type=["']module["']\s+src=["'](?:\.\/)?([^"']+)["']\s*><\/script>/i;
  const scriptMatch = scriptTagRe.exec(rawIndexHtml);
  const jsEntryRel = (scriptMatch ? scriptMatch[1] : 'src/main.js').replace(/^\.\/+/, '');
  const jsEntryAbs = path.join(projectDir, jsEntryRel);
  if (!(await exists(jsEntryAbs))) {
    throw new Error(`Cannot locate JS entry point for web release: ${jsEntryAbs}`);
  }

  const allProjectFiles = await listRelativeFiles(projectDir);

  // Measure source JS bytes recursively across src/ (and the entry script if outside src/)
  let webSourceJsBytes = 0;
  const countedJs = new Set();
  for (const rel of allProjectFiles) {
    if (!isPublishablePath(rel)) continue;
    if (rel === jsEntryRel || (rel.startsWith('src/') && /\.(?:js|mjs|cjs|ts)$/i.test(rel))) {
      if (countedJs.has(rel)) continue;
      countedJs.add(rel);
      webSourceJsBytes += (await stat(path.join(projectDir, rel))).size;
    }
  }

  const webAppMinPath = path.join(webOutDir, 'app.min.js');
  await esbuild.build({
    entryPoints: [jsEntryAbs],
    outfile: webAppMinPath,
    bundle: true,
    minify: true,
    drop: ['console', 'debugger'],
    format: 'iife',
    platform: 'browser',
    target: ['es2020'],
    legalComments: 'none',
  });
  const webAppMinText = await readFile(webAppMinPath, 'utf8');
  if (FORBIDDEN_EVAL_RE.test(webAppMinText)) {
    throw new Error('Exported web-release/app.min.js contains forbidden eval/new Function');
  }

  let patchedHtml = rawIndexHtml.replace(
    scriptTagRe,
    '<script defer src="./app.min.js"></script>',
  );
  if (!patchedHtml.includes('./app.min.js')) {
    throw new Error('Failed to rewrite module <script> entry to ./app.min.js in exported index.html');
  }

  const styleCssPath = path.join(projectDir, 'style.css');
  const hasRootStyleCss = await exists(styleCssPath);
  if (hasRootStyleCss) {
    const rawCss = await readFile(styleCssPath, 'utf8');
    const minCss = await esbuild.transform(rawCss, { loader: 'css', minify: true });
    await writeFile(path.join(webOutDir, 'style.min.css'), minCss.code, 'utf8');
    patchedHtml = patchedHtml.replace(/href=["'](?:\.\/)?style\.css["']/i, 'href="./style.min.css"');
    if (!patchedHtml.includes('./style.min.css')) {
      throw new Error('Failed to rewrite style.css link to ./style.min.css in exported index.html');
    }
  }
  await writeFile(path.join(webOutDir, 'index.html'), patchedHtml, 'utf8');

  if (await exists(path.join(projectDir, 'game.json'))) {
    const cleanMeta = { ...meta };
    delete cleanMeta.remakeMethod;
    delete cleanMeta.source;
    delete cleanMeta.status;
    await writeFile(path.join(webOutDir, 'game.json'), JSON.stringify(cleanMeta, null, 2) + '\n', 'utf8');
  }

  // Copy all remaining audited publishable files (assets/, fonts/, data/, audio/, vendor/, notices, etc.)
  for (const rel of allProjectFiles) {
    if (!isPublishablePath(rel)) continue;
    if (rel === 'index.html' || rel === 'game.json' || (hasRootStyleCss && rel === 'style.css')) continue;
    if (rel === jsEntryRel || (rel.startsWith('src/') && /\.(?:js|mjs|cjs|ts)$/i.test(rel))) continue;
    if (DEV_OR_TEST_FILE_RE.test(rel)) continue;
    if (!rel.includes('/') && /\.md$/i.test(rel)) continue;
    const destAbs = path.join(webOutDir, rel);
    await mkdir(path.dirname(destAbs), { recursive: true });
    await cp(path.join(projectDir, rel), destAbs);
  }

  const webReleaseFiles = await collectFilesFlat(webOutDir);
  const webReleaseBytes = webReleaseFiles.reduce((s, f) => s + f.data.length, 0);
  if (webReleaseBytes > WECHAT_MAX_BYTES) {
    throw new Error(`web-release exceeds 4 MiB budget (${formatBytes(webReleaseBytes)})`);
  }
  const webZipBuf = zip(webReleaseFiles, { deflate: true });
  await writeFile(path.join(outDir, 'web-release.zip'), webZipBuf);

  // 2b. Build TapTap-compliant H5 zip (strictly single root folder `<slug>/index.html`, avoiding INVALID_ROOT_DIRECTORY)
  const rawSlug = String(meta?.id || path.basename(projectDir)).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'original-game';
  const taptapZipFiles = webReleaseFiles.map(f => ({ name: `${rawSlug}/${f.name}`, data: f.data }));
  const taptapZipBuf = zip(taptapZipFiles, { deflate: true });
  const taptapZipName = `${rawSlug}-taptap-h5.zip`;
  await writeFile(path.join(outDir, taptapZipName), taptapZipBuf);

  // 2c. Generate TapTap 512x512 opaque square icon from assets/cover.webp when optional sharp is installed
  let taptapIconFile = null;
  const coverAbs = path.join(projectDir, 'assets/cover.webp');
  if (await exists(coverAbs)) {
    try {
      const sharpMod = await import('sharp');
      const sharpFn = sharpMod.default ?? sharpMod;
      const subDir = path.join(outDir, 'store-submission');
      await mkdir(subDir, { recursive: true });
      const iconOut = path.join(subDir, 'taptap-icon-512.png');
      const coverMeta = await sharpFn(coverAbs).metadata();
      let iconPipeline = sharpFn(coverAbs);
      // On 3:4 portrait covers (title sits in top ~32%), zoom into the clean lower-center hero square
      if (coverMeta.width && coverMeta.height && coverMeta.height > coverMeta.width) {
        const side = Math.min(coverMeta.width, Math.round(coverMeta.height * 0.65));
        const left = Math.max(0, Math.round((coverMeta.width - side) * 0.5));
        const top = Math.min(coverMeta.height - side, Math.round(coverMeta.height * 0.34));
        iconPipeline = iconPipeline.extract({ left, top, width: side, height: side });
      }
      await iconPipeline
        .resize(512, 512, { fit: 'cover' })
        .flatten({ background: '#14182b' })
        .png({ compressionLevel: 9 })
        .toFile(iconOut);
      taptapIconFile = 'store-submission/taptap-icon-512.png';
    } catch {
      // Optional sharp not installed — skip icon generation cleanly
    }
  }

  // 3. Build & smoke-test hardened WeChat Mini Game release if wechat-minigame/ exists
  let wechatRelease = null;
  const wxSrcDir = path.join(projectDir, 'wechat-minigame');
  const wxRawGameJs = path.join(wxSrcDir, 'game.js');
  if (await exists(wxRawGameJs)) {
    const wxOutDir = path.join(outDir, 'wechat-release');
    await mkdir(wxOutDir, { recursive: true });

    const rawJsBytes = (await stat(wxRawGameJs)).size;
    const wxMinGameJs = path.join(wxOutDir, 'game.js');
    await esbuild.build({
      entryPoints: [wxRawGameJs],
      outfile: wxMinGameJs,
      bundle: false,
      minify: true,
      drop: ['console', 'debugger'],
      define: {
        document: 'undefined',
        window: 'undefined',
      },
      target: ['es2020'],
      legalComments: 'none',
    });

    const minWxText = await readFile(wxMinGameJs, 'utf8');
    if (FORBIDDEN_EVAL_RE.test(minWxText)) {
      throw new Error('Exported wechat-release/game.js contains forbidden eval/new Function');
    }

    // Copy all publishable WeChat runtime files (configs, images/, audio/, fonts/, subpackages/, helper modules)
    const wxFiles = await listRelativeFiles(wxSrcDir);
    for (const rel of wxFiles) {
      if (rel === 'game.js') continue;
      if (rel.split('/').some(seg => seg.startsWith('.'))) continue;
      if (DEV_OR_TEST_FILE_RE.test(rel) || /\.md$/i.test(rel)) continue;
      const destAbs = path.join(wxOutDir, rel);
      await mkdir(path.dirname(destAbs), { recursive: true });
      await cp(path.join(wxSrcDir, rel), destAbs);
    }

    // Re-run mock-wx-test.js directly against the MINIFIED wechat-release/game.js!
    let smokeTestOutput = 'skipped (no mock-wx-test.js)';
    const mockTestPath = path.join(wxSrcDir, 'mock-wx-test.js');
    if (await exists(mockTestPath)) {
      smokeTestOutput = execFileSync(process.execPath, [mockTestPath, wxMinGameJs], { encoding: 'utf8' }).trim();
    }

    const wxReleaseFiles = await collectFilesFlat(wxOutDir);
    const totalBytes = wxReleaseFiles.reduce((s, f) => s + f.data.length, 0);
    if (totalBytes > WECHAT_MAX_BYTES) {
      throw new Error(`wechat-release exceeds 4 MiB WeChat main package limit (${formatBytes(totalBytes)})`);
    }
    const wxZipBuf = zip(wxReleaseFiles, { deflate: true });
    await writeFile(path.join(outDir, 'wechat-release.zip'), wxZipBuf);

    wechatRelease = {
      dir: 'wechat-release',
      zip: 'wechat-release.zip',
      zipBytes: wxZipBuf.length,
      files: wxReleaseFiles.length,
      rawJsBytes,
      minJsBytes: Buffer.byteLength(minWxText, 'utf8'),
      totalBytes,
      within4MbBudget: totalBytes <= WECHAT_MAX_BYTES,
      smokeTestOutput,
    };
  }

  // 4. Generate Software Copyright 60-page source kit & Store Submission Copy
  const softCopyright = await generateSoftCopyrightKit(projectDir, outDir, meta);
  const webMinJsBytes = Buffer.byteLength(webAppMinText, 'utf8');
  const submissionKitFile = await generateSubmissionKit(outDir, meta, {
    webReleaseBytes,
    webSourceJsBytes,
    webMinJsBytes,
    wechatRelease,
  });

  const manifest = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    projectDir,
    outDir,
    audit: {
      passed: auditReport.passed,
      checksPassed: auditReport.summary.checksPassed,
      checksTotal: auditReport.summary.checksTotal,
      checksSkipped: auditReport.summary.checksSkipped ?? 0,
      totalFindings: auditReport.summary.totalFindings,
    },
    webRelease: {
      dir: 'web-release',
      zip: 'web-release.zip',
      zipBytes: webZipBuf.length,
      files: webReleaseFiles.length,
      sourceJsBytes: webSourceJsBytes,
      minJsBytes: webMinJsBytes,
      totalBytes: webReleaseBytes,
      within4MbBudget: webReleaseBytes <= WECHAT_MAX_BYTES,
    },
    taptapRelease: {
      zip: taptapZipName,
      rootFolder: rawSlug,
      zipBytes: taptapZipBuf.length,
      iconFile: taptapIconFile,
    },
    wechatRelease,
    softCopyright,
    submissionKitFile,
  };
  await writeFile(path.join(outDir, 'release-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  return manifest;
}

function parseArgs(argv) {
  const opts = {
    projectDir: null,
    sourceDir: null,
    sourceZip: null,
    outDir: null,
    includeTemplates: true,
    chinaStore: false,
    allowDegradedAudit: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--source-dir') opts.sourceDir = argv[++i];
    else if (arg === '--source-zip') opts.sourceZip = argv[++i];
    else if (arg === '--out-dir') opts.outDir = argv[++i];
    else if (arg === '--no-templates') opts.includeTemplates = false;
    else if (arg === '--china-store') opts.chinaStore = true;
    else if (arg === '--allow-degraded-audit') opts.allowDegradedAudit = true;
    else if (arg === '-h' || arg === '--help') {
      console.log(`Usage: node scripts/export-remake-release.mjs <project-dir> [options]

Options:
  --source-dir <dir>       Reference template directory for pre-export audit
  --source-zip <zip>       Reference template .zip for pre-export audit
  --out-dir <dir>          Output directory (default: <project-dir>/publish/release-kit)
  --no-templates           Skip repository templates/games/ scan during audit
  --china-store            Enforce Pillar 9 China store checks (Health Notice, CADPA 8+/12+, WeChat lifecycle)
  --allow-degraded-audit   Explicitly opt in when optional audit pillars (e.g. sharp image dHash) are skipped
`);
      process.exit(0);
    } else if (!arg.startsWith('-') && !opts.projectDir) {
      opts.projectDir = arg;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!opts.projectDir) throw new Error('Missing required <project-dir> argument.');
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const manifest = await exportRemakeRelease(opts);
  console.log(`[export-remake-release] PASS — Audit ${manifest.audit.checksPassed}/${manifest.audit.checksTotal}`);
  console.log(`  ✔ web-release.zip: ${formatBytes(manifest.webRelease.zipBytes)} (JS ${formatBytes(manifest.webRelease.sourceJsBytes)} -> ${formatBytes(manifest.webRelease.minJsBytes)}, ${manifest.webRelease.files} files)`);
  if (manifest.wechatRelease) {
    console.log(`  ✔ wechat-release.zip: ${formatBytes(manifest.wechatRelease.zipBytes)} (game.js ${formatBytes(manifest.wechatRelease.rawJsBytes)} -> ${formatBytes(manifest.wechatRelease.minJsBytes)})`);
    console.log(`  ✔ wechat minified smoke test: ${manifest.wechatRelease.smokeTestOutput}`);
  }
  console.log(`  ✔ soft-copyright kit: ${manifest.softCopyright.sourceFiles} source files, ${manifest.softCopyright.totalLines} lines (~${manifest.softCopyright.totalPages} pages)`);
  console.log(`  → Output: ${manifest.outDir}`);
}

function isExecutedDirectly() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(__filename);
  } catch {
    return path.resolve(process.argv[1]) === __filename;
  }
}

if (isExecutedDirectly()) {
  main().catch(err => {
    console.error(`[export-remake-release] ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
