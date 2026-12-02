import { contextBridge, ipcRenderer } from "electron";
import type { DesktopAPI } from "../src/shared/types";

const api: DesktopAPI = {
  getClaudeStatus: () => ipcRenderer.invoke("map-forge:claude-status"),
  selectClaudeExecutable: () => ipcRenderer.invoke("map-forge:claude-select"),
  getAiPreferences: () => ipcRenderer.invoke("map-forge:ai-preferences-get"),
  setAiPreferences: (preferences) =>
    ipcRenderer.invoke("map-forge:ai-preferences-set", preferences),
  getCodexStatus: () => ipcRenderer.invoke("map-forge:codex-status"),
  startCodexLogin: () => ipcRenderer.invoke("map-forge:codex-login"),
  selectCodexExecutable: () => ipcRenderer.invoke("map-forge:codex-select"),
  generateConcept: (settings, catalog, context) =>
    ipcRenderer.invoke(
      "map-forge:generate-concept",
      settings,
      catalog,
      context,
    ),
  generateImage: (settings, region, catalog, context) =>
    ipcRenderer.invoke(
      "map-forge:generate-image",
      settings,
      region,
      catalog,
      context,
    ),
  extractLayout: (settings, imageDataUrl, region, catalog) =>
    ipcRenderer.invoke(
      "map-forge:extract-layout",
      settings,
      imageDataUrl,
      region,
      catalog,
    ),
  generateLayout: (settings, region, catalog, context) =>
    ipcRenderer.invoke(
      "map-forge:generate-layout",
      settings,
      region,
      catalog,
      context,
    ),
  onGenerationProgress: (listener) => {
    const receive = (
      _event: Electron.IpcRendererEvent,
      progress: import("../src/shared/types").GenerationProgress,
    ) => listener(progress);
    ipcRenderer.on("map-forge:generation-progress", receive);
    return () => {
      ipcRenderer.removeListener("map-forge:generation-progress", receive);
    };
  },
  recordGenerationStage: (event) =>
    ipcRenderer.invoke("map-forge:generation-stage", event),
  cancelGeneration: () => ipcRenderer.invoke("map-forge:cancel-generation"),
  scanProject: () => ipcRenderer.invoke("map-forge:scan-project"),
  importPropCatalog: () => ipcRenderer.invoke("map-forge:import-prop-catalog"),
  importUnityAssetCatalog: (endpoint) =>
    ipcRenderer.invoke("map-forge:import-unity-asset-catalog", endpoint),
  saveProject: (project) =>
    ipcRenderer.invoke("map-forge:save-project", project),
  saveProjects: (projects) =>
    ipcRenderer.invoke("map-forge:save-projects", projects),
  openProject: () => ipcRenderer.invoke("map-forge:open-project"),
  openComparisonProject: () =>
    ipcRenderer.invoke("map-forge:open-comparison-project"),
  saveRecovery: (project, id) =>
    ipcRenderer.invoke("map-forge:save-recovery", project, id),
  loadRecovery: (id) => ipcRenderer.invoke("map-forge:load-recovery", id),
  listRecoveries: () => ipcRenderer.invoke("map-forge:list-recoveries"),
  removeRecovery: (id) => ipcRenderer.invoke("map-forge:remove-recovery", id),
  exportBundle: (project) =>
    ipcRenderer.invoke("map-forge:export-bundle", project),
  getUnityStatus: (endpoint) =>
    ipcRenderer.invoke("map-forge:unity-status", endpoint),
  prepareUnityIntegration: (endpoint) =>
    ipcRenderer.invoke("map-forge:unity-prepare", endpoint),
  startUnityServer: (endpoint) =>
    ipcRenderer.invoke("map-forge:unity-start-server", endpoint),
  startUnityPrefabBuild: (project, endpoint) =>
    ipcRenderer.invoke("map-forge:unity-build-start", project, endpoint),
  getUnityPrefabBuild: (requestId) =>
    ipcRenderer.invoke("map-forge:unity-build-status", requestId),
  abandonUnityPrefabBuild: (requestId) =>
    ipcRenderer.invoke("map-forge:unity-build-abandon", requestId),
};

contextBridge.exposeInMainWorld("baekho", Object.freeze(api));
