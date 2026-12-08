/**
 * Cross-studio write-time semantic preservation guard (pure, browser-safe, zero Node imports).
 *
 * Compares existing project source files against incoming post-write files in memory BEFORE writing,
 * measuring project-wide net loss of top-level semantic anchors (HTML landmarks/IDs/slides, JS
 * exported/named functions and `window.__omGame` hooks, CSS custom property `--*` declarations).
 *
 * Project-wide aggregation prevents false positives when refactoring or extracting inline CSS/JS
 * across separate files. Results are strictly non-blocking warnings (`preservationWarnings`).
 */

export const PRESERVATION_SOURCE_FILE_RE = /\.(?:html?|css|m?js|cjs)$/i;

export type PreservationStudio = 'game' | 'design';

export type PreservationFileSnapshot = {
  path: string;
  content: string;
};

export type PreservationWarningCode =
  | 'HTML_LANDMARKS_REDUCED'
  | 'HTML_IDS_DROPPED'
  | 'HTML_SLIDES_REDUCED'
  | 'JS_FUNCTIONS_DROPPED'
  | 'GAME_HOOKS_DROPPED'
  | 'CSS_TOKENS_DROPPED';

export type PreservationWarning = {
  code: PreservationWarningCode;
  category: 'html' | 'js' | 'css';
  severity: 'warning';
  message: string;
  beforeCount: number;
  afterCount: number;
  droppedCount: number;
  droppedAnchors?: string[];
  hint: string;
};

export type HtmlLandmarkCounts = {
  section: number;
  main: number;
  header: number;
  footer: number;
};

export type ProjectSemanticAnchors = {
  landmarks: HtmlLandmarkCounts;
  slideCount: number;
  htmlIds: Set<string>;
  jsFunctions: Set<string>;
  gameHooks: Set<string>;
  cssCustomProperties: Set<string>;
};

export type PreservationCheckInput = {
  studio: PreservationStudio;
  beforeFiles: ReadonlyArray<PreservationFileSnapshot>;
  afterFiles: ReadonlyArray<PreservationFileSnapshot>;
  replaceAll?: boolean;
};

export type PreservationAnalysisResult = {
  warnings: PreservationWarning[];
  skipped: boolean;
  before: ProjectSemanticAnchors;
  after: ProjectSemanticAnchors;
};

const MAX_DROPPED_SAMPLE = 8;
const NON_JS_SCRIPT_TYPES = new Set([
  'application/json',
  'application/ld+json',
  'importmap',
  'speculationrules',
  'text/plain',
  'text/template',
  'text/html',
]);

function normalizePath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
}

function isHtmlPath(filePath: string): boolean {
  return /\.html?$/i.test(filePath);
}

function isCssPath(filePath: string): boolean {
  return /\.css$/i.test(filePath);
}

function isJsPath(filePath: string): boolean {
  return /\.(?:m?js|cjs)$/i.test(filePath);
}

/** Strip JS line and block comments while keeping string and template literals intact. */
function stripJsComments(source: string): string {
  let out = '';
  let i = 0;
  const len = source.length;
  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      out += ch;
      i += 1;
      while (i < len) {
        const c = source[i];
        out += c;
        if (c === '\\' && i + 1 < len) {
          out += source[i + 1];
          i += 2;
          continue;
        }
        i += 1;
        if (c === quote) break;
      }
      continue;
    }
    if (ch === '/' && next === '/') {
      out += '  ';
      i += 2;
      while (i < len && source[i] !== '\n') {
        out += ' ';
        i += 1;
      }
      continue;
    }
    if (ch === '/' && next === '*') {
      out += '  ';
      i += 2;
      while (i < len) {
        if (source[i] === '*' && source[i + 1] === '/') {
          out += '  ';
          i += 2;
          break;
        }
        out += source[i] === '\n' ? '\n' : ' ';
        i += 1;
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * Mask quoted string/template contents and track top-level brace depth per character index.
 * Preserves whitespace and punctuation so top-level declarations can be scanned without false
 * matches inside nested functions or string literals.
 */
function buildDepthFilteredJs(cleanJs: string): { masked: string; depths: Int32Array } {
  const len = cleanJs.length;
  const depths = new Int32Array(len);
  const chars = new Array<string>(len);
  let depth = 0;
  let i = 0;
  while (i < len) {
    const ch = cleanJs[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      depths[i] = depth;
      chars[i] = quote;
      i += 1;
      while (i < len) {
        const c = cleanJs[i];
        depths[i] = depth;
        if (c === '\\' && i + 1 < len) {
          chars[i] = ' ';
          depths[i + 1] = depth;
          chars[i + 1] = ' ';
          i += 2;
          continue;
        }
        if (c === quote) {
          chars[i] = quote;
          i += 1;
          break;
        }
        chars[i] = c === '\n' ? '\n' : ' ';
        i += 1;
      }
      continue;
    }
    if (ch === '{') {
      depths[i] = depth;
      chars[i] = ch;
      depth += 1;
      i += 1;
      continue;
    }
    if (ch === '}') {
      depth = Math.max(0, depth - 1);
      depths[i] = depth;
      chars[i] = ch;
      i += 1;
      continue;
    }
    depths[i] = depth;
    chars[i] = ch;
    i += 1;
  }
  return { masked: chars.join(''), depths };
}

function startsWithTopLevelIife(maskedJs: string): boolean {
  const trimmed = maskedJs.replace(/^\s*(?:['"]\s*['"]\s*;?\s*)*/, '').trimStart();
  return /^(?:[!+~;-]\s*)?\(\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*=>)/.test(trimmed);
}

function extractObjectLiteralKeys(cleanJs: string, openBraceIndex: number): string[] {
  const keys: string[] = [];
  let depth = 0;
  let i = openBraceIndex;
  const len = cleanJs.length;
  let bodyStart = -1;
  let bodyEnd = -1;

  while (i < len) {
    const ch = cleanJs[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      i += 1;
      while (i < len) {
        if (cleanJs[i] === '\\') {
          i += 2;
          continue;
        }
        if (cleanJs[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === '{') {
      if (depth === 0) bodyStart = i + 1;
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        bodyEnd = i;
        break;
      }
    }
    i += 1;
  }
  if (bodyStart < 0 || bodyEnd < bodyStart) return keys;

  // Walk direct top-level entries inside `{ ... }`
  const slice = cleanJs.slice(bodyStart, bodyEnd);
  let nested = 0;
  let paren = 0;
  let bracket = 0;
  let segmentStart = 0;
  const segments: string[] = [];

  for (let j = 0; j < slice.length; j += 1) {
    const ch = slice[j];
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      j += 1;
      while (j < slice.length) {
        if (slice[j] === '\\') {
          j += 2;
          continue;
        }
        if (slice[j] === quote) break;
        j += 1;
      }
      continue;
    }
    if (ch === '{') nested += 1;
    else if (ch === '}') nested = Math.max(0, nested - 1);
    else if (ch === '(') paren += 1;
    else if (ch === ')') paren = Math.max(0, paren - 1);
    else if (ch === '[') bracket += 1;
    else if (ch === ']') bracket = Math.max(0, bracket - 1);
    else if (ch === ',' && nested === 0 && paren === 0 && bracket === 0) {
      segments.push(slice.slice(segmentStart, j));
      segmentStart = j + 1;
    }
  }
  segments.push(slice.slice(segmentStart));

  for (const rawSeg of segments) {
    const seg = rawSeg.trim();
    if (!seg || seg.startsWith('...')) continue;
    const methodOrProp =
      /^(?:async\s+|get\s+|set\s+)?(?:['"]([A-Za-z_$][\w$]*)['"]|([A-Za-z_$][\w$]*))\s*(?::|\(|$)/.exec(seg);
    const key = methodOrProp?.[1] ?? methodOrProp?.[2];
    if (key) keys.push(key);
  }
  return keys;
}

function extractJsAnchors(source: string, jsFunctions: Set<string>, gameHooks: Set<string>): void {
  if (!source.trim()) return;
  const clean = stripJsComments(source);
  const { masked, depths } = buildDepthFilteredJs(clean);
  const maxTopDepth = startsWithTopLevelIife(masked) ? 1 : 0;

  // 1. Named / exported function declarations
  const fnDeclRe = /(?:^|[;\n}{])\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s*\*?\s+([A-Za-z_$][\w$]*)\s*\(/gm;
  for (const match of masked.matchAll(fnDeclRe)) {
    const idx = (match.index ?? 0) + match[0].indexOf('function');
    if (depths[idx] <= maxTopDepth && match[1]) {
      jsFunctions.add(match[1]);
    }
  }

  // 2. Top-level / exported function expressions & arrow functions (`const foo = (...) =>`, `export const foo = function`)
  const varFnRe =
    /(?:^|[;\n}{])\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(?:function\b|\([^;\n]{0,200}\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/gm;
  for (const match of masked.matchAll(varFnRe)) {
    const nameOffset = match[0].indexOf(match[1]);
    const idx = (match.index ?? 0) + Math.max(0, nameOffset);
    if (depths[idx] <= maxTopDepth && match[1]) {
      jsFunctions.add(match[1]);
    }
  }

  // 3. Top-level / exported class declarations
  const classRe = /(?:^|[;\n}{])\s*(?:export\s+(?:default\s+)?)?class\s+([A-Za-z_$][\w$]*)\b/gm;
  for (const match of masked.matchAll(classRe)) {
    const idx = (match.index ?? 0) + match[0].indexOf('class');
    if (depths[idx] <= maxTopDepth && match[1]) {
      jsFunctions.add(match[1]);
    }
  }

  // 4. window.__omGame hooks (object literal assignment, Object.assign, property assignment, defineProperty)
  const assignObjRe = /(?:window|globalThis|self)\.__omGame\s*=\s*\{/g;
  for (const match of clean.matchAll(assignObjRe)) {
    gameHooks.add('__omGame');
    const braceIndex = (match.index ?? 0) + match[0].length - 1;
    for (const key of extractObjectLiteralKeys(clean, braceIndex)) {
      gameHooks.add(`__omGame.${key}`);
    }
  }

  const objectAssignRe = /Object\.assign\s*\(\s*(?:window|globalThis|self)\.__omGame\s*,\s*\{/g;
  for (const match of clean.matchAll(objectAssignRe)) {
    gameHooks.add('__omGame');
    const braceIndex = (match.index ?? 0) + match[0].length - 1;
    for (const key of extractObjectLiteralKeys(clean, braceIndex)) {
      gameHooks.add(`__omGame.${key}`);
    }
  }

  const directAssignRe = /(?:window|globalThis|self)\.__omGame\s*=(?!=)/g;
  if (directAssignRe.test(clean)) {
    gameHooks.add('__omGame');
  }

  const definePropRe = /Object\.defineProperty\s*\(\s*(?:window|globalThis|self)\s*,\s*['"]__omGame['"]/g;
  if (definePropRe.test(clean)) {
    gameHooks.add('__omGame');
  }

  const propAssignRe =
    /(?:window|globalThis|self)\.__omGame(?:\.([A-Za-z_$][\w$]*)|\[['"]([A-Za-z_$][\w$]*)['"]\])\s*=(?!=)/g;
  for (const match of clean.matchAll(propAssignRe)) {
    gameHooks.add('__omGame');
    const key = match[1] ?? match[2];
    if (key) gameHooks.add(`__omGame.${key}`);
  }
}

function extractCssCustomProperties(css: string, target: Set<string>): void {
  if (!css.trim()) return;
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, ' ');
  for (const match of clean.matchAll(/(?:^|[;{\s])(--[A-Za-z0-9_-]+)\s*:/gm)) {
    if (match[1]) target.add(match[1]);
  }
}

function readHtmlAttr(attrs: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const match = re.exec(attrs);
  return match ? (match[1] ?? match[2] ?? match[3] ?? '') : null;
}

function extractHtmlAnchors(
  html: string,
  landmarks: HtmlLandmarkCounts,
  htmlIds: Set<string>,
  jsFunctions: Set<string>,
  gameHooks: Set<string>,
  cssCustomProperties: Set<string>,
): number {
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, '');

  // Extract inline <style> CSS custom properties
  for (const match of withoutComments.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    if (match[1]) extractCssCustomProperties(match[1], cssCustomProperties);
  }

  // Extract inline <script> JS functions and window.__omGame hooks
  for (const match of withoutComments.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const attrs = match[1] ?? '';
    const body = match[2] ?? '';
    if (!body.trim()) continue;
    const type = (readHtmlAttr(attrs, 'type') ?? '').trim().toLowerCase();
    if (type && NON_JS_SCRIPT_TYPES.has(type)) continue;
    extractJsAnchors(body, jsFunctions, gameHooks);
  }

  // Strip script and style bodies before scanning HTML markup
  const markup = withoutComments
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, '');

  let slideCount = 0;

  for (const tagMatch of markup.matchAll(/<([a-z][a-z0-9-]*)\b([^>]*)>/gi)) {
    const tag = tagMatch[1].toLowerCase();
    const attrs = tagMatch[2] ?? '';

    if (tag === 'section') landmarks.section += 1;
    else if (tag === 'main') landmarks.main += 1;
    else if (tag === 'header') landmarks.header += 1;
    else if (tag === 'footer') landmarks.footer += 1;

    const idAttr = readHtmlAttr(attrs, 'id')?.trim();
    if (idAttr) htmlIds.add(idAttr);

    const classAttr = readHtmlAttr(attrs, 'class') ?? '';
    const hasSlideClass = /(?:^|\s)(?:slide|deck-slide|ppt-slide|slide-frame)(?:\s|$)/i.test(classAttr);
    const hasSlideDataAttr = /\b(?:data-screen-label|data-slide)\s*=/i.test(attrs);
    if (hasSlideClass || hasSlideDataAttr) {
      slideCount += 1;
    }
  }

  return slideCount;
}

/** Extract aggregated project-wide semantic anchors across all HTML, CSS, and JS files. */
export function extractProjectSemanticAnchors(
  files: ReadonlyArray<PreservationFileSnapshot>,
): ProjectSemanticAnchors {
  const landmarks: HtmlLandmarkCounts = { section: 0, main: 0, header: 0, footer: 0 };
  let slideCount = 0;
  const htmlIds = new Set<string>();
  const jsFunctions = new Set<string>();
  const gameHooks = new Set<string>();
  const cssCustomProperties = new Set<string>();

  for (const file of files) {
    const normalized = normalizePath(file.path);
    if (isHtmlPath(normalized)) {
      slideCount += extractHtmlAnchors(
        file.content,
        landmarks,
        htmlIds,
        jsFunctions,
        gameHooks,
        cssCustomProperties,
      );
    } else if (isCssPath(normalized)) {
      extractCssCustomProperties(file.content, cssCustomProperties);
    } else if (isJsPath(normalized)) {
      extractJsAnchors(file.content, jsFunctions, gameHooks);
    }
  }

  return {
    landmarks,
    slideCount,
    htmlIds,
    jsFunctions,
    gameHooks,
    cssCustomProperties,
  };
}

function landmarkTotal(counts: HtmlLandmarkCounts): number {
  return counts.section + counts.main + counts.header + counts.footer;
}

function summarizeLandmarkDrops(before: HtmlLandmarkCounts, after: HtmlLandmarkCounts): string[] {
  const drops: string[] = [];
  for (const tag of ['section', 'main', 'header', 'footer'] as const) {
    if (before[tag] > after[tag]) {
      drops.push(`<${tag}>: ${before[tag]} -> ${after[tag]}`);
    }
  }
  return drops;
}

/**
 * Measure project-wide net loss of semantic anchors between `beforeFiles` and `afterFiles`.
 * Never blocks writes; returns structured non-blocking `warnings`.
 */
export function analyzeChangePreservation(input: PreservationCheckInput): PreservationAnalysisResult {
  const before = extractProjectSemanticAnchors(input.beforeFiles);
  const after = extractProjectSemanticAnchors(input.afterFiles);

  if (input.replaceAll === true || input.beforeFiles.length === 0) {
    return { warnings: [], skipped: true, before, after };
  }

  // Compute the baseline of files actually modified or deleted in this write so unchanged
  // auxiliary/boilerplate modules (e.g. starter kits/ or sibling HTML pages) cannot dilute
  // a real wipe, while the numerator remains strictly project-wide net loss (0 on refactors).
  const afterByPath = new Map<string, string>();
  for (const file of input.afterFiles) {
    afterByPath.set(normalizePath(file.path), file.content);
  }
  const touchedBeforeFiles = input.beforeFiles.filter(file => {
    const next = afterByPath.get(normalizePath(file.path));
    return next === undefined || next !== file.content;
  });
  if (touchedBeforeFiles.length === 0) {
    return { warnings: [], skipped: false, before, after };
  }
  const touchedBefore = extractProjectSemanticAnchors(touchedBeforeFiles);

  const effectiveBaseline = (projectBeforeCount: number, touchedBeforeCount: number, netDropped: number): number =>
    touchedBeforeCount > 0
      ? Math.min(projectBeforeCount, Math.max(touchedBeforeCount, netDropped))
      : projectBeforeCount;

  const isSignificantLoss = (projectBeforeCount: number, touchedBeforeCount: number, netDropped: number): boolean => {
    if (netDropped <= 0) return false;
    const baseline = effectiveBaseline(projectBeforeCount, touchedBeforeCount, netDropped);
    if (baseline >= 2 && netDropped >= baseline) return true;
    return baseline >= 3 && netDropped >= 2 && netDropped / baseline >= 0.4;
  };

  const warnings: PreservationWarning[] = [];

  // 1. HTML structural landmarks (<section>, <main>, <header>, <footer>)
  const beforeLandmarks = landmarkTotal(before.landmarks);
  const afterLandmarks = landmarkTotal(after.landmarks);
  const touchedLandmarks = landmarkTotal(touchedBefore.landmarks);
  const droppedLandmarks = Math.max(0, beforeLandmarks - afterLandmarks);
  const droppedSections = Math.max(0, before.landmarks.section - after.landmarks.section);
  const landmarksWiped =
    isSignificantLoss(beforeLandmarks, touchedLandmarks, droppedLandmarks)
    || isSignificantLoss(before.landmarks.section, touchedBefore.landmarks.section, droppedSections);
  if (landmarksWiped) {
    const details = summarizeLandmarkDrops(before.landmarks, after.landmarks);
    warnings.push({
      code: 'HTML_LANDMARKS_REDUCED',
      category: 'html',
      severity: 'warning',
      message: `Write reduced top-level HTML landmarks across the project from ${beforeLandmarks} to ${afterLandmarks} (${details.join(', ')}).`,
      beforeCount: beforeLandmarks,
      afterCount: afterLandmarks,
      droppedCount: droppedLandmarks,
      droppedAnchors: details,
      hint: 'Verify no existing page sections or layout landmarks were accidentally omitted; pass replaceAll=true if an intentional full rewrite was requested.',
    });
  }

  // 2. Deck slides
  const droppedSlides = Math.max(0, before.slideCount - after.slideCount);
  const slideBaseline = effectiveBaseline(before.slideCount, touchedBefore.slideCount, droppedSlides);
  const slidesReduced =
    slideBaseline >= 2
    && droppedSlides > 0
    && (droppedSlides >= slideBaseline || (droppedSlides >= 2 && droppedSlides / slideBaseline >= 0.34));
  if (slidesReduced) {
    warnings.push({
      code: 'HTML_SLIDES_REDUCED',
      category: 'html',
      severity: 'warning',
      message: `Write reduced project slide count from ${before.slideCount} to ${after.slideCount}.`,
      beforeCount: before.slideCount,
      afterCount: after.slideCount,
      droppedCount: droppedSlides,
      hint: 'Verify existing slides were not unintentionally truncated; pass replaceAll=true for an intentional full deck rewrite.',
    });
  }

  // 3. Unique HTML IDs
  const droppedIds = [...before.htmlIds].filter(id => !after.htmlIds.has(id)).sort();
  if (isSignificantLoss(before.htmlIds.size, touchedBefore.htmlIds.size, droppedIds.length)) {
    warnings.push({
      code: 'HTML_IDS_DROPPED',
      category: 'html',
      severity: 'warning',
      message: `Write dropped ${droppedIds.length} of ${before.htmlIds.size} unique HTML element ID(s) across the project.`,
      beforeCount: before.htmlIds.size,
      afterCount: after.htmlIds.size,
      droppedCount: droppedIds.length,
      droppedAnchors: droppedIds.slice(0, MAX_DROPPED_SAMPLE),
      hint: 'Verify DOM anchors referenced by scripts, HUD, or navigation were not accidentally removed.',
    });
  }

  // 4. Top-level / exported JS functions and classes
  const droppedFuncs = [...before.jsFunctions].filter(fn => !after.jsFunctions.has(fn)).sort();
  if (isSignificantLoss(before.jsFunctions.size, touchedBefore.jsFunctions.size, droppedFuncs.length)) {
    warnings.push({
      code: 'JS_FUNCTIONS_DROPPED',
      category: 'js',
      severity: 'warning',
      message: `Write dropped ${droppedFuncs.length} of ${before.jsFunctions.size} top-level JS function/class anchor(s) across the project.`,
      beforeCount: before.jsFunctions.size,
      afterCount: after.jsFunctions.size,
      droppedCount: droppedFuncs.length,
      droppedAnchors: droppedFuncs.slice(0, MAX_DROPPED_SAMPLE),
      hint: 'Verify existing gameplay/interaction logic was not truncated by a partial file rewrite; pass replaceAll=true for an intentional full rewrite.',
    });
  }

  // 5. Game Studio window.__omGame hooks
  const droppedHooks = [...before.gameHooks].filter(hook => !after.gameHooks.has(hook)).sort();
  if (before.gameHooks.size > 0 && droppedHooks.length > 0) {
    warnings.push({
      code: 'GAME_HOOKS_DROPPED',
      category: 'js',
      severity: 'warning',
      message: `Write removed ${droppedHooks.length} window.__omGame hook(s) across the project (${droppedHooks.slice(0, MAX_DROPPED_SAMPLE).join(', ')}).`,
      beforeCount: before.gameHooks.size,
      afterCount: after.gameHooks.size,
      droppedCount: droppedHooks.length,
      droppedAnchors: droppedHooks.slice(0, MAX_DROPPED_SAMPLE),
      hint: 'Preserve window.__omGame hooks (especially runSelfTests) so automated playtest verification remains intact.',
    });
  }

  // 6. CSS custom properties (--*)
  const droppedCss = [...before.cssCustomProperties].filter(key => !after.cssCustomProperties.has(key)).sort();
  if (isSignificantLoss(before.cssCustomProperties.size, touchedBefore.cssCustomProperties.size, droppedCss.length)) {
    warnings.push({
      code: 'CSS_TOKENS_DROPPED',
      category: 'css',
      severity: 'warning',
      message: `Write dropped ${droppedCss.length} of ${before.cssCustomProperties.size} CSS custom property token(s) across the project.`,
      beforeCount: before.cssCustomProperties.size,
      afterCount: after.cssCustomProperties.size,
      droppedCount: droppedCss.length,
      droppedAnchors: droppedCss.slice(0, MAX_DROPPED_SAMPLE),
      hint: 'Preserve existing CSS custom properties (--*) or migrate them cleanly across stylesheets so theme styling does not regress.',
    });
  }

  return { warnings, skipped: false, before, after };
}
