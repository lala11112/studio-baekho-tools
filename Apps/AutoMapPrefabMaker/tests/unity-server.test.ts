import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { findUvx, mcpServerVersion, startUnityMcpServer } from '../electron/services/unity-server';

async function project(t: any, version?: string) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'unity-server-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  if (version) {
    const folder = path.join(root, 'Library', 'PackageCache', 'com.coplaydev.unity-mcp@abc123');
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, 'package.json'), JSON.stringify({ name: 'com.coplaydev.unity-mcp', version }));
  }
  return root;
}

test('the server version follows the MCP for Unity package of the project', async t => {
  assert.equal(mcpServerVersion(await project(t, '9.7.1')), '9.7.1');
  assert.throws(() => mcpServerVersion(path.join(os.tmpdir(), 'no-such-unity-project')), /MCP for Unity 패키지/);
  const unsafe = await project(t, '9.7.1 && calc');
  assert.throws(() => mcpServerVersion(unsafe), /MCP for Unity 패키지/);
});

test('uvx is found on PATH first, then in the default uv folder, and its absence is explained', () => {
  const home = path.join('C:', 'Users', '사용자');
  const onPath = path.join('D:', 'tools'), local = path.join(home, '.local', 'bin');
  const name = process.platform === 'win32' ? 'uvx.exe' : 'uvx';
  assert.equal(findUvx({ env: { PATH: onPath }, home, exists: file => file === path.join(onPath, name) }), path.join(onPath, name));
  assert.equal(findUvx({ env: { PATH: '' }, home, exists: file => file === path.join(local, name) }), path.join(local, name));
  assert.throws(() => findUvx({ env: { PATH: '' }, home, exists: () => false }), /uv\(uvx\)가 설치돼 있지 않아/);
});

test('the server is started once with the project version and only reported when it answers', async t => {
  const root = await project(t, '9.7.1');
  const starts: string[][] = []; let answers = false, polls = 0;
  const result = await startUnityMcpServer('http://127.0.0.1:8080/mcp', root, {
    env: { PATH: '' }, home: 'H', exists: file => file.endsWith(process.platform === 'win32' ? 'uvx.exe' : 'uvx'),
    start: (command, args) => { starts.push([command, ...args]); },
    reachable: async () => { if (starts.length && ++polls > 2) answers = true; return answers; },
    sleep: async () => {},
  });
  assert.equal(result.started, true); assert.match(result.message, /Start Session/);
  assert.deepEqual(starts[0].slice(1), ['--from', 'mcpforunityserver==9.7.1', 'mcp-for-unity', '--transport', 'http', '--http-url', 'http://127.0.0.1:8080', '--project-scoped-tools']);
  const already = await startUnityMcpServer('http://127.0.0.1:8080/mcp', root, { reachable: async () => true, start: () => { throw new Error('must not start twice'); } });
  assert.equal(already.started, false);
  await assert.rejects(startUnityMcpServer('http://127.0.0.1:8080/mcp', root, { env: { PATH: '' }, home: 'H', exists: () => true, start: () => {},
    reachable: async () => false, sleep: async () => {}, timeoutMs: 5 }), /켜지 못했습니다/);
  await assert.rejects(startUnityMcpServer('http://example.com:8080/mcp', root), /이 컴퓨터의 HTTP 주소만/);
});
