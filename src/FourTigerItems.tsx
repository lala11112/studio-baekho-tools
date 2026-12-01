import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  Download,
  FolderOpen,
  LoaderCircle,
  Plus,
  X,
} from "lucide-react";
import {
  elements,
  elementNames,
  previewSp,
  type Element,
  type ExportReceipt,
  type ProjectSummary,
  type SainGeomItemProject,
  type ValidationReport,
  type PolicyValues,
  type PolicyKey,
} from "../shared/four-tiger-items";
import { FourTigerItemEditor, ItemIcon } from "./FourTigerItemEditor";
import { FourTigerMenu } from "./FourTigerMenu";
import "./four-tiger-items.css";
const reviewNames = {
  draft: "초안",
  reviewed: "검토됨",
  adopted: "채택",
  held: "보류",
};
// 오행별 강조색 (열 머리와 카드 윗선)
const elementColors: Record<Element, string> = {
  wood: "#1B8F58",
  fire: "#D92D45",
  earth: "#A66E08",
  metal: "#56606E",
  water: "#1F6FEB",
};
const numericPolicies = [
  "maxSpCap",
  "regenCap",
  "minDodgeCost",
  "minSwitchCost",
] as const;
const policyUnits: Partial<Record<PolicyKey, string>> = {
  maxSpCap: "SP",
  regenCap: "SP/초",
  minDodgeCost: "SP",
  minSwitchCost: "SP",
};
// 고정 정책(바꿀 수 없는 값)을 화면 말로. 켜고 끄는 값은 잠긴 스위치로 보인다.
const policyValueText = (value: unknown) =>
  value === "additiveBySource"
    ? "소스별 합산"
    : value === "refresh"
      ? "갱신"
      : typeof value === "number"
        ? `${value}회`
        : String(value);
type StepNumber = 1 | 2 | 3;
const stepList: [StepNumber, string][] = [
  [1, "아이템 검토"],
  [2, "공통 기준"],
  [3, "내보내기"],
];
const policyNames: Record<PolicyKey, string> = {
  maxSpCap: "최대 SP 상한",
  regenCap: "재생/초 상한",
  minDodgeCost: "회피 비용 하한",
  minSwitchCost: "전환 비용 하한",
  stacking: "서로 다른 소스 가산",
  sourceStackLimit: "소스당 최대 중첩",
  timedRefresh: "시간 버프 재발동 갱신",
  removeOnItemLoss: "소지 해제 시 제거",
  refillOnMaxIncrease: "최대치 증가 시 현재 자원 지급",
  clampOnMaxDecrease: "최대치 감소 시 초과 자원 제한",
};
export function FourTigerItems({
  active,
  navigation,
}: {
  active: boolean;
  navigation: { key: number; projectId?: string };
}) {
  const api = window.fourTigerItems;
  const [projects, setProjects] = useState<ProjectSummary[]>([]),
    [project, setProject] = useState<SainGeomItemProject | null>(null),
    [selected, setSelected] = useState(""),
    [marked, setMarked] = useState<string[]>([]),
    [filter, setFilter] = useState("all"),
    [grade, setGrade] = useState("all"),
    [state, setState] = useState("all"),
    [table, setTable] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [report, setReport] = useState<ValidationReport | null>(null),
    [receipt, setReceipt] = useState<ExportReceipt | null>(null),
    [confirm, setConfirm] = useState(false),
    [restoreId, setRestoreId] = useState<string | null>(null),
    [previewForm, setPreviewForm] = useState<Element>("wood"),
    [previewTimed, setPreviewTimed] = useState(false),
    [style, setStyle] = useState(""),
    [policies, setPolicies] = useState<PolicyValues | null>(null),
    [editorDirty, setEditorDirty] = useState(false);
  const navigationEpoch = useRef(0);
  // 화면 단계(1 아이템 검토 · 2 공통 기준 · 3 내보내기). 훅 순서 유지를 위해 기존 훅 뒤에 둔다.
  const [step, setStep] = useState<StepNumber>(1);
  // 저장 안 한 수정이 있을 때: 이동을 멈추고 먼저 묻는다 / 검토가 풀리는 저장은 확인을 받는다
  const [leave, setLeave] = useState<{ run: () => void; itemOnly: boolean } | null>(null),
    [resetSave, setResetSave] = useState<"policies" | "style" | null>(null);
  const saveEditor = useRef<(() => Promise<boolean>) | null>(null);
  // "버리고 이동"은 편집 판을 새로 열어 화면에 남은 수정을 확실히 지운다
  const [editorKey, setEditorKey] = useState(0);
  const applyProject = (next: SainGeomItemProject) =>
    setProject((current) =>
      current?.projectId === next.projectId && current.revision > next.revision
        ? current
        : next,
    );
  const refreshList = () => api.list().then(setProjects);
  const load = async (id: string) => {
    const epoch = ++navigationEpoch.current;
    setBusy(true);
    try {
      if (!id) {
        setProject(null);
        setReceipt(null);
        return;
      }
      const p = await api.read({ projectId: id });
      if (epoch !== navigationEpoch.current) return;
      applyProject(p);
      setSelected(p.items[0]?.candidateKey ?? "");
      setMarked([]);
      setStyle(p.iconStyle);
      setPolicies({ ...p.ruleProfile.proposed });
      setError("");
      setReceipt(null);
    } catch (e) {
      if (epoch === navigationEpoch.current)
        setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (epoch === navigationEpoch.current) setBusy(false);
    }
  };
  useEffect(() => {
    if (active) void refreshList().catch((e) => setError(e.message));
  }, [active]);
  useEffect(() => {
    const id = navigation.projectId;
    // 지금 고치는 중인 묶음을 다시 연 것이면 그대로 이어서 편집한다
    if (id && !(id === project?.projectId && unsaved))
      leaveProject(() => void load(id).catch((e) => setError(e.message)));
  }, [navigation.key]);
  useEffect(() => {
    if (!project) return;
    let live = true;
    void api
      .validate({ projectId: project.projectId, mode: "release" })
      .then((r) => {
        if (live) setReport(r);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [project?.projectId, project?.revision]);
  const running = project?.jobs.some((j) =>
    ["queued", "running", "generated"].includes(j.status),
  );
  useEffect(() => {
    if (!active || !running || !project) return;
    const id = project.projectId;
    const epoch = navigationEpoch.current;
    let live = true;
    const timer = setInterval(() => {
      void api
        .read({ projectId: id })
        .then((p) => {
          if (live && epoch === navigationEpoch.current) applyProject(p);
        })
        .catch((e) => setError(e.message));
    }, 1000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [active, running, project?.projectId]);
  async function act(fn: () => Promise<unknown>): Promise<boolean> {
    const epoch = navigationEpoch.current;
    setBusy(true);
    setError("");
    try {
      const result = await fn();
      if (epoch !== navigationEpoch.current) {
        await refreshList();
        return false;
      }
      if (result && typeof result === "object" && "items" in result)
        applyProject(result as SainGeomItemProject);
      else if (project) {
        const latest = await api.read({ projectId: project.projectId });
        if (epoch === navigationEpoch.current) applyProject(latest);
      }
      await refreshList();
      if (epoch === navigationEpoch.current) setNotice("저장됨");
      return epoch === navigationEpoch.current;
    } catch (e) {
      if (epoch !== navigationEpoch.current) return false;
      setError(e instanceof Error ? e.message : String(e));
      if (project)
        void api
          .read({ projectId: project.projectId })
          .then((p) => {
            if (epoch === navigationEpoch.current) applyProject(p);
          })
          .catch(() => {});
      return false;
    } finally {
      if (epoch === navigationEpoch.current) setBusy(false);
    }
  }
  const create = () => {
    const epoch = ++navigationEpoch.current;
    return act(async () => {
      const p = await api.create({
        name: `사인검 초안 ${new Date().toLocaleDateString("ko-KR")}`,
      });
      if (epoch === navigationEpoch.current) {
        setSelected(p.items[0].candidateKey);
        setStyle(p.iconStyle);
        setPolicies({ ...p.ruleProfile.proposed });
        setMarked([]);
        setReceipt(null);
      }
      return p;
    });
  };
  const item = project?.items.find((i) => i.candidateKey === selected),
    input = project
      ? { projectId: project.projectId, expectedRevision: project.revision }
      : null;
  const selection = marked.length ? marked : item ? [item.candidateKey] : [];
  const policiesDirty =
    !!project &&
    JSON.stringify(policies) !== JSON.stringify(project.ruleProfile.proposed);
  /** 다른 아이템으로 이동: 편집 판에 저장 안 한 수정이 있으면 먼저 묻는다. */
  function leaveItem(run: () => void) {
    if (item && editorDirty) setLeave({ run, itemOnly: true });
    else run();
  }
  /** 다른 묶음으로 이동: 아이템·정책·화풍 중 하나라도 저장 전이면 먼저 묻는다. */
  function leaveProject(run: () => void) {
    if (!project) run();
    else if (policiesDirty || style !== project.iconStyle)
      setLeave({ run, itemOnly: false });
    else leaveItem(run);
  }
  const unsaved =
    !!project &&
    ((!!item && editorDirty) || policiesDirty || style !== project.iconStyle);
  const openProject = (id: string) =>
    leaveProject(() => void load(id).catch((e) => setError(e.message)));
  const openItem = (key: string) => {
    if (key !== selected) leaveItem(() => setSelected(key));
  };
  const exportCurrent = (kind: "draft" | "release") => {
    const epoch = navigationEpoch.current;
    return act(async () => {
      const receipt = await api.exportPackage({ ...input!, kind });
      if (epoch === navigationEpoch.current) setReceipt(receipt);
    });
  };
  const preview = project
    ? previewSp(project, previewForm, previewTimed)
    : null;
  const visible =
    project?.items.filter(
      (i) =>
        (filter === "all" || i.element === filter) &&
        (grade === "all" || i.grade === Number(grade)) &&
        (state === "all" || i.review.state === state),
    ) ?? [];
  // 정책 채택 여부: 지금 정책 판(revision)에서 채택한 것만 채택으로 본다 (engine/four-tiger-items/domain.ts와 같은 기준)
  const policyAdopted = (key: PolicyKey) =>
    !!project &&
    project.ruleProfile.adoptions[key]?.revision ===
      project.ruleProfile.revision;
  const adoptedPolicies = (Object.keys(policyNames) as PolicyKey[]).filter(
    policyAdopted,
  ).length;
  // 화면 배치용 파생 값 (훅 아님: 훅 순서는 위에서 그대로 유지)
  const iconCount = project?.items.filter((i) => i.icons.length).length ?? 0,
    adoptedCount =
      project?.items.filter((i) => i.review.state === "adopted").length ?? 0,
    missingIcons = project?.items.filter((i) => !i.icons.length).length ?? 0,
    pendingJobs =
      project?.jobs.filter((j) =>
        ["queued", "running", "generated"].includes(j.status),
      ).length ?? 0,
    errorCount =
      report?.issues.filter((i) => i.severity === "error").length ?? 0,
    shownElements =
      filter === "all" ? elements : elements.filter((e) => e === filter),
    shownGrades = grade === "all" ? [1, 2, 3, 4] : [Number(grade)],
    releaseDisabled =
      busy ||
      editorDirty ||
      policiesDirty ||
      !report?.canExport ||
      report.projectId !== project?.projectId ||
      report.revision !== project?.revision;
  // 검토 해제(reset)로 되돌릴 게 있는 항목: 검토·보류·채택 중 하나라도 남은 것
  const reviewTouched = (i: SainGeomItemProject["items"][number]) =>
      i.review.state !== "draft" ||
      i.review.dataRevision !== null ||
      i.review.iconContentRevision !== null,
    canResetSelection =
      project?.items.some(
        (i) => selection.includes(i.candidateKey) && reviewTouched(i),
      ) ?? false,
    filtered = filter !== "all" || grade !== "all" || state !== "all",
    styleDirty = !!project && style !== project.iconStyle,
    // 확인 창: 뒤 배경을 누르면 닫힌다(처리 중에는 그대로)
    backdropClose =
      (close: () => void) => (e: React.MouseEvent<HTMLDivElement>) => {
        if (e.target === e.currentTarget && !busy) close();
      };
  // 정책·화풍 저장은 검토를 모두 푼다: 풀릴 것이 있을 때만 확인을 받는다
  const resetCount = project?.items.filter(reviewTouched).length ?? 0,
    runResetSave = (kind: "policies" | "style") =>
      kind === "style"
        ? act(() => api.updateIconStyle({ ...input!, style }))
        : policies
          ? act(() => api.updatePolicies({ ...input!, patch: policies }))
          : Promise.resolve(false),
    requestResetSave = (kind: "policies" | "style") => {
      if (resetCount || (kind === "policies" && adoptedPolicies))
        setResetSave(kind);
      else void runResetSave(kind);
    };
  // 단계 표시(✓)와 카드 머리 상태 알약 — 화면 표시용 파생 값
  const reviewedCount =
      project?.items.filter((i) =>
        ["reviewed", "adopted"].includes(i.review.state),
      ).length ?? 0,
    itemTotal = project?.items.length ?? 0,
    stepDone: Record<StepNumber, boolean> = {
      1: !!project && itemTotal > 0 && reviewedCount === itemTotal,
      2: adoptedPolicies === 10,
      3: receipt?.kind === "release",
    },
    catalogPhase: [string, string] = running
      ? ["working", "진행 중"]
      : itemTotal > 0 && adoptedCount === itemTotal
        ? ["success", "채택 완료"]
        : reviewedCount > 0
          ? ["review", "검토 중"]
          : ["", "초안"],
    exportChecks: [string, string, boolean][] = [
      ["아이콘", `${iconCount}/${itemTotal}`, itemTotal > 0 && iconCount === itemTotal],
      ["검토", `${reviewedCount}/${itemTotal}`, stepDone[1]],
      ["아이템 채택", `${adoptedCount}/${itemTotal}`, itemTotal > 0 && adoptedCount === itemTotal],
      ["정책 채택", `${adoptedPolicies}/10`, adoptedPolicies === 10],
      ["규칙 오류", `${errorCount}개`, !!report && errorCount === 0],
    ];
  const card = (i: SainGeomItemProject["items"][number]) => (
    <article
      className={`fti-card ${selected === i.candidateKey ? "selected" : ""}`}
      key={i.candidateKey}
      data-testid={`item-${i.itemId}`}
      style={{ "--element": elementColors[i.element] } as React.CSSProperties}
    >
      <input
        type="checkbox"
        aria-label={`${i.name} 묶음 선택`}
        checked={marked.includes(i.candidateKey)}
        onChange={(e) =>
          setMarked((keys) =>
            e.target.checked
              ? [...keys, i.candidateKey]
              : keys.filter((k) => k !== i.candidateKey),
          )
        }
      />
      <button
        className="fti-card-open"
        aria-pressed={selected === i.candidateKey}
        title={i.itemId}
        onClick={() => openItem(i.candidateKey)}
      >
        <ItemIcon projectId={project!.projectId} item={i} />
        <div>
          <small>
            {elementNames[i.element]} · {i.grade}등급 · {i.purchasePrice} G
          </small>
          <h3>{i.name || "이름 없음"}</h3>
          <p>{i.description}</p>
          <span className={`fti-badge ${i.review.state}`}>
            {reviewNames[i.review.state]}
          </span>
        </div>
      </button>
    </article>
  );
  return (
    <section
      className={`four-tiger-items ${project ? "has-project" : "is-empty"}`}
      data-testid="workspace-four-tiger-items"
    >
      {/* 위: 묶음 고르기(앱 모양 메뉴) · 새 묶음 · 저장 상태 · 아이콘 작업 */}
      <div className="fti-toolbar fti-topbar">
        {/* 원래 <select>: 테스트·스크립트(selectOption)용으로 숨겨 둔다. 보이는 것은 바로 옆 메뉴. */}
        <label className="fti-picker">
          <span className="fti-sr">초안 묶음</span>
          <select
            className="fti-sr"
            tabIndex={-1}
            aria-label="초안 묶음"
            value={project?.projectId ?? ""}
            onChange={(e) => openProject(e.target.value)}
          >
            <option value="">묶음 선택</option>
            {projects.map((p) => (
              <option key={p.projectId} value={p.projectId}>
                {p.name}
                {p.readError ? " · 복구 필요" : ""}
              </option>
            ))}
          </select>
        </label>
        <FourTigerMenu
          className="fti-project-menu"
          value={project?.projectId ?? ""}
          placeholder="묶음 선택"
          leading={<FolderOpen size={17} aria-hidden="true" />}
          options={projects.map((p) => ({
            value: p.projectId,
            label: p.name,
            note: p.readError ? "복구 필요" : undefined,
          }))}
          onChange={openProject}
          clearLabel={project ? "선택 해제" : undefined}
          onClear={
            project
              ? () => openProject("")
              : undefined
          }
        />
        {project && (
          <button
            className="fti-quiet-btn"
            data-testid="create-items"
            disabled={busy}
            title="새 초안 묶음(20개)을 하나 더 만듭니다. 지금 묶음은 그대로 남아요."
            onClick={() => leaveProject(() => void create())}
          >
            <Plus size={16} aria-hidden="true" />새 묶음
          </button>
        )}
        <span className="fti-status" role="status">
          {busy ? "저장 중…" : notice}
        </span>
        <span className="fti-spacer" />
        {project && (
          <>
            {running && (
              <span
                className="fti-progress"
                aria-live="polite"
                title="내장 이미지 도구 · 한 번에 1개씩 생성"
              >
                <LoaderCircle size={14} className="bkh-spin" aria-hidden="true" />
                만드는 중 · {pendingJobs}개 남음
              </span>
            )}
            {running && (
              <button
                className="fti-quiet-btn"
                disabled={busy || !running}
                title="대기 중인 요청만 취소 · 만드는 중인 1개는 끝까지 진행"
                onClick={() =>
                  void act(() =>
                    api.cancelPending({ projectId: project.projectId }),
                  )
                }
              >
                남은 작업 취소
              </button>
            )}
            <button
              className="fti-quiet-btn"
              disabled={busy}
              title="앱이 꺼졌다 켜졌을 때 이미 받은 아이콘 결과를 다시 연결합니다."
              onClick={() =>
                void act(() => api.reconcile({ projectId: project.projectId }))
              }
            >
              기존 결과 복구
            </button>
            <button
              className={missingIcons && !running ? "fti-primary" : ""}
              disabled={busy || running}
              title="내장 이미지 도구 · 한 번에 1개씩 생성"
              onClick={() =>
                void act(() =>
                  api.generateIcons({
                    ...input!,
                    candidateKeys: project.items
                      .filter((i) => !i.icons.length)
                      .map((i) => i.candidateKey),
                  }),
                )
              }
            >
              누락 아이콘 만들기{missingIcons ? ` · ${missingIcons}개` : ""}
            </button>
          </>
        )}
      </div>
      {(error || projects.some((p) => p.readError)) && (
        <div className="fti-alerts">
          {error && (
            <div className="fti-error" role="alert">
              <span>{error}</span>
              <button
                type="button"
                className="fti-icon-btn"
                aria-label="오류 닫기"
                onClick={() => setError("")}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
          )}
          {projects
            .filter((p) => p.readError)
            .map((p) => (
              <div className="fti-warning" key={p.projectId}>
                <span>
                  {p.name} · {p.readError}
                </span>
                <button
                  disabled={busy}
                  onClick={() => setRestoreId(p.projectId)}
                >
                  이전 정상본 복구
                </button>
              </div>
            ))}
        </div>
      )}
      {!project ? (
        <div className="fti-empty-stage">
          <div className="fti-empty">
            <span className="fti-empty-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path d="M12 3 2 8l10 5 10-5z" />
                <path d="M2 12.5l10 5 10-5" />
                <path d="M2 17l10 5 10-5" />
              </svg>
            </span>
            <h2>묶음 없음</h2>
            <button
              className="fti-primary"
              data-testid="create-items"
              disabled={busy}
              title="기획(codex/system-design-2026-10-07 · fe533a25)의 20개 제안을 불러옵니다. 만들기만으로 채택되지는 않아요."
              onClick={() => void create()}
            >
              <Plus size={18} aria-hidden="true" />
              20개 초안 만들기
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* 단계: 1 아이템 검토 → 2 공통 기준 → 3 내보내기. 세 화면은 모두 그려 두고 지금 단계만 보인다. */}
          <div className="fti-steps" role="tablist" aria-label="작업 단계">
            {stepList.map(([n, label]) => (
              <button
                key={n}
                type="button"
                role="tab"
                id={`fti-step-${n}`}
                aria-selected={step === n}
                aria-controls={`fti-stage-${n}`}
                className={stepDone[n] ? "is-done" : ""}
                onClick={() => setStep(n)}
              >
                <span className="fti-step-num" aria-hidden="true">
                  {stepDone[n] && step !== n ? <Check size={14} /> : n}
                </span>
                <span className="fti-step-label">{label}</span>
              </button>
            ))}
          </div>

          {/* 1. 아이템 검토: 왼쪽 편집 판 · 오른쪽 20칸 카드(바닥에 일괄 검토) */}
          <div
            className="fti-stage fti-workspace"
            role="tabpanel"
            id="fti-stage-1"
            aria-labelledby="fti-step-1"
            hidden={step !== 1}
          >
            {item ? (
              <FourTigerItemEditor
                key={editorKey}
                project={project}
                item={item}
                busy={busy}
                onDirtyChange={setEditorDirty}
                saveRef={saveEditor}
                onClose={() => {
                  setSelected("");
                  setEditorDirty(false);
                }}
                act={act}
                save={(patch) =>
                  act(() =>
                    api.patchItem({
                      ...input!,
                      candidateKey: item.candidateKey,
                      patch,
                    }),
                  )
                }
              />
            ) : (
              <aside className="fti-editor-empty" data-testid="item-editor-empty">
                <span className="fti-empty-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24">
                    <rect x="4" y="4" width="16" height="16" rx="3" />
                    <path d="M9 12h6M12 9v6" />
                  </svg>
                </span>
                <h2>아이템 선택</h2>
              </aside>
            )}
            <main className="fti-catalog fti-results">
              <div className="fti-card-head">
                <h2>아이템</h2>
                <span
                  className="fti-counts"
                  data-testid="item-counts"
                  title={`저장 버전 r${project.revision}`}
                >
                  아이콘 {iconCount}/20 · 채택 {adoptedCount}/20
                </span>
                <span className={`fti-pill ${catalogPhase[0]}`}>
                  {catalogPhase[1]}
                </span>
                <span className="fti-spacer" />
                <div
                  className="fti-segment ui-seg"
                  role="group"
                  aria-label="보기 방식"
                >
                  <button
                    className={table ? "" : "on"}
                    aria-pressed={!table}
                    disabled={busy}
                    onClick={() => setTable(false)}
                  >
                    칸
                  </button>
                  <button
                    className={table ? "on" : ""}
                    aria-pressed={table}
                    disabled={busy}
                    onClick={() => setTable(true)}
                  >
                    목록
                  </button>
                </div>
              </div>
              <div className="fti-filters">
                <div className="ui-seg" role="group" aria-label="오행 필터">
                  {(["all", ...elements] as const).map((e) => (
                    <button
                      key={e}
                      type="button"
                      aria-pressed={filter === e}
                      onClick={() => setFilter(filter === e ? "all" : e)}
                    >
                      {e === "all" ? "전체" : elementNames[e]}
                    </button>
                  ))}
                </div>
                <div className="ui-seg" role="group" aria-label="등급 필터">
                  {["all", "1", "2", "3", "4"].map((g) => (
                    <button
                      key={g}
                      type="button"
                      aria-pressed={grade === g}
                      onClick={() => setGrade(grade === g ? "all" : g)}
                    >
                      {g === "all" ? "전체" : `${g}등급`}
                    </button>
                  ))}
                </div>
                <div className="ui-seg" role="group" aria-label="상태 필터">
                  {(["all", ...Object.keys(reviewNames)] as string[]).map(
                    (k) => (
                      <button
                        key={k}
                        type="button"
                        aria-pressed={state === k}
                        onClick={() => setState(state === k ? "all" : k)}
                      >
                        {k === "all"
                          ? "전체"
                          : reviewNames[k as keyof typeof reviewNames]}
                      </button>
                    ),
                  )}
                </div>
                {filtered && (
                  <button
                    type="button"
                    className="fti-quiet-btn fti-clear-btn"
                    data-testid="clear-filters"
                    onClick={() => {
                      setFilter("all");
                      setGrade("all");
                      setState("all");
                    }}
                  >
                    <X size={16} aria-hidden="true" />
                    필터 지우기
                  </button>
                )}
              </div>
              <div className="fti-catalog-scroll">
                {table ? (
                  <div className="fti-cards fti-table">{visible.map(card)}</div>
                ) : (
                  <div
                    className="fti-cards fti-matrix"
                    role="group"
                    aria-label="오행과 등급별 아이템"
                    style={
                      { "--cols": shownElements.length } as React.CSSProperties
                    }
                  >
                    <span className="fti-axis" />
                    {shownElements.map((el) => (
                      <span
                        className="fti-col-head"
                        key={el}
                        style={
                          {
                            "--element": elementColors[el],
                          } as React.CSSProperties
                        }
                      >
                        {elementNames[el]}
                      </span>
                    ))}
                    {shownGrades.map((g) => (
                      <div className="fti-matrix-row" key={g}>
                        <span className="fti-row-head">
                          {g}등급
                          <small>{[20, 40, 80, 160][g - 1]} G</small>
                        </span>
                        {shownElements.map((el) => {
                          const cell = visible.filter(
                            (i) => i.element === el && i.grade === g,
                          );
                          return (
                            <div
                              className={`fti-cell ${cell.length > 1 ? "multi" : ""}`}
                              key={el}
                            >
                              {cell.length ? (
                                cell.map(card)
                              ) : (
                                <span className="fti-cell-empty">
                                  {state === "all" ? "비어 있음" : ""}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                )}
                {table && !visible.length && (
                  <p className="fti-cell-empty fti-table-empty">해당 없음</p>
                )}
              </div>
              <div className="fti-bulkbar">
                <span
                  className="fti-bulk-count"
                  title={
                    !marked.length && item
                      ? "체크한 항목이 없으면 편집 중인 아이템에 적용"
                      : undefined
                  }
                >
                  {selection.length}개 선택
                </span>
                <button
                  className="fti-quiet-btn"
                  onClick={() => setMarked(visible.map((i) => i.candidateKey))}
                >
                  모두 선택
                </button>
                <button
                  className="fti-quiet-btn"
                  disabled={!marked.length}
                  onClick={() => setMarked([])}
                >
                  해제
                </button>
                {editorDirty && (
                  <span
                    className="fti-chip review"
                    title="편집 중인 아이템을 먼저 저장하세요"
                  >
                    미저장 수정
                  </span>
                )}
                <span className="fti-spacer" />
                <span className="fti-bulk-actions">
                  <button
                    disabled={busy || editorDirty || !selection.length}
                    onClick={() =>
                      void act(() =>
                        api.reviewItems({
                          ...input!,
                          candidateKeys: selection,
                          action: "reviewData",
                          note: "선택 데이터 검토",
                        }),
                      )
                    }
                  >
                    선택 데이터 검토 완료
                  </button>
                  <button
                    disabled={busy || editorDirty || !selection.length}
                    onClick={() =>
                      void act(() =>
                        api.reviewItems({
                          ...input!,
                          candidateKeys: selection,
                          action: "reviewIcon",
                          note: "선택 아이콘 검토",
                        }),
                      )
                    }
                  >
                    선택 아이콘 검토 완료
                  </button>
                  {canResetSelection && (
                    <button
                      className="fti-quiet-btn"
                      data-testid="reset-items"
                      disabled={busy}
                      title="검토·보류·채택을 지우고 초안으로 되돌려요"
                      onClick={() =>
                        void act(() =>
                          api.reviewItems({
                            ...input!,
                            candidateKeys: selection,
                            action: "reset",
                            note: "",
                          }),
                        )
                      }
                    >
                      검토 해제
                    </button>
                  )}
                  <button
                    className="fti-quiet-btn"
                    disabled={busy || !selection.length}
                    onClick={() =>
                      void act(() =>
                        api.reviewItems({
                          ...input!,
                          candidateKeys: selection,
                          action: "hold",
                          note: "",
                        }),
                      )
                    }
                  >
                    보류
                  </button>
                  <button
                    className="fti-primary"
                    data-testid="adopt-items"
                    disabled={busy || editorDirty || !selection.length}
                    onClick={() => setConfirm(true)}
                  >
                    선택 항목 채택
                  </button>
                </span>
              </div>
            </main>
          </div>

          {/* 2. 공통 기준: 왼쪽 정책 판(맨 아래 정책 채택) · 오른쪽 규칙 검사 카드 */}
          <div
            className="fti-stage fti-workspace fti-workspace-wide"
            role="tabpanel"
            id="fti-stage-2"
            aria-labelledby="fti-step-2"
            hidden={step !== 2}
          >
            <aside className="fti-side">
              <div className="fti-side-head">
                <h2 title="상한·하한과 합산·중첩은 확정 기획과 구분되는 제안입니다.">
                  공통 제안 정책
                </h2>
                <span
                  className={`fti-chip ${adoptedPolicies === 10 ? "success" : "review"}`}
                >
                  {adoptedPolicies === 10
                    ? "채택 10/10"
                    : `채택 ${adoptedPolicies}/10`}
                </span>
              </div>
              <div className="fti-side-body">
                {policiesDirty && (
                  <div className="fti-warning">
                    <span>정책 저장 후 채택 가능</span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        setPolicies({ ...project.ruleProfile.proposed })
                      }
                    >
                      취소
                    </button>
                  </div>
                )}
                {policies && (
                  <div className="fti-policy-list">
                    {(Object.keys(policyNames) as PolicyKey[]).map((key) => {
                      const value = policies[key],
                        adopted = policyAdopted(key);
                      return (
                        <div className="fti-policy" key={key}>
                          <span>{policyNames[key]}</span>
                          {typeof value === "boolean" ? (
                            <label
                              className="ui-switch fti-switch-locked"
                              title="고정 정책"
                            >
                              <input
                                type="checkbox"
                                checked={value}
                                disabled
                                aria-label={policyNames[key]}
                                readOnly
                              />
                            </label>
                          ) : (
                            <strong>
                              {typeof value === "number" && policyUnits[key]
                                ? `${value} ${policyUnits[key]}`
                                : policyValueText(value)}
                            </strong>
                          )}
                          <span
                            className={`fti-chip ${adopted ? "success" : "review"}`}
                          >
                            {adopted ? "채택" : "제안"}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
                <details className="ui-advanced fti-policy-advanced">
                  <summary>고급 설정</summary>
                  {policies &&
                    numericPolicies.map((key) => (
                      <label className="fti-policy fti-policy-edit" key={key}>
                        <span>{policyNames[key]}</span>
                        <input
                          type="number"
                          aria-label={policyNames[key]}
                          value={String(policies[key])}
                          onChange={(e) =>
                            setPolicies((p) =>
                              p ? { ...p, [key]: Number(e.target.value) } : p,
                            )
                          }
                        />
                      </label>
                    ))}
                  <div className="fti-row fti-actions">
                    {policiesDirty && (
                      <button
                        type="button"
                        className="fti-quiet-btn"
                        disabled={busy}
                        onClick={() =>
                          setPolicies({ ...project.ruleProfile.proposed })
                        }
                      >
                        취소
                      </button>
                    )}
                    <button
                      disabled={busy || !policiesDirty}
                      onClick={() => requestResetSave("policies")}
                    >
                      정책 저장
                    </button>
                  </div>
                </details>
                <details className="ui-advanced fti-style-advanced">
                  <summary>
                    아이콘 화풍
                    {styleDirty && (
                      <span className="fti-chip review">저장 전</span>
                    )}
                  </summary>
                  <textarea
                    rows={5}
                    aria-label="공통 아이콘 화풍"
                    value={style}
                    onChange={(e) => setStyle(e.target.value)}
                  />
                  <div className="fti-row fti-actions">
                    {styleDirty && (
                      <button
                        type="button"
                        className="fti-quiet-btn"
                        disabled={busy}
                        onClick={() => setStyle(project.iconStyle)}
                      >
                        취소
                      </button>
                    )}
                    <button
                      disabled={busy || !styleDirty}
                      onClick={() => requestResetSave("style")}
                    >
                      화풍 저장
                    </button>
                  </div>
                </details>
              </div>
              <div className="fti-side-foot">
                <button
                  className="fti-primary"
                  data-testid="adopt-policies"
                  disabled={busy || policiesDirty}
                  title="위 10개 제안 정책을 확인하고 채택"
                  onClick={() =>
                    void act(() =>
                      api.adoptPolicies({
                        ...input!,
                        keys: Object.keys(policyNames) as PolicyKey[],
                      }),
                    )
                  }
                >
                  정책 채택
                </button>
              </div>
            </aside>
            <main className={`fti-results ${errorCount ? "has-errors" : ""}`}>
              <div className="fti-card-head">
                <h2>규칙 검사</h2>
                <span className={`fti-pill ${errorCount ? "error" : "success"}`}>
                  오류 {errorCount}개
                </span>
                <span className="fti-spacer" />
                <button
                  className="fti-quiet-btn"
                  disabled={busy}
                  onClick={() => void act(() => api.repairReferenceIds(input!))}
                >
                  ID 참조 갱신
                </button>
              </div>
              <div className="fti-results-body">
                <div className="fti-preview-box">
                  <div className="fti-row fti-preview-controls">
                    <div
                      className="ui-seg"
                      role="group"
                      aria-label="미리보기 폼 선택"
                    >
                      {elements.map((el) => (
                        <button
                          key={el}
                          type="button"
                          aria-pressed={previewForm === el}
                          onClick={() => setPreviewForm(el)}
                        >
                          {elementNames[el]}
                        </button>
                      ))}
                    </div>
                    <select
                      className="fti-sr"
                      tabIndex={-1}
                      aria-label="미리보기 폼"
                      value={previewForm}
                      onChange={(e) => setPreviewForm(e.target.value as Element)}
                    >
                      {elements.map((el) => (
                        <option key={el} value={el}>
                          {elementNames[el]} 폼
                        </option>
                      ))}
                    </select>
                    <label className="ui-switch">
                      <input
                        type="checkbox"
                        checked={previewTimed}
                        onChange={(e) => setPreviewTimed(e.target.checked)}
                      />
                      전환 버프
                    </label>
                    <select
                      className="fti-sr"
                      tabIndex={-1}
                      aria-label="미리보기 버프"
                      value={String(previewTimed)}
                      onChange={(e) =>
                        setPreviewTimed(e.target.value === "true")
                      }
                    >
                      <option value="false">꺼짐</option>
                      <option value="true">모두 활성</option>
                    </select>
                  </div>
                  {preview && (
                    <p
                      className="fti-preview"
                      data-testid="sp-preview"
                      title="20개를 모두 소지한 가정 · 게임 적용값이 아닌 제안 계산"
                    >
                      {`최대 SP ${preview.maxSp} · 재생 ${preview.regenPerSecond}/초 · 회피 ${preview.dodgeCost} · 전환 ${preview.switchCost}`}
                    </p>
                  )}
                  <p className="fti-muted">
                    기본 SP 100 · 재생 20/초 · 지연 1초 · 회피 20 · 전환 10 · 쿨타임
                    2초
                  </p>
                </div>
                <div className="fti-issues">
                  {report?.issues.map((issue, n) => (
                    <button
                      className={`fti-issue ${issue.severity}`}
                      key={n}
                      onClick={() => {
                        if (issue.candidateKey) {
                          openItem(issue.candidateKey);
                          setStep(1);
                        }
                      }}
                    >
                      <span className="fti-issue-tag">
                        {issue.severity === "error" ? "확인" : "참고"}
                      </span>
                      {issue.message}
                    </button>
                  ))}
                </div>
                {!report?.issues.length && (
                  <div className="fti-results-empty">
                    <Check size={28} aria-hidden="true" />
                    <span>문제 없음</span>
                  </div>
                )}
              </div>
              <div className="fti-card-foot">
                <p>20개 소지 가정 · 제안 계산</p>
                <button className="fti-primary" onClick={() => setStep(3)}>
                  다음 단계
                  <ArrowRight size={16} aria-hidden="true" />
                </button>
              </div>
            </main>
          </div>

          {/* 3. 내보내기: 왼쪽 확인 목록 + 내보내기 버튼 · 오른쪽 결과 카드 */}
          <div
            className="fti-stage fti-workspace fti-workspace-wide"
            role="tabpanel"
            id="fti-stage-3"
            aria-labelledby="fti-step-3"
            hidden={step !== 3}
          >
            <aside className="fti-side fti-export">
              <div className="fti-side-head">
                <h2
                  className="fti-group-title"
                  title="JSON + PNG + 파일 검사 기록. 실제 게임의 전투 효과 연결은 별도 작업입니다."
                >
                  내보내기
                </h2>
              </div>
              <div className="fti-side-body">
                <ul className="fti-checklist">
                  {exportChecks.map(([label, value, done]) => (
                    <li key={label} className={done ? "done" : ""}>
                      <span className="fti-check-mark" aria-hidden="true">
                        {done ? <Check size={14} /> : "!"}
                      </span>
                      <span>{label}</span>
                      <strong>{value}</strong>
                    </li>
                  ))}
                </ul>
                {(editorDirty || policiesDirty) && (
                  <p className="fti-note">
                    {editorDirty ? "아이템" : "정책"} 저장 필요
                  </p>
                )}
                {!report?.canExport && (
                  <p
                    className="fti-note"
                    title="현재 데이터·아이콘·정책 채택과 20개 구성을 확인하면 채택본을 출력할 수 있습니다."
                  >
                    검토·채택 미완료 · 초안만 가능
                  </p>
                )}
              </div>
              <div className="fti-side-foot fti-export-actions">
                <button
                  data-testid="export-draft"
                  disabled={busy || editorDirty || policiesDirty}
                  onClick={() => void exportCurrent("draft")}
                >
                  초안 내보내기
                </button>
                <button
                  data-testid="export-release"
                  className="fti-primary"
                  disabled={releaseDisabled}
                  onClick={() => void exportCurrent("release")}
                >
                  채택본 내보내기
                </button>
              </div>
            </aside>
            <main className="fti-results">
              <div className="fti-card-head">
                <h2>결과</h2>
                <span
                  className={`fti-pill ${receipt ? "success" : busy ? "working" : ""}`}
                >
                  {receipt ? "저장 완료" : busy ? "진행 중" : "실행 전"}
                </span>
              </div>
              <div className="fti-results-body">
                {receipt ? (
                  <div className="fti-receipt" data-testid="export-result">
                    <span className="fti-receipt-icon" aria-hidden="true">
                      <Check size={26} />
                    </span>
                    <strong>
                      {receipt.kind === "draft" ? "초안" : "채택본"} 저장 완료
                    </strong>
                    <span>{receipt.files.length}개 파일</span>
                    <details className="ui-advanced fti-receipt-more">
                      <summary>저장 폴더</summary>
                      <code>{receipt.directory}</code>
                    </details>
                  </div>
                ) : (
                  <div className="fti-results-empty">
                    <Download size={28} aria-hidden="true" />
                    <span>결과 없음</span>
                  </div>
                )}
              </div>
              <div className="fti-card-foot">
                <p>JSON + PNG + 파일 검사 기록</p>
              </div>
            </main>
          </div>
        </>
      )}
      {confirm && project && (
        <div
          className="fti-modal"
          role="dialog"
          aria-modal="true"
          aria-label="아이템 채택 확인"
          onClick={backdropClose(() => setConfirm(false))}
        >
          <div>
            <button
              type="button"
              className="fti-icon-btn fti-modal-close"
              aria-label="닫기"
              disabled={busy}
              onClick={() => setConfirm(false)}
            >
              <X size={18} aria-hidden="true" />
            </button>
            <h2>선택한 {selection.length}개를 채택할까요?</h2>
            <p className="fti-modal-list">
              {project.items
                .filter((i) => selection.includes(i.candidateKey))
                .map((i) => i.name)
                .join(" · ")}
            </p>
            <p>데이터·아이콘 검토와 정책 채택이 끝난 항목만 반영돼요.</p>
            <div className="fti-modal-actions">
              <button disabled={busy} onClick={() => setConfirm(false)}>
                취소
              </button>
              <button
                className="fti-primary"
                data-testid="confirm-adopt"
                disabled={busy}
                onClick={() =>
                  void act(() =>
                    api.reviewItems({
                      ...input!,
                      candidateKeys: selection,
                      action: "adopt",
                      note: "채택 확인 화면에서 명시 채택",
                    }),
                  ).then((ok) => {
                    if (ok) setConfirm(false);
                  })
                }
              >
                채택 확정
              </button>
            </div>
          </div>
        </div>
      )}
      {leave && (
        <div
          className="fti-modal"
          role="dialog"
          aria-modal="true"
          aria-label="저장 안 한 수정 확인"
          onClick={backdropClose(() => setLeave(null))}
        >
          <div>
            <button
              type="button"
              className="fti-icon-btn fti-modal-close"
              aria-label="닫기"
              disabled={busy}
              onClick={() => setLeave(null)}
            >
              <X size={18} aria-hidden="true" />
            </button>
            <h2>저장 안 한 수정이 있어요</h2>
            <p>
              {leave.itemOnly
                ? `“${item?.name || "이름 없음"}”의 수정이 아직 저장되지 않았어요.`
                : "이 묶음의 수정이 아직 저장되지 않았어요. 남기려면 계속 편집에서 저장하세요."}
            </p>
            <div className="fti-modal-actions">
              <button disabled={busy} onClick={() => setLeave(null)}>
                계속 편집
              </button>
              <button
                data-testid="leave-discard"
                disabled={busy}
                onClick={() => {
                  const run = leave.run;
                  setLeave(null);
                  setEditorDirty(false);
                  setEditorKey((k) => k + 1);
                  run();
                }}
              >
                버리고 이동
              </button>
              {leave.itemOnly && (
                <button
                  className="fti-primary"
                  data-testid="leave-save"
                  disabled={busy}
                  onClick={() => {
                    const run = leave.run;
                    void (saveEditor.current?.() ?? Promise.resolve(false)).then(
                      (saved) => {
                        setLeave(null);
                        if (saved) {
                          setEditorDirty(false);
                          run();
                        }
                      },
                    );
                  }}
                >
                  저장하고 이동
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {resetSave && project && (
        <div
          className="fti-modal"
          role="dialog"
          aria-modal="true"
          aria-label="검토 해제 확인"
          onClick={backdropClose(() => setResetSave(null))}
        >
          <div>
            <button
              type="button"
              className="fti-icon-btn fti-modal-close"
              aria-label="닫기"
              disabled={busy}
              onClick={() => setResetSave(null)}
            >
              <X size={18} aria-hidden="true" />
            </button>
            <h2>
              {resetSave === "policies" ? "정책" : "화풍"}을 저장하면 검토가 풀려요
            </h2>
            <p>
              해제되는 것:{" "}
              {[
                resetCount ? `아이템 ${resetCount}개의 검토·채택` : "",
                resetSave === "policies" && adoptedPolicies
                  ? `정책 채택 ${adoptedPolicies}개`
                  : "",
              ]
                .filter(Boolean)
                .join(", ")}
              . 아이템 내용은 그대로예요.
            </p>
            <div className="fti-modal-actions">
              <button disabled={busy} onClick={() => setResetSave(null)}>
                취소
              </button>
              <button
                className="fti-primary"
                data-testid="confirm-reset-save"
                disabled={busy}
                onClick={() =>
                  void runResetSave(resetSave).then((ok) => {
                    if (ok) setResetSave(null);
                  })
                }
              >
                저장하고 해제
              </button>
            </div>
          </div>
        </div>
      )}
      {restoreId && (
        <div
          className="fti-modal"
          role="dialog"
          aria-modal="true"
          aria-label="이전 정상본 복구 확인"
          onClick={backdropClose(() => setRestoreId(null))}
        >
          <div>
            <button
              type="button"
              className="fti-icon-btn fti-modal-close"
              aria-label="닫기"
              disabled={busy}
              onClick={() => setRestoreId(null)}
            >
              <X size={18} aria-hidden="true" />
            </button>
            <h2>이전 정상 저장본을 복구할까요?</h2>
            <p>
              마지막 정상 저장 이후 수정은 빠질 수 있어요. 깨진 파일은 보관돼요.
            </p>
            <div className="fti-modal-actions">
              <button disabled={busy} onClick={() => setRestoreId(null)}>
                취소
              </button>
              <button
                className="fti-primary"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    const p = await api.restorePrevious({
                      projectId: restoreId,
                    });
                    setSelected(p.items[0]?.candidateKey ?? "");
                    setStyle(p.iconStyle);
                    setPolicies({ ...p.ruleProfile.proposed });
                    setMarked([]);
                    setReceipt(null);
                    return p;
                  }).then((ok) => {
                    if (ok) setRestoreId(null);
                  })
                }
              >
                복구
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
