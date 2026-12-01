import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { version as appVersion } from "../package.json";
import {
  Box,
  Boxes,
  Check,
  ChevronRight,
  CircleHelp,
  Clock,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Folder,
  FolderOpen,
  ImagePlus,
  Layers3,
  Link,
  LoaderCircle,
  Lock,
  Plus,
  RefreshCw,
  Scissors,
  Settings,
  ShieldCheck,
  Sparkles,
  Unlock,
  Upload,
  X,
  Workflow,
  Play,
  Trash2,
  Pencil,
  ArrowUpRight,
  Save,
  AlertTriangle,
  CheckCircle2,
} from "lucide-react";
import type {
  AppState,
  Asset,
  Command,
  Generation,
  Job,
  Part,
  Project,
  Quote,
  Settings as SettingsType,
} from "../shared/types";
import { Viewport } from "./Viewport";
import { CropEditor } from "./CropEditor";
import { AssetWorkbench } from "./AssetWorkbench";
import { GraphicsStudio } from "./GraphicsStudio";
import { nextProjectName } from "./graphics/object-status";
import { ProjectPicker } from "./graphics/ProjectPicker";
import { UndoToast, useUndoToast } from "./UndoToast";
import "./app-guidance.css";
import { catalog } from "../shared/catalog";
import {
  TripoStudio,
  RequestOptions,
  operationLabels,
  canPreview,
  Seg,
  Switch,
  Advanced,
  PresetChips,
  modelPresets,
} from "./TripoStudio";
import "./partsmith-embedded.css";
import "./partsmith-v2.css";
import "./manual-v2.css";
const steps = [
  ["graphics", "Unity 그래픽 제작", Boxes],
  ["workbench", "단계별 에셋 제작", Workflow],
  ["studio", "Tripo 작업실", Sparkles],
  ["image", "이미지 스튜디오", ImagePlus],
  ["parts", "파츠 준비", Scissors],
  ["assembly", "조립 작업실", Boxes],
  ["rig", "리깅 · 애니메이션", Workflow],
  ["unity", "Unity로 보내기", Box],
] as const;
const editPresets = [
  ["배경 정리", "배경을 깨끗한 단색으로 바꾸기"],
  ["정면 T포즈", "정면 T 포즈로 바꾸기"],
  ["색 바꾸기", "의상 색을 푸른색 계열로 바꾸기"],
  ["디테일", "의상과 소품 디테일을 더 선명하게"],
] as const;
const labels: Record<string, string> = {
  queued: "대기",
  submitting: "제출 중",
  running: "진행 중",
  success: "완료",
  failed: "실패",
  submission_unknown: "제출 확인 필요",
  paused: "추적 중지",
  cancelled: "원격 취소",
  cancelled_local: "제출 전 취소",
};
function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: string;
}) {
  return <span className={`badge ${tone}`}>{children}</span>;
}
function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}
function Empty({
  icon: Icon = Box,
  title,
  children,
}: {
  icon?: typeof Box;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Icon size={28} />
      </div>
      <h3>{title}</h3>
      {typeof children === "string" ? <p>{children}</p> : children}
    </div>
  );
}
function AssetImage({ p, a }: { p: Project; a?: Asset }) {
  return a ? (
    <img
      className="asset-image"
      src={window.desktop.assetUrl(p.id, a.file)}
      alt={a.label}
    />
  ) : (
    <div className="asset-placeholder">
      <ImagePlus size={24} />
    </div>
  );
}
export interface AppProps {
  embedded?: boolean;
  navigation?: {
    key: number;
    projectId?: string;
    tab?: string;
    create?: boolean;
  };
  onLocation?: (location: { tab: string; projectName?: string; projectId?: string }) => void;
}

export function App({ embedded = false, navigation, onLocation }: AppProps = {}) {
  const appliedNavigation = useRef<number | undefined>(undefined);
  const [state, setState] = useState<AppState>(),
    [id, setId] = useState(""),
    [tab, setTab] = useState("home"),
    [partId, setPartId] = useState(""),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [error, setError] = useState(""),
    [quote, setQuote] = useState<Quote>(),
    [accepted, setAccepted] = useState(false),
    [create, setCreate] = useState(false),
    [name, setName] = useState("새 캐릭터 01"),
    [renameTarget, setRenameTarget] = useState<{ id: string; name: string }>(),
    projectToast = useUndoToast(),
    [demo, setDemo] = useState(false);
  const [entryIntent, setEntryIntent] = useState<{
    id: number;
    kind: "new" | "import" | "resume";
  }>();
  const [projectIntent, setProjectIntent] = useState<"new" | "import">();
  const [settingsReturn, setSettingsReturn] = useState("home");
  const [settingsProvider, setSettingsProvider] = useState<
    "tripo" | "fal" | "openai"
  >();
  function openSettings(provider?: "tripo" | "fal" | "openai") {
    if (tab !== "settings") setSettingsReturn(tab);
    setSettingsProvider(provider);
    setTab("settings");
  }
  function enterProject(project: Project, kind: "new" | "import" | "resume") {
    open(project);
    setTab("graphics");
    setEntryIntent({ id: Date.now(), kind });
    setProjectIntent(undefined);
  }
  function openCreate() {
    setName(nextProjectName((state?.projects ?? []).map((project) => project.name), "새 프로젝트"));
    setDemo(false);
    setCreate(true);
  }
  function begin(kind: "new" | "import") {
    if (p) enterProject(p, kind);
    else setProjectIntent(kind);
  }
  const [prompt, setPrompt] = useState<string>(modelPresets[0][1]),
    [model, setModel] = useState(catalog.image[0].id),
    [size, setSize] = useState("2K"),
    [count, setCount] = useState(1),
    [edit, setEdit] = useState(false),
    [model3d, setModel3d] = useState(catalog.model[0].id),
    [preview, setPreview] = useState(""),
    [remoteId, setRemoteId] = useState("");
  // The main process answers {unchanged:true} when nothing changed since `revision`,
  // so the 2.5s poll no longer re-renders the whole studio while idle.
  const stateRevision = useRef<string | undefined>(undefined);
  const refresh = useCallback(async () => {
    if (!window.desktop) return;
    const next = await window.desktop.call<AppState & { unchanged?: boolean; revision?: string }>({ type: "state", since: stateRevision.current });
    if (next?.unchanged) return;
    stateRevision.current = typeof next?.revision === "string" ? next.revision : undefined;
    setState(next);
  }, []);
  const [backup, setBackup] = useState<{ done: number; total: number }>();
  useEffect(() => window.desktop?.onEvent?.((event) => {
    if (event.type === "backup-progress") setBackup(event.final ? undefined : { done: event.done, total: event.total });
  }), []);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 2500);
    return () => clearInterval(timer);
  }, [refresh]);
  useEffect(() => {
    if (!state || !navigation || appliedNavigation.current === navigation.key)
      return;
    appliedNavigation.current = navigation.key;
    const target = navigation.projectId
      ? state.projects.find((project) => project.id === navigation.projectId)
      : undefined;
    if (navigation.projectId && !target) {
      setId("");
      setPartId("");
      setPreview("");
      setTab("home");
      setError(
        "요청한 프로젝트를 찾을 수 없습니다. 프로젝트 목록에서 다시 선택하거나 ‘프로젝트 열기’로 저장 폴더를 불러오세요.",
      );
      return;
    }
    if (target && target.id !== id) {
      setId(target.id);
      setPartId(target.parts[0]?.id ?? "");
      setPreview("");
    }
    const requestedTab = navigation.tab;
    if (
      requestedTab &&
      (requestedTab === "home" ||
        requestedTab === "settings" ||
        steps.some(([key]) => key === requestedTab))
    ) {
      if (
        requestedTab !== "home" &&
        requestedTab !== "settings" &&
        !target &&
        !state.projects.some((project) => project.id === id)
      ) {
        setTab("home");
        setError(
          "제작할 프로젝트를 먼저 선택하거나 새 프로젝트를 만들어 주세요.",
        );
      } else {
        setTab(requestedTab);
        setError("");
      }
    } else if (requestedTab) {
      setTab("home");
      setError(
        "요청한 제작 화면을 찾을 수 없습니다. 프로젝트를 다시 선택해 주세요.",
      );
    } else if (target) {
      setTab(target.demo ? "assembly" : "graphics");
      setError("");
    }
    if (navigation.create) {
      setName(nextProjectName(state.projects.map((project) => project.name), "새 프로젝트"));
      setCreate(true);
    }
  }, [navigation, state, id]);
  const headerProject = state?.projects.find((item) => item.id === id);
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  useEffect(() => { setHeaderSlot(embedded && tab === "graphics" && headerProject ? document.getElementById("bkh-header-slot") : null); }, [embedded, tab, headerProject?.id]);
  const inHeader = (node: ReactNode) => headerSlot ? createPortal(<div className="app partsmith-host ps-header-portal">{node}</div>, headerSlot) : node;
  const p = state?.projects.find((p) => p.id === id),
    part = p?.parts.find((x) => x.id === partId) ?? p?.parts[0];
  useEffect(() => {
    onLocation?.({ tab, projectName: p?.name, projectId: p?.id });
  }, [onLocation, tab, p?.name, p?.id]);
  // Stable props for the memoized GraphicsStudio: unrelated App renders (toasts, other tabs) skip it.
  const runRef = useRef(run);
  const lastRunError = useRef("");
  runRef.current = run;
  const openSettingsRef = useRef(openSettings);
  openSettingsRef.current = openSettings;
  const graphicsProjectId = p?.id;
  const graphicsAction = useCallback(async (action: import("../shared/graphics").GraphicsAction) => {
    lastRunError.current = "";
    const result = await runRef.current({ type: "graphics.action", id: graphicsProjectId!, action });
    if (!result)
      throw new Error(
        lastRunError.current || "그래픽 요청을 완료하지 못했습니다. 표시된 오류를 확인하세요. 다음 작업은 시작하지 않았습니다.",
      );
    return result;
  }, [graphicsProjectId]);
  const graphicsEntryHandled = useCallback(() => setEntryIntent(undefined), []);
  const graphicsOpenSettings = useCallback((provider?: "tripo" | "fal" | "openai") => openSettingsRef.current(provider), []);
  const graphicsExport = useCallback(() => {
    if (graphicsProjectId) void runRef.current({ type: "project.export", id: graphicsProjectId }, "프로젝트 백업을 저장했습니다.");
  }, [graphicsProjectId]);
  async function run<T = any>(
    c: Command,
    success?: string,
  ): Promise<T | undefined> {
    setError("");
    setBusy(true);
    try {
      const result = await window.desktop.call<T>(c);
      await refresh();
      if (success) setMessage(success);
      return result;
    } catch (e) {
      lastRunError.current = e instanceof Error ? e.message : "작업 실패";
      setError(lastRunError.current);
      // A rejected command may still have persisted a failed/cancelled job.
      // Refresh immediately so the panel does not retain its earlier running state.
      try {
        await refresh();
      } catch {
        /* Keep the original action error visible. */
      }
      return undefined;
    } finally {
      setBusy(false);
    }
  }
  /* 현재 프로젝트 선택만 푼다(데이터는 그대로). 홈의 시작 카드가 다시 프로젝트를 묻는다. */
  function closeProject() {
    setEntryIntent(undefined);
    setId("");
    setPartId("");
    setPreview("");
    setTab("home");
  }
  function open(p: Project) {
    setEntryIntent(undefined);
    setId(p.id);
    setPartId(p.parts[0]?.id ?? "");
    setTab(p.demo ? "assembly" : "graphics");
    setPreview("");
  }
  async function deleteProject(project: Project) {
    const result = await run<{ deleted: boolean }>({
      type: "project.delete",
      id: project.id,
    });
    if (!result?.deleted) return;
    if (id === project.id) {
      setId("");
      setPartId("");
      setTab("home");
      setPreview("");
      setRemoteId("");
    }
    if (id === project.id || quote?.projectId === project.id) {
      setQuote(undefined);
      setAccepted(false);
    }
    setMessage(`“${project.name}” 프로젝트를 삭제했습니다.`);
  }
  async function request(r: Generation) {
    if (!p) return;
    const q = await run<Quote>({
      type: "generation.quote",
      id: p.id,
      request: r,
    });
    if (q) {
      setAccepted(false);
      setQuote(q);
    }
  }
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(""), 5000);
    return () => clearTimeout(t);
  }, [message]);
  useEffect(() => {
    if (tab !== "unity" || !id) return;
    const t = setInterval(() => {
      void window.desktop
        .call({ type: "unity.result", id })
        .then(refresh)
        .catch(() => {});
    }, 3000);
    return () => clearInterval(t);
  }, [tab, id, refresh]);
  if (!window.desktop)
    return (
      <div
        className={embedded ? "standalone partsmith-embedded" : "standalone"}
      >
        <h1>Partsmith</h1>
        <p>로컬 기능은 Electron 앱에서 실행됩니다.</p>
        <code>npm run dev</code>
      </div>
    );
  if (!state)
    return (
      <div
        className={embedded ? "standalone partsmith-embedded" : "standalone"}
      >
        <LoaderCircle className="spin" />
        <p>제작실을 여는 중…</p>
      </div>
    );
  const selectedImage = p?.assets.find((a) => a.id === p.selectedImageId);
  const latest = p?.builds.at(-1);
  const currentBuild = latest && latest.revision === p?.revision;
  const patchPart = (patch: Partial<Part>) =>
    p &&
    part &&
    void run({ type: "part.update", id: p.id, partId: part.id, patch });
  const headerTitle =
    tab === "home"
      ? "프로젝트"
      : tab === "settings"
        ? "연결 설정"
        : (steps.find((s) => s[0] === tab)?.[1] ?? "제작실");
  const continueProject =
    p ??
    [...state.projects].sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt),
    )[0];
  const pendingGraphicsTask = (projectId?: string) => {
    const workspace = state.graphicsWorkspaces?.find(
      (workspace) => workspace.projectId === projectId,
    );
    const task =
      [...(workspace?.tasks ?? [])]
        .reverse()
        .find((task) =>
          ["running", "awaiting_approval", "submission_unknown"].includes(
            task.status,
          ),
        ) ??
      [...(workspace?.tasks ?? [])]
        .reverse()
        .find(
          (task) =>
            task.status === "failed" ||
            (task.status === "review" &&
              task.outputVersionIds.some(
                (id) =>
                  !Object.values(
                    workspace?.objects.find(
                      (object) => object.id === task.objectId,
                    )?.accepted ?? {},
                  ).includes(id),
              )),
        );
    return { workspace, task };
  };
  /** Last activity: the project record or its newest graphics task, whichever is later. */
  const projectActivity = (project: Project) => {
    const workspace = state.graphicsWorkspaces?.find((item) => item.projectId === project.id);
    return [project.updatedAt, ...(workspace?.tasks ?? []).map((task) => task.updatedAt)].reduce((a, b) => (b > a ? b : a), "");
  };
  /** 3D 모델링 summary for the home card: live objects and the first adopted design image. */
  const projectGraphics = (projectId: string) => {
    const workspace = state.graphicsWorkspaces?.find((item) => item.projectId === projectId);
    const objects = workspace?.objects.filter((object) => !object.trashedAt) ?? [];
    let cover: string | undefined;
    for (const object of objects) {
      const version = workspace!.versions.find((item) => item.id === object.accepted["design:main"] && item.role === "design");
      cover = version?.files.find((file) => /\.(png|jpe?g|webp)$/i.test(file.path))?.path;
      if (cover) break;
    }
    return { objects: objects.length, cover };
  };
  const taskStatusLabels: Record<string, string> = {
    running: "제작 진행 중",
    awaiting_approval: "입력·비용 확인 대기",
    submission_unknown: "기존 제출 확인 필요",
    failed: "오류·복구 확인",
    review: "새 결과 확인 대기",
  };
  const { workspace: continueWorkspace, task: continueTask } =
    pendingGraphicsTask(continueProject?.id);
  const continueStatus = continueTask
    ? taskStatusLabels[continueTask.status]
    : "저장한 설정에서 계속하기";
  const continueCover = continueProject?.selectedImageId
    ? continueProject.assets.find(
        (asset) => asset.id === continueProject.selectedImageId,
      )
    : undefined;
  return (
    <div
      className={`app guided-shell ${tab === "graphics" ? "graphics-shell" : ""} ${embedded ? `partsmith-host ${tab === "graphics" && p ? "partsmith-embedded-dark" : "partsmith-embedded"}` : ""}`}
    >
      {!embedded && (
        <aside className="sidebar">
          <button className="brand" onClick={() => setTab("home")}>
            <div className="brand-mark">
              <Boxes size={24} />
            </div>
            <span>
              partsmith<small>Unity 그래픽 제작</small>
            </span>
          </button>
          <div className="workspace-label">
            작업 공간 <Badge>로컬</Badge>
          </div>
          <button
            className={`nav ${tab === "home" ? "selected" : ""}`}
            onClick={() => setTab("home")}
          >
            <Folder size={18} /> 모든 프로젝트
          </button>
          <div className="nav-label">에셋 제작</div>
          <button
            disabled={!p}
            onClick={() => setTab("graphics")}
            className={`nav ${tab === "graphics" ? "selected" : ""}`}
          >
            <Workflow size={18} />
            <span>Unity 그래픽 제작</span>
          </button>
          {p?.demo && (
            <button
              onClick={() => setTab("assembly")}
              className={`nav ${tab === "assembly" ? "selected" : ""}`}
            >
              <Boxes size={18} />
              <span>데모 조립</span>
            </button>
          )}
          <div className="sidebar-bottom">
            <div className="local-note">
              <ShieldCheck size={18} />
              <div>
                내 컴퓨터에 저장<small>키는 프로젝트와 별도 보관</small>
              </div>
            </div>
            <button
              className={`nav ${tab === "settings" ? "selected" : ""}`}
              onClick={() => openSettings()}
            >
              <Settings size={18} /> 연결 설정
              <span
                className={`connection-dot ${state.key.configured ? "online" : ""}`}
              />
            </button>
            <div className="version">
              개발 버전 <span>v{appVersion}</span>
            </div>
          </div>
        </aside>
      )}
      <div className="app-body">
        {embedded ? inHeader(
          <header className="ps-toolbar">
            <div className="ps-project-row">
              <ProjectPicker
                projects={state.projects}
                currentId={p?.id ?? ""}
                activity={projectActivity}
                meta={(project) => {
                  const graphics = projectGraphics(project.id);
                  return `오브젝트 ${graphics.objects} · ${new Date(projectActivity(project)).toLocaleDateString("ko-KR", { month: "long", day: "numeric" })}`;
                }}
                onPick={open}
                onNew={openCreate}
                onRename={(project) => setRenameTarget({ id: project.id, name: project.name })}
              />
            {/* 도구 탭과 '선택 해제 ✕'는 없앴다: 프로젝트를 고르면 바로 제작 화면, 목록은 상단 "3D 모델링"으로 간다. */}
            {p?.demo && (
              <button
                type="button"
                className={`ps-demo-tab${tab === "assembly" ? " selected" : ""}`}
                aria-current={tab === "assembly" ? "page" : undefined}
                onClick={() => setTab(tab === "assembly" ? "graphics" : "assembly")}
              >
                <Boxes size={15} /> 데모 조립
              </button>
            )}
              <div className="ps-project-actions">
                <button
                  type="button"
                  className={`ps-settings-button${tab === "settings" ? " selected" : ""}`}
                  aria-current={tab === "settings" ? "page" : undefined}
                  title={state.key.configured ? "Tripo API 키 설정됨" : "Tripo API 미연결"}
                  onClick={() => (tab === "settings" ? setTab(p ? "graphics" : "home") : openSettings())}
                >
                  <Settings size={15} /> 연결 설정
                  <span aria-hidden="true" className={`ps-connection-dot ${state.key.configured ? "online" : ""}`} />
                </button>
                <button
                  title="프로젝트 폴더 열기"
                  aria-label="프로젝트 폴더 열기"
                  onClick={() => run({ type: "folder.open", id: p?.id })}
                >
                  <FolderOpen size={16} />
                </button>
                <button className="primary" onClick={openCreate}>
                  <Plus size={16} /> 새 프로젝트
                </button>
              </div>
            </div>
          </header>
        ) : (
          <header className="topbar">
            <div className="breadcrumbs">
              <button
                className="shell-home"
                onClick={() => setTab("home")}
                aria-label="Partsmith 홈"
              >
                partsmith
              </button>
              <select
                aria-label="현재 프로젝트"
                value={id}
                onChange={(event) => {
                  const project = state.projects.find(
                    (item) => item.id === event.target.value,
                  );
                  if (project) open(project);
                }}
              >
                <option value="" disabled>
                  프로젝트 선택
                </option>
                {state.projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
              {p && (
                <button
                  type="button"
                  className="ps-clear-x"
                  aria-label="프로젝트 선택 해제"
                  title="선택 해제"
                  onClick={closeProject}
                >
                  <X size={14} />
                </button>
              )}
              <span>작업 공간</span>
              <ChevronRight size={13} />
              <button onClick={() => setTab("home")}>
                {p?.name ?? "프로젝트"}
              </button>
              {p && (
                <>
                  <ChevronRight size={13} />
                  <span>{headerTitle}</span>
                </>
              )}
            </div>
            <div className="top-actions">
              <small className="shell-version">v{appVersion}</small>
              <span className="saved">
                <span className="status-dot" /> 로컬 자동 저장
              </span>
              <button
                title="프로젝트 폴더 열기"
                onClick={() => run({ type: "folder.open", id: p?.id })}
              >
                <FolderOpen size={17} />
              </button>
              <button
                className="avatar"
                aria-label="연결 설정 열기"
                title="연결 설정"
                onClick={() => openSettings()}
              >
                <Settings size={16} />
              </button>
            </div>
          </header>
        )}
        {error && (
          <div role="alert" className="banner error">
            <AlertTriangle size={17} />
            <span>{error}</span>
            <button aria-label="닫기" onClick={() => setError("")}>
              <X size={16} />
            </button>
          </div>
        )}
        {message && (
          <div role="status" className="toast">
            <CheckCircle2 size={17} />
            {message}
          </div>
        )}
        {busy && (
          <div className="busy">
            <LoaderCircle className="spin" size={14} />{" "}
            {backup ? `백업 중 ${backup.done}/${backup.total}` : "작업 처리 중"}
          </div>
        )}
        {tab === "home" && (
          <main className="home page">
            {!embedded && (
              <div className="page-heading">
                <div>
                  <h1>프로젝트</h1>
                  <p>
                    Unity에 사용할 오브젝트와 제작 결과를 프로젝트별로
                    관리하세요.
                  </p>
                </div>
                <button className="primary" onClick={openCreate}>
                  <Plus size={17} /> 새 프로젝트
                </button>
              </div>
            )}
            <section className="home-start" aria-label="제작 시작">
              <div className="home-start-actions">
                <button
                  className="start-card primary"
                  onClick={() => begin("new")}
                >
                  <span className="start-card-icon" aria-hidden="true">
                    <Plus size={24} />
                  </span>
                  <span className="start-card-text">
                    <strong>새 오브젝트 만들기</strong>
                  </span>
                </button>
                <button className="start-card" onClick={() => begin("import")}>
                  <span className="start-card-icon" aria-hidden="true">
                    <Upload size={24} />
                  </span>
                  <span className="start-card-text">
                    <strong>이미지·모델로 시작</strong>
                  </span>
                </button>
                <button
                  className="start-card"
                  disabled={!state.projects.length}
                  onClick={() => {
                    const recent =
                      p ??
                      [...state.projects].sort((a, b) =>
                        b.updatedAt.localeCompare(a.updatedAt),
                      )[0];
                    if (recent) enterProject(recent, "resume");
                  }}
                >
                  <span
                    className={`start-card-icon ${continueCover ? "has-cover" : ""}`}
                    aria-hidden="true"
                  >
                    {continueProject && continueCover ? (
                      <AssetImage p={continueProject} a={continueCover} />
                    ) : (
                      <Clock size={24} />
                    )}
                  </span>
                  <span className="start-card-text">
                    <strong>마지막 작업 이어하기</strong>
                    <span>
                      {continueProject?.name ?? "아직 저장한 작업이 없어요"}
                    </span>
                    {continueProject && (
                      <small>
                        {continueTask &&
                          continueWorkspace?.objects.find(
                            (object) => object.id === continueTask.objectId,
                          )?.name}{" "}
                        · {continueStatus}
                      </small>
                    )}
                  </span>
                </button>
              </div>
            </section>
            <div className="section-title">
              <h2>
                내 프로젝트 <small>{state.projects.length}</small>
              </h2>
              <button
                onClick={async () => {
                  const p = await run<Project>({ type: "project.open" });
                  if (p) open(p);
                }}
              >
                <FolderOpen size={16} /> 불러오기
              </button>
            </div>
            <div className="project-grid">
              {[...state.projects].sort((a, b) => projectActivity(b).localeCompare(projectActivity(a))).map((project, index) => {
                const graphics = projectGraphics(project.id);
                const running =
                  project.jobs.some((job) =>
                    ["queued", "submitting", "running"].includes(job.status),
                  ) ||
                  state.workbenches?.some(
                    (workbench) =>
                      workbench.projectId === project.id &&
                      workbench.jobs.some((job) => job.status === "running"),
                  ) ||
                  state.productionRuns?.some(
                    (production) =>
                      production.projectId === project.id &&
                      (production.status === "running" ||
                        production.stages.some(
                          (stage) => stage.status === "running",
                        )),
                  );
                const pendingTask = pendingGraphicsTask(project.id).task;
                const statusTone = pendingTask
                  ? pendingTask.status === "running"
                    ? "running"
                    : pendingTask.status === "failed"
                      ? "error"
                      : "review"
                  : running
                    ? "running"
                    : undefined;
                const statusLabel = pendingTask
                  ? taskStatusLabels[pendingTask.status]
                  : running
                    ? "제작 진행 중"
                    : undefined;
                return (
                  <article
                    className="project-card"
                    key={project.id}
                    data-testid="project-card"
                    data-project-id={project.id}
                    style={{
                      animationDelay: `${Math.min(index, 8) * 0.05}s`,
                    }}
                  >
                    <button
                      type="button"
                      className="project-open"
                      data-testid="project-open"
                      data-project-id={project.id}
                      aria-label={`${project.name} 프로젝트 열기`}
                      onClick={() => open(project)}
                    >
                      <div className="project-cover">
                        {graphics.cover ? (
                          <img className="asset-image" src={window.desktop.assetUrl(project.id, graphics.cover)} alt="" />
                        ) : project.selectedImageId ? (
                          <AssetImage
                            p={project}
                            a={project.assets.find(
                              (a) => a.id === project.selectedImageId,
                            )}
                          />
                        ) : (
                          <Boxes size={52} strokeWidth={1} />
                        )}
                        {(project.demo || !embedded) && (
                          <Badge tone={project.demo ? "amber" : "neutral"}>
                            {project.demo ? "데모" : "개인"}
                          </Badge>
                        )}
                      </div>
                      <div className="project-meta">
                        <h3>{project.name}</h3>
                        {statusLabel && (
                          <span
                            className="ps-project-status"
                            data-tone={statusTone}
                          >
                            {statusLabel}
                          </span>
                        )}
                        <p
                          title={`최근 작업 ${new Date(projectActivity(project)).toLocaleString("ko-KR")}`}
                        >
                          {project.demo && !graphics.objects
                            ? `파츠 ${project.parts.length}개 · 에셋 ${project.assets.length}개`
                            : `오브젝트 ${graphics.objects}개 · ${new Date(projectActivity(project)).toLocaleDateString("ko-KR")}`}
                        </p>
                      </div>
                    </button>
                    <button
                      type="button"
                      className="project-rename"
                      data-testid="project-rename"
                      data-project-id={project.id}
                      aria-label={`${project.name} 이름 바꾸기`}
                      title="이름 바꾸기"
                      disabled={busy}
                      onClick={() => setRenameTarget({ id: project.id, name: project.name })}
                    >
                      <Pencil size={15} />
                    </button>
                    <button
                      type="button"
                      className="project-delete"
                      data-testid="project-delete"
                      data-project-id={project.id}
                      aria-label={`${project.name} 프로젝트 삭제`}
                      title={
                        running
                          ? "프로젝트 작업이 진행 중이라 삭제할 수 없습니다."
                          : busy
                            ? "작업 처리 후 삭제할 수 있습니다."
                            : "프로젝트 삭제"
                      }
                      disabled={busy || Boolean(running)}
                      onClick={() => void deleteProject(project)}
                    >
                      <Trash2 size={16} />
                    </button>
                  </article>
                );
              })}
              {(!embedded || state.projects.length === 0) && (
                <button
                  className="new-project"
                  onClick={openCreate}
                >
                  <Plus size={24} />
                  <span>새 프로젝트</span>
                </button>
              )}
            </div>
          </main>
        )}
        {p && tab !== "home" && tab !== "settings" && (
          <>
            {tab !== "graphics" && (
              <div
                className={`stage-heading ${embedded ? "ps-stage-compact" : ""}`}
              >
                <div>
                  {embedded ? (
                    p.demo && <Badge tone="amber">데모</Badge>
                  ) : (
                    <h1>
                      {headerTitle}
                      {p.demo && <Badge tone="amber">데모</Badge>}
                    </h1>
                  )}
                </div>
                <div className="stage-actions">
                  <Badge>{p.style}</Badge>
                  <button
                    title="프로젝트 백업"
                    onClick={() =>
                      run(
                        { type: "project.export", id: p.id },
                        "프로젝트 백업을 저장했습니다.",
                      )
                    }
                  >
                    <Download size={16} />
                  </button>
                  {tab === "assembly" && (
                    <button
                      className="primary"
                      onClick={() =>
                        run(
                          {
                            type: "assembly.save",
                            id: p.id,
                            name: `조합 ${p.assemblies.length + 1}`,
                          },
                          "파츠 조합을 저장했습니다.",
                        )
                      }
                    >
                      <Save size={15} /> 조합 저장
                    </button>
                  )}
                </div>
              </div>
            )}
            {tab === "graphics" && (
              <GraphicsStudio
                key={p.id}
                project={p}
                workspace={state.graphicsWorkspaces?.find(
                  (w) => w.projectId === p.id,
                )}
                busy={busy}
                onAction={graphicsAction}
                entryIntent={entryIntent}
                onEntryHandled={graphicsEntryHandled}
                onOpenSettings={graphicsOpenSettings}
                onExportProject={graphicsExport}
              />
            )}
            {tab === "workbench" && (
              <AssetWorkbench
                key={p.id}
                project={p}
                workbench={(state.workbenches ?? []).find(
                  (w) => w.projectId === p.id,
                )}
                legacyRuns={(state.productionRuns ?? []).filter(
                  (r) => r.projectId === p.id,
                )}
                run={run}
                busy={busy}
              />
            )}
            {tab === "studio" && (
              <TripoStudio
                key={p.id}
                project={p}
                request={request}
                run={run}
                busy={busy}
                navigate={setTab}
              />
            )}
            {tab === "image" && (
              <main className="image-layout">
                <section className="image-main">
                  <div className="image-display">
                    {selectedImage ? (
                      <AssetImage p={p} a={selectedImage} />
                    ) : (
                      <Empty icon={ImagePlus} title="레퍼런스 이미지 없음">
                        <button
                          onClick={() =>
                            run({
                              type: "asset.import",
                              id: p.id,
                              kind: "image",
                            })
                          }
                        >
                          <Upload size={15} /> 이미지 가져오기
                        </button>
                      </Empty>
                    )}
                    {selectedImage && (
                      <Badge>
                        {selectedImage.origin === "tripo"
                          ? "Tripo 생성"
                          : selectedImage.origin === "demo"
                            ? "데모"
                            : "로컬 이미지"}{" "}
                        · {selectedImage.label}
                      </Badge>
                    )}
                  </div>
                  <div className="candidate-heading">
                    <h3>
                      후보{" "}
                      <small>
                        {
                          p.assets.filter(
                            (a) => a.kind === "image" && a.origin !== "crop",
                          ).length
                        }
                      </small>
                    </h3>
                    <button
                      onClick={() =>
                        run({ type: "asset.import", id: p.id, kind: "image" })
                      }
                    >
                      <Upload size={14} /> 가져오기
                    </button>
                  </div>
                  <div className="image-candidates">
                    {p.assets
                      .filter((a) => a.kind === "image" && a.origin !== "crop")
                      .map((a) => (
                        <button
                          key={a.id}
                          className={`image-card ${a.id === p.selectedImageId ? "active" : ""}`}
                          onClick={() =>
                            run({
                              type: "image.select",
                              id: p.id,
                              assetId: a.id,
                            })
                          }
                        >
                          <AssetImage p={p} a={a} />
                          <span>
                            {a.parentId ? "수정본" : "원본"} · {a.label}
                          </span>
                          {a.id === p.selectedImageId && <Check size={16} />}
                        </button>
                      ))}
                  </div>
                </section>
                <aside className="inspector wide ps-inspector-flow">
                  <div className="segmented fill ui-seg" role="group" aria-label="이미지 작업">
                    <button
                      className={!edit ? "active" : ""}
                      aria-pressed={!edit}
                      onClick={() => {
                        setEdit(false);
                        if (editPresets.some(([, t]) => t === prompt))
                          setPrompt(modelPresets[0][1]);
                      }}
                    >
                      새 이미지
                    </button>
                    <button
                      className={edit ? "active" : ""}
                      aria-pressed={edit}
                      onClick={() => {
                        setEdit(true);
                        if (modelPresets.some(([, t]) => t === prompt))
                          setPrompt(editPresets[0][1]);
                      }}
                      disabled={!selectedImage}
                    >
                      수정
                    </button>
                  </div>
                  <PresetChips
                    label={edit ? "수정 내용" : "만들 대상"}
                    presets={edit ? editPresets : modelPresets}
                    value={prompt}
                    onPick={setPrompt}
                  />
                  <Seg
                      label="해상도"
                      value={size}
                      onChange={setSize}
                      options={catalog.image
                        .find((m) => m.id === model)!
                        .sizes.map((s) => [s, s] as const)}
                    />
                  {!edit && (
                    <Seg
                      label="후보 수"
                      value={count}
                      onChange={setCount}
                      options={[1, 2, 3, 4].map((c) => [c, `${c}개`] as const)}
                    />
                  )}
                  <Advanced>
                    <Field label={edit ? "수정 프롬프트" : "캐릭터 프롬프트"}>
                      <textarea
                        value={prompt}
                        onChange={(e) => setPrompt(e.target.value)}
                        placeholder="예: 짧은 민트색 머리의 탐험가, 정면 T 포즈, 단색 배경, 스타일라이즈드 3D 게임 캐릭터"
                        rows={5}
                      />
                    </Field>
                    <Field label="이미지 모델" hint="계정 접근 미검증">
                      <select
                        value={model}
                        onChange={(e) => {
                          setModel(e.target.value);
                          setSize(
                            catalog.image.find((m) => m.id === e.target.value)!
                              .sizes[0],
                          );
                        }}
                      >
                        {catalog.image.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    </Field>
                  </Advanced>
                  <div className="ps-panel-foot">
                  <span
                    className="ps-cost"
                    title="생성 전 비용을 확인합니다. 자동 유료 재시도 없음."
                  >
                    유료 · 승인 후 실행
                  </span>
                  <button
                    className="primary full"
                    disabled={
                      busy || !prompt.trim() || (edit && !selectedImage)
                    }
                    onClick={() =>
                      request({
                        kind: edit ? "edit" : "image",
                        prompt,
                        model,
                        size,
                        count: edit ? 1 : count,
                        sourceId: edit ? selectedImage?.id : undefined,
                      })
                    }
                  >
                    <Sparkles size={16} /> {edit ? "수정본 만들기" : "이미지 만들기"}
                  </button>
                  <button
                    className="full"
                    disabled={!selectedImage}
                    onClick={() => setTab("parts")}
                  >
                    파츠 준비로 <ChevronRight size={16} />
                  </button>
                  </div>
                  <div className="inspector-footer">
                    <Badge tone={state.key.configured ? "green" : "amber"}>
                      {state.key.configured ? "API 키 설정됨" : "API 연결 필요"}
                    </Badge>
                    <button onClick={() => setTab("settings")}>
                      연결 설정 <ArrowUpRight size={13} />
                    </button>
                  </div>
                </aside>
              </main>
            )}
            {(tab === "parts" || tab === "assembly") && (
              <main className="workbench">
                <aside className="parts-panel">
                  <div className="panel-heading">
                    <h3>파츠</h3>
                    <span>{p.parts.length}</span>
                    <button
                      title="파츠 추가"
                      onClick={() =>
                        run({
                          type: "part.add",
                          id: p.id,
                          name: `추가 파츠 ${p.parts.length + 1}`,
                        })
                      }
                    >
                      <Plus size={15} />
                    </button>
                  </div>
                  <div className="parts-list">
                    {p.parts.map((item, i) => (
                      <button
                        key={item.id}
                        onClick={() => {
                          setPartId(item.id);
                          setPreview("");
                        }}
                        className={`part-card ${item.id === part?.id ? "active" : ""}`}
                      >
                        <div className="part-icon">
                          {item.imageId ? (
                            <AssetImage
                              p={p}
                              a={p.assets.find((a) => a.id === item.imageId)}
                            />
                          ) : (
                            <Box size={21} />
                          )}
                        </div>
                        <div>
                          <strong>{item.name}</strong>
                          <small>
                            {item.selectedId
                              ? "모델 선택됨"
                              : item.imageId
                                ? "이미지 준비됨"
                                : "이미지 준비 필요"}
                          </small>
                        </div>
                        <span>
                          {item.locked ? (
                            <Lock size={12} />
                          ) : (
                            String(i + 1).padStart(2, "0")
                          )}
                        </span>
                      </button>
                    ))}
                  </div>
                  <div className="panel-bottom">
                    <div className="mini-title">전체 레퍼런스</div>
                    <div className="reference-mini">
                      <AssetImage p={p} a={selectedImage} />
                    </div>
                    <button className="full" onClick={() => setTab("image")}>
                      레퍼런스 변경 <ChevronRight size={14} />
                    </button>
                  </div>
                </aside>
                <div className="workspace-center">
                  {tab === "parts" ? (
                    selectedImage && part ? (
                      <CropEditor
                        key={selectedImage.id}
                        project={p}
                        asset={selectedImage}
                        onSave={(rect, polygon) =>
                          run(
                            {
                              type: "part.crop",
                              id: p.id,
                              partId: part.id,
                              sourceId: selectedImage.id,
                              rect,
                              polygon,
                            },
                            "파츠 이미지를 저장했습니다.",
                          )
                        }
                      />
                    ) : (
                      <Empty icon={Scissors} title="레퍼런스 필요">
                        <button onClick={() => setTab("image")}>
                          이미지 스튜디오로 <ChevronRight size={15} />
                        </button>
                      </Empty>
                    )
                  ) : (
                    <Viewport
                      project={p}
                      selectedPart={part?.id}
                      previewId={preview || undefined}
                      onSelect={setPartId}
                      onTransform={(partId, transform) =>
                        run({
                          type: "part.update",
                          id: p.id,
                          partId,
                          patch: { transform },
                        })
                      }
                    />
                  )}
                  <div className="candidate-tray">
                    <div className="candidate-heading">
                      <h3>
                        {part?.name ?? "파츠"} 후보{" "}
                        <small>{part?.candidates.length ?? 0}</small>
                      </h3>
                      <button
                        disabled={!part}
                        onClick={() =>
                          run({
                            type: "asset.import",
                            id: p.id,
                            kind: "model",
                            partId: part?.id,
                          })
                        }
                      >
                        <Upload size={14} /> GLB 가져오기
                      </button>
                    </div>
                    <div className="model-candidates">
                      {part?.candidates.map((aid, i) => (
                        <div
                          className={`model-card ${part.selectedId === aid ? "active" : ""}`}
                          key={aid}
                        >
                          <button
                            className="model-thumbnail"
                            aria-pressed={preview === aid}
                            title={preview === aid ? "미리보기 해제" : "미리보기"}
                            onClick={() => setPreview(preview === aid ? "" : aid)}
                          >
                            <Box size={27} />
                            <span>GLB</span>
                          </button>
                          <strong>후보 {String(i + 1).padStart(2, "0")}</strong>
                          <small>
                            {part.selectedId === aid ? (
                              <span className="ps-selected-mark">
                                <Check size={12} /> 선택됨
                              </span>
                            ) : p.assets.find((a) => a.id === aid)?.origin ===
                              "tripo" ? (
                              "Tripo 생성"
                            ) : (
                              "가져온 모델"
                            )}
                          </small>
                          {part.selectedId === aid ? (
                            <button
                              className="ps-undo"
                              disabled={part.locked}
                              title="이 파츠의 모델 선택을 비웁니다"
                              onClick={() => {
                                patchPart({ selectedId: "" });
                                setPreview("");
                              }}
                            >
                              사용 취소
                            </button>
                          ) : (
                            <button
                              disabled={part.locked}
                              onClick={() => {
                                patchPart({ selectedId: aid });
                                setPreview("");
                              }}
                            >
                              이 후보 선택
                            </button>
                          )}
                        </div>
                      ))}
                      {!part?.candidates.length && (
                        <div className="tray-empty">
                          <Box size={24} />
                          <span>후보 없음</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
                <aside className="inspector ps-inspector-flow">
                  {part && (
                    <>
                      <div className="panel-heading">
                        <h3>파츠 속성</h3>
                        <div className="inline-actions">
                          <button
                            title={part.locked ? "고정 해제" : "파츠 고정"}
                            onClick={() => patchPart({ locked: !part.locked })}
                          >
                            {part.locked ? (
                              <Lock size={15} />
                            ) : (
                              <Unlock size={15} />
                            )}
                          </button>
                          <button
                            title="파츠 표시 전환"
                            onClick={() =>
                              patchPart({ visible: !part.visible })
                            }
                          >
                            {part.visible ? (
                              <Eye size={15} />
                            ) : (
                              <EyeOff size={15} />
                            )}
                          </button>
                        </div>
                      </div>
                      <div className="part-reference">
                        <AssetImage
                          p={p}
                          a={p.assets.find((a) => a.id === part.imageId)}
                        />
                        {part.imageId && <Badge>파츠 입력</Badge>}
                        {part.imageId && (
                          <button
                            type="button"
                            className="ps-clear-x ps-on-media"
                            aria-label="파츠 이미지 지우기"
                            title="지우기"
                            disabled={part.locked}
                            onClick={() => patchPart({ imageId: "" })}
                          >
                            <X size={16} />
                          </button>
                        )}
                      </div>
                      <button
                        className="full subtle"
                        disabled={part.locked}
                        onClick={() =>
                          run({
                            type: "asset.import",
                            id: p.id,
                            kind: "image",
                            partId: part.id,
                          })
                        }
                      >
                        <Upload size={14} /> 파츠 이미지 가져오기
                      </button>
                      {tab === "parts" ? (
                        <>
                          <Switch
                            label="가려진 영역 복원"
                            checked={part.occluded}
                            onChange={(occluded) => patchPart({ occluded })}
                          />
                          <div
                            className="note amber"
                            title="수동 영역 선택·마스크를 지원합니다. 자동 분할과 가려진 면 복원은 미구현이며, 잘라내기는 3D 복원이 아닙니다."
                          >
                            <AlertTriangle size={16} />
                            <span>자동 분할·복원 미지원</span>
                          </div>
                          <div className="ps-panel-foot">
                            <button
                              className="primary full"
                              onClick={() => setTab("assembly")}
                            >
                              조립 작업실로 <ChevronRight size={16} />
                            </button>
                          </div>
                        </>
                      ) : (
                        <>
                          <button
                            className="full subtle"
                            onClick={() => {
                              setPreview("");
                              patchPart({
                                transform: {
                                  position: [
                                    0,
                                    part.role === "body"
                                      ? 0
                                      : p.height *
                                        (part.role === "head" ? 0.84 : 0.96),
                                    0,
                                  ],
                                  rotation: [0, 0, 0],
                                  scale: [1, 1, 1],
                                },
                              });
                            }}
                            disabled={part.locked}
                          >
                            기준점에 배치
                          </button>
                          <div className="ps-panel-foot">
                          <span
                            className="ps-cost"
                            title="모델 1개 · 20k faces · PBR standard. 승인 전에 비용을 확인합니다."
                          >
                            유료 · 모델 1개 · 2만 면
                          </span>
                          <button
                            className="primary full"
                            disabled={!part.imageId || part.locked || busy}
                            onClick={() =>
                              request({
                                kind: "model",
                                prompt: part.prompt,
                                model: model3d,
                                faceLimit: 20000,
                                count: 1,
                                partId: part.id,
                              })
                            }
                          >
                            <Sparkles size={15} /> 파츠 모델 만들기
                          </button>
                          </div>
                        </>
                      )}
                      <button
                        className="danger-link"
                        disabled={part.locked}
                        onClick={() =>
                          run({
                            type: "part.delete",
                            id: p.id,
                            partId: part.id,
                          })
                        }
                      >
                        <Trash2 size={12} /> 파츠 삭제
                      </button>
                      <Advanced>
                        <Field label="파츠 이름">
                          <input
                            key={part.id + "name"}
                            defaultValue={part.name}
                            disabled={part.locked}
                            onBlur={(e) =>
                              e.target.value !== part.name &&
                              patchPart({ name: e.target.value })
                            }
                          />
                        </Field>
                        <Field label="파츠 메모">
                          <textarea
                            title="3D API는 이미지 기반입니다. 외형 수정은 이미지 단계에서 적용하세요."
                            key={part.id + "prompt"}
                            defaultValue={part.prompt}
                            onBlur={(e) =>
                              e.target.value !== part.prompt &&
                              patchPart({ prompt: e.target.value })
                            }
                            placeholder="숨겨진 뒷면, 접합 위치, 원하는 외형…"
                            rows={2}
                          />
                        </Field>
                        {tab === "assembly" && (
                          <>
                                                    <div className="mini-title">
                            변환 <span>위치 m · 회전 °</span>
                          </div>
                          {(["position", "rotation", "scale"] as const).map(
                            (key, i) => (
                              <div className="transform-row" key={key}>
                                <span>{["위치", "회전", "크기"][i]}</span>
                                {part.transform[key].map((v, axis) => (
                                  <label key={axis}>
                                    <span className={`axis-${axis}`}>
                                      {["X", "Y", "Z"][axis]}
                                    </span>
                                    <input
                                      key={part.id + key + axis + v}
                                      type="number"
                                      defaultValue={Number(v.toFixed(3))}
                                      step={key === "rotation" ? 5 : 0.01}
                                      disabled={part.locked}
                                      onBlur={(e) => {
                                        const value = +e.target.value;
                                        if (value === v) return;
                                        const values = [
                                          ...part.transform[key],
                                        ] as [number, number, number];
                                        values[axis] = value;
                                        patchPart({
                                          transform: {
                                            ...part.transform,
                                            [key]: values,
                                          },
                                        });
                                      }}
                                    />
                                  </label>
                                ))}
                              </div>
                            ),
                          )}
                            <Field label="3D 모델">
                              <select
                                value={model3d}
                                onChange={(e) => setModel3d(e.target.value)}
                              >
                                {catalog.model.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.label}
                                  </option>
                                ))}
                              </select>
                            </Field>
                          </>
                        )}
                      </Advanced>
                    </>
                  )}
                </aside>
              </main>
            )}
            {tab === "assembly" && (
              <div className="assembly-bar">
                <span>
                  <Layers3 size={15} /> 저장한 조합
                </span>
                {p.assemblies.map((a) => (
                  <button
                    key={a.id}
                    onClick={() =>
                      run(
                        {
                          type: "assembly.restore",
                          id: p.id,
                          assemblyId: a.id,
                        },
                        "저장한 조합을 불러왔습니다.",
                      )
                    }
                  >
                    {a.name}
                  </button>
                ))}
                <div className="spacer" />
                <button
                  disabled={busy}
                  onClick={() =>
                    run(
                      { type: "blender.build", id: p.id, mode: "assemble" },
                      "Blender 조립 출력 완료. 표면 접합과 리깅은 별도 검수가 필요합니다.",
                    )
                  }
                >
                  <Box size={15} /> Blender로 조립
                </button>
                <button onClick={() => setTab("rig")}>
                  리깅 검수 <ChevronRight size={14} />
                </button>
              </div>
            )}
            {tab === "rig" && (
              <main className="rig-layout">
                <div className="rig-main">
                  <Viewport
                    project={p}
                    previewId={preview || latest?.id}
                    animation
                  />
                  <details className="rig-cautions">
                    <summary>검수 포인트</summary>
                    <div>
                      <span>
                        01 <b>어깨 · 팔꿈치</b> 관절 변형
                      </span>
                      <span>
                        02 <b>목 · 허리</b> 접합부 틈
                      </span>
                      <span>
                        03 <b>헤어 · 소품</b> 뼈대 이탈
                      </span>
                    </div>
                  </details>
                </div>
                <aside className="inspector wide ps-inspector-flow">
                  <div className="panel-heading">
                    <h3>리깅</h3>
                    <Badge tone={currentBuild ? "green" : "amber"}>
                      {currentBuild ? "현재 버전" : "출력 필요"}
                    </Badge>
                  </div>
                  <Field label="검수할 모델">
                    <select
                      value={preview || latest?.id || ""}
                      onChange={(e) => setPreview(e.target.value)}
                    >
                      <option value="">모델 선택</option>
                      {p.assets.filter(canPreview).map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  {p.demo && (
                    <>
                      <div
                        className="note amber"
                        title="데모는 절차적으로 만든 마네킹과 기본 동작입니다. AI 생성·상용 리깅 품질을 검증하지 않습니다."
                      >
                        <AlertTriangle size={17} />
                        <span>데모 마네킹 · 품질 미검증</span>
                      </div>
                      <button
                        className="primary full"
                        aria-label="로컬 데모 리깅 실행"
                        disabled={busy}
                        onClick={async () => {
                          const result = await run(
                            {
                              type: "blender.build",
                              id: p.id,
                              mode: "demo-rig",
                            },
                            "데모 마네킹·Idle·Walk 출력 완료",
                          );
                          if (result) setPreview(result.id);
                        }}
                      >
                        <Play size={16} /> 데모 리깅
                      </button>
                    </>
                  )}
                  <div className="numbered-step">
                    <span>1</span>
                    <div>
                      <h4>
                        메시 적합성 <span className="ps-cost free">무료</span>
                      </h4>
                      <button
                        title="조립 버전과 입력 모델에 검사 결과를 연결합니다."
                        disabled={!preview && !latest}
                        onClick={() =>
                          request({
                            kind: "rig-check",
                            prompt: "",
                            model: "rig-check",
                            count: 1,
                            sourceId: preview || latest?.id,
                          })
                        }
                      >
                        검사
                      </button>
                    </div>
                  </div>
                  <div className="numbered-step">
                    <span>2</span>
                    <div>
                      <h4>
                        자동 리깅 <span className="ps-cost">유료</span>
                      </h4>
                      <button
                        title="Mixamo 뼈대 명명 · humanoid v1"
                        disabled={!preview && !latest}
                        onClick={() =>
                          request({
                            kind: "rig",
                            prompt: "",
                            model: "v1.0-20240301",
                            count: 1,
                            sourceId: preview || latest?.id,
                          })
                        }
                      >
                        리깅
                      </button>
                    </div>
                  </div>
                  <div className="numbered-step">
                    <span>3</span>
                    <div>
                      <h4>
                        기본 동작 적용 <span className="ps-cost">유료</span>
                      </h4>
                      <div className="ui-chips">
                        {["idle", "walk"].map((anim) => (
                          <button
                            key={anim}
                            onClick={() =>
                              request({
                                kind: "animate",
                                prompt: "",
                                model: "v1.0-20240301",
                                count: 1,
                                sourceTaskId: p.jobs
                                  .filter(
                                    (j) =>
                                      j.kind === "rig" &&
                                      j.status === "success",
                                  )
                                  .at(-1)?.remoteId,
                                animation: `preset:biped:${anim}`,
                              })
                            }
                          >
                            {anim === "idle" ? "대기" : "걷기"}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                  <div className="ps-panel-foot">
                  {latest && (
                    <button
                      className="full"
                      title="메시·UV를 수정하면 텍스처를 다시 검수하세요. 수정한 GLB를 가져와 새 후보로 등록할 수 있습니다."
                      onClick={() =>
                        run({
                          type: "blender.open",
                          id: p.id,
                          buildId: latest.id,
                        })
                      }
                    >
                      <ExternalLink size={15} /> Blender에서 수동 보정
                    </button>
                  )}
                  <button
                    className="primary full"
                    disabled={!preview}
                    onClick={() =>
                      run(
                        {
                          type: "blender.build",
                          id: p.id,
                          mode: "convert",
                          assetId: preview,
                        },
                        "FBX·GLB 변환 완료",
                      )
                    }
                  >
                    FBX로 변환
                  </button>
                  </div>
                </aside>
              </main>
            )}
            {tab === "unity" && (
              <main className="page unity-page">
                <div className="unity-columns">
                  <section className="surface ps-inspector-flow">
                    <h3>Unity 임포트</h3>
                    <div className="ps-chip-row">
                      <span className="ps-state-chip" data-tone={p.unityPath ? "ok" : "review"}>
                        {p.unityPath ? "프로젝트 지정됨" : "프로젝트 미지정"}
                      </span>
                      <span className="ps-state-chip">키 {p.height} m</span>
                    </div>
                    <Advanced>
                      <Field label="대상 Unity 프로젝트">
                        <input
                          defaultValue={p.unityPath}
                          onBlur={(e) =>
                            run({
                              type: "project.update",
                              id: p.id,
                              patch: { unityPath: e.target.value },
                            })
                          }
                        />
                      </Field>
                      <Field label="Assets 하위 폴더">
                        <input
                          defaultValue={p.unityFolder}
                          onBlur={(e) =>
                            run({
                              type: "project.update",
                              id: p.id,
                              patch: { unityFolder: e.target.value },
                            })
                          }
                        />
                      </Field>
                      <div className="two-col">
                        <Field label="목표 키 (m)">
                          <input
                            type="number"
                            min="0.1"
                            max="10"
                            step="0.1"
                            defaultValue={p.height}
                            onBlur={(e) =>
                              +e.target.value !== p.height &&
                              run({
                                type: "project.update",
                                id: p.id,
                                patch: { height: +e.target.value },
                              })
                            }
                          />
                        </Field>
                        <Field label="제작 스타일">
                          <input
                            defaultValue={p.style}
                            onBlur={(e) =>
                              run({
                                type: "project.update",
                                id: p.id,
                                patch: { style: e.target.value },
                              })
                            }
                          />
                        </Field>
                      </div>
                    </Advanced>
                    <div className="ps-panel-foot">
                    <button
                      className="full"
                      title="Generated는 앱이 관리하고 User/Character.prefab은 사용자 편집용입니다. 기존 씬은 보존됩니다."
                      onClick={() =>
                        run(
                          { type: "unity.install", id: p.id },
                          "Unity Editor 브리지를 설치했습니다. Unity에서 컴파일을 기다려 주세요.",
                        )
                      }
                    >
                      <Link size={16} /> Unity 브리지 설치
                    </button>
                    <button
                      className="primary full"
                      disabled={!currentBuild || busy}
                      onClick={() =>
                        latest &&
                        run(
                          {
                            type: "unity.import",
                            id: p.id,
                            buildId: latest.id,
                          },
                          "임포트 요청을 보냈습니다. 열려 있는 Unity 프로젝트에서 처리됩니다.",
                        )
                      }
                    >
                      <Box size={16} /> Unity에 임포트
                    </button>
                    {!currentBuild && (
                      <small className="warning-text">
                        Blender 출력 필요
                      </small>
                    )}
                    </div>
                  </section>
                  <section className="surface result-panel">
                    <div className="section-title">
                      <h3>검증 결과</h3>
                      <button
                        onClick={() => run({ type: "unity.result", id: p.id })}
                      >
                        <RefreshCw size={15} />
                      </button>
                    </div>
                    {p.unity ? (
                      <>
                        <Badge
                          tone={
                            p.unity.errors.length
                              ? "red"
                              : p.unity.runtimePlayModeVerified ||
                                  p.unity.playbackVerified
                                ? "green"
                                : "amber"
                          }
                        >
                          {p.unity.status === "complete_review_required"
                            ? "임포트 완료 · 육안 검수 필요"
                            : p.unity.status === "failed"
                              ? "임포트 실패"
                              : "보정 필요"}
                        </Badge>
                        {[
                          [
                            "Humanoid Avatar",
                            p.unity.avatarValid && p.unity.avatarHuman,
                          ],
                          [
                            "Play Mode 동작 재생",
                            p.unity.runtimePlayModeVerified,
                          ],
                          ["현재 조립 버전", p.unity.revision === p.revision],
                          ["기본 애니메이션", p.unity.clips.length > 0],
                        ].map(([label, ok]) => (
                          <div className="check-row" key={String(label)}>
                            {ok ? (
                              <CheckCircle2 size={19} />
                            ) : (
                              <AlertTriangle size={19} />
                            )}
                            <span>{label}</span>
                            <Badge tone={ok ? "green" : "amber"}>
                              {ok ? "확인" : "보정 필요"}
                            </Badge>
                          </div>
                        ))}
                        <div className="result-warnings">
                          {p.unity.errors.map((w, i) => (
                            <p className="warning-text" key={"e" + i}>
                              {w}
                            </p>
                          ))}
                          {p.unity.warnings.map((w, i) => (
                            <p key={i}>{w}</p>
                          ))}
                        </div>
                        <details className="ps-more ui-advanced">
                          <summary>고급 설정</summary>
                          <Field label="생성 Prefab">
                            <code>{p.unity.prefabPath}</code>
                          </Field>
                          <Field label="테스트 씬">
                            <code>{p.unity.scenePath}</code>
                          </Field>
                          <p>
                            Unity Tools → Partsmith → Play latest test scene
                          </p>
                        </details>
                      </>
                    ) : (
                      <Empty icon={Box} title="임포트 결과 없음" />
                    )}
                  </section>
                </div>
              </main>
            )}
            {tab !== "workbench" && tab !== "graphics" && (
              <JobPanel
                p={p}
                run={run}
                remoteId={remoteId}
                setRemoteId={setRemoteId}
              />
            )}
          </>
        )}
        {tab === "settings" && (
          <>
            <div className="settings-return">
              <button onClick={() => setTab(settingsReturn)}>
                ←{" "}
                {p && settingsReturn !== "home"
                  ? `${p.name} 작업으로 돌아가기`
                  : "홈으로 돌아가기"}
              </button>
            </div>
            <SettingsPanel
              state={state}
              run={run}
              provider={settingsProvider}
              embedded={embedded}
            />
          </>
        )}
        {tab !== "graphics" && (
          <footer className="statusbar">
            <span>
              <span className="status-dot" /> 로컬 엔진 준비됨
            </span>
            <span
              title={
                tab === "workbench"
                  ? "단계별 선택 · Blender + Astra"
                  : state.key.configured
                    ? "Tripo API 키 설정됨 · 모델 접근 미검증"
                    : "Tripo API 미연결"
              }
            >
              {tab === "workbench"
                ? "단계별 제작"
                : state.key.configured
                  ? "Tripo 연결됨"
                  : "Tripo 미연결"}{" "}
              <i />{" "}
              <span title={p ? `리비전 ${p.revision}` : undefined}>
                {p ? `파츠 ${p.parts.length}개` : "로컬 저장"}
              </span>
            </span>
          </footer>
        )}
      </div>
      {projectIntent && !create && (
        <div
          className="modal-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget)
              setProjectIntent(undefined);
          }}
        >
          <section
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="project-choice-title"
          >
            <div className="section-title">
              <h2 id="project-choice-title">프로젝트 선택</h2>
              <button
                aria-label="프로젝트 선택 닫기"
                onClick={() => setProjectIntent(undefined)}
              >
                <X size={20} />
              </button>
            </div>
            <div className="project-choice-list">
              {state.projects.map((project) => (
                <button
                  key={project.id}
                  onClick={() => enterProject(project, projectIntent)}
                >
                  <Folder size={18} />
                  {project.name}
                  <ChevronRight size={16} />
                </button>
              ))}
            </div>
            <div className="ps-dialog-actions">
              <button onClick={() => setProjectIntent(undefined)}>취소</button>
              <button
                className="primary"
                onClick={() => {
                  setDemo(false);
                  setName(nextProjectName(state.projects.map((project) => project.name), "새 프로젝트"));
                  setCreate(true);
                }}
              >
                <Plus size={17} />새 프로젝트 만들기
              </button>
            </div>
          </section>
        </div>
      )}
      <UndoToast toast={projectToast.toast} onClose={projectToast.close} />
      {renameTarget && (
        <div
          className="modal-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget && !busy) setRenameTarget(undefined);
          }}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="project-rename-title"
            className="modal"
            data-testid="project-rename-dialog"
            onSubmit={async (event) => {
              event.preventDefault();
              const name = renameTarget.name.trim();
              const previous = state.projects.find((project) => project.id === renameTarget.id)?.name;
              if (!name || name.length > 100 || busy) return;
              if (name === previous) { setRenameTarget(undefined); return; }
              const ok = await run({ type: "project.update", id: renameTarget.id, patch: { name } });
              if (ok === undefined) return;
              setRenameTarget(undefined);
              if (previous) projectToast.show("이름을 바꿨어요", () => run({ type: "project.update", id: renameTarget.id, patch: { name: previous } }));
            }}
          >
            <div className="section-title">
              <h2 id="project-rename-title">프로젝트 이름 바꾸기</h2>
              <button type="button" aria-label="닫기" onClick={() => setRenameTarget(undefined)}>
                <X size={20} />
              </button>
            </div>
            <Field label="프로젝트 이름">
              <input
                autoFocus
                maxLength={100}
                value={renameTarget.name}
                onChange={(event) => setRenameTarget({ ...renameTarget, name: event.target.value })}
              />
            </Field>
            <div className="ps-dialog-actions">
              <button type="button" disabled={busy} onClick={() => setRenameTarget(undefined)}>
                취소
              </button>
              <button type="submit" className="primary" disabled={busy || !renameTarget.name.trim()}>
                저장
              </button>
            </div>
          </form>
        </div>
      )}
      {create && (
        <div
          className="modal-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget && !busy) setCreate(false);
          }}
        >
          <section role="dialog" aria-modal="true" className="modal">
            <div className="section-title">
              <h2>새 프로젝트</h2>
              <button aria-label="닫기" onClick={() => setCreate(false)}>
                <X size={20} />
              </button>
            </div>
            {/* 이름만 정한다. 무엇을 만들지는 프로젝트 안에서 오브젝트마다 분류 → 만들 대상으로 고른다. */}
            <Field label="프로젝트 이름">
              <input
                autoFocus
                maxLength={100}
                value={name}
                data-testid="project-create-name"
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.preventDefault();
                }}
              />
            </Field>
            <Advanced>
              <Switch
                label="데모 프로젝트"
                title="로컬 데모 테스트 프로젝트"
                checked={demo}
                onChange={setDemo}
              />
            </Advanced>
            <div className="ps-dialog-actions">
              <button disabled={busy} onClick={() => setCreate(false)}>
                취소
              </button>
              <button
                className="primary"
                disabled={busy || !name.trim()}
                onClick={async () => {
                  const p = await run<Project>({
                    type: "project.create",
                    name,
                    demo,
                  });
                  if (p) {
                    setCreate(false);
                    if (projectIntent) enterProject(p, projectIntent);
                    else if (demo) {
                      open(p);
                      setTab("rig");
                    } else enterProject(p, "new"); // 바로 새 오브젝트(분류 → 만들 대상 → 이름)부터

                  }
                }}
              >
                프로젝트 만들기 <ChevronRight size={17} />
              </button>
            </div>
          </section>
        </div>
      )}
      {quote && (
        <div
          className="modal-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget && !busy) {
              setQuote(undefined);
              setAccepted(false);
            }
          }}
        >
          <section className="modal" role="dialog" aria-modal="true">
            <div className="section-title">
              <h2>
                {quote.request.kind === "rig-check"
                  ? "무료 검사 요청 검토"
                  : "유료 요청 검토"}
              </h2>
              <button
                aria-label="닫기"
                disabled={busy}
                onClick={() => {
                  setQuote(undefined);
                  setAccepted(false);
                }}
              >
                <X size={20} />
              </button>
            </div>
            <Badge tone="amber">계정 접근 미검증</Badge>
            <dl className="quote-details">
              <dt>단계</dt>
              <dd>
                {operationLabels[quote.request.kind] ?? quote.request.kind}
              </dd>
              <dt>후보 수</dt>
              <dd>
                {quote.request.count}개 · 최대 {quote.request.count}회 제출
              </dd>
              <dt>해상도</dt>
              <dd>{quote.request.size ?? "해당 없음"}</dd>
              <dt>예상 비용</dt>
              <dd className="warning-text">
                {quote.estimatedCredits === 0
                  ? "0 credits · 무료 검사"
                  : "계정별 비용 확인 불가 · 승인 시 과금될 수 있습니다"}
              </dd>
            </dl>
            <div className="note amber">
              <AlertTriangle size={18} />
              <span>입력이 Tripo로 전송됩니다 · 원격 취소 보장 안 됨</span>
            </div>
            <Switch
              checked={accepted}
              onChange={setAccepted}
              label={
                quote.estimatedCredits === 0
                  ? "입력 전송 · 무료 검사 동의"
                  : "비용 미확인 · 표시된 요청만 실행"
              }
            />
            <Advanced>
              <dl className="quote-details">
                <dt>모델</dt>
                <dd>{quote.request.model}</dd>
                <dt>입력</dt>
                <dd>{quote.inputSummary}</dd>
              </dl>
              <RequestOptions request={quote.request} />
            </Advanced>
            <div className="ps-dialog-actions">
              <button
                disabled={busy}
                onClick={() => {
                  setQuote(undefined);
                  setAccepted(false);
                }}
              >
                취소
              </button>
              <button
                className="primary"
                disabled={!accepted || !state.key.configured || busy}
                onClick={async () => {
                  const jobs = await run({
                    type: "generation.approve",
                    quoteId: quote.id,
                    unknownCostAccepted: accepted,
                  });
                  if (jobs) setQuote(undefined);
                }}
              >
                승인하고 {quote.request.count}개 요청
              </button>
            </div>
            {!state.key.configured && (
              <p className="warning-text">
                연결 설정에서 API 키를 먼저 입력하세요.
              </p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
function JobPanel({
  p,
  run,
  remoteId,
  setRemoteId,
}: {
  p: Project;
  run: (c: Command, s?: string) => Promise<any>;
  remoteId: string;
  setRemoteId: (s: string) => void;
}) {
  return (
    <details className="jobs">
      <summary>
        <Clock size={14} />
        <strong>작업 기록</strong>
        <span>
          {
            p.jobs.filter((j) =>
              ["running", "queued", "submitting"].includes(j.status),
            ).length
          }
          개 진행 중
        </span>
        <small>총 {p.jobs.length}개</small>
      </summary>
      <div className="jobs-list">
        {p.jobs.length === 0 ? (
          <p>요청한 작업 없음</p>
        ) : (
          p.jobs.toReversed().map((j: Job) => (
            <div className="job" key={j.id}>
              <div>
                <Badge
                  tone={
                    j.status === "success"
                      ? "green"
                      : ["failed", "submission_unknown"].includes(j.status)
                        ? "amber"
                        : "neutral"
                  }
                >
                  {labels[j.status]}
                </Badge>
                <strong title={`${j.request.model} · ${j.remoteId ?? j.id}`}>
                  {operationLabels[j.kind] ?? j.kind}
                </strong>
                <p>{j.message}</p>
                {j.credits !== undefined && (
                  <small>실제 사용량 {j.credits} credits</small>
                )}
              </div>
              <progress max="100" value={j.progress} />
              <div className="job-actions">
                {j.remoteId && j.status !== "success" && (
                  <button
                    onClick={() =>
                      run({ type: "job.poll", id: p.id, jobId: j.id })
                    }
                  >
                    다시 조회
                  </button>
                )}
                {["running", "queued", "submitting"].includes(j.status) && (
                  <button
                    title="앱의 추적만 멈춥니다 · 원격 작업과 과금은 계속될 수 있음"
                    onClick={() =>
                      run({ type: "job.cancel", id: p.id, jobId: j.id })
                    }
                  >
                    추적 중지
                  </button>
                )}
                {j.status === "submission_unknown" && (
                  <Advanced>
                    <input
                      placeholder="task_… 기존 원격 ID"
                      value={remoteId}
                      onChange={(e) => setRemoteId(e.target.value)}
                    />
                    <button
                      onClick={() =>
                        run({
                          type: "job.reconcile",
                          id: p.id,
                          jobId: j.id,
                          remoteId,
                        })
                      }
                    >
                      연결
                    </button>
                  </Advanced>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </details>
  );
}
function SettingsPanel({
  state,
  run,
  provider,
  embedded = false,
}: {
  embedded?: boolean;
  provider?: "tripo" | "fal" | "openai";
  state: AppState;
  run: (c: Command, s?: string) => Promise<any>;
}) {
  const [key, setKey] = useState(""),
    [settings, setSettings] = useState<SettingsType>(state.settings),
    [balance, setBalance] = useState<any>(),
    [probe, setProbe] = useState<any>();
  async function changeRegion(tripoRegion: SettingsType["tripoRegion"]) {
    if (tripoRegion === settings.tripoRegion) return;
    const saved = await run({
      type: "settings.update",
      settings: { ...state.settings, tripoRegion },
    });
    if (saved) {
      setSettings({ ...settings, tripoRegion });
      setBalance(undefined);
    }
  }
  const localCount = (
    ["blenderPath", "unityPath", "unityEditorPath"] as const
  ).filter((k) => state.settings[k]?.trim()).length;
  const localReady = localCount === 3;
  const pathsDirty = (
    ["blenderPath", "unityPath", "unityEditorPath"] as const
  ).some((k) => (settings[k] ?? "") !== (state.settings[k] ?? ""));
  return (
    <main className="page settings-page">
      {!embedded && (
        <div className="page-heading">
          <div>
            <h1>연결 설정</h1>
          </div>
        </div>
      )}
      {provider && (
        <div className="connection-guidance" role="status">
          {provider === "tripo"
            ? "Tripo 연결을 확인하세요."
            : `${provider === "fal" ? "fal 이미지" : "OpenAI"} 연결은 해당 제작 단계에서 설정합니다.`}
        </div>
      )}
      <div className="settings-grid">
        <section
          className={`surface ${provider === "tripo" ? "provider-highlight" : ""}`}
          id="connection-tripo"
        >
          <div className="section-title">
            <h2>
              <Sparkles size={18} /> Tripo API
            </h2>
            <Badge tone={state.key.configured ? "green" : "amber"}>
              {state.key.configured ? "키 설정됨" : "미연결"}
            </Badge>
          </div>
          <Seg
            label="연결 지역"
            value={settings.tripoRegion}
            onChange={(tripoRegion) => void changeRegion(tripoRegion)}
            options={[
              ["international", "국제"],
              ["china", "중국"],
            ]}
          />
          <div className="inline-actions">
            <button
              disabled={!state.key.configured}
              onClick={async () => {
                setBalance(undefined);
                const b = await run({ type: "key.check" });
                if (b) setBalance(b);
              }}
            >
              <Link size={15} /> 연결 확인
            </button>
          </div>
          {balance && (
            <div className="balance">
              <small>사용 가능</small>
              <strong>
                {balance.balance ?? "미확인"} <span>credits</span>
              </strong>
              <small>예약 {balance.frozen ?? "미확인"} credits</small>
            </div>
          )}
          <div className="note amber">
            <CircleHelp size={16} />
            <span>API 크레딧은 구독과 별도</span>
          </div>
          <Advanced open={!state.key.configured}>
            <Field label="Tripo 연결 지역">
              <select
                aria-label="Tripo 연결 지역"
                title="API 키를 발급한 계정의 지역과 같아야 합니다."
                value={settings.tripoRegion}
                onChange={(e) =>
                  void changeRegion(
                    e.target.value as SettingsType["tripoRegion"],
                  )
                }
              >
                <option value="international">국제 · openapi.tripo3d.ai</option>
                <option value="china">중국 · openapi.tripo3d.com</option>
              </select>
            </Field>
            <Field label="API 키">
              <input
                aria-label="Tripo API 키"
                type="password"
                autoComplete="off"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder={
                  state.key.configured
                    ? "••••••••••••••••••••"
                    : "API Key (Client ID 아님)"
                }
              />
            </Field>
            <div className="inline-actions">
              <button
                className="primary"
                disabled={!key}
                onClick={async () => {
                  const r = await run(
                    { type: "key.save", key },
                    "API 키를 저장했습니다.",
                  );
                  if (r) setKey("");
                }}
              >
                <Lock size={15} />{" "}
                {state.key.configured ? "키 교체" : "키 저장"}
              </button>
              {key && (
                <button title="입력한 키 지우기" onClick={() => setKey("")}>
                  지우기
                </button>
              )}
              <button
                title="키 삭제"
                aria-label="키 삭제"
                disabled={!state.key.configured}
                onClick={async () => {
                  await run({ type: "key.delete" }, "저장한 키를 삭제했습니다.");
                  setBalance(undefined);
                }}
              >
                <Trash2 size={15} />
              </button>
            </div>
            <div className="key-info" title="키 저장 방식">
              <ShieldCheck size={17} />
              {state.key.storage === "none"
                ? "저장된 키 없음"
                : state.key.storage}
            </div>
            <p className="muted">{catalog.note}</p>
          </Advanced>
        </section>
        <section className="surface">
          <div className="section-title">
            <h2>
              <Link size={18} /> 로컬 도구
            </h2>
            <Badge tone={localReady ? "green" : "amber"}>
              {localReady ? "경로 설정됨" : `경로 ${localCount}/3`}
            </Badge>
          </div>
          <div className="inline-actions">
            <button
              onClick={async () => {
                await run({ type: "settings.update", settings });
                const p = await run({ type: "settings.probe" });
                if (p) setProbe(p);
              }}
            >
              <RefreshCw size={15} /> 환경 확인
            </button>
          </div>
          {probe && (
            <div className="probe">
              <p>
                Blender <b>{probe.blenderVersion}</b>
              </p>
              <p>
                Unity <b>{probe.unityVersion.split("\n")[0]}</b>
              </p>
              <p>
                URP <b>{probe.urp}</b>
              </p>
            </div>
          )}
          <Advanced>
            {(
              [
                ["blenderPath", "Blender 실행 파일"],
                ["unityPath", "기본 Unity 프로젝트"],
                ["unityEditorPath", "Unity Editor 실행 파일"],
              ] as const
            ).map(([k, label]) => (
              <Field key={k} label={label}>
                <input
                  value={settings[k]}
                  onChange={(e) =>
                    setSettings({ ...settings, [k]: e.target.value })
                  }
                />
              </Field>
            ))}
            <div className="inline-actions">
              {pathsDirty && (
                <button
                  title="저장한 경로로 되돌리기"
                  onClick={() =>
                    setSettings({
                      ...settings,
                      blenderPath: state.settings.blenderPath,
                      unityPath: state.settings.unityPath,
                      unityEditorPath: state.settings.unityEditorPath,
                    })
                  }
                >
                  취소
                </button>
              )}
              <button
                className="primary"
                onClick={() =>
                  run(
                    { type: "settings.update", settings },
                    "로컬 경로를 저장했습니다.",
                  )
                }
              >
                <Save size={15} /> 경로 저장
              </button>
            </div>
          </Advanced>
        </section>
        <section className="surface storage">
          <details className="ps-more">
            <summary>저장 위치</summary>
            <div className="ps-storage-row">
              <code title="SQLite + 로컬 에셋 · 저장 형식 v1 · 제작 엔진 계약 v1">
                {state.dataDir}
              </code>
              <button onClick={() => run({ type: "folder.open" })}>
                <FolderOpen size={16} /> 폴더 열기
              </button>
            </div>
          </details>
        </section>
      </div>
    </main>
  );
}
