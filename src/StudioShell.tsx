import { VersionCheck } from "./VersionCheck";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Box,
  Check,
  Pencil,
  ChevronRight,
  CircleAlert,
  Clock3,
  FolderOpen,
  Grid2X2,
  House,
  Layers3,
  LoaderCircle,
  Music2,
  Play,
  RefreshCw,
  Settings2,
  SlidersHorizontal,
  Skull,
  Swords,
  X,
} from "lucide-react";
import { App } from "./App";
import { BgmWorkshop } from "./BgmWorkshop";
import "./bgm.css";
import { FourTigerItems } from "./FourTigerItems";
import type {
  StudioBounds,
  StudioEntry,
  StudioNativeTool,
  StudioPage,
  StudioSummary,
  StudioTarget,
  StudioTool,
} from "../shared/studio";

const pages = [
  { id: "home", label: "홈", icon: House },
  { id: "tools", label: "도구", icon: Grid2X2 },
  { id: "runs", label: "실행", icon: Play },
  { id: "results", label: "결과", icon: Layers3 },
  { id: "settings", label: "설정", icon: Settings2 },
] as const;
const pageCopy: Record<StudioPage, { title: string; subtitle: string }> = {
  home: {
    title: "작업 공간",
    subtitle: "",
  },
  tools: { title: "도구", subtitle: "" },
  runs: {
    title: "실행",
    subtitle: "",
  },
  results: {
    title: "결과",
    subtitle: "",
  },
  settings: {
    title: "설정",
    subtitle: "",
  },
};
const toolNames: Record<StudioTool, string> = {
  map: "맵 제작",
  modeling: "3D 모델링",
  combat: "타격감 찾기",
  "hit-timing": "타격 타이밍",
  enemy: "몬스터 제작",
  bgm: "BGM 만들기",
  "four-tiger-items": "사인검 아이템",
};
const dockNames: Record<StudioTool, string> = {
  map: "맵",
  modeling: "모델링",
  combat: "타격감",
  "hit-timing": "타이밍",
  enemy: "몬스터",
  bgm: "BGM",
  "four-tiger-items": "아이템",
};
/** 사인검 아이템은 쓰지 않아 메뉴와 목록에서만 숨긴다. 코드와 저장된 초안은 그대로 둔다. 되돌리려면 아래에 다시 넣는다. */
const toolOrder = [
  "map",
  "modeling",
  "bgm",
  "combat",
  "hit-timing",
  "enemy",
] as const;
const isShown = (entry: StudioEntry) =>
  (toolOrder as readonly StudioTool[]).includes(entry.tool);
const toolCopy: Record<
  StudioTool,
  {
    category: string;
    description: string;
    flow: string;
    input: string;
    output: string;
  }
> = {
  map: {
    category: "MAP FORGE",
    description: "맵을 편집하고 레벨 디자인을 검토하세요.",
    flow: "편집 → 검토 → Unity 번들",
    input: "입력: 맵 설계·Unity 모듈",
    output: "결과: 맵 JSON·Unity 가져오기 ZIP",
  },
  "four-tiger-items": {
    category: "ITEM WORKSHOP",
    description: "20개 아이템과 아이콘을 만들고 검토.",
    flow: "초안 → 아이콘·편집 → 채택·출력",
    input: "입력: 사인검 기획·효과·아이콘 요청",
    output: "결과: 검토한 아이템 JSON·PNG",
  },
  modeling: {
    category: "ASSET CREATION",
    description: "아이디어에서 게임에 쓸 3D 에셋까지.",
    flow: "이미지 → 모델링 → Unity",
    input: "입력: 콘셉트·참고 이미지",
    output: "결과: 3D 모델·리깅·애니메이션",
  },
  combat: {
    category: "GAME FEEL",
    description: "직접 보고 비교하며, 원하는 손맛으로.",
    flow: "수치 제안 → 실행·비교 → 설정 저장",
    input: "입력: Unity 프로젝트·실험 조건",
    output: "결과: 비교 영상·선택한 타격감 설정",
  },
  "hit-timing": {
    category: "HIT TIMING",
    description: "애니메이션의 공격 판정 구간을 제안하고 검토.",
    flow: "프레임 촬영 → AI 제안 → 구간 검토",
    input: "입력: Unity 프로젝트·공격 애니메이션",
    output: "결과: 타이밍 제안·검토한 구간 설정",
  },
  enemy: {
    category: "ENEMY FORGE",
    description: "몬스터와 보스를 설계하고, 자연어로 새 스킬까지.",
    flow: "설계·AI 스킬 제작 → 검증 → Unity 프리팹",
    input: "입력: Unity 프로젝트·몬스터 컨셉·공격 설명",
    output: "결과: 몬스터·보스 프리팹과 공격 스크립트",
  },
  bgm: {
    category: "MUSIC CREATION",
    description: "장면의 분위기를 담은 나만의 배경음악.",
    flow: "분위기 선택 → 미리듣기 → MP3",
    input: "입력: 장르·감정·장면 설명",
    output: "결과: 30초 BGM 후보 3개",
  },
};
const toneNames: Record<StudioEntry["tone"], string> = {
  neutral: "대기·준비",
  active: "진행 중",
  review: "확인 필요",
  success: "완료",
  error: "오류",
};
type ModelingNavigation = {
  key: number;
  projectId?: string;
  tab?: string;
  create?: boolean;
};

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function dateLabel(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "날짜 정보 없음";
  return new Intl.DateTimeFormat("ko-KR", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function BrandMark() {
  return (
    <svg className="bkh-brand-mark" viewBox="0 0 256 256" aria-hidden="true">
      <rect x="8" y="8" width="240" height="240" rx="58" fill="#1F6FEB" />
      <g transform="translate(36 34) scale(4.6)">
        <path d="M7 10 13 6 20 10 27 6 33 10 31 26 25 33H15L9 26Z" fill="#FFFFFF" />
        <path d="m12 16 5 2-1 3-5-2m17-3-5 2 1 3 5-2M17 25h6l-3 4Z" fill="#1F6FEB" />
        <path d="m17 10 3 6 3-6M8 23l5 1M32 23l-5 1" stroke="#1F6FEB" strokeWidth="2.2" fill="none" />
      </g>
    </svg>
  );
}

function shortDate(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "날짜 정보 없음";
  return new Intl.DateTimeFormat("ko-KR", {
    month: "long",
    day: "numeric",
  }).format(date);
}

function ToolIcon({ tool, size = 19 }: { tool: StudioTool; size?: number }) {
  return tool === "map" ? <Grid2X2 size={size} aria-hidden="true" /> : tool === "modeling" ? (
    <Box size={size} aria-hidden="true" />
  ) : tool === "hit-timing" ? (
    <Clock3 size={size} aria-hidden="true" />
  ) : tool === "bgm" ? (
    <Music2 size={size} aria-hidden="true" />
  ) : tool === "four-tiger-items" ? (
    <Layers3 size={size} aria-hidden="true" />
  ) : tool === "enemy" ? (
    <Skull size={size} aria-hidden="true" />
  ) : (
    <Swords size={size} aria-hidden="true" />
  );
}

/** 타격 타이밍 '개발 중' 표시는 사용자 요청으로 없앴다. */
function ExperimentalBadge() {
  return null;
}

function EmptyState({
  title,
  detail,
  action,
  onAction,
  kind = "work",
}: {
  title: string;
  detail?: string;
  action?: string;
  onAction?: () => void;
  kind?: "work" | "filter" | "error";
}) {
  const Icon =
    kind === "error"
      ? CircleAlert
      : kind === "filter"
        ? SlidersHorizontal
        : FolderOpen;
  return (
    <div className="bkh-empty">
      <span className="bkh-empty-icon">
        <Icon size={25} strokeWidth={1.5} />
      </span>
      <h3 className="bkh-empty-title">{title}</h3>
      {detail && <p className="bkh-empty-copy">{detail}</p>}
      {action && onAction && (
        <button className="bkh-button bkh-button-primary bkh-empty-action" onClick={onAction}>
          {action}
          <ArrowRight size={16} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

function EntryList({
  entries,
  open,
  context,
}: {
  entries: StudioEntry[];
  open: (target: StudioTarget) => void;
  context: "projects" | "runs" | "results";
}) {
  return (
    <div className="bkh-entry-list">
      <div className="bkh-list-heading" aria-hidden="true">
        <span>
          {context === "projects"
            ? "프로젝트"
            : context === "runs"
              ? "실행 기록"
              : "결과"}
        </span>
        <span>상태</span>
        <span>최근 변경</span>
        <span />
      </div>
      <div className="bkh-entry-scroll">
      {entries.map((entry) => (
        <button
          key={`${entry.tool}:${entry.id}`}
          className="bkh-entry"
          onClick={() => open(entry.target)}
          aria-label={`${entry.title}, ${toolNames[entry.tool]}, ${entry.status}, 열기`}
        >
          <span className="bkh-entry-main">
            <span className={`bkh-entry-icon bkh-entry-icon-${entry.tool}`}>
              <ToolIcon tool={entry.tool} />
            </span>
            <span className="bkh-entry-copy">
              <span className="bkh-entry-title" title={entry.title}>
                {entry.title}
                {entry.tool === "hit-timing" && <ExperimentalBadge />}
              </span>
              <span className="bkh-entry-detail" title={entry.detail || undefined}>
                {toolNames[entry.tool]}
                {entry.projectName && entry.projectName !== entry.title
                  ? ` · ${entry.projectName}`
                  : ""}
              </span>
            </span>
          </span>
          <span className={`bkh-status bkh-status-${entry.tone}`} title={entry.status}>
            <span className="bkh-status-dot" />
            <span className="bkh-status-text">{entry.status}</span>
          </span>
          <span className="bkh-entry-date" title={dateLabel(entry.updatedAt)}>
            {shortDate(entry.updatedAt)}
          </span>
          <ChevronRight className="bkh-entry-chevron" size={17} />
        </button>
      ))}
      </div>
    </div>
  );
}

export function StudioShell() {
  const bridge = typeof window.studio !== "undefined";
  const [page, setPage] = useState<StudioPage>("home");
  const [activeTool, setActiveTool] = useState<StudioTool | null>(null);
  const [summary, setSummary] = useState<StudioSummary | null>(null);
  const [summaryError, setSummaryError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [actionError, setActionError] = useState("");
  const [choosingProject, setChoosingProject] =
    useState<StudioNativeTool | null>(null);
  const [modelingMounted, setModelingMounted] = useState(false);
  const [bgmMounted, setBgmMounted] = useState(false);
  const [itemsMounted, setItemsMounted] = useState(false);
  const [itemsNavigation, setItemsNavigation] = useState<{
    key: number;
    projectId?: string;
  }>({ key: 0 });
  const [modelingLocation, setModelingLocation] = useState<{ tab: string; projectName?: string; projectId?: string }>({ tab: "home" });
  const [renaming, setRenaming] = useState<string | undefined>();
  const [renameError, setRenameError] = useState("");
  async function saveProjectName() {
    const id = modelingLocation.projectId, name = (renaming ?? "").trim();
    if (!id || renaming === undefined) return;
    if (!name || name.length > 100) { setRenameError("이름은 1–100자로 입력하세요."); return; }
    if (name === modelingLocation.projectName) { setRenaming(undefined); return; }
    try {
      await window.desktop.call({ type: "project.update", id, patch: { name } });
      setModelingLocation(current => ({ ...current, projectName: name }));
      setRenaming(undefined); setRenameError("");
    } catch (cause) { setRenameError(cause instanceof Error ? cause.message : String(cause)); }
  }
  const [modelingNavigation, setModelingNavigation] =
    useState<ModelingNavigation>({ key: 0, tab: "home" });
  const [nativeNavigation, setNativeNavigation] = useState<{
    key: number;
    target: StudioTarget;
  }>({ key: 0, target: { tool: "combat" } });
  const [nativeError, setNativeError] = useState("");
  const [toolFilter, setToolFilter] = useState<"all" | StudioTool>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | StudioEntry["tone"]>(
    "all",
  );
  const nativeContainer = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  const request = useRef<Promise<void> | null>(null);
  const nativeEpoch = useRef(0);
  const nativeTool: StudioNativeTool | null =
    activeTool === "map" || activeTool === "combat" || activeTool === "hit-timing" || activeTool === "enemy"
      ? activeTool
      : null;

  const refresh = useCallback((): Promise<void> => {
    if (!bridge) return Promise.resolve();
    if (request.current) return request.current;
    setRefreshing(true);
    request.current = window.studio
      .summary()
      .then((value) => {
        if (!alive.current) return;
        setSummary({
          ...value,
          projects: value.projects.filter(isShown),
          runs: value.runs.filter(isShown),
          results: value.results.filter(isShown),
        });
        setSummaryError("");
      })
      .catch((error: unknown) => {
        if (alive.current) setSummaryError(errorText(error));
      })
      .finally(() => {
        request.current = null;
        if (alive.current) setRefreshing(false);
      });
    return request.current;
  }, [bridge]);

  useEffect(() => {
    alive.current = true;
    void refresh();
    const timer = window.setInterval(() => {
      void refresh();
    }, 3000);
    return () => {
      alive.current = false;
      window.clearInterval(timer);
    };
  }, [refresh]);

  const hideNativeTools = useCallback(() => {
    nativeEpoch.current += 1;
    if (bridge)
      void window.studio.hideTools().catch((error: unknown) => {
        if (alive.current)
          setActionError(`도구 화면을 숨기지 못했습니다. ${errorText(error)}`);
      });
  }, [bridge]);

  const navigate = useCallback(
    (destination: StudioPage) => {
      hideNativeTools();
      setActiveTool(null);
      setPage(destination);
      setActionError("");
      void refresh();
    },
    [hideNativeTools, refresh],
  );

  const open = useCallback(
    (target: StudioTarget) => {
      if (!bridge) return;
      setActionError("");
      // Issue hide before changing React state so rapid native-to-native switches
      // cannot leave the previous view over the newly selected workspace.
      hideNativeTools();
      if (target.tool === "modeling") {
        setModelingMounted(true);
        if (target.projectId || target.tab || target.create) {
          setModelingNavigation((previous) => ({
            key: previous.key + 1,
            projectId: target.projectId,
            tab: target.tab,
            create: target.create,
          }));
        }
      } else if (target.tool === "bgm") {
        setBgmMounted(true);
      } else if (target.tool === "four-tiger-items") {
        setItemsMounted(true);
        setItemsNavigation((previous) => ({
          key: previous.key + 1,
          projectId: target.projectId,
        }));
      } else {
        setNativeError("");
        setNativeNavigation((previous) => ({ key: previous.key + 1, target }));
      }
      setActiveTool(target.tool);
    },
    [bridge, hideNativeTools],
  );

  useEffect(() => {
    if (!nativeTool || !bridge || !nativeContainer.current) return;
    const container = nativeContainer.current;
    const epoch = ++nativeEpoch.current;
    let disposed = false;
    let frame = 0;
    let shown = false;
    let showing = false;
    let lastBounds = "";
    const bounds = (): StudioBounds => {
      const rect = container.getBoundingClientRect();
      return {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.max(1, Math.round(rect.width)),
        height: Math.max(1, Math.round(rect.height)),
      };
    };
    const fail = (error: unknown) => {
      if (disposed || nativeEpoch.current !== epoch) return;
      setNativeError(errorText(error));
      void window.studio.hideTools().catch(() => {});
    };
    const sync = () => {
      if (disposed || nativeEpoch.current !== epoch) return;
      const next = bounds();
      const key = JSON.stringify(next);
      if (!shown && !showing) {
        showing = true;
        lastBounds = key;
        void window.studio
          .showTool(nativeTool, next, nativeNavigation.target)
          .then(() => {
            if (disposed || nativeEpoch.current !== epoch) return;
            shown = true;
            showing = false;
            sync();
          })
          .catch(fail);
      } else if (shown && key !== lastBounds) {
        lastBounds = key;
        void window.studio.resizeTool(nativeTool, next).catch(fail);
      }
    };
    const schedule = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(sync);
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(container);
    window.addEventListener("resize", schedule);
    schedule();
    return () => {
      disposed = true;
      window.cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      // The native view is retained by the host; only its visibility changes.
      void window.studio.hideTools().catch(() => {});
    };
  }, [nativeTool, nativeNavigation, bridge]);

  const chooseProject = async (tool: StudioNativeTool) => {
    if (!bridge || choosingProject) return;
    setChoosingProject(tool);
    setActionError("");
    try {
      if (tool === "combat") await window.studio.chooseCombatProject();
      else await window.studio.chooseHitTimerProject();
      await refresh();
    } catch (error) {
      if (alive.current) setActionError(errorText(error));
    } finally {
      if (alive.current) setChoosingProject(null);
    }
  };

  const listEntries = summary
    ? page === "results"
      ? summary.results
      : summary.runs
    : [];
  const filteredEntries = listEntries.filter(
    (entry) =>
      (toolFilter === "all" || entry.tool === toolFilter) &&
      (statusFilter === "all" || entry.tone === statusFilter),
  );
  const activeCount =
    summary?.runs.filter((entry) => entry.tone === "active").length ?? 0;
  const isHome = !activeTool && (page === "home" || page === "tools");
  const toolInside =
    activeTool === "modeling" && modelingLocation.tab !== "home"
      ? modelingLocation.tab === "settings" ? "연결 설정" : modelingLocation.projectName ?? "작업"
      : "";
  const goToolMain = (tool: StudioTool) => {
    if (tool === "modeling") open({ tool: "modeling", tab: "home" });
    else if (tool === "map" || tool === "combat" || tool === "hit-timing" || tool === "enemy")
      void window.studio.toolMain(tool).catch(() => {});
    else {
      const root = document.querySelector(`[data-testid="workspace-${tool}"]`);
      root?.querySelectorAll<HTMLElement>("*").forEach((el) => {
        if (el.scrollTop > 0) el.scrollTo({ top: 0, behavior: "smooth" });
      });
    }
  };
  useEffect(() => {
    if (bridge) void window.studio.setTitleBar(isHome ? "canvas" : "panel").catch(() => {});
  }, [bridge, isHome]);
  const copy = activeTool
    ? {
        title: toolNames[activeTool],
        subtitle: "",
      }
    : pageCopy[page];

  return (
    <div className={`bkh-shell bkh-shell-v2${isHome ? " bkh-is-home" : " bkh-has-dock"}`}>
      {!isHome && (
        <div className="bkh-dock-rail">
          <nav className="bkh-dock" aria-label="백호툴 도구 전환">
            <button
              data-testid="nav-home"
              className="bkh-dock-item"
              data-tip="홈"
              aria-label="홈"
              onClick={() => navigate("home")}
            >
              <House size={21} strokeWidth={1.8} />
              <span className="bkh-dock-label" aria-hidden="true">홈</span>
            </button>
            <span className="bkh-dock-rule" aria-hidden="true" />
            {toolOrder.map((tool) => (
              <button
                key={tool}
                data-testid={`tool-${tool}`}
                className={`bkh-dock-item${activeTool === tool ? " bkh-dock-item-active" : ""}`}
                data-tip={toolNames[tool]}
                aria-label={`${toolNames[tool]}`}
                aria-current={activeTool === tool ? "page" : undefined}
                disabled={!bridge}
                onClick={() => (activeTool === tool ? goToolMain(tool) : open({ tool }))}
              >
                <ToolIcon tool={tool} size={21} />
                <span className="bkh-dock-label" aria-hidden="true">{dockNames[tool]}</span>
              </button>
            ))}
            <span className="bkh-dock-rule" aria-hidden="true" />
            {pages
              .filter(({ id }) => id === "runs" || id === "results" || id === "settings")
              .map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  data-testid={`nav-${id}`}
                  className={`bkh-dock-item${!activeTool && page === id ? " bkh-dock-item-active" : ""}`}
                  data-tip={label}
                  aria-label={id === "runs" && activeCount > 0 ? `${label}, ${activeCount}개 진행 중` : label}
                  aria-current={!activeTool && page === id ? "page" : undefined}
                  onClick={() => navigate(id)}
                >
                  <Icon size={20} strokeWidth={1.8} />
                  <span className="bkh-dock-label" aria-hidden="true">{label}</span>
                  {id === "runs" && activeCount > 0 && (
                    <span className="bkh-dock-count" aria-hidden="true">
                      {activeCount}
                    </span>
                  )}
                </button>
              ))}
          </nav>
        </div>
      )}

      <div className="bkh-main">
        {isHome ? (
          <header className="bkh-homebar">
            <button
              data-testid="nav-home"
              className="bkh-homebar-brand"
              onClick={() => navigate("home")}
              aria-label="백호툴 홈"
            >
              <BrandMark />
              <span>백호툴</span>
            </button>
            <nav className="bkh-homebar-nav" aria-label="기록과 설정">
              {pages
                .filter(({ id }) => id === "runs" || id === "results" || id === "settings")
                .map(({ id, label }) => (
                  <button
                    key={id}
                    data-testid={`nav-${id}`}
                    className="bkh-homebar-link"
                    onClick={() => navigate(id)}
                  >
                    {label}
                    {id === "runs" && activeCount > 0 && (
                      <span
                        className="bkh-nav-count"
                        aria-label={`${activeCount}개 진행 중`}
                      >
                        {activeCount}
                      </span>
                    )}
                  </button>
                ))}
              <button
                className="bkh-refresh"
                onClick={() => {
                  void refresh();
                }}
                disabled={!bridge || refreshing}
                aria-label="작업 목록 새로고침"
                title="작업 목록 새로고침"
              >
                <RefreshCw size={17} className={refreshing ? "bkh-spin" : ""} />
              </button>
            </nav>
          </header>
        ) : (
          <header className="bkh-header" key={activeTool ?? page}>
            <div className="bkh-header-copy">
              <div className="bkh-tool-title-row">
                {toolInside ? (
                  <nav className="bkh-crumbs" aria-label="현재 위치">
                    <button
                      className="bkh-crumb-root"
                      data-testid="tool-main"
                      onClick={() => activeTool && goToolMain(activeTool)}
                      title={`${copy.title} 첫 화면`}
                    >
                      {copy.title}
                    </button>
                    <ChevronRight size={18} aria-hidden="true" className="bkh-crumb-sep" />
                    {activeTool === "modeling" && modelingLocation.projectId && modelingLocation.tab !== "settings" ? (
                      renaming !== undefined ? (
                        <form className="bkh-crumb-rename" onSubmit={event => { event.preventDefault(); void saveProjectName(); }}>
                          <input autoFocus aria-label="프로젝트 이름" value={renaming} maxLength={100}
                            onChange={event => { setRenaming(event.target.value); setRenameError(""); }}
                            onKeyDown={event => { if (event.key === "Escape") { setRenaming(undefined); setRenameError(""); } }} />
                          <button type="submit" className="bkh-crumb-rename-save"><Check size={16} aria-hidden="true" /> 저장</button>
                          <button type="button" onClick={() => { setRenaming(undefined); setRenameError(""); }}>취소</button>
                          {renameError && <span role="alert" className="bkh-crumb-rename-error">{renameError}</span>}
                        </form>
                      ) : (
                        <h1 className="bkh-page-title bkh-crumb-current">
                          <button type="button" className="bkh-crumb-edit" title="이름 바꾸기" data-testid="project-rename"
                            onClick={() => setRenaming(modelingLocation.projectName ?? "")}>
                            {toolInside}<Pencil size={16} aria-hidden="true" /><span className="bkh-visually-hidden">이름 바꾸기</span>
                          </button>
                        </h1>
                      )
                    ) : (
                      <h1 className="bkh-page-title bkh-crumb-current">{toolInside}</h1>
                    )}
                  </nav>
                ) : activeTool ? (
                  <h1 className="bkh-page-title">
                    <button
                      className="bkh-title-button"
                      data-testid="tool-main"
                      onClick={() => goToolMain(activeTool)}
                      title={`${copy.title} 첫 화면`}
                    >
                      {copy.title}
                    </button>
                  </h1>
                ) : (
                  <h1 className="bkh-page-title">{copy.title}</h1>
                )}
                {activeTool === "hit-timing" && <ExperimentalBadge />}
              </div>
              {copy.subtitle && (
                <p className="bkh-page-subtitle">{copy.subtitle}</p>
              )}
            </div>
            {!activeTool && (
              <div className="bkh-header-actions">
                <button
                  className="bkh-refresh"
                  onClick={() => {
                    void refresh();
                  }}
                  disabled={!bridge || refreshing}
                  aria-label="작업 목록 새로고침"
                  title="작업 목록 새로고침"
                >
                  <RefreshCw size={17} className={refreshing ? "bkh-spin" : ""} />
                </button>
              </div>
            )}
          </header>
        )}

        <div id="bkh-header-slot" className="bkh-header-slot" hidden={activeTool !== "modeling" || !modelingLocation.projectName} />
        {(summaryError || actionError) && (
          <div className="bkh-alert" role="alert">
            <CircleAlert size={18} />
            <div className="bkh-alert-copy">
              <strong>
                {actionError
                  ? "작업 실패"
                  : summary
                    ? "새로고침 실패 · 이전 목록 표시"
                    : "목록 불러오기 실패"}
              </strong>
              <span>{actionError || summaryError}</span>
            </div>
            {actionError ? (
              <button
                className="bkh-alert-button"
                onClick={() => setActionError("")}
                aria-label="오류 안내 닫기"
              >
                <X size={16} />
              </button>
            ) : (
              <button
                className="bkh-alert-button"
                disabled={refreshing}
                onClick={() => {
                  void refresh();
                }}
              >
                다시 시도
              </button>
            )}
          </div>
        )}

        {!bridge ? (
          <main className="bkh-content">
            <div className="bkh-desktop-needed">
              <span className="bkh-empty-icon">
                <Box size={28} strokeWidth={1.5} />
              </span>
              <h2 className="bkh-section-title">데스크톱 앱 필요</h2>
            </div>
          </main>
        ) : (
          <>
            {!activeTool && (
              <main className="bkh-content" id="bkh-content">
                {(page === "home" || page === "tools") && (
                  <>
                    <section className="bkh-launch" aria-label="도구">
                      {toolOrder.map((tool) => (
                        <button
                          key={tool}
                          data-testid={`tool-${tool}`}
                          className="bkh-launch-item"
                          // 홈에서 도구를 누르면 그 도구의 첫 화면으로 간다(이어서 하기는 아래 카드로).
                          onClick={() => {
                            if (tool === "modeling") open({ tool: "modeling", tab: "home" });
                            else { open({ tool }); window.setTimeout(() => goToolMain(tool), 0); }
                          }}
                          disabled={!bridge}
                        >
                          <span className="bkh-launch-icon">
                            <ToolIcon tool={tool} size={46} />
                          </span>
                          <span className="bkh-launch-name">{toolNames[tool]}</span>
                          {tool === "hit-timing" && (
                            <span className="bkh-launch-desc">
                              <ExperimentalBadge />
                            </span>
                          )}
                        </button>
                      ))}
                    </section>
                    {page === "home" && (
                      <section className="bkh-recent">
                        <div className="bkh-section-heading">
                          <div>
                            <h2 className="bkh-section-title">이어서 하기</h2>
                          </div>
                          <button
                            className="bkh-text-button"
                            onClick={() => navigate("runs")}
                          >
                            모두 보기
                            <ChevronRight size={16} aria-hidden="true" />
                          </button>
                        </div>
                        {!summary && !summaryError ? (
                          <div className="bkh-loading" role="status">
                            <LoaderCircle className="bkh-spin" size={20} />
                            불러오는 중…
                          </div>
                        ) : summary?.projects.length ? (
                          <div className="bkh-recent-strip">
                            {summary.projects.slice(0, 3).map((entry) => (
                              <button
                                key={`${entry.tool}:${entry.id}`}
                                className="bkh-recent-card"
                                onClick={() => open(entry.target)}
                                aria-label={`${entry.title}, ${toolNames[entry.tool]}, ${entry.status}, 열기`}
                                title={dateLabel(entry.updatedAt)}
                              >
                                <span className="bkh-recent-icon">
                                  <ToolIcon tool={entry.tool} size={20} />
                                </span>
                                <span className="bkh-recent-copy">
                                  <span className="bkh-entry-title">
                                    {entry.title}
                                  </span>
                                  <span className="bkh-recent-meta">
                                    {toolNames[entry.tool]} ·{" "}
                                    {shortDate(entry.updatedAt)}
                                  </span>
                                </span>
                                <span className={`bkh-status bkh-status-${entry.tone}`}>
                                  <span className="bkh-status-dot" />
                                  <span className="bkh-status-text">{entry.status}</span>
                                </span>
                              </button>
                            ))}
                          </div>
                        ) : summaryError && !summary ? (
                          <EmptyState
                            kind="error"
                            title="불러오기 실패"
                            action="다시 시도"
                            onAction={() => {
                              void refresh();
                            }}
                          />
                        ) : (
                          <EmptyState
                            title="작업 없음"
                            action="새 프로젝트"
                            onAction={() =>
                              open({ tool: "modeling", create: true })
                            }
                          />
                        )}
                      </section>
                    )}
                  </>
                )}

                {(page === "runs" || page === "results") && (
                  <section className="bkh-records">
                    <div className="bkh-records-top">
                      <div
                        className="bkh-filter-tabs ui-seg"
                        role="group"
                        aria-label="도구 필터"
                      >
                        {(["all", ...toolOrder] as const).map((tool) => (
                          <button
                            key={tool}
                            type="button"
                            className={`bkh-filter-tab${toolFilter === tool ? " bkh-filter-tab-active" : ""}`}
                            aria-pressed={toolFilter === tool}
                            title={tool === "all" ? undefined : `${toolNames[tool]}`}
                            onClick={() =>
                              setToolFilter((current) =>
                                current === tool ? "all" : tool,
                              )
                            }
                          >
                            {tool === "all" ? "전체" : dockNames[tool]}
                          </button>
                        ))}
                      </div>
                      <div
                        className="bkh-status-filter ui-seg"
                        role="group"
                        aria-label="상태 필터"
                      >
                        {(["all", ...Object.keys(toneNames)] as Array<typeof statusFilter>).map(
                          (tone) => (
                            <button
                              key={tone}
                              type="button"
                              className={`bkh-status-chip bkh-status-chip-${tone}`}
                              aria-pressed={statusFilter === tone}
                              onClick={() =>
                                setStatusFilter((current) =>
                                  current === tone ? "all" : tone,
                                )
                              }
                            >
                              {tone !== "all" && <span className="bkh-status-dot" />}
                              {tone === "all" ? "모든 상태" : toneNames[tone]}
                            </button>
                          ),
                        )}
                      </div>
                      {(toolFilter !== "all" || statusFilter !== "all") && (
                        <button
                          type="button"
                          className="bkh-clear-filter"
                          data-testid="records-clear-filter"
                          onClick={() => {
                            setToolFilter("all");
                            setStatusFilter("all");
                          }}
                        >
                          <X size={16} aria-hidden="true" />
                          필터 지우기
                        </button>
                      )}
                    </div>
                    <div className="bkh-records-card">
                    {!summary && !summaryError ? (
                      <div className="bkh-loading" role="status">
                        <LoaderCircle className="bkh-spin" size={20} />
                        불러오는 중…
                      </div>
                    ) : filteredEntries.length ? (
                      <EntryList
                        entries={filteredEntries}
                        open={open}
                        context={page}
                      />
                    ) : summaryError && !summary ? (
                      <EmptyState
                        kind="error"
                        title="불러오기 실패"
                        action="다시 시도"
                        onAction={() => {
                          void refresh();
                        }}
                      />
                    ) : listEntries.length ? (
                      <EmptyState
                        kind="filter"
                        title="맞는 항목 없음"
                        action="필터 지우기"
                        onAction={() => {
                          setToolFilter("all");
                          setStatusFilter("all");
                        }}
                      />
                    ) : (
                      <EmptyState
                        title={page === "runs" ? "실행 기록 없음" : "결과 없음"}
                        action="도구 열기"
                        onAction={() => navigate("tools")}
                      />
                    )}
                    {filteredEntries.length > 0 && (
                      <div className="bkh-records-foot">
                        <span className="bkh-records-count">
                          {filteredEntries.length === listEntries.length
                            ? `${listEntries.length}개`
                            : `${filteredEntries.length} / ${listEntries.length}개`}
                        </span>
                        <p
                          className="bkh-records-note"
                          title="3초마다 갱신 · 항목을 누르면 해당 도구에서 열기"
                        >
                          <Clock3 size={14} aria-hidden="true" />
                          자동 갱신
                        </p>
                      </div>
                    )}
                    </div>
                  </section>
                )}

                {page === "settings" && (
                  <div className="bkh-settings">
                    <section className="bkh-settings-section">
                      <div className="bkh-section-heading">
                        <div>
                          <h2 className="bkh-section-title">도구 연결</h2>
                        </div>
                      </div>
                      <div className="bkh-setting-row">
                        <span className="bkh-entry-icon bkh-entry-icon-modeling">
                          <Box size={21} />
                        </span>
                        <div className="bkh-setting-copy">
                          <h3 className="bkh-setting-title">3D 모델링</h3>
                        </div>
                        <span className="bkh-setting-state" />
                        <div className="bkh-setting-actions">
                          <button
                            className="bkh-text-button"
                            onClick={() =>
                              open({ tool: "modeling", tab: "settings" })
                            }
                          >
                            연결 설정
                            <ArrowUpRight size={14} />
                          </button>
                        </div>
                      </div>
                      {(
                        [
                          ["combat", "타격감 찾기", Swords, summary?.combat] as const,
                          ["hit-timing", "타격 타이밍", Clock3, summary?.hitTimer] as const,
                        ]
                      ).map(([tool, name, Icon, state]) => (
                        <div className="bkh-setting-row" key={tool}>
                          <span className={`bkh-entry-icon bkh-entry-icon-${tool}`}>
                            <Icon size={21} />
                          </span>
                          <div className="bkh-setting-copy">
                            <h3 className="bkh-setting-title">
                              {name}
                              {tool === "hit-timing" && <ExperimentalBadge />}
                            </h3>
                            <p
                              className="bkh-setting-description"
                              title={state?.projectPath || undefined}
                            >
                              {state?.projectName || "프로젝트 없음"}
                            </p>
                          </div>
                          <span className="bkh-setting-state">
                            <span
                              className={`bkh-inline-status${state?.connected ? " bkh-inline-status-ready" : ""}`}
                            >
                              {state?.connected ? (
                                <Check size={14} />
                              ) : (
                                <span className="bkh-small-dot" />
                              )}
                              {state?.connected ? "Unity 연결됨" : "Unity 대기"}
                            </span>
                          </span>
                          <div className="bkh-setting-actions">
                            <button
                              className="bkh-button bkh-button-secondary"
                              disabled={choosingProject !== null}
                              onClick={() => {
                                void chooseProject(tool);
                              }}
                            >
                              {choosingProject === tool ? (
                                <LoaderCircle className="bkh-spin" size={15} />
                              ) : (
                                <FolderOpen size={15} />
                              )}
                              프로젝트 선택
                            </button>
                            {tool === "combat" ? (
                              <button
                                className="bkh-text-button"
                                onClick={() =>
                                  open({ tool: "combat", tab: "setup" })
                                }
                              >
                                연결 설정
                                <ArrowUpRight size={14} />
                              </button>
                            ) : (
                              <button
                                className="bkh-text-button"
                                onClick={() => open({ tool: "hit-timing" })}
                              >
                                열기
                                <ArrowUpRight size={14} />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </section>
                    {summary?.combat.error && (
                      <div className="bkh-setting-warning" role="alert">
                        <CircleAlert size={17} />
                        <span>타격감 찾기: {summary.combat.error}</span>
                      </div>
                    )}
                    {summary?.hitTimer.error && (
                      <div className="bkh-setting-warning" role="alert">
                        <CircleAlert size={17} />
                        <span>타격 타이밍: {summary.hitTimer.error}</span>
                      </div>
                    )}
                    {!!summary?.warnings.length && (
                      <section className="bkh-settings-section">
                        <h2 className="bkh-section-title">확인 필요</h2>
                        {summary.warnings.map((warning, index) => (
                          <div className="bkh-setting-warning" key={index}>
                            <CircleAlert size={17} />
                            <span>{warning}</span>
                          </div>
                        ))}
                      </section>
                    )}
                    <details className="ui-advanced bkh-settings-advanced">
                      <summary>고급 설정</summary>
                      <h3 className="bkh-advanced-title">버전</h3>
                      <VersionCheck />
                      <h3 className="bkh-advanced-title">프로젝트 폴더</h3>
                      <div className="bkh-storage-row">
                        <span className="bkh-storage-label">
                          <Swords size={16} />
                          타격감 찾기
                        </span>
                        <code className="bkh-path bkh-storage-path">
                          {summary?.combat.projectPath || "없음"}
                        </code>
                      </div>
                      <div className="bkh-storage-row">
                        <span className="bkh-storage-label">
                          <Clock3 size={16} />
                          타격 타이밍
                        </span>
                        <code className="bkh-path bkh-storage-path">
                          {summary?.hitTimer.projectPath || "없음"}
                        </code>
                      </div>
                      <h3 className="bkh-advanced-title">저장 위치</h3>
                      {(
                        [
                          ["3D 모델링", Box, summary?.storage.modeling],
                          ["타격감 찾기", Swords, summary?.storage.combat],
                          ["타격 타이밍", Clock3, summary?.storage.hitTimer],
                          ["사인검 아이템", Layers3, summary?.storage.fourTigerItems],
                        ] as const
                      ).map(([label, Icon, value]) => (
                        <div className="bkh-storage-row" key={label}>
                          <span className="bkh-storage-label">
                            <Icon size={16} />
                            {label}
                          </span>
                          <code className="bkh-storage-path">
                            {value ||
                              (summaryError ? "확인 실패" : "불러오는 중…")}
                          </code>
                        </div>
                      ))}
                    </details>
                  </div>
                )}
              </main>
            )}

            {modelingMounted && (
              <div
                data-testid="workspace-modeling"
                className="bkh-modeling"
                style={{ display: activeTool === "modeling" ? "flex" : "none" }}
                aria-hidden={activeTool !== "modeling"}
              >
                <App embedded navigation={modelingNavigation} onLocation={setModelingLocation} />
              </div>
            )}
            {bgmMounted && (
              <div
                data-testid="workspace-bgm"
                className="bkh-bgm"
                style={{ display: activeTool === "bgm" ? "flex" : "none" }}
                aria-hidden={activeTool !== "bgm"}
              >
                <BgmWorkshop active={activeTool === "bgm"} />
              </div>
            )}
            {itemsMounted && (
              <div
                data-testid="workspace-four-tiger-items"
                className="bkh-modeling"
                style={{
                  display: activeTool === "four-tiger-items" ? "block" : "none",
                }}
                aria-hidden={activeTool !== "four-tiger-items"}
              >
                <FourTigerItems
                  active={activeTool === "four-tiger-items"}
                  navigation={itemsNavigation}
                />
              </div>
            )}
            {nativeTool && (
              <div
                data-testid={`workspace-${nativeTool}`}
                className="bkh-native"
                ref={nativeContainer}
              >
                {nativeError ? (
                  <EmptyState
                    kind="error"
                    title={`${toolNames[nativeTool]} 열기 실패`}
                    detail={nativeError}
                    action="다시 시도"
                    onAction={() => open(nativeNavigation.target)}
                  />
                ) : (
                  <div className="bkh-loading" role="status">
                    <LoaderCircle className="bkh-spin" size={22} />
                    여는 중…
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
