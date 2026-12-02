import { spawn } from 'node:child_process';
import { existsSync, openSync, readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validatedUnityEndpoint } from './unity-mcp';

export interface UnityServerDependencies {
  env?: NodeJS.ProcessEnv;
  home?: string;
  exists?: (file: string) => boolean;
  start?: (command: string, args: string[], logFile: string) => void;
  reachable?: (url: string) => Promise<boolean>;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
}

/** The server package that matches the MCP for Unity package installed in the project. */
export function mcpServerVersion(projectRoot: string): string {
  const cache = path.join(projectRoot, 'Library', 'PackageCache');
  let folders: string[] = [];
  try { folders = readdirSync(cache).filter(name => name.startsWith('com.coplaydev.unity-mcp@')); } catch { /* No package cache yet. */ }
  for (const folder of folders) {
    try {
      const version = JSON.parse(readFileSync(path.join(cache, folder, 'package.json'), 'utf8')).version;
      if (typeof version === 'string' && /^\d+\.\d+\.\d+([.-][0-9A-Za-z.-]+)?$/.test(version)) return version;
    } catch { /* Try the next cached copy. */ }
  }
  throw new Error('이 Unity 프로젝트에서 MCP for Unity 패키지를 찾지 못했습니다. Unity로 프로젝트를 한 번 연 뒤 다시 시도해 주세요.');
}

/** uvx from PATH or the default uv install folder. */
export function findUvx(dependencies: UnityServerDependencies = {}): string {
  const env = dependencies.env ?? process.env, exists = dependencies.exists ?? existsSync;
  const names = process.platform === 'win32' ? ['uvx.exe', 'uvx.cmd'] : ['uvx'];
  const folders = [...String(env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean), path.join(dependencies.home ?? os.homedir(), '.local', 'bin')];
  for (const folder of folders) for (const name of names) {
    const candidate = path.join(folder, name);
    if (exists(candidate)) return candidate;
  }
  throw new Error('uv(uvx)가 설치돼 있지 않아 MCP 서버를 켤 수 없습니다. MCP for Unity 안내에 따라 uv를 설치해 주세요.');
}

async function defaultReachable(url: string): Promise<boolean> {
  try { await fetch(url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(1500) }); return true; }
  catch { return false; }
}

/**
 * Starts the MCP for Unity server the same way its Unity window does, without the terminal script that Unity writes.
 * That script breaks when the Windows user folder has non-ASCII characters (it is written as UTF-8 and read by cmd as
 * the ANSI code page), which is why Start Server in Unity can fail on such computers.
 */
export async function startUnityMcpServer(endpoint: string, projectRoot: string, dependencies: UnityServerDependencies = {}): Promise<{ started: boolean; message: string }> {
  const url = new URL(validatedUnityEndpoint(endpoint));
  const reachable = dependencies.reachable ?? defaultReachable, sleep = dependencies.sleep ?? (ms => new Promise(done => setTimeout(done, ms)));
  const ready = '서버가 켜져 있습니다. Unity의 Window > MCP For Unity에서 Start Session을 한 번 누르면 연결됩니다.';
  if (await reachable(url.href)) return { started: false, message: `MCP ${ready}` };
  const version = mcpServerVersion(projectRoot), uvx = findUvx(dependencies);
  const args = ['--from', `mcpforunityserver==${version}`, 'mcp-for-unity', '--transport', 'http', '--http-url', `${url.protocol}//${url.host}`, '--project-scoped-tools'];
  const logFile = path.join(os.tmpdir(), 'baekho-mcp-for-unity-server.log');
  (dependencies.start ?? ((command, list, log) => {
    const output = openSync(log, 'a');
    spawn(command, list, { detached: true, windowsHide: true, stdio: ['ignore', output, output] }).unref();
  }))(uvx, args, logFile);
  const deadline = Date.now() + (dependencies.timeoutMs ?? 90_000);
  while (Date.now() < deadline) {
    await sleep(1000);
    if (await reachable(url.href)) return { started: true, message: `MCP ${ready}` };
  }
  throw new Error(`MCP 서버를 켜지 못했습니다. 처음 실행은 내려받기 때문에 오래 걸릴 수 있습니다. 기록: ${logFile}`);
}
