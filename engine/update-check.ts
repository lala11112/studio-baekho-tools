/** Asks GitHub for the newest published release. Runs only when the user presses the button; nothing is downloaded. */
export const RELEASES_URL = "https://github.com/lala11112/studio-baekho-tools/releases";
const LATEST_API = "https://api.github.com/repos/lala11112/studio-baekho-tools/releases/latest";
export type UpdateCheck =
  | { state: "latest" | "none"; current: string }
  | { state: "available"; current: string; version: string; url: string }
  | { state: "error"; current: string; message: string };

const parse = (text: string) => /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(text.trim())?.slice(1, 4).map(Number);
export function isNewer(candidate: string, current: string): boolean {
  const a = parse(candidate), b = parse(current);
  if (!a || !b) return false;
  for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return a[index] > b[index];
  return false;
}
/** Only a page of this repository's releases is ever opened. */
export function isReleaseUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 500) return false;
  try { const url = new URL(value); return url.origin === "https://github.com" && !url.username && !url.password && (url.pathname + "/").startsWith("/lala11112/studio-baekho-tools/releases/"); }
  catch { return false; }
}
export async function checkForUpdate(current: string, fetcher: typeof fetch = fetch): Promise<UpdateCheck> {
  try {
    const response = await fetcher(LATEST_API, { headers: { Accept: "application/vnd.github+json", "User-Agent": "Baekho-Tools" }, redirect: "error", signal: AbortSignal.timeout(10_000) });
    if (response.status === 404) return { state: "none", current };
    if (response.status === 403 || response.status === 429) return { state: "error", current, message: "잠시 후 다시 확인하세요. GitHub 요청 한도에 도달했습니다." };
    if (!response.ok) return { state: "error", current, message: `업데이트 정보를 읽지 못했습니다 (${response.status}).` };
    const release = await response.json() as { tag_name?: unknown; html_url?: unknown; draft?: unknown; prerelease?: unknown };
    if (typeof release?.tag_name !== "string" || !isReleaseUrl(release.html_url) || !parse(release.tag_name)) return { state: "error", current, message: "업데이트 정보의 형식이 올바르지 않습니다." };
    if (release.draft === true || release.prerelease === true || !isNewer(release.tag_name, current)) return { state: "latest", current };
    return { state: "available", current, version: release.tag_name.trim().replace(/^v/, ""), url: release.html_url };
  } catch { return { state: "error", current, message: "인터넷 연결을 확인하세요." }; }
}
