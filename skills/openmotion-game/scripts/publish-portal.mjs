#!/usr/bin/env node
/**
 * Visible persistent-browser automation helper for OpenGame publishing portals
 * that do not offer an official upload CLI (Xiaohongshu Builder Hub, CrazyGames,
 * GameDistribution, Playable Ad consoles, itch.io first-time page setup).
 *
 * Security & compliance invariants:
 * - Launches Chrome/Chromium visibly (`headless: false`) with a dedicated per-platform
 *   profile under `~/.openmotion/publish-profiles/<platform>` so the user logs in once
 *   directly in the browser window (never asks for passwords, SMS codes, or cookies in chat).
 * - Blocks `fill` on password fields (`type="password"`).
 * - Detects login screens and CAPTCHA/anti-bot gates and stops so the user completes them.
 * - Blocks `click` on final review submission, publishing, agreement acceptance, payment,
 *   or deletion buttons so the user always reviews and clicks final Submit themselves.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '../../..');
const requireFromRepo = createRequire(path.join(REPO_ROOT, 'package.json'));

export const PORTAL_URLS = Object.freeze({
  xiaohongshu: 'https://creator.xiaohongshu.com/new/red-app',
  crazygames: 'https://developer.crazygames.com/',
  'crazygames-qa': 'https://www.crazygames.com/preview',
  gamedistribution: 'https://developer.gamedistribution.com/',
  itch: 'https://itch.io/game/new',
  applovin: 'https://dash.applovin.com/',
  'google-ads': 'https://ads.google.com/',
  meta: 'https://adsmanager.facebook.com/',
  unity: 'https://cloud.unity.com/',
  tiktok: 'https://ads.tiktok.com/',
  mintegral: 'https://adv.mintegral.com/',
  moloco: 'https://cloud.moloco.com/',
  liftoff: 'https://accelerate.liftoff.io/',
});

/** Final irreversible or legal/payment actions that the human user must click personally. */
const BLOCKED_ACTION_RE = /(?:提交审核|提交评审|确认发布|立即发布|正式发布|确认提审|同意协议|同意并继续|支付|付款|删除游戏|删除应用|永久删除|\bsubmit\s+for\s+review\b|\brequest\s+activation\b|\bpublish\s+(?:game|now|live)\b|\bconfirm\s+payment\b|\bpay\s+now\b|\bdelete\s+(?:game|project|app)\b)/i;

const CAPTCHA_RE = /(?:recaptcha|hcaptcha|turnstile|geetest|captcha|verify\s+you\s+are\s+human|i\s+am\s+not\s+a\s+robot|滑块验证|人机验证|安全验证|拖动滑块|图形验证码|点选验证码)/i;
const LOGIN_URL_RE = /(?:\/login|\/signin|\/sign-in|\/auth|\/oauth|passport\.|accounts\.)/i;
const LOGIN_TEXT_RE = /(?:扫码登录|手机号登录|验证码登录|微信登录|请登录|账号登录|\bsign\s+in\b|\blog\s+in\b|\bcreate\s+account\b)/i;

function sanitizePlatform(raw) {
  const clean = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (!clean) throw new Error('Platform name is required (e.g. xiaohongshu, crazygames, gamedistribution).');
  return clean;
}

function profileRoot(platform) {
  const base = process.env.OPENMOTION_PUBLISH_PROFILES_DIR
    || path.join(os.homedir(), '.openmotion', 'publish-profiles');
  return path.join(base, sanitizePlatform(platform));
}

function sessionFile(platform) {
  return path.join(profileRoot(platform), 'session.json');
}

function browserCandidates() {
  if (process.env.CHROME_PATH) return [process.env.CHROME_PATH];
  if (process.platform === 'darwin') {
    return [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    ];
  }
  if (process.platform === 'win32') {
    const roots = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
    return roots.flatMap(root => [
      path.join(root, 'Google/Chrome/Application/chrome.exe'),
      path.join(root, 'Microsoft/Edge/Application/msedge.exe'),
      path.join(root, 'BraveSoftware/Brave-Browser/Application/brave.exe'),
    ]);
  }
  return [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
  ];
}

function findBrowserExecutable() {
  for (const candidate of browserCandidates()) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  throw new Error('Could not find Chrome, Chromium, Edge, or Brave on this machine. Set CHROME_PATH if installed elsewhere.');
}

async function allocateFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const address = srv.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function isCdpAlive(port) {
  if (!port) return false;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1200) });
    return res.ok;
  } catch {
    return false;
  }
}

async function readSession(platform) {
  try {
    const raw = await fs.readFile(sessionFile(platform), 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function writeSession(platform, info) {
  await fs.mkdir(profileRoot(platform), { recursive: true });
  await fs.writeFile(sessionFile(platform), JSON.stringify(info, null, 2) + '\n', 'utf8');
}

async function ensureBrowserPort(platform, { headless = false } = {}) {
  const existing = await readSession(platform);
  if (existing?.port && await isCdpAlive(existing.port)) {
    return { port: existing.port, reused: true };
  }

  const exe = findBrowserExecutable();
  const port = await allocateFreePort();
  const userDataDir = path.join(profileRoot(platform), 'chrome-profile');
  await fs.mkdir(userDataDir, { recursive: true });

  const args = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=1360,900',
    ...(headless ? ['--headless=new'] : []),
    'about:blank',
  ];

  const child = spawn(exe, args, {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();

  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (await isCdpAlive(port)) {
      await writeSession(platform, {
        platform,
        port,
        pid: child.pid,
        userDataDir,
        headless,
        startedAt: new Date().toISOString(),
      });
      return { port, reused: false };
    }
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for Chrome remote debugging on port ${port}`);
}

async function connectActivePage(platform, { launchIfMissing = false, headless = false } = {}) {
  const puppeteer = requireFromRepo('puppeteer-core');
  let port;
  let reused = true;
  if (launchIfMissing) {
    const ensured = await ensureBrowserPort(platform, { headless });
    port = ensured.port;
    reused = ensured.reused;
  } else {
    const existing = await readSession(platform);
    if (!existing?.port || !(await isCdpAlive(existing.port))) {
      throw new Error(`No open portal browser for "${platform}". Run: open ${platform} first.`);
    }
    port = existing.port;
  }

  const browser = await puppeteer.connect({
    browserURL: `http://127.0.0.1:${port}`,
    defaultViewport: null,
  });
  const pages = await browser.pages();
  let page = pages.find(p => {
    const u = p.url();
    return u && !u.startsWith('devtools://') && !u.startsWith('chrome-extension://');
  }) || pages[0];
  if (!page) page = await browser.newPage();
  return { browser, page, port, reused };
}

async function inspectPageState(page, platform, screenshotOverride) {
  const snapshot = await page.evaluate(() => {
    const isVisible = el => {
      const style = window.getComputedStyle(el);
      if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 1 && rect.height > 1;
    };
    const textOf = el => (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
    const labelFor = el => {
      const aria = el.getAttribute('aria-label') || '';
      if (aria.trim()) return aria.trim();
      const id = el.getAttribute('id');
      if (id) {
        const lbl = document.querySelector(`label[for="${CSS.escape(id)}"]`);
        if (lbl) return textOf(lbl);
      }
      const parentLabel = el.closest('label');
      if (parentLabel) return textOf(parentLabel);
      const prev = el.previousElementSibling;
      if (prev && textOf(prev).length > 0 && textOf(prev).length < 60) return textOf(prev);
      return '';
    };

    const selector = 'a[href], button, [role="button"], [role="tab"], input, textarea, select, [contenteditable="true"]';
    const rawEls = Array.from(document.querySelectorAll(selector));
    const elements = [];
    const fileInputs = [];
    let ref = 0;

    for (const el of rawEls) {
      const tag = el.tagName.toLowerCase();
      const type = (el.getAttribute('type') || '').toLowerCase();
      const isFile = tag === 'input' && type === 'file';
      if (!isFile && !isVisible(el)) continue;

      el.setAttribute('data-om-portal-ref', String(ref));
      const item = {
        ref,
        tag,
        type: type || undefined,
        role: el.getAttribute('role') || undefined,
        text: textOf(el).slice(0, 120) || undefined,
        label: labelFor(el).slice(0, 120) || undefined,
        placeholder: el.getAttribute('placeholder') || undefined,
        name: el.getAttribute('name') || undefined,
        accept: el.getAttribute('accept') || undefined,
        value: (tag === 'input' || tag === 'textarea' || tag === 'select') && type !== 'password'
          ? String(el.value || '').slice(0, 120)
          : undefined,
        disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true'),
      };
      if (isFile) {
        fileInputs.push(item);
      }
      if (elements.length < 120 || isFile) {
        elements.push(item);
      }
      ref += 1;
    }

    const bodyText = (document.body?.innerText || '').replace(/\s+/g, ' ').trim();
    const hasPasswordInput = Boolean(document.querySelector('input[type="password"]'));
    const hasCaptchaIframe = Array.from(document.querySelectorAll('iframe')).some(f =>
      /recaptcha|hcaptcha|turnstile|captcha|geetest/i.test((f.src || '') + ' ' + (f.title || '')),
    );
    return {
      url: location.href,
      title: document.title,
      bodyText: bodyText.slice(0, 2000),
      hasPasswordInput,
      hasCaptchaIframe,
      elements,
      fileInputs,
    };
  });

  const needsLogin = snapshot.hasPasswordInput
    || LOGIN_URL_RE.test(snapshot.url)
    || (LOGIN_TEXT_RE.test(snapshot.bodyText.slice(0, 600)) && snapshot.elements.length < 40);
  const hasCaptcha = snapshot.hasCaptchaIframe || CAPTCHA_RE.test(snapshot.bodyText.slice(0, 1200));

  const shotPath = screenshotOverride
    ? path.resolve(screenshotOverride)
    : path.join(profileRoot(platform), 'latest.png');
  await fs.mkdir(path.dirname(shotPath), { recursive: true });
  await page.screenshot({ path: shotPath, fullPage: false }).catch(() => {});

  return {
    ok: true,
    platform,
    url: snapshot.url,
    title: snapshot.title,
    needsLogin,
    hasCaptcha,
    screenshotPath: shotPath,
    fileInputs: snapshot.fileInputs,
    elements: snapshot.elements,
    textSummary: snapshot.bodyText.slice(0, 900),
  };
}

function parseFlags(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > 0) {
        const key = arg.slice(2, eq);
        const val = arg.slice(eq + 1);
        flags[key] = flags[key] === undefined ? val : [].concat(flags[key], val);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--')) {
          flags[key] = flags[key] === undefined ? next : [].concat(flags[key], next);
          i += 1;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

function firstFlag(flags, key) {
  const val = flags[key];
  return Array.isArray(val) ? val[0] : val;
}

function arrayFlag(flags, key) {
  const val = flags[key];
  if (val === undefined || val === true) return [];
  return Array.isArray(val) ? val : [val];
}

async function resolveElementSelector(page, flags) {
  const ref = firstFlag(flags, 'ref');
  if (ref !== undefined) return `[data-om-portal-ref="${String(ref).replace(/"/g, '')}"]`;
  const selector = firstFlag(flags, 'selector');
  if (selector) return String(selector);
  const text = firstFlag(flags, 'text') || firstFlag(flags, 'click-text');
  if (text) {
    const matchedRef = await page.evaluate(needle => {
      const lower = needle.toLowerCase();
      const candidates = Array.from(document.querySelectorAll('a[href], button, [role="button"], [role="tab"], label, [data-om-portal-ref]'));
      for (const el of candidates) {
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 1 || rect.height <= 1) continue;
        const t = ((el.innerText || el.textContent || '') + ' ' + (el.getAttribute('aria-label') || '')).replace(/\s+/g, ' ').trim();
        if (t.toLowerCase().includes(lower)) {
          const tag = `match-${Math.random().toString(36).slice(2, 8)}`;
          el.setAttribute('data-om-portal-match', tag);
          return `[data-om-portal-match="${tag}"]`;
        }
      }
      return null;
    }, String(text));
    if (matchedRef) return matchedRef;
    throw new Error(`No visible element matching text "${text}"`);
  }
  const label = firstFlag(flags, 'label');
  if (label) {
    const matchedRef = await page.evaluate(needle => {
      const lower = needle.toLowerCase();
      const inputs = Array.from(document.querySelectorAll('input, textarea, select, [contenteditable="true"]'));
      for (const el of inputs) {
        const parts = [
          el.getAttribute('aria-label') || '',
          el.getAttribute('placeholder') || '',
          el.getAttribute('name') || '',
        ];
        const id = el.getAttribute('id');
        if (id) {
          const lbl = document.querySelector(`label[for="${CSS.escape(id)}"]`);
          if (lbl) parts.push(lbl.textContent || '');
        }
        const parentLabel = el.closest('label');
        if (parentLabel) parts.push(parentLabel.textContent || '');
        if (parts.join(' ').toLowerCase().includes(lower)) {
          const tag = `match-${Math.random().toString(36).slice(2, 8)}`;
          el.setAttribute('data-om-portal-match', tag);
          return `[data-om-portal-match="${tag}"]`;
        }
      }
      return null;
    }, String(label));
    if (matchedRef) return matchedRef;
    throw new Error(`No form field matching label "${label}"`);
  }
  throw new Error('Specify --ref <n>, --selector "<css>", --text "<label>", or --label "<field>".');
}

async function runCli(argv) {
  const { positional, flags } = parseFlags(argv);
  const cmd = positional[0];
  if (!cmd || cmd === '--help' || cmd === 'help') {
    console.log(JSON.stringify({
      ok: true,
      usage: [
        'open <platform> [url] [--headless]',
        'inspect <platform> [--screenshot <path>]',
        'click <platform> (--ref <n> | --text "<text>" | --selector "<css>")',
        'fill <platform> (--ref <n> | --label "<label>" | --selector "<css>") --value "<text>"',
        'upload <platform> --file "<path>" [--file "<path2>"] (--ref <n> | --selector "<css>" | --click-text "<text>")',
        'wait-login <platform> [--timeout <sec>]',
        'status <platform>',
        'close <platform>',
      ],
      portals: PORTAL_URLS,
    }, null, 2));
    return;
  }

  const platform = sanitizePlatform(positional[1]);
  const headless = Boolean(flags.headless || process.env.OPENMOTION_PUBLISH_PORTAL_HEADLESS === '1');

  if (cmd === 'status') {
    const session = await readSession(platform);
    const alive = session?.port ? await isCdpAlive(session.port) : false;
    console.log(JSON.stringify({ ok: true, platform, running: alive, session: alive ? session : null }, null, 2));
    return;
  }

  if (cmd === 'close') {
    const existing = await readSession(platform);
    if (existing?.port && await isCdpAlive(existing.port)) {
      const puppeteer = requireFromRepo('puppeteer-core');
      const browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${existing.port}`, defaultViewport: null });
      await browser.close().catch(() => {});
    }
    await fs.rm(sessionFile(platform), { force: true });
    console.log(JSON.stringify({ ok: true, platform, closed: true }, null, 2));
    return;
  }

  if (cmd === 'open') {
    const targetUrl = positional[2] || firstFlag(flags, 'url') || PORTAL_URLS[platform];
    if (!targetUrl) {
      throw new Error(`No default URL for "${platform}". Pass an explicit URL: open ${platform} https://...`);
    }
    const { browser, page, port, reused } = await connectActivePage(platform, { launchIfMissing: true, headless });
    try {
      await page.bringToFront().catch(() => {});
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
      await new Promise(r => setTimeout(r, 1200));
      const state = await inspectPageState(page, platform, firstFlag(flags, 'screenshot'));
      console.log(JSON.stringify({ ...state, port, reused }, null, 2));
    } finally {
      await browser.disconnect();
    }
    return;
  }

  const { browser, page } = await connectActivePage(platform, { launchIfMissing: false, headless });
  try {
    if (cmd === 'inspect') {
      await page.bringToFront().catch(() => {});
      const state = await inspectPageState(page, platform, firstFlag(flags, 'screenshot'));
      console.log(JSON.stringify(state, null, 2));
      return;
    }

    if (cmd === 'wait-login') {
      const timeoutSec = Math.max(5, Number(firstFlag(flags, 'timeout') || 180));
      const deadline = Date.now() + timeoutSec * 1000;
      let latest = await inspectPageState(page, platform);
      while ((latest.needsLogin || latest.hasCaptcha) && Date.now() < deadline) {
        await new Promise(r => setTimeout(r, 2000));
        latest = await inspectPageState(page, platform);
      }
      console.log(JSON.stringify({
        ...latest,
        loggedIn: !latest.needsLogin && !latest.hasCaptcha,
        timedOut: (latest.needsLogin || latest.hasCaptcha) && Date.now() >= deadline,
      }, null, 2));
      return;
    }

    if (cmd === 'click') {
      await page.bringToFront().catch(() => {});
      const selector = await resolveElementSelector(page, flags);
      const targetInfo = await page.$eval(selector, el => ({
        tag: el.tagName.toLowerCase(),
        text: (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim(),
        ariaLabel: el.getAttribute('aria-label') || '',
        disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true'),
      }));
      const combinedLabel = `${targetInfo.text} ${targetInfo.ariaLabel}`.trim();
      if (BLOCKED_ACTION_RE.test(combinedLabel)) {
        console.log(JSON.stringify({
          ok: false,
          code: 'SAFETY_STOP_FINAL_SUBMIT',
          message: `Refused to click final/irreversible button "${combinedLabel}". Pause here and ask the user to verify the filled portal page and click it themselves.`,
          target: targetInfo,
        }, null, 2));
        process.exitCode = 2;
        return;
      }
      if (targetInfo.disabled) {
        throw new Error(`Target element "${combinedLabel || selector}" is disabled.`);
      }
      await page.click(selector);
      await new Promise(r => setTimeout(r, 1000));
      const state = await inspectPageState(page, platform, firstFlag(flags, 'screenshot'));
      console.log(JSON.stringify({ ...state, clicked: combinedLabel || selector }, null, 2));
      return;
    }

    if (cmd === 'fill') {
      await page.bringToFront().catch(() => {});
      const value = firstFlag(flags, 'value');
      if (value === undefined || value === true) throw new Error('Missing --value "<text>"');
      const selector = await resolveElementSelector(page, flags);
      const meta = await page.$eval(selector, el => ({
        tag: el.tagName.toLowerCase(),
        type: (el.getAttribute('type') || '').toLowerCase(),
        isContentEditable: Boolean(el.isContentEditable),
      }));
      if (meta.type === 'password') {
        console.log(JSON.stringify({
          ok: false,
          code: 'SAFETY_STOP_PASSWORD',
          message: 'Refused to fill a password field. Ask the user to sign in directly in the visible Chrome window.',
        }, null, 2));
        process.exitCode = 2;
        return;
      }
      await page.$eval(selector, (el, val) => {
        el.focus();
        if (el.isContentEditable) {
          el.textContent = val;
          el.dispatchEvent(new InputEvent('input', { bubbles: true, data: val }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return;
        }
        const proto = el.tagName.toLowerCase() === 'textarea'
          ? window.HTMLTextAreaElement.prototype
          : el.tagName.toLowerCase() === 'select'
            ? window.HTMLSelectElement.prototype
            : window.HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(el, val);
        else el.value = val;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }, String(value));
      await new Promise(r => setTimeout(r, 300));
      const state = await inspectPageState(page, platform, firstFlag(flags, 'screenshot'));
      console.log(JSON.stringify({ ...state, filled: selector, valueLength: String(value).length }, null, 2));
      return;
    }

    if (cmd === 'upload') {
      await page.bringToFront().catch(() => {});
      const files = arrayFlag(flags, 'file').map(f => path.resolve(String(f)));
      if (!files.length) throw new Error('Missing --file "<localPath>"');
      for (const file of files) {
        if (!existsSync(file)) throw new Error(`File does not exist: ${file}`);
      }
      const clickText = firstFlag(flags, 'click-text');
      if (clickText) {
        const triggerSelector = await resolveElementSelector(page, { text: clickText });
        const [chooser] = await Promise.all([
          page.waitForFileChooser({ timeout: 10000 }),
          page.click(triggerSelector),
        ]);
        await chooser.accept(files);
      } else {
        const selector = (firstFlag(flags, 'ref') !== undefined || firstFlag(flags, 'selector'))
          ? await resolveElementSelector(page, flags)
          : 'input[type="file"]';
        const inputEl = await page.$(selector);
        if (!inputEl) throw new Error(`No file input found for selector "${selector}". Try --click-text "<upload button label>".`);
        await inputEl.uploadFile(...files);
        await page.$eval(selector, el => {
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        }).catch(() => {});
      }
      await new Promise(r => setTimeout(r, 1200));
      const state = await inspectPageState(page, platform, firstFlag(flags, 'screenshot'));
      console.log(JSON.stringify({ ...state, uploadedFiles: files }, null, 2));
      return;
    }

    throw new Error(`Unknown command "${cmd}". Run with --help for usage.`);
  } finally {
    await browser.disconnect();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli(process.argv.slice(2)).catch(err => {
    console.error(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }, null, 2));
    process.exit(1);
  });
}
