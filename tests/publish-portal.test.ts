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
