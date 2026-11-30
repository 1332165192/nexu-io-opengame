#!/usr/bin/env node
/**
 * OpenGame template cover utility for `.agents/skills/opengame-template-cover`.
 * Supports both local repository template exports (`templates/games/<id>/cover.webp`)
 * and standalone CMS/CDN WebP exports (`--out <file.webp>`), plus catalog audits
 * and visual QA contact sheets.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../../..');
const TEMPLATES_ROOT = path.join(REPO_ROOT, 'templates', 'games');

const require = createRequire(path.join(REPO_ROOT, 'package.json'));
const sharp = require('sharp');

const DIMENSIONS = {
  portrait: { width: 900, height: 1200 },
  landscape: { width: 1280, height: 720 },
};

function usage() {
  console.log(`Usage:
  node .agents/skills/opengame-template-cover/scripts/export-cover.mjs audit [--limit N] [--json]
  node .agents/skills/opengame-template-cover/scripts/export-cover.mjs export --input <imgPath> (--template <id> | --out <file.webp>) [--orientation portrait|landscape] [--backup-dir <dir>]
  node .agents/skills/opengame-template-cover/scripts/export-cover.mjs sheet --out <sheet.jpg> (--templates id1,id2,... | --items <manifest.json>)
`);
}

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      flags[key] = true;
    } else {
      flags[key] = next;
      i++;
    }
  }
  return flags;
}

function resolveInside(baseDir, targetPath) {
  const resolved = path.resolve(baseDir, targetPath);
  const rel = path.relative(baseDir, resolved);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Path escapes allowed directory: ${targetPath}`);
  }
  return resolved;
}

function parsePositiveLimit(raw, fallback) {
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`Invalid --limit "${raw}". Expected a positive integer.`);
  }
  return n;
}

function resolveTemplateDir(templateId) {
  if (!templateId || !/^[a-z0-9][a-z0-9-_]*$/i.test(templateId)) {
    throw new Error(`Invalid template id: ${templateId}`);
  }
  const candidate = resolveInside(TEMPLATES_ROOT, templateId);
  if (!fs.existsSync(path.join(candidate, 'game.json'))) {
    throw new Error(`Template game.json not found for: ${templateId}`);
  }
  return candidate;
}

function normalizeOrientation(raw) {
  if (raw === 'portrait' || raw === 'landscape') return raw;
  throw new Error(`Invalid orientation "${raw}". Expected "portrait" or "landscape".`);
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function runAudit(flags) {
  const dirs = fs.readdirSync(TEMPLATES_ROOT).filter(id =>
    fs.existsSync(path.join(TEMPLATES_ROOT, id, 'game.json')),
  ).sort();

  const report = [];
  for (const id of dirs) {
    const meta = JSON.parse(fs.readFileSync(path.join(TEMPLATES_ROOT, id, 'game.json'), 'utf8'));
    const orientation = meta.orientation === 'portrait' ? 'portrait' : 'landscape';
    const coverName = meta.cover || 'cover.webp';
    const coverPath = resolveInside(path.join(TEMPLATES_ROOT, id), coverName);
    if (!fs.existsSync(coverPath)) {
      report.push({ id, orientation, status: 'missing', width: 0, height: 0, title: meta.title || id });
      continue;
    }
    const imgMeta = await sharp(coverPath).metadata();
    const target = DIMENSIONS[orientation];
    const isPortraitImg = (imgMeta.height || 0) > (imgMeta.width || 0);
    const aspectOk = (orientation === 'portrait') === isPortraitImg;
    const exactSize = imgMeta.width === target.width && imgMeta.height === target.height;
    report.push({
      id,
      orientation,
      status: !aspectOk ? 'aspect_mismatch' : exactSize ? 'native_target' : 'legacy_size',
      width: imgMeta.width || 0,
      height: imgMeta.height || 0,
      title: meta.title || id,
    });
  }

  const summary = {
    total: report.length,
    native_target: report.filter(r => r.status === 'native_target').length,
    legacy_size: report.filter(r => r.status === 'legacy_size').length,
    aspect_mismatch: report.filter(r => r.status === 'aspect_mismatch').length,
    missing: report.filter(r => r.status === 'missing').length,
  };

  if (flags.json) {
    const limit = parsePositiveLimit(flags.limit, report.length);
    console.log(JSON.stringify({ summary, items: report.slice(0, limit) }, null, 2));
    return;
  }

  console.log('OpenGame Template Cover Audit');
  console.log(`  Total:           ${summary.total}`);
  console.log(`  Native target:   ${summary.native_target} (900x1200 portrait / 1280x720 landscape)`);
  console.log(`  Legacy size:     ${summary.legacy_size}`);
  console.log(`  Aspect mismatch: ${summary.aspect_mismatch}`);
  console.log(`  Missing cover:   ${summary.missing}`);

  const issues = report.filter(r => r.status !== 'native_target');
  const limit = parsePositiveLimit(flags.limit, 25);
  if (issues.length) {
    console.log(`\nFirst ${Math.min(limit, issues.length)} non-native covers:`);
    for (const item of issues.slice(0, limit)) {
      console.log(`  ${item.status.padEnd(15)} | ${item.orientation.padEnd(9)} | ${String(item.width + 'x' + item.height).padEnd(10)} | ${item.id} (${item.title})`);
    }
  }
}

async function runExport(flags) {
  const inputPath = flags.input ? path.resolve(String(flags.input)) : '';
  if (!inputPath || !fs.existsSync(inputPath)) {
    throw new Error(`Input image not found: ${flags.input || '(missing --input)'}`);
  }

  const hasTemplate = Boolean(flags.template);
  const hasOut = Boolean(flags.out);
  if (hasTemplate === hasOut) {
    throw new Error('Specify exactly one of --template <id> (repo mode) or --out <file.webp> (CMS mode).');
  }

  let orientation;
  let outputPath;
  let label;

  if (hasTemplate) {
    const templateId = String(flags.template);
    const dir = resolveTemplateDir(templateId);
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'game.json'), 'utf8'));
    orientation = flags.orientation
      ? normalizeOrientation(String(flags.orientation))
      : (meta.orientation === 'portrait' ? 'portrait' : 'landscape');
    outputPath = path.join(dir, 'cover.webp');
    label = templateId;

    if (flags['backup-dir'] && fs.existsSync(outputPath)) {
      const backupDir = path.resolve(String(flags['backup-dir']));
      fs.mkdirSync(backupDir, { recursive: true });
      const backupFile = path.join(backupDir, `${templateId}.webp`);
      if (!fs.existsSync(backupFile)) fs.copyFileSync(outputPath, backupFile);
    }
  } else {
    orientation = normalizeOrientation(String(flags.orientation || ''));
    outputPath = path.resolve(String(flags.out));
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    label = path.basename(outputPath);
  }

  const { width, height } = DIMENSIONS[orientation];
  await sharp(inputPath)
    .resize(width, height, { fit: 'cover', position: 'centre' })
    .webp({ quality: 90, effort: 5 })
    .toFile(outputPath);

  const stat = fs.statSync(outputPath);
  console.log(JSON.stringify({
    target: label,
    mode: hasTemplate ? 'repo-template' : 'cms-standalone',
    orientation,
    width,
    height,
    bytes: stat.size,
    output: outputPath,
  }));
}

async function runSheet(flags) {
  const outPath = flags.out ? path.resolve(String(flags.out)) : '';
  if (!outPath) throw new Error('Missing --out <sheet.jpg>');

  let items = [];
  if (flags.templates) {
    const ids = String(flags.templates).split(',').map(s => s.trim()).filter(Boolean);
    for (const id of ids) {
      const dir = resolveTemplateDir(id);
      const meta = JSON.parse(fs.readFileSync(path.join(dir, 'game.json'), 'utf8'));
      items.push({
        label: id,
        orientation: meta.orientation === 'portrait' ? 'portrait' : 'landscape',
        path: resolveInside(dir, meta.cover || 'cover.webp'),
      });
    }
  } else if (flags.items) {
    const raw = JSON.parse(fs.readFileSync(path.resolve(String(flags.items)), 'utf8'));
    items = raw.map(it => ({
      label: it.label || it.id || path.basename(it.path),
      orientation: it.orientation === 'portrait' ? 'portrait' : 'landscape',
      path: it.path ? path.resolve(it.path) : path.join(resolveTemplateDir(it.id), 'cover.webp'),
    }));
  } else {
    throw new Error('Specify --templates id1,id2,... or --items <manifest.json>');
  }

  if (!items.length) throw new Error('No items provided for contact sheet.');
  for (const it of items) {
    if (!fs.existsSync(it.path)) throw new Error(`Cover image not found: ${it.path}`);
  }

  const portraits = items.filter(x => x.orientation === 'portrait');
  const landscapes = items.filter(x => x.orientation !== 'portrait');

  const pad = 28;
  const gap = 16;
  const cols = 5;
  const pW = 240;
  const pH = 320;
  const lW = 240;
  const lH = 135;
  const labelH = 26;
  const canvasW = pad * 2 + cols * pW + (cols - 1) * gap;

  let yCursor = 66;
  const texts = [
    `<text x="${pad}" y="42" font-family="Arial, sans-serif" font-size="24" font-weight="700" fill="#F8FAFC">OpenGame Cover QA Sheet (${items.length}: ${portraits.length}P + ${landscapes.length}L)</text>`,
  ];
  const comps = [];

  if (portraits.length) {
    texts.push(`<text x="${pad}" y="${yCursor}" font-family="Arial, sans-serif" font-size="15" font-weight="700" fill="#FBBF24">PORTRAIT 3:4 (${portraits.length})</text>`);
    yCursor += 14;
    for (let i = 0; i < portraits.length; i++) {
      const it = portraits[i];
      const r = Math.floor(i / cols);
      const c = i % cols;
      const x = pad + c * (pW + gap);
      const y = yCursor + r * (pH + labelH + gap);
      const buf = await sharp(it.path).resize(pW, pH, { fit: 'cover' }).png().toBuffer();
      comps.push({ input: buf, left: x, top: y });
      texts.push(`<text x="${x}" y="${y + pH + 17}" font-family="Arial, sans-serif" font-size="11" fill="#E2E8F0">${escapeXml(it.label)}</text>`);
    }
    yCursor += Math.ceil(portraits.length / cols) * (pH + labelH + gap) + 24;
  }

  if (landscapes.length) {
    texts.push(`<text x="${pad}" y="${yCursor}" font-family="Arial, sans-serif" font-size="15" font-weight="700" fill="#38BDF8">LANDSCAPE 16:9 (${landscapes.length})</text>`);
    yCursor += 14;
    for (let i = 0; i < landscapes.length; i++) {
      const it = landscapes[i];
      const r = Math.floor(i / cols);
      const c = i % cols;
      const x = pad + c * (lW + gap);
      const y = yCursor + r * (lH + labelH + gap);
      const buf = await sharp(it.path).resize(lW, lH, { fit: 'cover' }).png().toBuffer();
      comps.push({ input: buf, left: x, top: y });
      texts.push(`<text x="${x}" y="${y + lH + 17}" font-family="Arial, sans-serif" font-size="11" fill="#E2E8F0">${escapeXml(it.label)}</text>`);
    }
    yCursor += Math.ceil(landscapes.length / cols) * (lH + labelH + gap) + 12;
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const canvasH = Math.max(200, yCursor + pad);
  const svg = Buffer.from(
    `<svg width="${canvasW}" height="${canvasH}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#0B0F19"/>${texts.join('')}</svg>`,
  );
  await sharp(svg).composite(comps).jpeg({ quality: 88, mozjpeg: true }).toFile(outPath);
  console.log(JSON.stringify({ count: items.length, portraits: portraits.length, landscapes: landscapes.length, output: outPath }));
}

const [command, ...rest] = process.argv.slice(2);
const flags = parseFlags(rest);

try {
  if (!command || command === '--help' || command === '-h') {
    usage();
    process.exit(0);
  }
  if (command === 'audit') {
    await runAudit(flags);
  } else if (command === 'export') {
    await runExport(flags);
  } else if (command === 'sheet') {
    await runSheet(flags);
  } else {
    console.error(`Unknown command: ${command}`);
    usage();
    process.exit(2);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
