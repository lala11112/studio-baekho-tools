import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AiRouter, parseAiPreferences } from '../electron/services/ai-router';
import type { CodexService } from '../electron/services/codex';
import { discoverClaude, type ClaudeCodeService } from '../electron/services/claude-code';
import type { ClaudeStatus } from '../src/shared/types';

function fakes() {
  const calls: string[] = [];
  const claudeState: { value: ClaudeStatus['state'] } = { value: 'ready' };
  const service = (name: string) => ({
    getStatus: async () => { calls.push(`${name}:status`); return { state: claudeState.value, message: '' }; },
    generateConcept: async () => { calls.push(`${name}:concept`); return 'c'; },
    generateImage: async () => { calls.push(`${name}:image`); return 'i'; },
    extractLayout: async () => { calls.push(`${name}:extract`); return {}; },
    generateLayout: async () => { calls.push(`${name}:layout`); return {}; },
    cancel: () => { calls.push(`${name}:cancel`); },
    close: () => { calls.push(`${name}:close`); },
  });
  return { calls, claudeState, codex: service('codex') as unknown as CodexService, claude: service('claude') as unknown as ClaudeCodeService };
}

test('AI preferences accept only known providers and safe Claude model names', () => {
  assert.deepEqual(parseAiPreferences({ analysisProvider: 'claude', claudeModel: ' opus ' }), { analysisProvider: 'claude', claudeModel: 'opus' });
  assert.deepEqual(parseAiPreferences({ analysisProvider: 'codex' }), { analysisProvider: 'codex', claudeModel: '' });
  assert.throws(() => parseAiPreferences({ analysisProvider: 'gemini' }));
  assert.throws(() => parseAiPreferences({ analysisProvider: 'claude', claudeModel: 'opus --dangerously' }));
});

test('image generation always uses Codex while analysis runs on Claude Code with an automatic Codex fallback', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'baekho-router-'));
  try {
    // A preference saved by the old engine toggle must not keep the user on Codex.
    await writeFile(path.join(directory, 'ai-preferences.json'), JSON.stringify({ analysisProvider: 'codex', claudeModel: 'sonnet' }));
    const { calls, claudeState, codex, claude } = fakes();
    const router = new AiRouter(codex, claude, directory);
    await router.load();
    assert.deepEqual(router.getPreferences(), { analysisProvider: 'claude', claudeModel: 'sonnet' });
    assert.equal(router.claudeModel(), 'sonnet');
    await router.generateConcept({}); await router.generateImage({}); await router.extractLayout({}, ''); await router.generateLayout({});
    assert.deepEqual(calls.splice(0), ['claude:status', 'claude:concept', 'codex:image', 'claude:extract', 'claude:layout'], 'one cached status check routes every analysis call');

    claudeState.value = 'login-required';
    router.noteClaudeStatus({ state: 'login-required', message: '' });
    await router.generateConcept({}); await router.generateImage({}); await router.extractLayout({}, ''); await router.generateLayout({});
    assert.deepEqual(calls.splice(0), ['codex:concept', 'codex:image', 'codex:extract', 'codex:layout']);
    assert.equal(await router.analysisEngine(), 'codex');

    router.noteClaudeStatus({ state: 'ready', message: '' });
    assert.equal(await router.analysisEngine(), 'claude');

    const saved = await router.setPreferences({ analysisProvider: 'codex', claudeModel: 'opus' });
    assert.deepEqual(saved, { analysisProvider: 'claude', claudeModel: 'opus' });
    await router.generateLayout({});
    assert.deepEqual(calls.splice(0), ['claude:layout']);

    router.cancel();
    assert.deepEqual(calls.splice(0), ['codex:cancel', 'claude:cancel']);

    const reloaded = new AiRouter(codex, claude, directory);
    await reloaded.load();
    assert.deepEqual(reloaded.getPreferences(), { analysisProvider: 'claude', claudeModel: 'opus' });
    assert.match(await readFile(path.join(directory, 'ai-preferences.json'), 'utf8'), /"claude"/);

    const missing = new AiRouter(codex, { ...claude, getStatus: async () => { throw new Error('no claude'); } } as unknown as ClaudeCodeService, directory);
    assert.equal(await missing.analysisEngine(), 'codex', 'a failing status check falls back to Codex');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('Claude Code discovery uses the native exe of an npm global install, never the claude.cmd shim', { skip: process.platform !== 'win32' }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'baekho-claude-npm-'));
  try {
    const npm = path.join(root, 'npm'), bin = path.join(npm, 'node_modules', '@anthropic-ai', 'claude-code', 'bin');
    await mkdir(bin, { recursive: true });
    await writeFile(path.join(npm, 'claude.cmd'), '@echo off');
    await writeFile(path.join(bin, 'claude.exe'), '');
    const tried: string[] = [];
    const inspect = async (candidate: string) => { tried.push(candidate); return candidate.endsWith('claude.exe') && candidate.startsWith(npm) ? { executable: candidate, version: '2.1.206' } : null; };
    const exe = path.join(bin, 'claude.exe');
    assert.deepEqual(await discoverClaude(undefined, { PATH: npm, USERPROFILE: path.join(root, 'home'), APPDATA: path.join(root, 'none') }, inspect), { executable: exe, version: '2.1.206' }, 'found from the PATH entry holding claude.cmd');
    assert.deepEqual(await discoverClaude(undefined, { PATH: '', USERPROFILE: path.join(root, 'home'), APPDATA: root }, inspect), { executable: exe, version: '2.1.206' }, 'APPDATA npm fallback');
    assert.ok(tried.every(candidate => candidate.toLowerCase().endsWith('.exe')), 'the .cmd shim is never inspected');
    assert.equal(await discoverClaude(undefined, { PATH: '', USERPROFILE: path.join(root, 'home'), APPDATA: path.join(root, 'none') }, inspect), null);
  } finally { await rm(root, { recursive: true, force: true }); }
});
