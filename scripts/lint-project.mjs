import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [runtimeRoot, directory] = process.argv.slice(2);
if (!runtimeRoot || !directory) throw new Error('Usage: node scripts/lint-project.mjs RUNTIME_ROOT PROJECT_DIRECTORY');
const coreRoot = path.resolve(runtimeRoot, 'node_modules/@hyperframes/core');
const core = JSON.parse(await readFile(path.join(coreRoot, 'package.json'), 'utf8'));
const { lintProject, lintHyperframeHtml, collectExternalStyles } = await import(pathToFileURL(path.join(coreRoot, core.exports['./lint'].import)).href);
const checked = await lintProject(path.resolve(directory), undefined, { host: 'studio' });
await addShorthandFontFindings();
const result = { ok: checked.totalErrors === 0, errorCount: checked.totalErrors, warningCount: checked.totalWarnings,
  infoCount: checked.totalInfos, findings: checked.results.flatMap(entry => entry.result.findings), filesScanned: checked.results.length };
process.stdout.write(JSON.stringify(result) + '\n');
process.exitCode = result.ok ? 0 : 1;

async function addShorthandFontFindings() {
  if (!checked.results.length) return;
  const { iterateFontFamilyDeclarations, parseFontFamilyValue } = await import(pathToFileURL(path.join(coreRoot, core.exports['./fonts/embed'].import)).href);
  const { parseHTMLContent } = await import(pathToFileURL(path.join(coreRoot, core.exports['./compiler'].import)).href);
  const sources = await Promise.all(checked.results.map(async entry => {
    const html = await readFile(path.resolve(directory, entry.file), 'utf8');
    return { entry, html, externalStyles: collectExternalStyles(directory, html, entry.file) };
  }));
  const projectFontFamilies = new Set();
  function collectDeclaredFamilies(rules) {
    for (const rule of rules) {
      if (rule.type === 5) {
        for (const family of parseFontFamilyValue(rule.style.getPropertyValue('font-family'))) {
          projectFontFamilies.add(family.toLowerCase());
        }
      }
      if (rule.type === 3) collectGoogleFamilies(rule.href);
      if (rule.cssRules) collectDeclaredFamilies(rule.cssRules);
    }
  }
  function collectGoogleFamilies(href) {
    try {
      const url = new URL(href);
      if (url.hostname !== 'fonts.googleapis.com') return;
      for (const group of url.searchParams.getAll('family')) {
        for (const family of group.split('|')) projectFontFamilies.add(family.split(':')[0].trim().toLowerCase());
      }
    } catch { /* Relative links cannot declare Google Fonts. */ }
  }
  for (const { html, externalStyles } of sources) {
    const document = parseHTMLContent(html);
    for (const link of document.querySelectorAll('link[href]')) collectGoogleFamilies(link.getAttribute('href'));
    for (const stylesheet of externalStyles) {
      const style = document.createElement('style');
      style.textContent = stylesheet.content;
      document.head.appendChild(style);
    }
    for (const style of document.querySelectorAll('style')) {
      try { collectDeclaredFamilies(style.sheet?.cssRules ?? []); }
      catch { /* Keep the native linter's malformed-CSS findings. */ }
    }
  }
  // The pinned linter only inspects longhand font-family. Pass shorthand families
  // through the renderer's parser and the same missing-face rule, entirely in memory.
  for (const { entry, html, externalStyles } of sources) {
    const styles = externalStyles.map(style => `<style>${style.content.replace(/</g, '\\3c ')}</style>`).join('');
    const families = new Set();
    for (const declaration of iterateFontFamilyDeclarations(html + styles)) {
      if (declaration.surface !== 'font') continue;
      for (const family of declaration.families) {
        // Variables and escapes need CSS cascade resolution before they can be repaired.
        if (/^[\p{L}_-][\p{L}\p{N} _-]{0,99}$/u.test(family)) families.add(family);
      }
    }
    if (!families.size) continue;
    const document = parseHTMLContent(html);
    const probe = document.createElement('style');
    probe.textContent = [...families].map(family => `.__export_font_probe{font-family:"${family}"}`).join('');
    document.head.appendChild(probe);
    const projected = await lintHyperframeHtml(document.toString(), { host: 'studio', filePath: path.resolve(directory, entry.file), externalStyles, projectFontFamilies: [...projectFontFamilies] });
    const missing = projected.findings.find(finding => finding.code === 'font_family_without_font_face');
    if (!missing) continue;
    if (entry.result.findings.some(finding => finding.code === missing.code && finding.message === missing.message)) continue;
    entry.result.findings.push({ code: missing.code, severity: missing.severity, message: missing.message, fixHint: missing.fixHint, file: entry.file });
    entry.result.errorCount++;
    entry.result.ok = false;
    checked.totalErrors++;
  }
}
