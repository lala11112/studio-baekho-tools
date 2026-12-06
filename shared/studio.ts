export type StudioTool =
  "map" | "modeling" | "combat" | "hit-timing" | "enemy" | "bgm" | "four-tiger-items";
export type StudioNativeTool = "map" | "combat" | "hit-timing" | "enemy";
export type StudioPage = "home" | "tools" | "runs" | "results" | "settings";
export interface StudioTarget {
  tool: StudioTool;
  projectId?: string;
  /** Combat project identity from the list snapshot; prevents stale cross-project links. */
  projectPath?: string;
  runId?: string;
  jobId?: string;
  tab?: string;
  create?: boolean;
}
export interface StudioEntry {
  id: string;
  tool: StudioTool;
  title: string;
  projectName: string;
  detail: string;
  status: string;
  tone: "neutral" | "active" | "review" | "success" | "error";
  updatedAt: string;
  target: StudioTarget;
}
export interface StudioSummary {
  version: string;
  projects: StudioEntry[];
  runs: StudioEntry[];
  results: StudioEntry[];
  combat: {
    projectName: string;
    projectPath: string;
    connected: boolean;
    running: boolean;
    generating: boolean;
    error: string;
  };
  hitTimer: {
    projectName: string;
    projectPath: string;
    connected: boolean;
    busy: boolean;
    error: string;
    experimental: true;
  };
  storage: {
    modeling: string;
    combat: string;
    hitTimer: string;
    fourTigerItems: string;
  };
  warnings: string[];
}
export interface StudioBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface StudioApi {
  summary(): Promise<StudioSummary>;
  checkUpdate(): Promise<import("../engine/update-check").UpdateCheck>;
  openReleasePage(url: string): Promise<void>;
  setTitleBar(surface: "canvas" | "panel"): Promise<void>;
  showCombat(bounds: StudioBounds, target?: StudioTarget): Promise<void>;
  hideCombat(): Promise<void>;
  resizeCombat(bounds: StudioBounds): Promise<void>;
  chooseCombatProject(): Promise<void>;
  showTool(
    tool: StudioNativeTool,
    bounds: StudioBounds,
    target?: StudioTarget,
  ): Promise<void>;
  hideTools(): Promise<void>;
  toolMain(tool: StudioNativeTool): Promise<void>;
  resizeTool(tool: StudioNativeTool, bounds: StudioBounds): Promise<void>;
  chooseHitTimerProject(): Promise<void>;
}
declare global {
  interface Window {
    studio: StudioApi;
  }
}
