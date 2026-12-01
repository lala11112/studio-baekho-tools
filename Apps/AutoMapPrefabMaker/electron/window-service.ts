import { app, BrowserWindow, dialog, ipcMain, shell, WebContentsView } from "electron";
import type { Rectangle, WebContents } from "electron";
import type { IpcMainInvokeEvent } from "electron";
import { readFile, mkdir, stat } from "node:fs/promises";
import path from "node:path";
import type { GenerationProgress, ScanResult } from "../src/shared/types";
import { CodexService } from "./services/codex";
import { ClaudeCodeService } from "./services/claude-code";
import { AiRouter } from "./services/ai-router";
import { UnityBridgeService } from "./services/unity-bridge";
import { createPageTrustChecker } from "./services/page-trust";
import { scanUnityProject } from "./services/unity-project";
import {
  atomicWrite,
  createExportBundle,
  createProjectCollection,
  readProject,
  serializeProject,
} from "./services/projects";

// The standalone and integrated apps share the same handlers and close/save guards.
/** Persistent on purpose: saved room templates and the Unity MCP address live in this page's localStorage. */
const MAP_PARTITION = "persist:map-forge";

export function createMapWindowService(options: {
  dataRoot: string;
  resourceRoot: string;
  integrated?: boolean;
  /** When set, the map renders inside this window instead of its own window. */
  host?: () => BrowserWindow;
}) {
  const channels: string[] = [];
  let initialized = false;
  let window: BrowserWindow | null = null;
  let view: WebContentsView | null = null;
  let closeWaiter: ((closed: boolean) => void) | null = null;
  const contents = (): WebContents | undefined =>
    window && !window.isDestroyed()
      ? window.webContents
      : view && !view.webContents.isDestroyed()
        ? view.webContents
        : undefined;
  const dialogParent = (): BrowserWindow =>
    window && !window.isDestroyed() ? window : options.host!();
  let currentScan: ScanResult | null = null;
  let nativeOperation = false;
  let ai: CodexService;
  let claude: ClaudeCodeService;
  let router: AiRouter;
  // Preferences load asynchronously; AI handlers wait for them before routing.
  let routerReady: Promise<void> = Promise.resolve();
  let unity: UnityBridgeService;
  const productionPage = path.join(__dirname, "../dist/index.html");

  function developmentUrl(): string | null {
    if (app.isPackaged || !process.env.BAEKHO_DEV_URL) return null;
    const candidate = new URL(process.env.BAEKHO_DEV_URL);
    if (
      candidate.protocol !== "http:" ||
      !["localhost", "127.0.0.1", "[::1]"].includes(candidate.hostname) ||
      candidate.port !== "5173" ||
      candidate.username ||
      candidate.password ||
      (candidate.pathname !== "/" && candidate.pathname !== "/index.html")
    ) {
      throw new Error("BAEKHO_DEV_URL must be a localhost URL on port 5173.");
    }
    return candidate.href;
  }

  const devUrl = options.integrated ? null : developmentUrl();
  const trustedPage = createPageTrustChecker(productionPage, devUrl);

  function assertSender(event: IpcMainInvokeEvent): void {
    const target = contents();
    if (
      !target ||
      event.sender.id !== target.id ||
      event.senderFrame !== target.mainFrame ||
      !event.senderFrame ||
      !trustedPage(event.senderFrame.url)
    ) {
      throw new Error("허용되지 않은 앱 요청입니다.");
    }
  }

  function handle(
    channel: string,
    callback: (...args: unknown[]) => unknown,
  ): void {
    const name = channel.replace(
      "baekho:",
      options.integrated ? "map-forge:" : "baekho:",
    );
    channels.push(name);
    ipcMain.handle(name, (event, ...args: unknown[]) => {
      assertSender(event);
      return callback(...args);
    });
  }

  async function nativeAction<T>(operation: () => Promise<T>): Promise<T> {
    if (nativeOperation)
      throw new Error(
        "파일 작업이 진행 중입니다. 열린 창을 완료한 뒤 다시 시도해 주세요.",
      );
    nativeOperation = true;
    try {
      return await operation();
    } finally {
      nativeOperation = false;
    }
  }

  function registerHandlers(): void {
    handle("baekho:unity-status", (endpoint) =>
      unity.getStatus(currentScan, endpoint),
    );
    handle("baekho:unity-prepare", (endpoint) =>
      nativeAction(() => unity.prepare(currentScan, endpoint)),
    );
    handle("baekho:unity-build-start", (project, endpoint) =>
      nativeAction(() => unity.startBuild(project, currentScan, endpoint)),
    );
    handle("baekho:unity-build-status", (requestId) =>
      unity.getBuild(requestId),
    );
    handle("baekho:unity-build-abandon", (requestId) =>
      unity.abandonBuild(requestId),
    );
    handle("baekho:import-unity-asset-catalog", (endpoint) =>
      nativeAction(async () => {
        const result = await unity.importUnityAssetCatalog(
          currentScan,
          endpoint,
        );
        currentScan = result.scan;
        return result;
      }),
    );
    handle("baekho:codex-status", () => ai.getStatus());
    handle("baekho:codex-login", async () => {
      await shell.openExternal(await ai.startLogin());
    });
    handle("baekho:codex-select", () =>
      nativeAction(async () => {
        const result = await dialog.showOpenDialog(dialogParent(), {
          title: "Codex 실행 파일 선택",
          properties: ["openFile"],
          filters: [{ name: "Codex executable", extensions: ["exe"] }],
        });
        if (result.canceled || !result.filePaths[0]) return ai.getStatus();
        return ai.selectExecutable(result.filePaths[0]);
      }),
    );
    // Each fetched Claude status also updates routing (Claude Code first, Codex fallback).
    handle("baekho:claude-status", async () => router.noteClaudeStatus(await claude.getStatus()));
    handle("baekho:claude-select", () =>
      nativeAction(async () => {
        const result = await dialog.showOpenDialog(dialogParent(), {
          title: "Claude Code 실행 파일 선택",
          properties: ["openFile"],
          filters:
            process.platform === "win32"
              ? [{ name: "Claude Code executable", extensions: ["exe"] }]
              : [],
        });
        if (result.canceled || !result.filePaths[0]) return router.noteClaudeStatus(await claude.getStatus());
        return router.noteClaudeStatus(await claude.selectExecutable(result.filePaths[0]));
      }),
    );
    handle("baekho:ai-preferences-get", async () => {
      await routerReady;
      return router.getPreferences();
    });
    handle("baekho:ai-preferences-set", async (value) => {
      await routerReady;
      return router.setPreferences(value);
    });
    handle("baekho:generate-concept", async (settings, catalog, context) => {
      await routerReady;
      return router.generateConcept(settings, catalog, context);
    });
    handle("baekho:generate-image", async (settings, region, catalog, context) => {
      await routerReady;
      return router.generateImage(settings, region, catalog, context);
    });
    handle("baekho:generate-layout", async (settings, region, catalog, context) => {
      await routerReady;
      return router.generateLayout(settings, region, catalog, context);
    });
    handle("baekho:generation-stage", (progress) =>
      ai.recordGenerationStage(progress),
    );
    handle("baekho:extract-layout", async (settings, dataUrl, region, catalog) => {
      await routerReady;
      return router.extractLayout(settings, dataUrl, region, catalog);
    });
    handle("baekho:import-prop-catalog", () =>
      nativeAction(async () => {
        const result = await dialog.showOpenDialog(dialogParent(), {
          title: "Unity 소품 크기 정보 불러오기",
          filters: [{ name: "Baekho prop catalog", extensions: ["json"] }],
          properties: ["openFile"],
        });
        if (result.canceled || !result.filePaths[0]) return null;
        if ((await stat(result.filePaths[0])).size > 2 * 1024 * 1024)
          throw new Error("소품 크기 카탈로그는 2 MiB 이하로 선택하세요.");
        const source = await readFile(result.filePaths[0], "utf8");
        if (source.length > 2 * 1024 * 1024)
          throw new Error("소품 카탈로그는 2MiB 이하로 만들어 주세요.");
        try {
          return JSON.parse(source.replace(/^\uFEFF/, ""));
        } catch {
          throw new Error(
            "소품 크기 JSON을 읽을 수 없습니다. Unity의 Export Prop Bounds Catalog에서 내보낸 파일을 선택해 주세요.",
          );
        }
      }),
    );
    handle("baekho:cancel-generation", () => router.cancel());
    handle("baekho:scan-project", () =>
      nativeAction(async () => {
        const result = await dialog.showOpenDialog(dialogParent(), {
          title: "Unity 프로젝트 폴더 선택",
          properties: ["openDirectory"],
        });
        if (result.canceled || !result.filePaths[0]) return null;
        currentScan = null;
        const scan = await scanUnityProject(result.filePaths[0]);
        currentScan = scan;
        return scan;
      }),
    );
    handle("baekho:save-project", (value) =>
      nativeAction(async () => {
        const serialized = serializeProject(value);
        const result = await dialog.showSaveDialog(dialogParent(), {
          title: "Baekho 프로젝트 저장",
          defaultPath: "Map.baekho.json",
          filters: [{ name: "Baekho project", extensions: ["json"] }],
          properties: ["showOverwriteConfirmation"],
        });
        if (result.canceled || !result.filePath) return null;
        await atomicWrite(result.filePath, serialized);
        return result.filePath;
      }),
    );
    handle("baekho:save-projects", (value) =>
      nativeAction(async () => {
        const collection = createProjectCollection(value);
        const result = await dialog.showSaveDialog(dialogParent(), {
          title: "선택한 Baekho 맵 후보 저장",
          defaultPath: "BaekhoMapCandidates.zip",
          filters: [{ name: "Baekho project collection", extensions: ["zip"] }],
          properties: ["showOverwriteConfirmation"],
        });
        if (result.canceled || !result.filePath) return null;
        await atomicWrite(result.filePath, collection);
        return result.filePath;
      }),
    );
    handle("baekho:open-project", () =>
      nativeAction(async () => {
        const result = await dialog.showOpenDialog(dialogParent(), {
          title: "Baekho 프로젝트 열기",
          filters: [{ name: "Baekho project", extensions: ["json"] }],
          properties: ["openFile"],
        });
        if (result.canceled || !result.filePaths[0]) return null;
        const project = await readProject(result.filePaths[0]);
        currentScan = null;
        return project;
      }),
    );
    handle("baekho:open-comparison-project", () =>
      nativeAction(async () => {
        const result = await dialog.showOpenDialog(dialogParent(), {
          title: "연결해서 확인할 맵 선택",
          filters: [{ name: "Baekho project", extensions: ["json"] }],
          properties: ["openFile"],
        });
        if (result.canceled || !result.filePaths[0]) return null;
        return readProject(result.filePaths[0]);
      }),
    );
    let recoveryWrites = Promise.resolve();
    handle("baekho:save-recovery", (value) => {
      const serialized = serializeProject(value);
      const directory = path.join(options.dataRoot, "recovery");
      const pending = recoveryWrites
        .catch(() => undefined)
        .then(async () => {
          await mkdir(directory, { recursive: true });
          await atomicWrite(
            path.join(directory, "latest.baekho.json"),
            serialized,
          );
        });
      recoveryWrites = pending;
      return pending;
    });
    handle("baekho:load-recovery", async () => {
      try {
        return await readProject(
          path.join(options.dataRoot, "recovery", "latest.baekho.json"),
        );
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    });
    handle("baekho:export-bundle", (value) =>
      nativeAction(async () => {
        const importerPath = path.join(
          options.resourceRoot,
          "unity-importer/Editor/BaekhoMapImporter.cs",
        );
        const importer = await readFile(importerPath, "utf8").catch(() => {
          throw new Error(
            "Unity 가져오기 스크립트가 없습니다. 앱 설치 또는 빌드를 확인해 주세요.",
          );
        });
        const runtimePath = path.join(
          options.resourceRoot,
          "unity-importer/Runtime/BaekhoMapConnection.cs",
        );
        const runtimeScript = await readFile(runtimePath, "utf8").catch(() => {
          throw new Error(
            "Unity 연결문 런타임 스크립트가 없습니다. 앱 설치 또는 빌드를 확인해 주세요.",
          );
        });
        const markerPath = path.join(
          options.resourceRoot,
          "unity-importer/Runtime/BaekhoGameplayMarker.cs",
        );
        const markerScript = await readFile(markerPath, "utf8").catch(() => {
          throw new Error("Unity 게임 지점 스크립트를 찾지 못했습니다.");
        });
        const fixturePath = path.join(
          options.resourceRoot,
          "unity-importer/Runtime/BaekhoMapFixture.cs",
        );
        const fixtureScript = await readFile(fixturePath, "utf8").catch(() => {
          throw new Error("Unity 배치물 스크립트를 찾지 못했습니다.");
        });
        const catalogPath = path.join(
          options.resourceRoot,
          "unity-importer/Editor/BaekhoPropCatalog.cs",
        );
        const catalogScript = await readFile(catalogPath, "utf8");
        const wallModuleScript = await readFile(
          path.join(
            options.resourceRoot,
            "unity-importer/Runtime/BaekhoWallModule.cs",
          ),
          "utf8",
        );
        const wallGuide = await readFile(
          path.join(
            options.resourceRoot,
            app.isPackaged
              ? "unity-importer/WALL_PREFABS.ko.md"
              : "docs/wall-mounted-prefabs.md",
          ),
          "utf8",
        );
        const resourceRoot = path.join(options.resourceRoot, "unity-importer");
        const [
          assetRuntime,
          assetEditor,
          assetCatalog,
          propSetRuntime,
          propSetEditor,
        ] = await Promise.all([
          readFile(
            path.join(resourceRoot, "Runtime/BaekhoMapAsset.cs"),
            "utf8",
          ),
          readFile(
            path.join(resourceRoot, "Editor/BaekhoMapAssetEditor.cs"),
            "utf8",
          ),
          readFile(
            path.join(resourceRoot, "Editor/BaekhoAssetCatalog.cs"),
            "utf8",
          ),
          readFile(path.join(resourceRoot, "Runtime/BaekhoPropSet.cs"), "utf8"),
          readFile(
            path.join(resourceRoot, "Editor/BaekhoPropSetEditor.cs"),
            "utf8",
          ),
        ]);
        const bundle = await createExportBundle(
          value,
          currentScan,
          importer,
          runtimeScript,
          markerScript,
          fixtureScript,
          catalogScript,
          wallModuleScript,
          wallGuide,
          {
            runtime: assetRuntime,
            editor: assetEditor,
            catalog: assetCatalog,
            propSetRuntime,
            propSetEditor,
          },
        );
        const result = await dialog.showSaveDialog(dialogParent(), {
          title: "Unity 프리팹 제작 번들 내보내기",
          defaultPath: "BaekhoMap.zip",
          filters: [{ name: "Unity import bundle", extensions: ["zip"] }],
          properties: ["showOverwriteConfirmation"],
        });
        if (result.canceled || !result.filePath) return null;
        await atomicWrite(result.filePath, bundle);
        return result.filePath;
      }),
    );
  }

  function createWindow(): void {
    window = new BrowserWindow({
      width: 1480,
      height: 980,
      minWidth: 1050,
      minHeight: 720,
      show: false,
      title: "Baekho Map Forge",
      backgroundColor: "#f1f2ee",
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(
          __dirname,
          options.integrated ? "integrated-preload.cjs" : "preload.cjs",
        ),
        contextIsolation: true,
        nodeIntegration: false,
        partition: options.integrated ? MAP_PARTITION : undefined,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        webviewTag: false,
      },
    });
    window.webContents.session.setPermissionRequestHandler(
      (_contents, _permission, callback) => callback(false),
    );
    window.webContents.session.setPermissionCheckHandler(() => false);
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    window.webContents.on("will-attach-webview", (event) =>
      event.preventDefault(),
    );
    window.webContents.on("will-prevent-unload", (event) => {
      if (!window || window.isDestroyed()) return;
      const response = dialog.showMessageBoxSync(window, {
        type: "warning",
        title: "Baekho Map Forge",
        buttons: ["취소", "닫기"],
        defaultId: 0,
        cancelId: 0,
        message: "저장되지 않은 맵·후보 또는 진행 중인 작업이 있습니다.",
        detail:
          "닫으면 저장하지 않은 편집 내용과 맵 후보가 사라지고 진행 중인 AI 요청이 취소됩니다. Unity에서 이미 시작한 프리팹 생성은 계속될 수 있으며, 다시 연결하면 같은 요청의 결과를 확인합니다. 보관할 후보는 후보 비교에서 선택한 맵 저장으로 저장하세요.",
      });
      // Electron's preventDefault overrides the renderer's unload prevention.
      if (response === 1) event.preventDefault();
    });
    window.once("ready-to-show", () => window?.show());
    window.on("closed", () => {
      router.close();
      void unity.close().catch(() => undefined);
      currentScan = null;
      window = null;
    });
    if (devUrl) void window.loadURL(devUrl);
    else void window.loadFile(productionPage);
  }

  function confirmDiscard(parent: BrowserWindow): boolean {
    return (
      dialog.showMessageBoxSync(parent, {
        type: "warning",
        title: "맵 제작",
        buttons: ["취소", "닫기"],
        defaultId: 0,
        cancelId: 0,
        message: "저장되지 않은 맵·후보 또는 진행 중인 작업이 있습니다.",
        detail:
          "닫으면 저장하지 않은 편집 내용과 맵 후보가 사라지고 진행 중인 AI 요청이 취소됩니다. Unity에서 이미 시작한 프리팹 생성은 계속될 수 있으며, 다시 연결하면 같은 요청의 결과를 확인합니다. 보관할 후보는 후보 비교에서 선택한 맵 저장으로 저장하세요.",
      }) === 1
    );
  }

  function startServices(): void {
    const sendProgress = (progress: GenerationProgress) => {
      const target = contents();
      if (target && trustedPage(target.getURL()))
        target.send(
          options.integrated
            ? "map-forge:generation-progress"
            : "baekho:generation-progress",
          progress,
        );
    };
    ai = new CodexService({
      dataDirectory: path.join(options.dataRoot, "codex"),
      onProgress: sendProgress,
    });
    claude = new ClaudeCodeService({
      dataDirectory: path.join(options.dataRoot, "claude-code"),
      onProgress: sendProgress,
      model: () => router.claudeModel(),
    });
    router = new AiRouter(ai, claude, options.dataRoot);
    routerReady = router.load();
    unity = new UnityBridgeService({
      dataDirectory: path.join(options.dataRoot, "unity"),
      resourceDirectory: path.join(options.resourceRoot, "unity-importer"),
    });
    if (!initialized) {
      registerHandlers();
      initialized = true;
    }
  }

  // Embedded mode: the same page and handlers, rendered as a view in the host window.
  function createView(): WebContentsView {
    const parent = options.host!();
    const created = new WebContentsView({
      webPreferences: {
        preload: path.join(__dirname, "integrated-preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        partition: MAP_PARTITION,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        webviewTag: false,
      },
    });
    const web = created.webContents;
    web.session.setPermissionRequestHandler((_c, _p, callback) => callback(false));
    web.session.setPermissionCheckHandler(() => false);
    web.setWindowOpenHandler(() => ({ action: "deny" }));
    web.on("will-navigate", (event) => event.preventDefault());
    web.on("will-attach-webview", (event) => event.preventDefault());
    web.on("will-prevent-unload", (event) => {
      if (parent.isDestroyed()) return;
      if (confirmDiscard(parent)) event.preventDefault();
      else {
        closeWaiter?.(false);
        closeWaiter = null;
      }
    });
    const storage = web.session;
    web.once("destroyed", () => {
      storage.flushStorageData();
      router.close();
      void unity.close().catch(() => undefined);
      currentScan = null;
      if (view === created) view = null;
      if (!parent.isDestroyed()) parent.contentView.removeChildView(created);
      closeWaiter?.(true);
      closeWaiter = null;
    });
    parent.contentView.addChildView(created);
    created.setVisible(false);
    void web.loadFile(productionPage);
    return created;
  }

  return {
    /** Embedded mode: shows the map inside the host window at the given rectangle. */
    show(bounds: Rectangle) {
      if (!view) {
        startServices();
        view = createView();
      }
      view.setBounds(bounds);
      view.setVisible(true);
      view.webContents.focus();
    },
    resize(bounds: Rectangle) {
      view?.setBounds(bounds);
    },
    hide() {
      view?.setVisible(false);
    },
    /** Embedded mode: runs a host-owned script in the map page (e.g. return to the first screen). */
    runInView(script: string): Promise<unknown> {
      if (!view || view.webContents.isDestroyed()) return Promise.resolve(undefined);
      return view.webContents.executeJavaScript(script, true);
    },
    /** Embedded mode: asks the page to unload; resolves false when the user keeps it open. */
    requestClose(): Promise<boolean> {
      if (!view || view.webContents.isDestroyed()) return Promise.resolve(true);
      return new Promise((resolve) => {
        closeWaiter = resolve;
        view!.setVisible(true);
        view!.webContents.close({ waitForBeforeUnload: true });
      });
    },
    open() {
      if (window && !window.isDestroyed()) {
        window.restore();
        window.show();
        window.focus();
        return;
      }
      startServices();
      createWindow();
    },
    isOpen: () =>
      Boolean(
        (window && !window.isDestroyed()) ||
          (view && !view.webContents.isDestroyed()),
      ),
    focus() {
      if (window && !window.isDestroyed()) {
        window.restore();
        window.show();
        window.focus();
      }
    },
    async shutdown() {
      router?.close();
      if (view && !view.webContents.isDestroyed()) view.webContents.close();
      for (const channel of channels) ipcMain.removeHandler(channel);
      await unity?.close();
    },
  };
}
