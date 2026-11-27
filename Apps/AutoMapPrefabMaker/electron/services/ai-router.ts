import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { AiPreferences, AnalysisProvider, ClaudeStatus } from '../../src/shared/types';
import type { CodexService } from './codex';
import type { ClaudeCodeService } from './claude-code';
import { atomicWrite } from './projects';

export const DEFAULT_AI_PREFERENCES: AiPreferences = { analysisProvider: 'claude', claudeModel: '' };
/** How long a Claude Code readiness check is reused before routing asks the CLI again. */
const CLAUDE_STATUS_TTL_MS = 30_000;

export function parseAiPreferences(value: unknown): AiPreferences {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  if (input.analysisProvider !== 'codex' && input.analysisProvider !== 'claude') throw new Error('분석 담당 AI는 Codex 또는 Claude Code만 선택할 수 있습니다.');
  const claudeModel = typeof input.claudeModel === 'string' ? input.claudeModel.trim() : '';
  if (claudeModel && !/^[A-Za-z0-9][A-Za-z0-9._:\[\]-]{0,99}$/.test(claudeModel)) throw new Error('Claude 모델 이름을 확인해 주세요. 예: opus, sonnet, claude-opus-5-5');
  return { analysisProvider: input.analysisProvider, claudeModel };
}

/**
 * Image generation always goes to Codex (native image_generation tool).
 * Concept writing, blueprint analysis and direct layout design always run on Claude Code, and fall back
 * to Codex automatically only while Claude Code is missing, logged out or failing its status check.
 * The saved analysisProvider field is kept for file/IPC compatibility but no longer changes routing:
 * an older 'codex' choice is read as the new default, so it does not keep anyone on Codex.
 */
export class AiRouter {
  private preferences: AiPreferences = { ...DEFAULT_AI_PREFERENCES };
  private readonly file: string;
  private claudeCheck: { ready: Promise<boolean>; at: number } | null = null;
  constructor(readonly codex: CodexService, readonly claude: ClaudeCodeService, dataDirectory: string) {
    this.file = path.join(dataDirectory, 'ai-preferences.json');
  }

  async load(): Promise<void> {
    try { this.preferences = { ...parseAiPreferences(JSON.parse(await readFile(this.file, 'utf8'))), analysisProvider: 'claude' }; }
    catch { this.preferences = { ...DEFAULT_AI_PREFERENCES }; }
  }

  getPreferences(): AiPreferences { return { ...this.preferences }; }
  claudeModel(): string | undefined { return this.preferences.claudeModel || undefined; }

  async setPreferences(value: unknown): Promise<AiPreferences> {
    const next = { ...parseAiPreferences(value), analysisProvider: 'claude' as const };
    await mkdir(path.dirname(this.file), { recursive: true });
    await atomicWrite(this.file, JSON.stringify(next, null, 2));
    this.preferences = next;
    return this.getPreferences();
  }

  /** Records a Claude Code status the window just fetched, so routing matches what the status pill shows. */
  noteClaudeStatus(status: ClaudeStatus): ClaudeStatus {
    this.claudeCheck = { ready: Promise.resolve(status.state === 'ready'), at: Date.now() };
    return status;
  }

  /** The engine that will run concept, analysis and direct layout work right now. */
  async analysisEngine(): Promise<AnalysisProvider> {
    if (!this.claudeCheck || Date.now() - this.claudeCheck.at > CLAUDE_STATUS_TTL_MS) {
      this.claudeCheck = { ready: this.claude.getStatus().then(status => status.state === 'ready', () => false), at: Date.now() };
    }
    return await this.claudeCheck.ready ? 'claude' : 'codex';
  }

  private async analysis(): Promise<CodexService | ClaudeCodeService> { return await this.analysisEngine() === 'claude' ? this.claude : this.codex; }

  async generateConcept(settings: unknown, catalog?: unknown, context?: unknown) { return (await this.analysis()).generateConcept(settings, catalog, context); }
  generateImage(settings: unknown, region?: unknown, catalog?: unknown, context?: unknown) { return this.codex.generateImage(settings, region, catalog, context); }
  async extractLayout(settings: unknown, image: unknown, region?: unknown, catalog?: unknown) { return (await this.analysis()).extractLayout(settings, image, region, catalog); }
  async generateLayout(settings: unknown, region?: unknown, catalog?: unknown, context?: unknown) { return (await this.analysis()).generateLayout(settings, region, catalog, context); }
  cancel(): void { this.codex.cancel(); this.claude.cancel(); }
  close(): void { this.codex.close(); this.claude.close(); }
}
