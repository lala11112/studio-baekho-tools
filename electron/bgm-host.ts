import { app, BrowserWindow, dialog, ipcMain, protocol } from "electron";
import fs from "node:fs";
import path from "node:path";
import { BgmService } from "../engine/bgm";
import type { BgmInput } from "../shared/bgm";
import { serveBgmMedia } from "./bgm-media";
import { Vault } from "./vault";

/** The engine speaks in stable English codes; the screen shows what the user can do about it. */
const messages: [RegExp, string][] = [
  [/credentials are not configured/i, "fal 키가 없습니다. 왼쪽 아래에서 fal 키를 저장하세요."],
  [/budget cannot cover/i, "예산이 부족합니다. 비용·저장 위치에서 예산을 바꿀 수 있습니다."],
  [/invalid bgm budget/i, "예산은 0~500 사이의 금액으로 입력하세요."],
  [/ledger or storage is invalid/i, "BGM 기록을 읽을 수 없습니다. 기존 기록은 그대로 두었고 새 요청은 보내지 않았습니다."],
  [/storage could not be saved/i, "BGM 기록을 저장하지 못해 새 요청을 막았습니다. 디스크 공간을 확인한 뒤 다시 불러오세요."],
  [/already has a retry/i, "이미 다시 시도한 후보입니다. 새 후보를 확인하세요."],
  [/only a definitively failed/i, "실패가 확인된 후보만 다시 시도할 수 있습니다."],
  [/missing or invalid/i, "저장된 MP3가 없거나 손상됐습니다. 상태 확인으로 원래 요청의 파일을 다시 받으세요."],
  [/no ready local mp3/i, "아직 저장된 MP3가 없습니다."],
  [/choose a genre/i, "장르·감정·설명 중 하나를 고르세요."],
];
const korean = (text: string) => messages.find(([pattern]) => pattern.test(text))?.[1] ?? text;

export function installBgmHost(window: BrowserWindow, root: string) {
  // Open BGM storage only when used: a damaged ledger must not block other tools.
  let service: BgmService | undefined;
  const vault = new Vault(root, "fal.key");
  const currentKey = () => vault.get() || process.env.FAL_KEY;
  const getService = () => service ??= new BgmService({ root: path.join(root, "bgm"), getKey: currentKey,
    keySource: () => vault.get() ? "앱에 저장한 키" : "FAL_KEY 환경변수" });
  protocol.handle("bgm-media", request => serveBgmMedia(request, id => getService().localFile(id)));
  const handlers = {
    // Reloading is also how the user resumes after a disk problem; it never contacts the service.
    state: () => getService().recoverStorage(),
    setBudget: (value: number) => getService().setBudget(value),
    saveKey: (value: string) => {
      if (typeof value !== "string") throw new Error("API 키 형식을 확인하세요.");
      vault.save(value.trim());
      return getService().state();
    },
    deleteKey: () => { vault.delete(); return getService().state(); },
    generate: (input: BgmInput) => getService().generate(input),
    refresh: (id: string) => getService().refresh(id),
    retry: (id: string) => getService().retry(id),
    select: (id: string) => getService().select(id),
    export: async (id: string) => {
      const file = getService().localFile(id);
      const candidate = getService().state().candidates.find(c => c.id === id)!;
      const result = await dialog.showSaveDialog(window, {
        title: "선택한 BGM 내보내기",
        defaultPath: path.join(app.getPath("downloads"), `BGM-${candidate.createdAt.slice(0, 10)}-${candidate.index}.mp3`),
        filters: [{ name: "MP3 오디오", extensions: ["mp3"] }],
      });
      if (result.canceled || !result.filePath) return { canceled: true };
      const destination = result.filePath.toLowerCase().endsWith(".mp3") ? result.filePath : `${result.filePath}.mp3`;
      fs.copyFileSync(file, destination);
      return { canceled: false, path: destination };
    },
  };
  for (const [name, handler] of Object.entries(handlers)) {
    ipcMain.handle(`bgm:${name}`, async (event, argument: unknown) => {
      if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) {
        return { ok: false, error: "허용되지 않은 호출자" };
      }
      try {
        const value = await (handler as (argument: unknown) => unknown)(argument);
        return { ok: true, value };
      } catch (error) {
        const raw = error instanceof Error ? error.message : "BGM 작업을 완료하지 못했습니다.";
        const redacted = [vault.get(), process.env.FAL_KEY].filter((key): key is string => !!key).reduce((text, key) => text.split(key).join("[REDACTED]"), raw);
        return { ok: false, error: korean(redacted) };
      }
    });
  }
  return { getService, hasActiveWork: () => service?.hasActiveWork() ?? false };
}
