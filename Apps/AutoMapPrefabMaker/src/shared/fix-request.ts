import type { GenerationSettings } from './types';

/** Marks the part of a request brief that asks the AI to repair checks a previous result missed. */
export const FIX_REQUEST_TAG = '[BAEKHO FIX REQUEST]';
/** Same limit the settings parser applies to a request brief. */
export const REQUEST_PROMPT_LIMIT = 6000;
const ISSUE_LIMIT = 400;
const HEADER = `${FIX_REQUEST_TAG}\nThe previous result failed these checks; return a corrected map that fixes them while keeping the rest of the design, brief and settings:`;

/** The request brief without an earlier fix request. */
export function stripFixRequest(prompt: string): string {
  return prompt.split(FIX_REQUEST_TAG)[0].trimEnd();
}

/**
 * Appends the concrete failed checks to a request brief. Whole issues are dropped from the end
 * (with a count of what was left out) so the brief stays within the request limit.
 */
export function withFixRequest(prompt: string, issues: readonly string[], limit = REQUEST_PROMPT_LIMIT): string {
  const base = stripFixRequest(prompt);
  const list = [...new Set(issues.map(issue => issue.replace(/\s+/g, ' ').trim()).filter(Boolean))]
    .map(issue => issue.length > ISSUE_LIMIT ? `${issue.slice(0, ISSUE_LIMIT - 1)}…` : issue);
  if (!list.length) throw new Error('AI에게 고쳐 달라고 할 검사 결과가 없습니다.');
  const build = (count: number) => `${base}\n\n${HEADER}${list.slice(0, count).map(issue => `\n- ${issue}`).join('')}${count < list.length ? `\n- (+${list.length - count} more failed checks)` : ''}`;
  for (let count = list.length; count > 0; count--) {
    const text = build(count);
    if (text.length <= limit) return text;
  }
  throw new Error('맵 설명이 길어서 고칠 내용을 덧붙일 수 없습니다. 맵 설명을 줄인 뒤 다시 시도해 주세요.');
}

/** Request settings for a repair run: the same request, with the failed checks appended to its brief. */
export function fixRequestSettings(settings: GenerationSettings, issues: readonly string[]): GenerationSettings {
  return { ...structuredClone(settings), prompt: withFixRequest(settings.prompt, issues) };
}
