import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const SCRIPT = path.resolve(process.cwd(), 'skills/openmotion-game/scripts/publish-portal.mjs');

async function runPortal(args: string[], env: NodeJS.ProcessEnv) {
  try {
    const { stdout } = await execFileAsync(process.execPath, [SCRIPT, ...args], { env, timeout: 30000 });
    return { code: 0, json: JSON.parse(stdout) };
  } catch (err: unknown) {
    const error = err as { code?: number; stdout?: string; stderr?: string };
    const text = (error.stdout || error.stderr || '').trim();
    return { code: error.code ?? 1, json: text ? JSON.parse(text) : { error: String(err) } };
  }
}

test('publish-portal.mjs drives a persistent browser across open, inspect, fill, upload, and blocks password/final submit', async () => {
  const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-publish-portal-test-'));
  const zipPath = path.join(tmpRoot, 'demo-game.zip');
  await writeFile(zipPath, Buffer.from('PK\x05\x06' + '\0'.repeat(18)));

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>Mock Developer Portal</title></head>
<body>
  <div id="app">
    <h1>Developer Portal</h1>
    <label for="game-title">游戏名称</label>
    <input id="game-title" name="title" placeholder="请输入游戏名称" />
    <label for="game-desc">游戏简介</label>
    <textarea id="game-desc" name="desc" placeholder="请输入简介"></textarea>
    <label for="secret-pwd">密码</label>
    <input id="secret-pwd" type="password" />
    <input id="zip-input" type="file" accept=".zip" />
    <button id="upload-trigger" type="button" onclick="document.getElementById('zip-input').click()">上传压缩包</button>
    <button id="save-draft" type="button" onclick="document.getElementById('status').textContent='saved:' + document.getElementById('game-title').value + '|' + (document.getElementById('zip-input').files[0]?.name || 'none')">保存草稿</button>
    <button id="final-submit" type="button" onclick="document.getElementById('status').textContent='SUBMITTED'">提交审核</button>
    <div id="status">idle</div>
  </div>
</body>
</html>`;

  const srv = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  await new Promise<void>(resolve => srv.listen(0, '127.0.0.1', resolve));
  const port = (srv.address() as { port: number }).port;
  const env = {
    ...process.env,
    OPENMOTION_PUBLISH_PROFILES_DIR: path.join(tmpRoot, 'profiles'),
    OPENMOTION_PUBLISH_PORTAL_HEADLESS: '1',
  };

  try {
    const opened = await runPortal(['open', 'mockportal', `http://127.0.0.1:${port}/`], env);
    assert.equal(opened.code, 0);
    assert.equal(opened.json.ok, true);
    assert.equal(opened.json.title, 'Mock Developer Portal');
    assert.equal(opened.json.needsLogin, true, 'password input on page triggers needsLogin detection');

    const pwdBlocked = await runPortal(['fill', 'mockportal', '--selector', '#secret-pwd', '--value', 'hunter2'], env);
    assert.equal(pwdBlocked.code, 2);
    assert.equal(pwdBlocked.json.code, 'SAFETY_STOP_PASSWORD');

    const filledTitle = await runPortal(['fill', 'mockportal', '--label', '游戏名称', '--value', '星际冲刺 AI 演示'], env);
    assert.equal(filledTitle.code, 0);
    assert.equal(filledTitle.json.ok, true);

    const uploaded = await runPortal(['upload', 'mockportal', '--file', zipPath, '--click-text', '上传压缩包'], env);
    assert.equal(uploaded.code, 0);
    assert.equal(uploaded.json.ok, true);

    const saved = await runPortal(['click', 'mockportal', '--text', '保存草稿'], env);
    assert.equal(saved.code, 0);
    assert.match(saved.json.textSummary, /saved:星际冲刺 AI 演示\|demo-game\.zip/);

    const submitBlocked = await runPortal(['click', 'mockportal', '--text', '提交审核'], env);
    assert.equal(submitBlocked.code, 2);
    assert.equal(submitBlocked.json.code, 'SAFETY_STOP_FINAL_SUBMIT');

    const afterBlock = await runPortal(['inspect', 'mockportal'], env);
    assert.equal(afterBlock.code, 0);
    assert.doesNotMatch(afterBlock.json.textSummary, /SUBMITTED/);
  } finally {
    await runPortal(['close', 'mockportal'], env).catch(() => {});
    srv.close();
    await rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
  }
});

test('publish-portal.mjs handles Xiaohongshu Builder Hub form-item DOM, multi-file uploads, login modal detection, and review stops', async () => {
  const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-xhs-portal-test-'));
  const zipPath = path.join(tmpRoot, 'xhs-demo-xiaohongshu.zip');
  const iconPath = path.join(tmpRoot, 'icon-1x1.png');
  await writeFile(zipPath, Buffer.from('PK\x05\x06' + '\0'.repeat(18)));
  await writeFile(iconPath, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

  let mode: 'login' | 'builder' = 'login';
  const loginHtml = `<!DOCTYPE html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>小红书创作服务平台</title></head>
<body>
  <nav>${Array.from({ length: 45 }, (_, i) => `<a href="#n${i}">导航${i}</a>`).join('')}</nav>
  <div role="dialog" class="login-modal"><div>扫码登录 / 短信登录</div></div>
</body>
</html>`;

  const builderHtml = `<!DOCTYPE html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>Builder Hub · 小工具</title></head>
<body>
  <div class="form-item">
    <div class="form-item-label">小工具名称</div>
    <div class="form-item-control"><input id="xhs-name" /></div>
  </div>
  <div class="form-item">
    <div class="form-item-label">一句话Slogan</div>
    <div class="form-item-control"><input id="xhs-slogan" /></div>
  </div>
  <div class="upload-item">
    <div class="upload-title">代码包</div>
    <input type="file" accept=".zip" />
  </div>
  <div class="upload-item">
    <div class="upload-title">1:1 图标</div>
    <input type="file" accept="image/*" />
  </div>
  <div class="app-form__permission-tags">
    <span class="app-form__permission-tag" onclick="this.classList.toggle('app-form__permission-tag--selected')">不需要权限</span>
    <span class="app-form__permission-tag" onclick="this.classList.toggle('app-form__permission-tag--selected')">相册</span>
  </div>
  <div class="xhs-create-btn" onclick="document.getElementById('xhs-state').textContent='created'">创建小工具</div>
  <button type="button" onclick="document.getElementById('xhs-state').textContent=document.getElementById('xhs-name').value+'|'+document.getElementById('xhs-slogan').value+'|'+document.querySelectorAll('input[type=file]')[0].files[0]?.name+'|'+document.querySelectorAll('input[type=file]')[1].files[0]?.name">保存</button>
  <button type="button" onclick="document.getElementById('xhs-state').textContent='REVIEWING'">确认提交</button>
  <button type="button" onclick="document.getElementById('xhs-state').textContent='PUBLISHED'">发布小工具</button>
  <div id="xhs-state">ready</div>
</body>
</html>`;

  const srv = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(mode === 'login' ? loginHtml : builderHtml);
  });
  await new Promise<void>(resolve => srv.listen(0, '127.0.0.1', resolve));
  const port = (srv.address() as { port: number }).port;
  const env = {
    ...process.env,
    OPENMOTION_PUBLISH_PROFILES_DIR: path.join(tmpRoot, 'profiles'),
    OPENMOTION_PUBLISH_PORTAL_HEADLESS: '1',
  };

  try {
    const loginState = await runPortal(['open', 'xiaohongshu', `http://127.0.0.1:${port}/new/red-app`], env);
    assert.equal(loginState.code, 0);
    assert.equal(loginState.json.needsLogin, true, 'QR/SMS login modal triggers needsLogin even with many nav links');

    mode = 'builder';
    const loggedIn = await runPortal(['open', 'xiaohongshu', `http://127.0.0.1:${port}/new/red-app`], env);
    assert.equal(loggedIn.code, 0);
    assert.equal(loggedIn.json.needsLogin, false);
    assert.equal(loggedIn.json.fileInputs.length, 2);
    assert.equal(loggedIn.json.fileInputs[0].label, '代码包');
    assert.equal(loggedIn.json.fileInputs[1].label, '1:1 图标');
    const permBefore = loggedIn.json.elements.find((el: { tag?: string; text?: string; selected?: boolean }) => el.tag === 'span' && el.text === '不需要权限');
    assert.ok(permBefore, 'SPAN.app-form__permission-tag 不需要权限 must be discovered in elements[]');
    assert.equal(permBefore.selected, undefined, 'unselected permission tag omits selected');

    const permClicked = await runPortal(['click', 'xiaohongshu', '--text', '不需要权限'], env);
    assert.equal(permClicked.code, 0);
    const permAfter = permClicked.json.elements.find((el: { tag?: string; text?: string; selected?: boolean }) => el.tag === 'span' && el.text === '不需要权限');
    assert.equal(permAfter?.selected, true, 'clicking 不需要权限 sets selected: true');

    const created = await runPortal(['click', 'xiaohongshu', '--text', '创建小工具'], env);
    assert.equal(created.code, 0);
    assert.match(created.json.textSummary, /created/);

    const filledName = await runPortal(['fill', 'xiaohongshu', '--label', '小工具名称', '--value', '像素星海'], env);
    assert.equal(filledName.code, 0, JSON.stringify(filledName));
    const filledSlogan = await runPortal(['fill', 'xiaohongshu', '--label', 'Slogan', '--value', '一指冲刺'], env);
    assert.equal(filledSlogan.code, 0);

    const upZip = await runPortal(['upload', 'xiaohongshu', '--file', zipPath, '--label', '代码包'], env);
    assert.equal(upZip.code, 0);
    const upIcon = await runPortal(['upload', 'xiaohongshu', '--file', iconPath, '--label', '图标'], env);
    assert.equal(upIcon.code, 0);

    const saved = await runPortal(['click', 'xiaohongshu', '--text', '保存'], env);
    assert.equal(saved.code, 0);
    assert.match(saved.json.textSummary, /像素星海\|一指冲刺\|xhs-demo-xiaohongshu\.zip\|icon-1x1\.png/);

    const stopReview = await runPortal(['click', 'xiaohongshu', '--text', '确认提交'], env);
    assert.equal(stopReview.code, 2);
    assert.equal(stopReview.json.code, 'SAFETY_STOP_FINAL_SUBMIT');

    const stopPublish = await runPortal(['click', 'xiaohongshu', '--text', '发布小工具'], env);
    assert.equal(stopPublish.code, 2);
    assert.equal(stopPublish.json.code, 'SAFETY_STOP_FINAL_SUBMIT');
  } finally {
    await runPortal(['close', 'xiaohongshu'], env).catch(() => {});
    srv.close();
    await rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
  }
});

test('publish-portal.mjs exposes zero-login preview URLs and platform authHint metadata on login pages', async () => {
  const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-auth-hint-portal-test-'));
  const loginHtml = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Sign in</title></head>
<body>
  <form>
    <input type="email" name="email" placeholder="Email" />
    <input type="password" name="password" placeholder="Password" />
    <button type="submit">Sign in</button>
  </form>
</body>
</html>`;

  const srv = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(loginHtml);
  });
  await new Promise<void>(resolve => srv.listen(0, '127.0.0.1', resolve));
  const port = (srv.address() as { port: number }).port;
  const env = {
    ...process.env,
    OPENMOTION_PUBLISH_PROFILES_DIR: path.join(tmpRoot, 'profiles'),
    OPENMOTION_PUBLISH_PORTAL_HEADLESS: '1',
  };

  try {
    const help = await runPortal(['--help'], env);
    assert.equal(help.code, 0);
    assert.equal(help.json.portals['mintegral-preview'], 'https://www.playturbo.com/review');
    assert.equal(help.json.portals['applovin-preview'], 'https://p.applov.in/playablePreview');
    assert.equal(help.json.portals['google-ads-preview'], 'https://h5validator.appspot.com/adwords/asset');
    assert.ok(help.json.usage.some((line: string) => line.includes('--register')));

    const gdLogin = await runPortal(['open', 'gamedistribution', `http://127.0.0.1:${port}/login`], env);
    assert.equal(gdLogin.code, 0);
    assert.equal(gdLogin.json.needsLogin, true);
    assert.equal(gdLogin.json.authHint?.registerUrl, 'https://developer.gamedistribution.com/register/developer/');
    assert.match(gdLogin.json.authHint?.registerCommand || '', /open gamedistribution --register/);

    const mtgLogin = await runPortal(['open', 'mintegral', `http://127.0.0.1:${port}/login`], env);
    assert.equal(mtgLogin.code, 0);
    assert.equal(mtgLogin.json.needsLogin, true);
    assert.equal(mtgLogin.json.authHint?.previewUrl, 'https://www.playturbo.com/review');
    assert.match(mtgLogin.json.authHint?.previewCommand || '', /open mintegral-preview/);
  } finally {
    await runPortal(['close', 'gamedistribution'], env).catch(() => {});
    await runPortal(['close', 'mintegral'], env).catch(() => {});
    srv.close();
    await rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
  }
});
