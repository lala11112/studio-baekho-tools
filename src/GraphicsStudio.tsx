import { memo, useEffect, useRef, useState, type FormEvent } from "react";
import { ObjectBar } from "./graphics/ObjectBar";
import { StageBar } from "./graphics/StageBar";
import { ElapsedTime } from "./graphics/ElapsedMinutes";
import { StyleGuideDialog } from "./graphics/StyleGuideDialog";
import { ReferenceStrip } from "./graphics/ReferenceStrip";
import { styleGuideSummary } from "./graphics/object-status";
import {
  Box,
  ChevronRight,
  Check,
  Download,
  FilePlus2,
  FolderOpen,
  FolderInput,
  Layers3,
  Search,
  Settings2,
  MoreHorizontal,
  History,
  ListChecks,
  LoaderCircle,
  Maximize2,
  X,
  ArrowLeft,
  ArrowRight,
  Ban,
  RefreshCw,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { UndoToast, useUndoToast } from "./UndoToast";
import type { Project } from "../shared/types";
import type {
  AssetVersion,
  GraphicsAction,
  GraphicsKind,
  GraphicsObject,
  GraphicsRole,
  RetargetSlot,
  GraphicsTask,
  GraphicsWorkspace,
  GraphicsFile,
} from "../shared/graphics";
import { canCollectCancelled, graphicsLegacyUnlinkProblem, importedModelSourceProblem, retargetSlots, requiresPartSourcePreparation, requiresPartSpaceRestoration, surfaceRepairSources } from "../shared/graphics";
import { queuedUnityOpenTarget } from '../shared/graphics-unity-open';
import {
  filterGraphicsTasks,
  findGraphicsTask,
  graphicsCatalog,
  graphicsApprovalState,
  graphicsMultiviewProblem,
  recommendedGraphicsTasks,
  graphicsAstraTasks,
  graphicsTripoReserved,
  graphicsRunwayReserved,
} from "../shared/graphics-catalog";
import { catalog } from "../shared/catalog";
import { Viewport } from "./Viewport";
import { GraphicsPlanarReview } from './GraphicsPlanarReview';
import { GraphicsAutoRig, type AutoRigView, type AutoRigCorrection } from './GraphicsAutoRig';
import { GraphicsAnimalRig, animalRigProblem } from './GraphicsAnimalRig';
import { isAnimalBody, supportsHumanoidAutoRig, usesAnimalRig } from '../shared/graphics-animal-rig';
import { inspectedRigPreview, autoRigPresentation, rigInspectionForCandidate } from './graphics-auto-rig-preview';
import { HeadComparison } from './HeadComparison';
import { GraphicsContactReview } from './GraphicsContactReview';
import { CreationOptions } from "./CreationOptions";
import { CreationSubjectChooser } from './CreationSubjectChooser';
import { GraphicsStoragePanel } from './GraphicsStoragePanel';
import { modelProductionGeometry, modelProductionLabel } from '../shared/graphics-provenance';
import { creationForSubject, creationSubjects, creationCompositionStrategy, creationInstructionUse } from '../shared/graphics-creation';
import { normalizePhysicalSize, physicalSizeSummary, type PhysicalSize } from '../shared/graphics-size';
import { GraphicsSizePanel } from './GraphicsSizePanel';
import { SegSelect } from './GraphicsToggles';
import type { ModelMeasurement, MeshSelection } from './viewport-inspection';
import type { RigRegion } from './viewport-rig-region';
import {
  creationStages,
  creationTaskId,
  creationPartForTask,
  creationSettings,
  stageForTask,
  creationSelectionProblem,
  defaultCreation,
  effectiveCreation,
  summarizeCreation,
  selectMissingSurfaceRepair,
  selectModelRevision,
  changeCreationAssemblyMode,
  type CreationSpec,
  type CreationStage,
} from "../shared/graphics-creation";
import "./graphics-studio.css";
import "./graphics-guide.css";
import { deriveJourney, nextAfterAccept, journeySurfaceCapabilities, type JourneyAction, type JourneyGateFix, type JourneyTarget } from '../shared/graphics-journey';
import { lastGraphicsObject, readGraphicsView, saveGraphicsView } from './graphics-view-state';
import "./graphics-v2.css";

type Props = {
  project: Project;
  workspace: GraphicsWorkspace | undefined;
  busy: boolean;
  onAction: (action: GraphicsAction) => Promise<unknown>;
  onOpenSettings?: (provider?: 'tripo' | 'fal' | 'openai') => void;
  entryIntent?: { id: number; kind: 'new' | 'import' | 'resume' };
  onEntryHandled?: () => void;
  onExportProject?: () => void;
};
const usesModelMultiview = (
  taskId: string,
  settings: GraphicsTask["settings"],
) =>
  taskId === "M02" || (taskId === "M15" && settings.inputMode === "multiview");
const recoveryLabel = (task: GraphicsTask) =>
  task.status === "cancelled" ? "결과 가져오기 · 추가 비용 없음" :
  task.taskId === "N02" &&
  task.message === "Runway 원본 업로드 도구 실패: user rejected MCP tool call"
    ? "업로드 권한 다시 확인 · 승인한 비용으로 계속"
    : "기존 작업 이어서 확인";
const kinds: Record<GraphicsKind, string> = {
  character: "캐릭터",
  weapon: "무기",
  prop: "소품",
  environment: "환경",
  sprite: "2D 스프라이트",
  ui: "UI",
  vfx: "VFX",
};
const roles: Record<GraphicsRole, string> = {
  design: "디자인",
  model: "모델",
  material: "재질",
  rig: "리그",
  "motion-reference": "동작 참고",
  animation: "애니메이션",
  unity: "Unity",
};
const referenceRoles: Record<
  GraphicsObject["references"][number]["role"],
  string
> = { appearance: "외형", style: "스타일", motion: "동작", dimensions: "치수" };
const statusLabels = {
  ready: "사용 가능",
  unverified: "실제 검증 전",
  planned: "미구현",
};
const provenanceLabels: Record<AssetVersion["provenance"]["type"], string> = {
  import: "가져온 원본",
  legacy: "기존 프로젝트 자료",
  local: "로컬 처리 결과",
  codex: "Codex 제작 결과",
  tripo: "Tripo API 결과",
  runway: "Runway 영상 결과",
};
const availabilityCounts = {
  ready: graphicsCatalog.filter((task) => task.status === "ready").length,
  unverified: graphicsCatalog.filter((task) => task.status === "unverified")
    .length,
  planned: graphicsCatalog.filter((task) => task.status === "planned").length,
};
const isImagePath = (file: string) => /\.(png|jpe?g|webp|gif)$/i.test(file);
const directions = [
  ["front", "정면"],
  ["left", "왼쪽"],
  ["back", "후면"],
  ["right", "오른쪽"],
] as const;
const taskStatuses: Record<GraphicsTask["status"], string> = {
  awaiting_approval: "실행 승인 대기",
  running: "진행 중",
  review: "결과 검토",
  failed: "실패",
  cancelled: "취소됨",
  submission_unknown: "제출 상태 확인 필요",
};
/** Paid remote work (Tripo / Runway): cancelling stops our request, not remote processing or billing. */
const remoteTask = (task: GraphicsTask) => Boolean(task.paidApproval || task.quoteId) || (!task.localOnly && (['tripo', 'runway'].includes(findGraphicsTask(task.taskId)?.executor ?? '') || (task.cost?.credits ?? 0) > 0 && task.cost?.provider !== 'Codex'));
const fileName = (file: string) => file.split(/[\\/]/).at(-1) ?? file;
const stamp = (value: string) => new Date(value).toLocaleString("ko-KR");
const acceptedVersion = (object: GraphicsObject, version: AssetVersion) =>
  Object.values(object.accepted).includes(version.id);
/** A click on a modal <dialog>'s ::backdrop (outside its box), not on its own padding or content. */
const isBackdropClick = (event: { target: EventTarget; currentTarget: HTMLElement; clientX: number; clientY: number }) => {
  if (event.target !== event.currentTarget) return false;
  const box = event.currentTarget.getBoundingClientRect();
  return event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
};

/** Presentation only: execution still validates the exact accepted model and native UVs. */
function pendingSurfaceUvVersions(source: AssetVersion | undefined, versions: AssetVersion[], tasks: GraphicsTask[]): AssetVersion[] {
  if (!source) return [];
  const related = versions.filter(version => version.objectId === source.objectId && version.slot === source.slot && version.role === 'model');
  const byId = new Map(related.map(version => [version.id, version]));
  const followsSource = (version: AssetVersion, seen = new Set<string>()): boolean => {
    if (seen.has(version.id)) return false;
    seen.add(version.id);
    return version.sourceVersionIds.some(id => id === source.id || !!byId.get(id) && followsSource(byId.get(id)!, seen));
  };
  return related.filter(version => version.id !== source.id && followsSource(version) && tasks.some(task =>
    task.objectId === source.objectId && ['T01', 'T02'].includes(task.taskId) && task.status === 'review' &&
    task.outputVersionIds.includes(version.id)) && !related.some(derivative => derivative.partSpace?.providerVersionId === version.id))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function modelFaceTarget(
  version: AssetVersion,
  versions: AssetVersion[],
  tasks: GraphicsTask[],
): { label: string; inherited: boolean } {
  const seen = new Set<string>();
  let frontier = [version],
    inherited = false;
  while (frontier.length) {
    const values = new Set<number>();
    const next: AssetVersion[] = [];
    for (const item of frontier) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      for (const task of tasks) {
        const limit = task.settings.faceLimit;
        if (
          task.objectId === version.objectId &&
          task.outputVersionIds.includes(item.id) &&
          typeof limit === "number" &&
          Number.isSafeInteger(limit) &&
          limit > 0
        )
          values.add(limit);
      }
      for (const id of item.sourceVersionIds) {
        const source = versions.find(
          (candidate) =>
            candidate.id === id && candidate.objectId === version.objectId,
        );
        if (source && !seen.has(id)) next.push(source);
      }
    }
    if (values.size)
      return {
        label:
          values.size === 1
            ? [...values][0].toLocaleString("ko-KR")
            : "원본별 상이",
        inherited,
      };
    frontier = next;
    inherited = true;
  }
  return { label: "미설정", inherited: false };
}

function ModelStatistics({
  projectId,
  version,
  versions,
  tasks,
  onMeasure,
}: {
  projectId: string;
  version: AssetVersion;
  versions: AssetVersion[];
  tasks: GraphicsTask[];
  onMeasure?: (measurement: { versionId: string; faces?: number }) => void;
}) {
  const measureCallback = useRef(onMeasure);
  measureCallback.current = onMeasure;
  const report = version.files.find(
    (file) => file.kind === "report" && /\.report\.json$/i.test(file.path),
  );
  const nativeHash = version.files.find((file) =>
    /\.fbx$/i.test(file.path),
  )?.sha256;
  const reportPath = report?.path,
    reportHash = report?.sha256;
  const requestKey = [
    projectId,
    version.id,
    reportPath,
    reportHash,
    nativeHash,
  ].join("\n");
  const [measurement, setMeasurement] = useState<{
    key: string;
    faces?: number;
    triangles?: number;
    complete: boolean;
  }>();
  useEffect(() => {
    measureCallback.current?.({ versionId: version.id });
    if (!reportPath || !nativeHash) return;
    const controller = new AbortController();
    let active = true;
    setMeasurement({ key: requestKey, complete: false });
    void fetch(window.desktop.assetUrl(projectId, reportPath), {
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Model statistics unavailable");
        const value: unknown = await response.json();
        const data = value as Record<string, unknown> | null;
        if (
          !data ||
          data.nativeSourceSha256 !== nativeHash ||
          typeof data.faces !== "number" ||
          !Number.isSafeInteger(data.faces) ||
          data.faces <= 0 ||
          typeof data.triangles !== "number" ||
          !Number.isSafeInteger(data.triangles) ||
          data.triangles < data.faces
        )
          throw new Error("Model statistics do not match the original");
        if (active) {
          setMeasurement({
            key: requestKey,
            complete: true,
            faces: data.faces,
            triangles: data.triangles,
          });
          measureCallback.current?.({ versionId: version.id, faces: data.faces as number });
        }
      })
      .catch(() => {
        if (active) setMeasurement({ key: requestKey, complete: true });
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [projectId, reportPath, reportHash, nativeHash, requestKey]);
  const current = measurement?.key === requestKey ? measurement : undefined;
  const loading = !!reportPath && !!nativeHash && !current?.complete;
  const target = modelFaceTarget(version, versions, tasks);
  const measured = (value?: number) =>
    value?.toLocaleString("ko-KR") ?? (loading ? "확인 중" : "미측정");
  return (
    <section
      className="gs-model-statistics"
      aria-label="모델 면수"
      data-testid="graphics-model-statistics"
    >
      <dl>
        <div>
          <dt>목표 면수{target.inherited ? " (원본)" : ""}</dt>
          <dd data-testid="graphics-target-faces">{target.label}</dd>
        </div>
        <div>
          <dt>실제 면수</dt>
          <dd data-testid="graphics-measured-faces">
            {measured(current?.faces)}
          </dd>
        </div>
        <div>
          <dt>삼각형 환산수</dt>
          <dd data-testid="graphics-measured-triangles">
            {measured(current?.triangles)}
          </dd>
        </div>
      </dl>
      <p>원본 FBX 기준 · Unity 임포트 후 실측값과 다를 수 있습니다.</p>
    </section>
  );
}

function VersionPreview({
  project,
  version,
  physicalSize,
  onBounds,
  onMeshSelect,
  nativePolygonCount,
  rigRegion, onRigRegionStatus,
  previewFile,
}: {
  project: Project;
  version?: AssetVersion;
  physicalSize?: PhysicalSize;
  onBounds?: (bounds: ModelMeasurement) => void;
  onMeshSelect?: (selection: MeshSelection | null) => void;
  nativePolygonCount?: number;
  rigRegion?: RigRegion;
  onRigRegionStatus?: (status: { ready: boolean; message: string }) => void;
  previewFile?: GraphicsFile;
}) {
  const [mediaError, setMediaError] = useState(false);
  useEffect(() => setMediaError(false), [version?.id]);
  if (!version)
    return (
      <div className="gs-preview-empty">
        <Box size={48} strokeWidth={1} />
        <h3>아직 결과가 없습니다</h3>
      </div>
    );
  const sourceProblem = importedModelSourceProblem(version);
  if (sourceProblem) return <div className="gs-preview-empty" data-testid="graphics-ambiguous-import-preview"><Box size={40} strokeWidth={1} /><h3>사용할 원본을 먼저 구분해 주세요</h3><p>{sourceProblem}</p></div>;
  const glb = previewFile ?? version.files.find((file) => /\.glb$/i.test(file.path));
  const motionSources =
    version.role === "design" && version.slot === "motion-source"
      ? version.files.filter((file) => isImagePath(file.path))
      : [];
  if (motionSources.length > 1)
    return (
      <div
        className="gs-motion-source-preview"
        data-testid="graphics-motion-source-comparison"
        aria-label="측면 원본 비교"
      >
        {motionSources.map((file) => {
          const name = fileName(file.path);
          const label = /^left\./i.test(name)
            ? "왼쪽 측면"
            : /^right\./i.test(name)
              ? "오른쪽 측면"
              : name;
          return (
            <figure key={file.path}>
              <img
                src={window.desktop.assetUrl(project.id, file.path)}
                alt={label}
              />
              <figcaption>{label}</figcaption>
            </figure>
          );
        })}
      </div>
    );
  const media =
    version.preview ??
    version.files.find((file) =>
      /\.(png|jpe?g|webp|gif|mp4|webm)$/i.test(file.path),
    )?.path;
  if (glb) {
    const id = `graphics-${version.id}`;
    const previewProject: Project = {
      ...project,
      assets: [
        // UV/texture inputs register `graphics-${version.id}` as a native FBX.
        // This preview must resolve only its selected GLB, not the backend input
        // with the same id. Keep the persisted production asset list untouched.
        {
          id,
          file: glb.path,
          kind: "model",
          label: version.label,
          origin: "import",
          createdAt: version.createdAt,
        },
      ],
      parts: [],
    };
    return (
      <Viewport
        project={previewProject}
        previewId={id}
        animation={version.role === "animation" || version.role === "rig"}
        physicalSize={physicalSize}
        onBounds={onBounds}
        onMeshSelect={onMeshSelect}
        nativePolygonCount={nativePolygonCount}
        nativeVersionId={version.id}
        rigRegion={rigRegion}
        onRigRegionStatus={onRigRegionStatus}
        previewNotice={previewFile ? '원본 보존 검사 미리보기 · 채택·내보내기 원본은 유지됩니다.' : undefined}
      />
    );
  }
  if (media && !mediaError && /\.(mp4|webm)$/i.test(media))
    return (
      <video
        className="gs-media"
        aria-label={version.label}
        controls
        src={window.desktop.assetUrl(project.id, media)}
        onError={() => setMediaError(true)}
      />
    );
  if (media && !mediaError && /\.(png|jpe?g|webp|gif)$/i.test(media))
    return (
      <img
        className="gs-media"
        alt={version.label}
        src={window.desktop.assetUrl(project.id, media)}
        onError={() => setMediaError(true)}
      />
    );
  return (
    <div className="gs-preview-empty">
      <Layers3 size={40} />
      <h3>{version.label}</h3>
      <p>
        {mediaError
          ? "미리보기를 불러오지 못했습니다. 저장된 원본은 유지됩니다."
          : version.provenance.type === 'import' && version.files.some(file => /\.(fbx|blend|obj|stl)$/i.test(file.path))
          ? "아래에서 미리보기를 준비하세요."
          : "이 형식은 화면 미리보기를 지원하지 않습니다."}
      </p>
      <span>
        {version.files.map((file) => fileName(file.path)).join(" · ")}
      </span>
    </div>
  );
}

type CandidateMedia = { path: string; kind: "image" | "video" };
type CandidateGroup = {
  id: string;
  createdAt: string;
  label: string;
  kind: CandidateMedia["kind"];
  candidates: { version: AssetVersion; media: CandidateMedia }[];
};
function candidateMedia(version: AssetVersion): CandidateMedia | undefined {
  // A motion-source version is one accepted bundle with separate left/right inputs.
  // Show its files together in the detail preview, not as a one-image candidate.
  if (
    version.role === "design" &&
    version.slot === "motion-source" &&
    version.files.filter((file) => isImagePath(file.path)).length > 1
  )
    return undefined;
  const kind =
    version.role === "design"
      ? "image"
      : version.role === "motion-reference"
        ? "video"
        : undefined;
  const file =
    kind &&
    version.files.find((file) =>
      kind === "image"
        ? isImagePath(file.path)
        : /\.(mp4|webm)$/i.test(file.path),
    );
  return file && kind ? { path: file.path, kind } : undefined;
}
function candidateGroups(
  versions: AssetVersion[],
  tasks: GraphicsTask[],
): CandidateGroup[] {
  const groups: CandidateGroup[] = [],
    grouped = new Set<string>();
  for (const task of tasks) {
    const candidates = task.outputVersionIds.flatMap((id) => {
      const version = versions.find((version) => version.id === id),
        media = version && candidateMedia(version);
      return version && media && !grouped.has(id) ? [{ version, media }] : [];
    });
    for (const kind of ["image", "video"] as const) {
      const matching = candidates.filter(
        (candidate) => candidate.media.kind === kind,
      );
      if (!matching.length) continue;
      matching.forEach((candidate) => grouped.add(candidate.version.id));
      groups.push({
        id: `task:${task.id}:${kind}`,
        createdAt: task.createdAt,
        label: `${task.taskId} · ${stamp(task.createdAt)} · 작업 ${task.id.slice(0, 8)}`,
        kind,
        candidates: matching,
      });
    }
  }
  for (const version of versions) {
    const media = candidateMedia(version);
    if (!media || grouped.has(version.id)) continue;
    const jobId = version.provenance.jobId,
      id = jobId ? `job:${jobId}:${media.kind}` : `version:${version.id}`;
    const group = groups.find((group) => group.id === id);
    if (group) group.candidates.push({ version, media });
    else
      groups.push({
        id,
        createdAt: version.createdAt,
        label: `${jobId ? "이전 작업 " + jobId.slice(0, 8) : "가져온 원본 " + version.id.slice(0, 8)} · ${stamp(version.createdAt)}`,
        kind: media.kind,
        candidates: [{ version, media }],
      });
  }
  return groups.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

function RuntimeApprovalCard({
  task,
  disabled,
  onAnswer,
}: {
  task: GraphicsTask;
  disabled: boolean;
  onAnswer: (answer: {
    accepted: boolean;
    values: Record<string, string>;
  }) => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const approval = task.runtimeApproval;
  if (!approval || task.status !== "running") return null;
  const ready = approval.fields.every(
    (field) => !field.required || values[field.id]?.trim(),
  );
  return (
    <div
      className="gs-runtime-approval"
      data-testid={`graphics-runtime-approval-${task.id}`}
    >
      <strong>사용자 확인 필요 · {approval.title}</strong>
      <p>{approval.detail}</p>
      <small>
        도구 실행에 필요한 확인입니다. 생성 비용 승인은 별도로 유지됩니다.
      </small>
      {approval.fields.map((field) => (
        <label key={field.id}>
          {field.label}
          {field.required ? " (필수)" : ""}
          {field.options ? (
            <select
              aria-label={field.label}
              required={field.required}
              value={values[field.id] ?? ""}
              onChange={(event) =>
                setValues({ ...values, [field.id]: event.target.value })
              }
              disabled={disabled}
            >
              <option value="">선택하세요</option>
              {field.options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          ) : (
            <input
              aria-label={field.label}
              required={field.required}
              value={values[field.id] ?? ""}
              disabled={disabled}
              onChange={(event) =>
                setValues({ ...values, [field.id]: event.target.value })
              }
            />
          )}
        </label>
      ))}
      <div className="gs-runtime-actions">
        <button
          className="gs-primary"
          disabled={disabled || !ready}
          onClick={() => onAnswer({ accepted: true, values })}
        >
          확인하고 계속
        </button>
        <button
          disabled={disabled}
          onClick={() => onAnswer({ accepted: false, values: {} })}
        >
          허용하지 않음
        </button>
      </div>
    </div>
  );
}

/** Memoized: App polls state every 2.5s; the studio re-renders only when its own props change. */
export const GraphicsStudio = memo(GraphicsStudioView);
function GraphicsStudioView({
  project,
  workspace,
  busy,
  onAction,
  onOpenSettings,
  onExportProject,
  entryIntent,
  onEntryHandled,
}: Props) {
  const [objectId, setObjectId] = useState(() => lastGraphicsObject(localStorage, project.id) ?? "");
  const [helpOpen, setHelpOpen] = useState(false);
  const [legacyRig, setLegacyRig] = useState(false);
  const [rigRegion, setRigRegion] = useState<(RigRegion & { versionId: string }) | undefined>(undefined);
  const [rigRegionReady, setRigRegionReady] = useState(false);
  const rigCorrectionReceipts=useRef(new Map<string,{item:AutoRigCorrection;indices:number[];previewPath:string;previewSha:string;sourceSha:string}>());
  const rigCorrectionSequence=useRef(0);
  const rigCorrectionDispatching=useRef(false);
  const [autoRigFooterHost, setAutoRigFooterHost] = useState<HTMLDivElement | null>(null);
  const autoRigSeenCandidate = useRef('');
  const [editOpen, setEditOpen] = useState(false);
  const [planarSourceId, setPlanarSourceId] = useState('');
  const [movementExpanded, setMovementExpanded] = useState(false);
  const [draftSaved, setDraftSaved] = useState(true);
  const hydratedView = useRef('');
  const consumedEntry = useRef<number | undefined>(undefined);
  const importAfterCreate = useRef(false);
  const [newName, setNewName] = useState("");
  const [newSubject, setNewSubject] = useState("");
  const [newObjectOpen, setNewObjectOpen] = useState(false);
  const [newObjectError, setNewObjectError] = useState("");
  const [focusNewObject, setFocusNewObject] = useState(false);
  const newObjectDialog = useRef<HTMLDialogElement>(null);
  const newObjectTrigger = useRef<HTMLElement | null>(null);
  const newObjectNameFocus = useRef(false);
  const createSubmitting = useRef(false);
  const unityTargetDialog = useRef<HTMLDialogElement>(null);
  const [unityTargetOpen, setUnityTargetOpen] = useState(false);
  const [unityTargetDraft, setUnityTargetDraft] = useState('');
  const [unityTargetError, setUnityTargetError] = useState('');
  const previousObjectIds = useRef<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [catalogTab, setCatalogTab] = useState<"all" | "recommended">("all");
  const [stage, setStage] = useState<CreationStage>("design");
  const currentImportView = useRef('');
  currentImportView.current = `${project.id}:${objectId}:${stage}`;
  const [creation, setCreation] = useState<CreationSpec>(() =>
    defaultCreation("prop"),
  );
  const [taskOverride, setTaskId] = useState<string>();
  const taskId = taskOverride ?? creationTaskId(creation, stage);
  const [shownVersionId, setShownVersionId] = useState("");
  const [importedChoiceIds, setImportedChoiceIds] = useState<string[]>([]);
  useEffect(() => setImportedChoiceIds([]), [project.id, objectId]);
  const [headComparisonOpen, setHeadComparisonOpen] = useState(false);
  const [headBaselineId, setHeadBaselineId] = useState('');
  const [focusedImage, setFocusedImage] = useState<{
    path: string;
    label: string;
  }>();
  const imageDialog = useRef<HTMLDialogElement>(null);
  /** One shared "○○했어요 · 되돌리기" snackbar for candidate actions (사용 / 사용 취소 / 빼기). */
  const undoToast = useUndoToast();
  /** [↻ 다시 만들기] asks first, then goes through the normal prepare → cost card flow. */
  const [remakeOpen, setRemakeOpen] = useState(false);
  const remakeDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (remakeOpen) remakeDialog.current?.showModal(); else remakeDialog.current?.close(); }, [remakeOpen]);
  const [trashObjectId, setTrashObjectId] = useState<string>();
  const [styleGuideOpen, setStyleGuideOpen] = useState(false);
  /** Running job the user asked to cancel: confirmed in a small dialog first. */
  const [cancelTaskId, setCancelTaskId] = useState<string>();
  const cancelDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (cancelTaskId) cancelDialog.current?.showModal(); else cancelDialog.current?.close(); }, [cancelTaskId]);
  const trashDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (trashObjectId) trashDialog.current?.showModal(); else trashDialog.current?.close(); }, [trashObjectId]);
  const [emptyTrashOpen, setEmptyTrashOpen] = useState(false);
  const emptyTrashDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (emptyTrashOpen) emptyTrashDialog.current?.showModal(); else emptyTrashDialog.current?.close(); }, [emptyTrashOpen]);
  useEffect(() => { setRemakeOpen(false); undoToast.close(); }, [project.id, objectId, undoToast.close]);
  const [auxiliary, setAuxiliary] = useState<"history" | "support" | "storage">();
  const [meshSelection, setMeshSelection] = useState<MeshSelection | null>(null);
  const [modelBounds, setModelBounds] = useState<ModelMeasurement>();
  const [sizeInputsValid, setSizeInputsValid] = useState(true);
  const [nativeMeasurement, setNativeMeasurement] = useState<{versionId: string; faces?: number}>();
  const auxiliaryDialog = useRef<HTMLDialogElement>(null);
  const [legacyPreview, setLegacyPreview] =
    useState<GraphicsWorkspace["legacyPreview"]>();
  const [legacySelection, setLegacySelection] = useState<string[]>([]);
  const [unlinkObjectId, setUnlinkObjectId] = useState<string>();
  const legacyDialog = useRef<HTMLDialogElement>(null);
  const unlinkObject = workspace?.objects.find(
    (item) => item.id === unlinkObjectId,
  );
  const unlinkProblem =
    workspace && unlinkObjectId
      ? graphicsLegacyUnlinkProblem(workspace, unlinkObjectId)
      : undefined;
  useEffect(() => {
    if ((legacyPreview || unlinkObject) && !legacyDialog.current?.open)
      legacyDialog.current?.showModal();
  }, [legacyPreview, unlinkObject]);
  useEffect(() => {
    setLegacyPreview(undefined);
    setLegacySelection([]);
    setUnlinkObjectId(undefined);
    setNewObjectOpen(false);
    setNewObjectError("");
    setNewName("");
    setNewSubject("");
    setFocusNewObject(false);
  }, [project.id]);
  useEffect(() => {
    if (!newObjectOpen || !newObjectDialog.current) return;
    const dialog = newObjectDialog.current;
    if (!dialog.open) dialog.showModal();
    dialog.querySelector<HTMLElement>(newObjectNameFocus.current ? '#gs-object-name' : '.gs-subject-groups button')?.focus();
  }, [newObjectOpen]);
  useEffect(() => {
    if (auxiliary && !auxiliaryDialog.current?.open)
      auxiliaryDialog.current?.showModal();
  }, [auxiliary]);
  useEffect(() => {
    if (focusedImage && !imageDialog.current?.open)
      imageDialog.current?.showModal();
  }, [focusedImage]);
  const [importRole, setImportRole] = useState<GraphicsRole>("model");
  const [referenceId, setReferenceId] = useState("");
  const [referenceRole, setReferenceRole] =
    useState<GraphicsObject["references"][number]["role"]>("appearance");
  const [pending, setPending] = useState(false);
  const unityOpening = useRef(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [clock, setClock] = useState(Date.now());
  const [budget, setBudget] = useState(300);
  const [clipNameDraft, setClipNameDraft] = useState("");
  const disabled = busy || pending;
  const object = workspace?.objects.find((item) => item.id === objectId);
  /** 휴지통에 넣은 오브젝트는 목록에서 빠지고, 휴지통에서 되살릴 수 있다. */
  const liveObjects = workspace?.objects.filter((item) => !item.trashedAt) ?? [];
  const trashedObjects = workspace?.objects.filter((item) => item.trashedAt) ?? [];
  const trashObject_ = workspace?.objects.find((item) => item.id === trashObjectId);
  const trashProblem = trashObject_ && workspace && (
    workspace.tasks.some(task => task.objectId === trashObject_.id && ['running', 'awaiting_approval', 'submission_unknown'].includes(task.status)) ||
    workspace.deliveries.some(delivery => delivery.objectId === trashObject_.id && delivery.status === 'queued') ||
    (workspace.autoRigRuns ?? []).some(rig => rig.objectId === trashObject_.id && rig.state === 'running') ||
    (workspace.externalRigHandoffs ?? []).some(handoff => handoff.objectId === trashObject_.id && ['preparing', 'awaiting-external', 'inspecting'].includes(handoff.state)))
    ? '진행 중이거나 승인을 기다리는 작업이 있어요. 끝나거나 취소한 뒤 삭제하세요.' : '';
  const settings = object
    ? creationSettings({ ...object, creation }, stage)
    : (creation.stageSettings[stage]?.values ?? {});
  const instruction = creation.stageSettings[stage]?.instruction ?? "";
  const instructionUse = creationInstructionUse(taskOverride ?? creationTaskId(creation, stage), object && stage === 'rig' ? creationSettings({ ...object, creation }, stage) : creation.stageSettings[stage]?.values ?? {});
  const selectionProblem = creationSelectionProblem(creation, stage);
  const versions =
    workspace?.versions.filter((version) => version.objectId === objectId) ??
    [];
  const objectTasks =
    workspace?.tasks.filter((task) => task.objectId === objectId) ?? [];
  const partStatus = Object.fromEntries(creation.parts.filter(part => part.enabled).map(part => {
    const design = versions.find(version => version.id === object?.accepted[`design:part-${part.id}`]);
    const model = versions.find(version => version.id === object?.accepted[`model:part-${part.id}`]);
    const capabilities = model && workspace ? journeySurfaceCapabilities(workspace, model) : {};
    const modelStatus = !model ? '모델 선택 필요' : capabilities.textureVersionId ? '텍스처 사용 중' : capabilities.uvVersionId ? 'UV 사용 중' : '모델 사용 중';
    return [part.id, `${design ? '참조 채택' : '참조 미채택'} · ${modelStatus}`];
  }));
  const previewPart = creationPartForTask(creation, taskId);
  const previewSlot = previewPart ? `part-${previewPart.id}` : 'main';
  // A linked 참고 이미지 is a reference, not a design candidate (unless it is the image in use).
  const referenceIds = new Set(object?.references.map(reference => reference.versionId) ?? []);
  const notReference = (version: AssetVersion) => !referenceIds.has(version.id) || Boolean(object && acceptedVersion(object, version));
  const mediaGroups = candidateGroups(versions.filter(notReference), objectTasks);
  const latestMediaGroup = ["design", "animation"].includes(stage)
    ? mediaGroups.map(group => ({...group, candidates: group.candidates.filter(({version}) => stage === 'animation' ? version.slot === String(settings.clipName ?? 'Idle') : version.slot === previewSlot)}))
        .filter(group => group.kind === (stage === 'animation' ? 'video' : 'image') && group.candidates.length).at(-1)
    : undefined;
  const stageRoles: Record<CreationStage, GraphicsRole[]> = { design: ['design'], model: ['model'], surface: ['material', 'model'], assembly: ['model'], rig: ['rig', 'model'], animation: ['animation', 'motion-reference', 'rig'], unity: ['unity', 'animation', 'rig', 'model'] };
  const stageVersions = versions.filter(notReference).filter(version => stageRoles[stage].includes(version.role) && (version.slot === previewSlot || stage === 'animation' && version.slot === String(settings.clipName ?? 'Idle')));
  /** Candidates the user set aside with [✕ 빼기]; persisted on the object (hiddenVersionIds). */
  const hiddenIds = new Set(object?.hiddenVersionIds ?? []);
  const isHiddenCandidate = (version: AssetVersion) => hiddenIds.has(version.id) && !(object && acceptedVersion(object, version));
  const shownVersion =
    versions.find((version) => version.id === shownVersionId) ??
    latestMediaGroup?.candidates.find(({ version }) => !isHiddenCandidate(version))?.version ??
    latestMediaGroup?.candidates[0].version ??
    [...stageVersions].reverse().find((version) => object && acceptedVersion(object, version)) ??
    stageVersions.at(-1);
  const needsPartSpaceRestoration = Boolean(workspace && shownVersion && requiresPartSpaceRestoration(workspace, shownVersion));
  const needsPartSourcePreparation = Boolean(workspace && shownVersion && requiresPartSourcePreparation(workspace, shownVersion));
  const shownImportProblem = shownVersion && importedModelSourceProblem(shownVersion);
  const needsPartPreparation = needsPartSpaceRestoration || needsPartSourcePreparation;
  const shownContact = shownVersion?.contact;
  const contactReviewActive = Boolean(shownContact && stage === 'assembly');
  const shownContactTask = shownContact && shownVersion
    ? objectTasks.find(task => task.id === shownVersion.provenance.jobId && task.taskId === 'M06' && task.outputVersionIds.includes(shownVersion.id)) : undefined;
  const contactProcedureRecoveryAvailable = Boolean(shownContactTask?.status === 'review' &&
    shownContactTask.settings.contactPhase === 'reconstruct' && !shownContactTask.contactProcedureRecoveryRequested &&
    !shownContactTask.outputVersionIds.some(id => versions.some(version => version.id === id && version.contact?.phase === 'reconstruct' && version.contact.status === 'repaired')));
  const contactVersionForTask = (task: GraphicsTask) => {
    const results = task.outputVersionIds.map(id => versions.find(version => version.id === id)).filter((version): version is AssetVersion =>
      Boolean(version?.contact && version.provenance.jobId === task.id && version.contact.phase === task.settings.contactPhase));
    // A saved failure remains inspectable after local recovery, but is not the task's current result.
    return [...results].reverse().find(version => version.slot === 'main' && version.contact?.status === 'repaired') ?? results.at(-1);
  };
  const contactResultForTask = (task: GraphicsTask) => contactVersionForTask(task)?.contact;
  const contactPartProducer = shownVersion?.slot.startsWith('part-')
    ? objectTasks.find(task => task.taskId === 'M06' && ['repair', 'reconstruct'].includes(String(task.settings.contactPhase)) && task.outputVersionIds.includes(shownVersion.id)) : undefined;
  const contactPartMain = contactPartProducer?.outputVersionIds.map(id => versions.find(version => version.id === id)).find(version => version?.slot === 'main' && version.contact && ['repair', 'reconstruct'].includes(version.contact.phase));
  const shownAssembly = shownVersion?.role === 'model' && shownVersion.slot === 'main'
    ? objectTasks.find(task => (task.taskId === 'M08' || task.taskId === 'M06' && ['repair', 'reconstruct'].includes(String(task.settings.contactPhase))) && task.outputVersionIds.includes(shownVersion.id) && task.outputVersionIds.length > 1) : undefined;
  const assemblyParts = shownAssembly?.outputVersionIds.map(id => versions.find(version => version.id === id)).filter((version): version is AssetVersion => !!version && version.role === 'model' && version.slot.startsWith('part-'));
  const canInspectContact = shownAssembly?.taskId === 'M08' && ['part-head', 'part-body', 'part-hair'].every(slot => assemblyParts?.some(version => version.slot === slot));
  const shownAcceptanceComplete = Boolean(object && shownVersion && acceptedVersion(object, shownVersion) && (!shownAssembly || assemblyParts?.length && assemblyParts.every(version => object.accepted[`model:${version.slot}`] === version.id)));
  /** The version this slot already uses, when the preview shows a different (unused) one. */
  const shownAcceptedSibling = object && shownVersion && !acceptedVersion(object, shownVersion)
    ? versions.find(version => version.id === object.accepted[`${shownVersion.role}:${shownVersion.slot}`]) : undefined;
  const headVersions = versions.filter(version => version.slot === 'part-head' && ['model', 'material'].includes(version.role) && version.files.some(file => /\.glb$/i.test(file.path)));
  const headCandidate = headVersions.find(version => version.id === shownVersion?.id);
  const acceptedHeadId = object?.accepted['model:part-head'] ?? object?.accepted['material:part-head'];
  const headBaseline = headVersions.find(version => version.id === headBaselineId && version.id !== headCandidate?.id)
    ?? headVersions.find(version => version.id === acceptedHeadId && version.id !== headCandidate?.id)
    ?? [...headVersions].reverse().find(version => version.id !== headCandidate?.id);
  useEffect(() => { setMeshSelection(null); setModelBounds(undefined); }, [shownVersion?.id, objectId]);
  const comparisonGroup = shownVersionId
    ? mediaGroups.find((group) =>
        group.candidates.some(
          (candidate) => candidate.version.id === shownVersionId,
        ),
      )
    : latestMediaGroup;
  const comparisonLabel =
    comparisonGroup?.kind === "video" ? "동작 영상" : "이미지";
  /* Job ids and timestamps stay in each option's title; the visible name is just 최근/이전 결과. */
  const sameKindGroups = mediaGroups.filter((group) => group.kind === comparisonGroup?.kind);
  /** Latest image job for the shown slot. Running → "만드는 중" cards, failed → "실패 · 다시 시도" cards,
      shown beside the latest results (never inside an older result the user picked). */
  const liveImageTask = stage === 'design'
    ? [...objectTasks].filter(task => stageForTask(task.taskId) === 'design' && String(task.settings.partId ?? '') === (previewPart?.id ?? '')).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1)
    : undefined;
  const livePlaceholderState: 'pending' | 'failed' | 'cancelled' | undefined = liveImageTask && ['running', 'submission_unknown'].includes(liveImageTask.status) ? 'pending' : liveImageTask?.status === 'failed' ? 'failed' : liveImageTask?.status === 'cancelled' ? 'cancelled' : undefined;
  const livePlaceholders = livePlaceholderState && liveImageTask && (!comparisonGroup || comparisonGroup.kind === 'image' && (comparisonGroup.id === latestMediaGroup?.id || comparisonGroup.id === `task:${liveImageTask.id}:image`))
    ? Math.max(0, Math.min(12, Math.max(1, Number(liveImageTask.settings.count ?? 1) || 1)) - liveImageTask.outputVersionIds.filter(id => versions.some(version => version.id === id)).length)
    : 0;
  const activeTask = findGraphicsTask(taskId) ?? {
    id: taskId,
    name: selectionProblem ? "제작 옵션 선택" : "제작 연결 확인 필요",
    inputs: "설정 확인",
    output: "실행 연결 준비 중",
    executor: "none" as const,
    status: "planned" as const,
    reason: "이 설정에 맞는 실행 연결이 아직 없습니다.",
  };
  const motionTask = ["N02", "N04", "N05", "N06"].includes(taskId);
  const multipleOutputs = [
    "I01",
    "I02",
    "I03",
    "I05",
    "I06",
    "I07",
    "I08",
    "M01",
    "M02",
    "M03",
    "M04",
    "M15",
    "T03",
    "N02",
    "N04",
    "N05",
    "N06",
  ].includes(taskId);
  const imageVersions =
    workspace?.versions.filter((version) =>
      version.files.some((file) => /\.(png|jpe?g|webp)$/i.test(file.path)),
    ) ?? [];
  const texturePart =
    creation.attributes.composition === "parts"
      ? creation.parts.find(
          (part) => part.id === creation.activePartId && part.enabled,
        )
      : undefined;
  const surfaceSlot = texturePart ? `part-${texturePart.id}` : 'main';
  const surfaceModel = versions.find(version => version.id === object?.accepted[`model:${surfaceSlot}`] && version.role === 'model' && version.slot === surfaceSlot);
  const pendingSurfaceUvs = pendingSurfaceUvVersions(surfaceModel, versions, objectTasks);
  const shownMissingSurfaceResult = shownVersion && objectTasks.some(task => task.taskId === 'M09' && task.outputVersionIds.includes(shownVersion.id));
  const shownSurfaceRepairSources = workspace && shownVersion ? surfaceRepairSources(workspace, shownVersion) : undefined;
  const shownSurfaceRepairResult = shownSurfaceRepairSources && versions.find(version => version.surfaceRepair?.providerVersionId === shownVersion?.id);
  const textureDesignId =
    object?.accepted[
      texturePart ? `design:part-${texturePart.id}` : "design:main"
    ];
  const textureDesign = versions.find(
    (version) => version.id === textureDesignId && version.role === "design",
  );
  /** The adopted design image the model step sends (M01 / single-image M15). */
  const modelInputImage = stage === 'model' ? versions.find(version => version.id === object?.accepted[`design:${previewSlot}`] && version.role === 'design')?.files.find(file => /\.(png|jpe?g|webp)$/i.test(file.path)) : undefined;
  const textureReferenceImage = textureDesign?.files.find((file) =>
    /\.(png|jpe?g|webp)$/i.test(file.path),
  );
  const videoSources = imageVersions.filter(
    (version) =>
      version.objectId === objectId &&
      version.files.some((file) => /\.png$/i.test(file.path)) &&
      Object.values(object?.accepted ?? {}).includes(version.id),
  );
  const retargetFiles = (slot: RetargetSlot) => versions.filter(version => version.role === "design" && version.slot === slot);
  /** Picks the file right after import. Nothing runs and no result is adopted. */
  async function importRetarget(slot: RetargetSlot, key: string) {
    if (!object || disabled) return;
    const before = new Set(versions.map(version => version.id));
    setPending(true); setError("");
    try {
      const result = await onAction({ kind: "import", objectId: object.id, role: "design", retargetSlot: slot }) as GraphicsWorkspace | undefined;
      const added = result?.versions.find(version => !before.has(version.id) && version.objectId === object.id && version.slot === slot);
      if (added) setting(key, added.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  }
  const multiviewProblem = usesModelMultiview(taskId, settings)
    ? graphicsMultiviewProblem(settings, imageVersions)
    : undefined;
  const modelProblem =
    stage === "model" &&
    settings.modelMethod !== "local" &&
    settings.modelMethod !== "astra" &&
    settings.model === "P1-20260311" &&
    settings.quad !== false
      ? "Smart Mesh P1은 쿼드 출력을 지원하지 않습니다. 삼각형을 선택하거나 제작 모델을 바꾸세요."
      : undefined;
  const recommended = object
    ? recommendedGraphicsTasks(object.kind, versions)
    : [];
  const filteredTasks = filterGraphicsTasks(
    query,
    catalogTab === "recommended" ? recommended : undefined,
  );
  const waiting = objectTasks.filter(
    (task) => task.status === "awaiting_approval",
  );
  // The automatic boundary inspection runs in the background (the engine stops it when the user
  // starts something), so it never locks the screen.
  const active = objectTasks.some(
    (task) =>
      task.taskId !== "LOCAL_PLANAR_INSPECT" &&
      (task.status === "running" ||
        task.status === "submission_unknown" ||
        task.status === "awaiting_approval"),
  );
  // A job that just finished in this step shows its new result instead of the previous one.
  // Contact repair keeps the diagnosis on screen and offers "새 보정 결과 보기" instead.
  const runningTaskIds = useRef(new Set<string>());
  useEffect(() => {
    const finished = objectTasks.find(task => runningTaskIds.current.has(task.id) && task.status === 'review' && task.taskId !== 'LOCAL_PLANAR_INSPECT' && task.settings.contactPhase === undefined && task.outputVersionIds.length);
    runningTaskIds.current = new Set(objectTasks.filter(task => task.status === 'running').map(task => task.id));
    if (finished && stageForTask(finished.taskId) === stage) setShownVersionId(finished.outputVersionIds[0]);
  }, [objectTasks]);
  const unityTargetPath = workspace?.target?.projectPath || project.unityPath || '';
  const unityTargetLocked = disabled || !!workspace?.tasks.some(task => task.taskId !== 'LOCAL_PLANAR_INSPECT' && ['running','awaiting_approval','submission_unknown'].includes(task.status)) || !!workspace?.deliveries.some(delivery => delivery.status === 'queued');
  useEffect(() => {
    if (unityTargetOpen) unityTargetDialog.current?.showModal();
    else unityTargetDialog.current?.close();
  }, [unityTargetOpen]);
  function openUnityTarget() {
    if (unityTargetLocked) return;
    setUnityTargetDraft(unityTargetPath); setUnityTargetError(''); setUnityTargetOpen(true);
  }
  async function browseUnityTarget() {
    try {
      const chosen = await window.desktop.call<string>({ type: 'folder.pick', title: 'Unity 프로젝트 폴더 선택' });
      if (chosen) { setUnityTargetDraft(chosen); setUnityTargetError(''); }
    } catch (cause) { setUnityTargetError(cause instanceof Error ? cause.message : String(cause)); }
  }
  async function saveUnityTarget(event: FormEvent) {
    event.preventDefault();
    if (unityTargetLocked || !unityTargetDraft.trim()) return;
    setPending(true); setUnityTargetError('');
    try {
      await onAction({kind:'set-unity-target',projectPath:unityTargetDraft.trim()});
      setUnityTargetOpen(false);
      setNotice('현재 프로젝트의 Unity 전달 대상을 변경했습니다. 생성이나 Unity 실행은 시작하지 않았습니다.');
    } catch (cause) { setUnityTargetError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setPending(false); }
  }
  const latestTaskByOperation = new Map<string, GraphicsTask>();
  const latestResultByOperation = new Map<string, GraphicsTask>();
  for (const task of [...objectTasks].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  )) {
    const operation = `${task.taskId}:${task.settings.clipName ?? ""}:${task.settings.partId ?? ""}${task.settings.contactPhase ? `:contact:${task.settings.contactPhase}:${task.settings.sourceVersionId ?? ''}` : ''}`;
    latestTaskByOperation.set(operation, task);
    // A later cancelled/failed request must not hide an already registered result.
    if (task.status === 'review' && task.outputVersionIds.some(id => versions.some(version => version.id === id))) latestResultByOperation.set(operation, task);
  }
  const isShownContactContinuation = (task: GraphicsTask) => Boolean(contactReviewActive && shownVersion &&
    task.taskId === 'M06' && ['repair', 'reconstruct'].includes(String(task.settings.contactPhase)) &&
    task.settings.contactAnalysisVersionId === shownVersion.id);
  const contactContinuations = new Map<string, GraphicsTask>();
  for (const task of [...objectTasks].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    if (isShownContactContinuation(task)) contactContinuations.set(String(task.settings.contactPhase), task);
  }
  const visibleTasks = [...new Map([...latestTaskByOperation.values(), ...latestResultByOperation.values(), ...contactContinuations.values(), ...objectTasks.filter(task => task.surfaceRecoveryVersionId), ...(contactReviewActive && shownContactTask ? [shownContactTask] : [])].map(task => [task.id, task])).values()]
    .filter(
      (task) =>
        (contactReviewActive ? task.id === shownContactTask?.id || isShownContactContinuation(task) : task.taskId === taskId) || task.surfaceRecoveryVersionId ||
        ["running", "submission_unknown", "awaiting_approval"].includes(
          task.status,
        ),
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const completedUvTask = taskId === 'T01' ? latestResultByOperation.get(`T01::${texturePart?.id ?? ''}`) : undefined;
  const prepareLabel = selectionProblem
    ? "제작 옵션을 선택하세요"
    : activeTask.status === "planned"
      ? "실행 연결 준비 중"
      : completedUvTask ? '새 UV 작업 · 비용 확인'
      : taskId === "N01"
        ? "측면 이미지 만들기 · 입력 확인"
        : taskId === "N10"
        ? "동작 옮기기 · 입력 확인"
        : taskId === "N02"
          ? "동작 영상 생성 · 비용 확인"
          : activeTask.executor === "codex-image"
            ? "이미지 생성 · 입력 확인"
            : ["N04", "N05", "N06"].includes(taskId)
              ? "3D 애니메이션 제작 · 입력 확인"
              : usesAnimalRig(taskId, settings) ? "동물 리깅 · 입력 확인"
              : `${activeTask.name} · ${activeTask.executor === "local" ? "입력 확인" : "비용 확인"}`;

  function showTaskResult(task: GraphicsTask) {
    const results = task.outputVersionIds.map(id => versions.find(version => version.id === id)).filter((version): version is AssetVersion => !!version);
    const contactResult = task.settings.contactPhase ? contactVersionForTask(task) : undefined;
    const result = contactResult ?? [...results].reverse().find(version => version.surfaceRepair || version.partSpace || version.partSource) ?? results[0];
    if (result) showVersion(result);
    revealResult();
  }

  function revealResult() {
    requestAnimationFrame(() => {
      // Scroll the workspace itself; scrollIntoView can also move hidden shell
      // ancestors and leave the preview and sticky guide beneath the stage bar.
      for (const selector of ['.gs-main', '.gs-workspace', '.graphics-studio', '.app-body']) {
        document.querySelector<HTMLElement>(selector)?.scrollTo({ top: 0, behavior: 'instant' });
      }
    });
  }

  function showVersion(version: AssetVersion) {
    setShownVersionId(version.id);
    revealResult();
    setHeadComparisonOpen(false);
    if (version.contact || objectTasks.some(task => task.taskId === 'M06' && task.settings.contactPhase && task.outputVersionIds.includes(version.id))) {
      setStage('assembly'); setTaskId('M06');
    } else {
      const producer = objectTasks.find(task => task.outputVersionIds.includes(version.id));
      setStage(producer ? stageForTask(producer.taskId) : version.role === 'design' ? 'design' : version.role === 'material' ? 'surface' : version.role === 'rig' ? 'rig' : version.role === 'animation' || version.role === 'motion-reference' ? 'animation' : version.role === 'unity' ? 'unity' : 'model');
      setTaskId(undefined);
    }
    if (version.slot.startsWith('part-')) setCreation(current => current.parts.some(part => part.enabled && `part-${part.id}` === version.slot) ? { ...current, activePartId: version.slot.slice(5) } : current);
  }

  async function adoptVersion(version: AssetVersion) {
    const problem = importedModelSourceProblem(version);
    if (problem) { setError(problem); return; }
    if (version.contact?.phase === 'analyze' || version.contact?.status === 'blocked') return;
    if (version.slot.startsWith('part-') && objectTasks.some(task => task.taskId === 'M06' && ['repair', 'reconstruct'].includes(String(task.settings.contactPhase)) && task.outputVersionIds.includes(version.id))) return;
    if (version.slot === 'part-head' && acceptedHeadId && acceptedHeadId !== version.id) setHeadBaselineId(acceptedHeadId);
    const target = workspace ? nextAfterAccept(workspace, objectId, creation, version) : undefined;
    const ok = await run({ kind: 'accept', objectId: version.objectId, versionId: version.id }, '이 결과를 사용합니다. 다음 설정을 확인하세요. 새 제작은 시작하지 않았습니다.');
    if (ok && target) {
      navigateGuide(target);
      const producer = objectTasks.find(task => task.outputVersionIds.includes(version.id));
      if (producer && ['T01', 'T02'].includes(producer.taskId)) settingForStage('surface', 'surfaceOperation', 'texture');
      if (version.role === 'motion-reference') settingForStage('animation', 'animationMode', 'reference');
    }
  }

  /** [✓ 사용] on a candidate card: marks it in use and stays on this step. 다음 단계 is the explicit move. */
  async function useCandidate(version: AssetVersion) {
    if (!object) return;
    const previous = object.accepted[`${version.role}:${version.slot}`];
    if (!await run({ kind: 'accept', objectId: version.objectId, versionId: version.id })) return;
    setShownVersionId(version.id);
    undoToast.show('사용했어요', () => previous && previous !== version.id
      ? run({ kind: 'accept', objectId: version.objectId, versionId: previous })
      : run({ kind: 'unaccept', objectId: version.objectId, versionId: version.id }));
  }
  /** [사용 취소]: the same button spot, toggled. Files and history stay. */
  async function unuseCandidate(version: AssetVersion) {
    if (!await run({ kind: 'unaccept', objectId: version.objectId, versionId: version.id })) return;
    undoToast.show('사용을 취소했어요', () => run({ kind: 'accept', objectId: version.objectId, versionId: version.id }));
  }
  /** [✕ 빼기]: hides the card (persisted, recoverable). Never deletes the version. */
  async function hideCandidate(version: AssetVersion, siblings: AssetVersion[]) {
    if (!await run({ kind: 'set-version-hidden', objectId: version.objectId, versionIds: [version.id], hidden: true })) return;
    if (shownVersion?.id === version.id) setShownVersionId(siblings.find(item => item.id !== version.id && !isHiddenCandidate(item))?.id ?? '');
    undoToast.show('후보를 뺐어요', () => run({ kind: 'set-version-hidden', objectId: version.objectId, versionIds: [version.id], hidden: false }));
  }
  /** 삭제 = 휴지통으로 옮기기. Files, versions and history stay; 되돌리기/되살리기 restores it. */
  async function trashObject(id: string) {
    if (!await run({ kind: 'set-object-trashed', objectId: id, trashed: true })) return;
    setTrashObjectId(undefined);
    undoToast.show('삭제했어요', () => run({ kind: 'set-object-trashed', objectId: id, trashed: false }));
  }
  /** 휴지통 비우기: permanent. No undo toast — the dialog says it can't be undone. */
  async function emptyTrash() {
    const ids = trashedObjects.map(item => item.id);
    if (!ids.length) { setEmptyTrashOpen(false); return; }
    if (!await run({ kind: 'empty-object-trash', objectIds: ids }, `휴지통을 비웠어요 (${ids.length}개).`)) return;
    setEmptyTrashOpen(false);
  }
  /** 참고 이미지 links (update-object references). The versions themselves are never deleted. */
  async function setReferences(next: GraphicsObject["references"], toast?: string) {
    if (!object) return false;
    const previous = object.references;
    if (!await run({ kind: 'update-object', objectId: object.id, patch: { references: next } })) return false;
    if (toast) undoToast.show(toast, () => run({ kind: 'update-object', objectId: object.id, patch: { references: previous } }));
    return true;
  }
  /** 파일에서 가져오기 / 끌어 놓기: import image files, then link only the new ones as 외형 references. */
  async function importReferences(paths?: string[]) {
    if (!object || !workspace || disabled) return;
    const before = new Set(workspace.versions.map(version => version.id));
    setPending(true); setError(''); setNotice('');
    try {
      // `paths` (drag & drop) needs desktop support; without it the main process opens its file picker.
      const result = await onAction({ kind: 'import', objectId: object.id, role: 'design', ...(paths?.length ? { paths } : {}) } as GraphicsAction) as GraphicsWorkspace | undefined;
      const current = result?.objects.find(item => item.id === object.id);
      const added = (result?.versions ?? []).filter(version => !before.has(version.id) && version.objectId === object.id && version.role === 'design' && version.files.some(file => /\.(png|jpe?g|webp)$/i.test(file.path)));
      if (!current || !added.length) return;
      const previous = current.references;
      await onAction({ kind: 'update-object', objectId: object.id, patch: { references: [...previous, ...added.map(version => ({ versionId: version.id, role: 'appearance' as const }))] } });
      undoToast.show(`참고 이미지 ${added.length}장을 추가했어요`, () => run({ kind: 'update-object', objectId: object.id, patch: { references: previous } }));
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setPending(false); }
  }
  /** 이름 바꾸기 (update-object name). Undo puts the previous name back. */
  async function renameObject(id: string, name: string) {
    const previous = workspace?.objects.find(item => item.id === id)?.name;
    if (!previous || !await run({ kind: 'update-object', objectId: id, patch: { name } })) return false;
    undoToast.show('이름을 바꿨어요', () => run({ kind: 'update-object', objectId: id, patch: { name: previous } }));
    return true;
  }
  async function restoreObject(id: string) {
    if (!await run({ kind: 'set-object-trashed', objectId: id, trashed: false })) return;
    setObjectId(id);
    undoToast.show('되살렸어요', () => run({ kind: 'set-object-trashed', objectId: id, trashed: true }));
  }
  async function restoreCandidates(ids: string[]) {
    if (!object || !ids.length) return;
    await run({ kind: 'set-version-hidden', objectId: object.id, versionIds: ids, hidden: false });
  }

  async function prepareContact(source: AssetVersion, phase: 'analyze' | 'repair' | 'reconstruct') {
    if (disabled || active) return;
    // The engine returns the existing job unchanged when one already exists; say so instead of claiming a new card.
    const existing = workspace?.tasks.find(task => task.taskId === 'M06' && task.settings.contactPhase === phase && task.settings.sourceVersionId === source.id);
    if (existing) { setError(''); setNotice('이 후보의 같은 작업 기록이 이미 있어요. 작업 기록에서 결과를 확인하거나 복구하세요.'); setStage('assembly'); setTaskId('M06'); return; }
    const prepared = await run({ kind: 'prepare-contact', versionId: source.id, phase }, `${phase === 'analyze' ? '접합 영역 분석' : phase === 'reconstruct' ? '목·헤어 구조 보정' : '허용 영역 보정'}의 입력·사용량 카드를 준비했습니다. 기존 결과와 채택 상태는 유지됩니다.`);
    if (prepared) { setStage('assembly'); setTaskId('M06'); setHeadComparisonOpen(false); }
  }

  function chooseRepairSource(source: AssetVersion, mesh?: MeshSelection) {
    if (disabled || active) return;
    try {
      setCreation(selectMissingSurfaceRepair(creation, source, mesh));
      setStage('assembly'); setTaskId(undefined); setError('');
      setNotice(`${source.label}을 빠진 면 보완 원본으로 지정했습니다. 보완할 위치와 추가 상한을 확인한 뒤 실행을 준비하세요.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  }

  function chooseRevisionSource(source: AssetVersion) {
    if (disabled || active) return;
    try {
      setCreation(selectModelRevision(creation, source));
      setStage('assembly'); setTaskId(undefined); setError('');
      setNotice(`${source.label}을 추가 보정 원본으로 지정했습니다. 다듬을 위치와 유지할 부분을 적은 뒤 실행을 준비하세요. 채택 상태는 유지됩니다.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  }

  function showUvPreparation(source: AssetVersion) {
    if (disabled || active) return;
    setCreation(current => ({
      ...current,
      ...(source.slot.startsWith('part-') && current.parts.some(part => part.enabled && `part-${part.id}` === source.slot) ? { activePartId: source.slot.slice(5) } : {}),
      stageSettings: { ...current.stageSettings, surface: {
        instruction: current.stageSettings.surface?.instruction ?? '',
        values: { ...current.stageSettings.surface?.values, surfaceOperation: 'uv', uvMode: 'local' },
      } },
    }));
    setStage('surface'); setTaskId(undefined); setError('');
    setNotice('로컬 UV 준비 설정으로 이동했습니다. 실행 원본에는 채택한 모델을 사용합니다. 보완 결과가 아직 미채택이면 먼저 이 모델 채택을 누르세요. UV 생성과 채택은 각각 직접 진행합니다.');
  }

  function showAuxiliary(view: "history" | "support" | "storage") {
    setAuxiliary(view);
    document
      .querySelector<HTMLDetailsElement>(".gs-aux-menu")
      ?.removeAttribute("open");
  }

  useEffect(() => {
    if (!liveObjects.some((item) => item.id === objectId))
      setObjectId(liveObjects.at(-1)?.id ?? "");
  }, [workspace?.objects, objectId]);
  useEffect(() => {
    if (workspace?.tripoBudget) setBudget(workspace.tripoBudget.limit);
  }, [workspace?.tripoBudget?.limit]);
  const [runwayBudget, setRunwayBudget] = useState(0);
  useEffect(() => {
    if (workspace?.runwayBudget) setRunwayBudget(workspace.runwayBudget.limit);
  }, [workspace?.runwayBudget?.limit]);
  useEffect(() => {
    const saved = object ? readGraphicsView(localStorage, project.id, object) : undefined;
    setCreation(saved?.creation ?? (object ? effectiveCreation(object) : defaultCreation("prop")));
    setStage(saved?.stage ?? "design"); setTaskId(saved?.taskOverride); setShownVersionId(saved?.shownVersionId ?? "");
    setMovementExpanded(saved?.movementExpanded ?? false);
    setHeadComparisonOpen(false); setHeadBaselineId(''); setFocusedImage(undefined);
    setReferenceId(""); setError(""); setNotice(""); setImportRole("design"); setEditOpen(false);
    hydratedView.current = '';
    const id = window.setTimeout(() => { hydratedView.current = `${project.id}:${object?.id ?? ''}`; setDraftSaved(true); }, 0);
    return () => window.clearTimeout(id);
  }, [project.id, object?.id]);
  useEffect(() => {
    if (!object || hydratedView.current !== `${project.id}:${object.id}`) return;
    setDraftSaved(saveGraphicsView(localStorage, project.id, object.id, { schemaVersion: 1, stage, creation, shownVersionId, taskOverride, movementExpanded }));
  }, [project.id, object?.id, creation, stage, shownVersionId, taskOverride, movementExpanded]);
  useEffect(() => {
    if (!entryIntent || consumedEntry.current === entryIntent.id) return;
    if (entryIntent.kind === 'resume') {
      if (!workspace) return;
      const attention = [...workspace.tasks].reverse().find(task => ['awaiting_approval','running','submission_unknown'].includes(task.status))
        ?? [...workspace.tasks].reverse().find(task => task.status === 'failed' || task.status === 'review' && task.outputVersionIds.some(id => !Object.values(workspace.objects.find(row => row.id === task.objectId)?.accepted ?? {}).includes(id)));
      if (attention && attention.objectId !== object?.id && liveObjects.some(row => row.id === attention.objectId)) { setObjectId(attention.objectId); return; }
      if (liveObjects.length && !object) return;
    }
    consumedEntry.current = entryIntent.id;
    onEntryHandled?.();
    if (entryIntent.kind === 'new') openNewObject();
    if (entryIntent.kind === 'resume' && object) {
      const attention = [...objectTasks].reverse().find(task => ['awaiting_approval','running','submission_unknown'].includes(task.status))
        ?? [...objectTasks].reverse().find(task => ['review','failed'].includes(task.status) && task.outputVersionIds.some(id => !Object.values(object.accepted).includes(id)));
      if (attention) window.setTimeout(() => {
        setStage(stageForTask(attention.taskId)); setTaskId(attention.taskId);
        if (attention.outputVersionIds.some(id => versions.some(version => version.id === id))) showTaskResult(attention);
        if (typeof attention.settings.partId === 'string') setCreation(current => ({...current,activePartId: String(attention.settings.partId)}));
      }, 0);
    }
    if (entryIntent.kind === 'import') {
      if (!object) { importAfterCreate.current = true; openNewObject(); }
      else { setImportRole('model'); window.setTimeout(openImportPanel, 0); }
    }
  }, [entryIntent?.id, workspace, object?.id]);
  useEffect(() => {
    if (!focusNewObject || !object || previousObjectIds.current.has(object.id)) return;
    setFocusNewObject(false);
    if (importAfterCreate.current) { importAfterCreate.current = false; setImportRole('model'); window.setTimeout(openImportPanel, 50); return; }
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.gs-creation-stages button')?.focus());
  }, [object?.id, focusNewObject]);
  // Cost cards only change when a quote expires: wake up exactly then instead of ticking every second.
  const waitingKey = waiting.map(task => `${task.id}:${task.cost?.expiresAt ?? ''}`).join(',');
  useEffect(() => {
    const next = Math.min(...waiting.map(task => task.cost?.expiresAt ?? Infinity).filter(at => at > clock));
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(() => setClock(Date.now()), Math.max(0, Math.min(2 ** 31 - 1, next - Date.now() + 50)));
    return () => window.clearTimeout(timer);
  }, [waitingKey, clock]);
  useEffect(() => {
    setClipNameDraft(
      String(creation.stageSettings.animation?.values.clipName ?? ""),
    );
  }, [objectId, creation.stageSettings.animation?.values.clipName]);

  async function run(action: GraphicsAction, success?: string) {
    if (disabled) return false;
    setPending(true);
    setError("");
    setNotice("");
    try {
      await onAction(action);
      if (success) setNotice(success);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return false;
    } finally {
      setPending(false);
    }
  }
  async function inspectLegacy() {
    if (disabled) return;
    setPending(true);
    setError("");
    setNotice("");
    try {
      const result = (await onAction({
        kind: "inspect-legacy",
      })) as GraphicsWorkspace;
      if (!result?.legacyPreview)
        throw Error("기존 자료 목록을 확인하지 못했습니다.");
      setLegacySelection([]);
      setLegacyPreview(result.legacyPreview);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  }
  function closeLegacyDialog() {
    if (pending) return;
    setLegacyPreview(undefined);
    setUnlinkObjectId(undefined);
  }
  function setting(key: string, value: string | number | boolean) {
    if (key === "clipName") {
      setClipName(String(value));
      return;
    }
    setCreation((current) => ({
      ...current,
      stageSettings: {
        ...current.stageSettings,
        [stage]: {
          instruction: current.stageSettings[stage]?.instruction ?? "",
          values: {
            ...(object
              ? creationSettings({ ...object, creation: current }, stage)
              : {}),
            ...current.stageSettings[stage]?.values,
            [key]: value,
            ...(stage === 'rig' && key === 'rigType' ? { enabled: value !== 'none' && value !== '' } : {}),
          },
        },
      },
    }));
    setTaskId(undefined);
  }
  function setClipName(name: string) {
    setCreation((current) => {
      const existing =
        current.stageSettings.animation ??
        defaultCreation(object?.kind ?? "prop").stageSettings.animation!;
      const previous = String(existing.values.clipName ?? "");
      if (name === previous) return current;
      const saved = {
        ...current.clipSettings,
        ...(previous.trim() ? { [previous]: structuredClone(existing) } : {}),
      };
      const next = saved[name]
        ? structuredClone(saved[name])
        : {
            instruction: "",
            values: {
              ...defaultCreation(object?.kind ?? "prop").stageSettings
                .animation!.values,
              animationMode: existing.values.animationMode ?? "text",
              ...Object.fromEntries((["retargetMotionVersionId", "retargetReferenceVersionId"] as const).flatMap(key => existing.values[key] === undefined ? [] : [[key, existing.values[key]]])),
            },
          };
      next.values.clipName = name;
      return {
        ...current,
        clipSettings: saved,
        stageSettings: { ...current.stageSettings, animation: next },
      };
    });
    setTaskId(undefined);
  }
  function setInstruction(value: string) {
    setCreation((current) => ({
      ...current,
      stageSettings: {
        ...current.stageSettings,
        [stage]: {
          instruction: value,
          values: current.stageSettings[stage]?.values ?? {},
        },
      },
    }));
  }
  /** 분류를 바꿔 다른 종류의 대상을 골랐을 때. 결과가 있으면 기존 원본을 지키려고 새 오브젝트로 만든다. */
  function changeSubjectKind(next: CreationSpec, kind: GraphicsKind) {
    if (!object) return;
    if (versions.length > 0) { changeCreation(next); return; }
    void run({ kind: 'update-object', objectId: object.id, patch: { kind, creation: next } }).then(ok => { if (ok) setCreation(next); });
  }
  function changeCreation(next: CreationSpec) {
    if (next.subject !== creation.subject && versions.length > 0) {
      setNewSubject(next.subject);
      setNewName(creationSubjects.find(item => item.id === next.subject)?.label ?? '새 오브젝트');
      openNewObject(undefined, true);
      setNotice('기존 원본과 기록을 유지합니다. 새 오브젝트의 이름과 대상을 확인한 뒤 만들기를 누르세요.');
      return;
    }
    setCreation(next);
    setTaskId(undefined);
  }
  function changeStage(next: CreationStage) {
    revealResult();
    setStage(next);
    setTaskId(undefined);
    setShownVersionId('');
    setEditOpen(false);
    setImportRole(
      next === "design"
        ? "design"
        : next === "rig"
          ? "rig"
          : next === "animation"
            ? "motion-reference"
            : "model",
    );
  }
  async function openProjectFolder() {
    if (disabled) return;
    setPending(true);
    setError("");
    setNotice("");
    try {
      const message = await window.desktop.call<string>({
        type: "folder.open",
        id: project.id,
      });
      if (message) throw Error(message);
      setNotice(
        "프로젝트 폴더를 열었습니다. 표시된 저장 경로에서 원본과 결과 파일을 찾을 수 있습니다.",
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  }
  async function copyFileLocation(file: string) {
    if (disabled) return;
    setPending(true);
    setError("");
    setNotice("");
    try {
      const { dataDir } = await window.desktop.call<{ dataDir: string }>({
        type: "state",
      });
      const separator = dataDir.includes("\\") ? "\\" : "/";
      const location = [
        dataDir.replace(/[\\/]+$/, ""),
        "projects",
        project.id,
        ...file.split(/[\\/]/),
      ].join(separator);
      await navigator.clipboard.writeText(location);
      setNotice("이 파일의 전체 저장 경로를 복사했습니다.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  }
  async function prepare() {
    if (
      !object ||
      disabled ||
      !sizeInputsValid ||
      active ||
      activeTask.status === "planned" ||
      multiviewProblem ||
      modelProblem ||
      selectionProblem ||
      !!journey?.inputReadiness.problems.length
    )
      return;
    setPending(true);
    setError("");
    setNotice("");
    try {
      await onAction({
        kind: "update-object",
        objectId: object.id,
        patch: { creation },
      });
      await onAction({
        kind: "prepare",
        objectId: object.id,
        taskId: activeTask.id,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  }
  async function prepareSizeCopy() {
    if (!object || disabled || active || !sizeInputsValid) return;
    setPending(true); setError('');
    try {
      await onAction({ kind: 'update-object', objectId: object.id, patch: { creation } });
      await onAction({ kind: 'prepare', objectId: object.id, taskId: 'A05' });
      setTaskId('A05');
      setNotice('채택한 원본의 크기 맞춤 사본을 준비했습니다. 무료 로컬 실행 카드를 확인하세요.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setPending(false); }
  }
  async function importSource() {
    if (!object || disabled) return;
    const startedView = currentImportView.current;
    const existingIds = new Set(workspace?.versions.map(version => version.id));
    setPending(true);
    setError("");
    setNotice("");
    try {
      await onAction({
        kind: "update-object",
        objectId: object.id,
        patch: { creation },
      });
      const result = await onAction({
        kind: "import",
        objectId: object.id,
        role: importRole,
        ...(["animation", "motion-reference"].includes(importRole)
          ? {
              clipName: String(
                creation.stageSettings.animation?.values.clipName ?? "",
              ),
            }
          : {}),
      });
      const importedWorkspace = result as GraphicsWorkspace | undefined;
      const imported = importedWorkspace?.projectId === project.id
        ? importedWorkspace.versions.filter(version => !existingIds.has(version.id) && version.objectId === object.id && version.role === importRole && version.provenance.type === 'import')
        : [];
      // Only this explicit import may navigate. Cancelled pickers and results for
      // an object the user has left never steal the current preview or focus.
      if (imported.length && currentImportView.current === startedView) {
        setImportedChoiceIds(imported.filter(version => ['model', 'material', 'rig'].includes(version.role)).map(version => version.id));
        showVersion(imported[0]);
        setNotice(`${imported.length}개 원본을 가져왔습니다. 결과를 확인하고 ‘이 결과 사용’을 눌러 주세요. 아직 사용할 결과로 확정하지 않았습니다.`);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  }
  function openNewObject(trigger?: HTMLElement, focusName = false) {
    if (disabled || createSubmitting.current) return;
    newObjectTrigger.current = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    newObjectNameFocus.current = focusName;
    setNewObjectError("");
    setNewObjectOpen(true);
  }
  function closeNewObject() {
    if (createSubmitting.current) return;
    newObjectDialog.current?.close();
    setNewObjectOpen(false);
    requestAnimationFrame(() => { if (newObjectTrigger.current?.isConnected) newObjectTrigger.current.focus(); });
  }
  async function createObject(event: FormEvent) {
    event.preventDefault();
    const subject = creationSubjects.find(item => item.id === newSubject);
    if (!newName.trim() || !subject || disabled || createSubmitting.current) return;
    createSubmitting.current = true;
    setPending(true);
    setNewObjectError("");
    previousObjectIds.current = new Set(workspace?.objects.map(item => item.id));
    try {
      const result = await onAction({
        kind: "create-object",
        name: newName.trim(),
        objectKind: subject.kind,
        creation: creationForSubject(subject.id, workspace?.styleGuide),
      });
      const created = (result as GraphicsWorkspace | undefined)?.objects?.find(item => !previousObjectIds.current.has(item.id));
      setNewName("");
      setNewSubject("");
      newObjectDialog.current?.close();
      setNewObjectOpen(false);
      setObjectId(created?.id ?? "");
      setStage("design");
      setFocusNewObject(true);
    } catch (cause) {
      setNewObjectError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      createSubmitting.current = false;
      setPending(false);
    }
  }

  useEffect(() => {
    const main = document.querySelector<HTMLElement>('.gs-main');
    const studio = document.querySelector<HTMLElement>('.graphics-studio');
    const footer = document.querySelector<HTMLElement>('.gs-guide-footer');
    if (!main || !studio || !footer) return;
    const measure = () => {
      studio.style.setProperty('--guide-height', `${Math.max(240, main.clientHeight - 32)}px`);
      studio.style.setProperty('--guide-footer-height', `${footer.getBoundingClientRect().height}px`);
    };
    const observer = new ResizeObserver(measure); observer.observe(main); observer.observe(footer); measure();
    return () => observer.disconnect();
  }, [object?.id]);

  function openImportPanel() {
    const panel = document.querySelector<HTMLDetailsElement>('.gs-import-details');
    if (panel) { panel.open = true; panel.scrollIntoView({ block: 'center' }); panel.querySelector<HTMLElement>('select,button')?.focus(); }
  }
  function openSingleSourceImport() {
    setImportRole(shownVersion?.role === 'material' || shownVersion?.role === 'rig' ? shownVersion.role : 'model');
    setNotice('사용할 3D 원본 하나와 필요한 동반 이미지를 가져오세요. 기존 파일과 사용 기록은 유지됩니다.');
    openImportPanel();
  }
  function settingForStage(targetStage: CreationStage, key: string, value: string | number | boolean) {
    setCreation(current => ({ ...current, stageSettings: { ...current.stageSettings, [targetStage]: { instruction: current.stageSettings[targetStage]?.instruction ?? '', values: { ...current.stageSettings[targetStage]?.values, [key]: value } } } }));
  }
  function navigateGuide(target: JourneyTarget) {
    changeStage(target.stage);
    if (target.partId) setCreation(current => ({ ...current, activePartId: target.partId }));
    if (target.clipName) setClipName(target.clipName);
    if (target.versionId) setShownVersionId(target.versionId);
    window.setTimeout(() => document.querySelector<HTMLElement>('.gs-guide-heading')?.focus(), 0);
  }
  const shownProducer = shownVersion && objectTasks.find(task => task.outputVersionIds.includes(shownVersion.id));
  const relevantPreview = shownVersion && (shownVersionId || (shownProducer ? stageForTask(shownProducer.taskId) === stage : stageRoles[stage][0] === shownVersion.role)) ? shownVersion.id : undefined;
  const journey = workspace && object ? deriveJourney(workspace, object.id, creation, { stage, partId: texturePart?.id, taskOverride, clipName: stage === 'animation' ? String(settings.clipName ?? 'Idle') : undefined, candidateVersionId: relevantPreview }) : undefined;
  const guideTask = journey?.task;
  /** The running job is shown big in the results card; the left panel keeps only a one-line status. */
  // Local recovery jobs (빈 면 UV · 파트 원본 · 크기 복원) keep their own specific card on the left.
  const centerTask = guideTask?.status === 'running' && !guideTask.runtimeApproval && guideTask.objectId === object?.id
    && !guideTask.surfaceRecoveryVersionId && !guideTask.partSourceRecoveryVersionId && !guideTask.partSpaceRecoveryVersionId ? guideTask : undefined;
  const unityOperationTaskId = guideTask && ['running', 'awaiting_approval', 'submission_unknown'].includes(guideTask.status) && ['X04', 'X05'].includes(guideTask.taskId) ? guideTask.taskId : taskId;
  const fileExport = stage === 'unity' && unityOperationTaskId === 'X04';
  const autoRigFileExport = fileExport && Boolean(journey?.inputReadiness.inputs.some(input => input.version?.role === 'rig' && input.version.autoRig));
  const queuedUnityOpen = stage==='unity'&&!fileExport&&workspace&&object&&guideTask?.deliveryId ? queuedUnityOpenTarget(workspace,project.id,object.id,guideTask.id,guideTask.deliveryId) : undefined;
  const waitingForUnity = !!queuedUnityOpen;
  const shownUnityDelivery = queuedUnityOpen?.delivery ?? journey?.delivery;
  const deliveryCurrent = stage === 'unity' && !fileExport && journey?.stages.find(item => item.id === 'unity')?.status === 'complete';
  const currentDeliveryMessage = deliveryCurrent && journey?.delivery?.status === 'imported'
    ? [...objectTasks].reverse().find(task => task.taskId === 'X05' && task.status === 'review' && task.deliveryId === journey.delivery!.id && task.objectId === object?.id && task.objectId === journey.delivery!.objectId && JSON.stringify([...task.inputVersionIds].sort()) === JSON.stringify([...journey.delivery!.versionIds].sort()))?.message
    : undefined;
  const reviewVersion = journey?.review?.version;
  const reviewIsShown = Boolean(reviewVersion && shownVersion?.id === reviewVersion.id);
  const adoptableReview = Boolean(journey?.review?.adoptable && !journey.review.accepted && reviewIsShown && !contactPartProducer && !shownImportProblem);
  const animalRig = stage === 'rig' && taskId === 'R02' && settings.rigType === 'generic' && isAnimalBody(settings.rigBody);
  const animalSource = animalRig ? journey?.inputReadiness.inputs.find(input => input.version && ['model', 'material'].includes(input.version.role))?.version : undefined;
  const animalProblem = animalRig ? animalRigProblem(settings.rigBody, settings.rigMarkers, animalSource?.id) : undefined;
  const readyProblem = activeTask.status === 'planned' ? activeTask.reason || '아직 개발 중인 작업입니다.' : selectionProblem || multiviewProblem || modelProblem || animalProblem || (!sizeInputsValid ? '실제 크기 입력을 확인하세요.' : '');
  const guideAction: JourneyAction | undefined = journey && !active && adoptableReview
    ? { intent: 'accept', label: `${reviewVersion?.role === 'design' ? '이 이미지' : reviewVersion?.role === 'animation' ? '이 동작' : shownAssembly ? '이 조립과 파트' : '이 결과'} 사용 · 다음 설정`, reason: shownAssembly ? '전체 조립과 같은 작업의 파트를 함께 사용합니다. 새 제작은 시작하지 않습니다.' : '선택한 결과를 다음 작업의 원본으로 저장합니다. 새 제작은 시작하지 않습니다.', target: { stage, versionId: reviewVersion!.id } }
    : journey?.primaryAction;
  /** Image step with candidate cards: 사용/사용 취소/다시 만들기/빼기 live on the cards, so the pinned button only moves on. */
  const imageStepCards = stage === 'design' && comparisonGroup?.kind === 'image';
  const designInUse = stage === 'design' && object ? versions.find(version => version.role === 'design' && version.id === object.accepted[`design:${previewSlot}`]) : undefined;
  const stepNextTarget = designInUse && workspace ? nextAfterAccept(workspace, objectId, creation, designInUse) : undefined;
  // Image step with cards: picking happens on the cards, so the left button always prepares new images.
  // Cost approval, recovery or a running job keep their own pinned button.
  const stageRow = journey?.stages.find(item => item.id === stage);
  const stageGate = stageRow?.gate;
  const gateClosed = Boolean(stageGate && !stageGate.open && stageRow?.status !== 'complete');
  // Also when the shown result is already in use: moving on lives in the results footer, so the left button prepares new work.
  const leftPrepareOnCards = !active && (imageStepCards && (!guideAction || ['accept', 'prepare', 'navigate', 'review'].includes(guideAction.intent))
    || Boolean(journey?.review?.accepted && reviewIsShown && guideAction?.intent === 'navigate' && !gateClosed && !queuedUnityOpen && !deliveryCurrent));
  const stageIndex = creationStages.findIndex(item => item.id === stage);
  const stageName = (id: CreationStage) => creationStages.find(item => item.id === id)?.label ?? id;
  /** 다음 단계: the image step needs an image in use first; other steps move on freely. Optional steps without a result say 건너뛰기. */
  const stepSkip = stageRow?.optional && stageRow.status !== 'complete' ? journey?.skipTarget : undefined;
  const stepNext: JourneyTarget | undefined = stage === 'design' ? stepNextTarget ?? { stage: 'model' } : stepSkip ?? (creationStages[stageIndex + 1] ? { stage: creationStages[stageIndex + 1].id } : undefined);
  const stepPrev: JourneyTarget | undefined = stageIndex > 0 ? { stage: creationStages[stageIndex - 1].id } : undefined;
  const guideTitles: Record<string, string> = { design: '이미지 설정', model: '모델 설정', surface: '재질 설정', assembly: '조립·수정 설정', rig: '리깅 설정', animation: '동작 설정', unity: fileExport ? 'FBX · GLB 파일로 내보내요' : 'Unity로 가져와요' };
  const guideState = pending ? '처리 중' : guideTask?.runtimeApproval && guideTask.status === 'running' ? '확인 필요' : guideTask?.status === 'awaiting_approval' ? '비용 확인' : guideTask?.status === 'running' ? guideTask.taskId === 'LOCAL_PLANAR_INSPECT' ? '모델 검사 중' : guideTask.taskId === 'X05' ? waitingForUnity ? 'Unity 가져오기를 기다리고 있어요' : 'Unity 전달 파일을 준비하고 있어요' : guideTask.taskId === 'X04' ? '파일 준비 중' : '제작 중' : guideTask?.status === 'submission_unknown' ? '제출 확인 필요' : adoptableReview ? '후보 선택' : guideTitles[stage];
  const prepareDisabled = disabled || gateClosed || !!journey?.inputReadiness.problems.length || !sizeInputsValid || !!(selectionProblem || multiviewProblem || modelProblem || animalProblem) || active || activeTask.status === 'planned' || (stage === 'rig' && settings.rigType === 'none') || Boolean(object && ['sprite', 'ui', 'vfx'].includes(object.kind));
  function handleGuide(action: JourneyAction) {
    const version = versions.find(item => item.id === action.target.versionId);
    const task = objectTasks.find(item => item.id === action.target.taskId);
    if (action.intent === 'accept' && version) return void adoptVersion(version);
    if (action.intent === 'prepare') return void prepare();
    if (action.intent === 'navigate') {
      navigateGuide(action.target);
      if (action.target.stage === 'surface' && journey?.review?.accepted && objectTasks.some(task => ['T01', 'T02'].includes(task.taskId) && task.outputVersionIds.includes(journey.review!.version.id))) settingForStage('surface', 'surfaceOperation', 'texture');
      if (action.target.stage === stage) window.setTimeout(() => document.querySelector<HTMLElement>('.gs-instruction button, .gs-instruction input')?.focus(), 0);
      return;
    }
    if (action.intent === 'recover' && version) {
      if (workspace && requiresPartSpaceRestoration(workspace, version)) return void run({ kind: 'restore-part-space', versionId: version.id });
      if (workspace && requiresPartSourcePreparation(workspace, version)) return void run({ kind: 'prepare-part-source', versionId: version.id });
    }
    if (action.intent === 'approve' && task) {
      if (task.runtimeApproval) { document.querySelector<HTMLElement>(`[data-testid="graphics-current-task-${task.id}"] input, [data-testid="graphics-current-task-${task.id}"] button`)?.focus(); return; }
      if (graphicsApprovalState(task, Date.now()) !== 'blocked') return void run({ kind: 'approve', taskId: task.id });
    }
    if (action.intent === 'review') {
      if (version) return showVersion(version);
      if (task?.outputVersionIds.length && task.status === 'review') return showTaskResult(task);
      const panel = task && document.querySelector<HTMLElement>(`[data-testid="graphics-current-task-${task.id}"]`);
      if (panel) { panel.scrollIntoView({ block: 'center' }); return; }
      return showAuxiliary('history');
    }
  }
  const actionLabel = guideTask?.status === 'awaiting_approval' && guideAction?.intent === 'approve'
    ? graphicsApprovalState(guideTask, clock) === 'refresh' ? '견적 다시 확인' : guideTask.localOnly ? '무료 로컬 작업 실행' : guideTask.cost?.provider === 'Codex' ? 'Codex 사용량으로 실행' : guideTask.cost?.credits != null ? `${guideTask.cost.credits.toLocaleString()}크레딧으로 생성` : '비용 확인 필요'
    : guideAction?.intent === 'prepare' ? prepareLabel : guideAction?.label ?? '현재 설정을 확인하세요';
  const primaryApprovalBlocked = guideTask?.status === 'awaiting_approval' && graphicsApprovalState(guideTask, clock) === 'blocked';
  const primaryBlockedReason = !guideAction || queuedUnityOpen || (shownImportProblem && !active) || (deliveryCurrent && !active) ? ''
    : disabled ? '다른 요청을 처리하는 중입니다.'
    : guideAction.intent === 'prepare' && prepareDisabled ? (readyProblem || journey?.inputReadiness.problems[0]?.reason || (active ? '진행 중인 작업이 끝난 뒤 실행할 수 있습니다.' : guideAction.reason) || '현재 설정을 확인하세요.')
    : primaryApprovalBlocked ? '실행할 수 없는 견적입니다. 비용 카드를 확인하세요.' : '';
  const guideHeading = <div className="gs-guide-heading" tabIndex={-1}>
    <div className="gs-guide-kicker"><h2>{shownImportProblem && !active ? '원본 구분 필요' : deliveryCurrent && !active ? 'Unity 가져오기 확인됨' : guideState}</h2><button type="button" className="gs-help-toggle" aria-expanded={helpOpen} aria-label="도움말" title="도움말" onClick={() => setHelpOpen(value => !value)}>?</button></div>
    {(() => { const note = (!active && shownImportProblem) || (active ? (centerTask ? '' : guideAction?.reason) : adoptableReview || primaryBlockedReason ? '' : readyProblem); return note ? <p className={!active ? 'gs-guide-warning' : undefined}>{note}</p> : null; })()}
    {guideTask?.status === 'running' && <p role="status" className="gs-guide-progress"><LoaderCircle size={14} className="gs-spin" /> <ElapsedTime since={guideTask.createdAt} title={`갱신 ${stamp(guideTask.updatedAt)}`} /></p>}
    {!draftSaved && <small role="status" className="gs-guide-warning">이 기기에 초안을 저장하지 못했습니다. 설정 저장을 이용하세요.</small>}
    {helpOpen && <div className="gs-inline-help"><strong>이 화면은 이렇게 사용하세요</strong><ol><li>왼쪽에서 설정하고 비용을 확인한 뒤 만듭니다.</li><li>오른쪽 결과를 눌러 비교합니다.</li><li>마음에 들면 ‘이 결과 사용’을 누르고 다음 단계로 갑니다.</li></ol><p>UV는 모델 표면에 무늬를 배치하는 좌표입니다. 리깅은 움직임을 위한 뼈대입니다. 정적 소품은 움직임 단계를 건너뛸 수 있습니다.</p><button onClick={() => onOpenSettings?.(activeTask.executor === 'tripo' ? 'tripo' : undefined)}>필요한 연결 설정</button></div>}
  </div>;
  const exactInputs = journey?.inputReadiness.inputs ?? [];
  const guideInputs = <div className="gs-guide-inputs" aria-label="실제 사용할 원본">
    <strong>{waiting.length ? '입력 · 비용 카드에 고정' : active ? '입력 · 고정됨' : '입력'}</strong>
    {!waiting.length && (exactInputs.length ? exactInputs.map(input => <button key={`${input.key}:${input.versionId}`} onClick={() => { if (input.version) { setShownVersionId(input.version.id); revealResult(); } }}><Check size={13} /><span>{input.version?.label ?? '원본 확인 필요'}<small>{roles[input.version?.role ?? 'model']}</small></span></button>) : <p>{stage === 'design' ? '새 디자인' : '이전 단계에서 쓸 결과를 먼저 고르세요'}</p>)}
    {journey && journey.parts.length > 0 && <details><summary>파트별 준비 상태 · {journey.parts.length}개</summary>{journey.parts.map(part => <button key={part.id} aria-pressed={creation.activePartId === part.id} onClick={() => { setCreation(current => ({ ...current, activePartId: part.id })); setShownVersionId(''); }}><span>{part.label}<small>{part.reason}</small></span></button>)}</details>}
  </div>;
  async function openUnity(queued=false) {
    if(pending||unityOpening.current||queued&&!queuedUnityOpen)return;
    unityOpening.current=true;
    setPending(true); setError('');
    try { setNotice(String(await window.desktop.call({type:'unity.open',id:project.id,...(queued&&queuedUnityOpen?{deliveryId:queuedUnityOpen.delivery.id,taskId:queuedUnityOpen.task.id,objectId:queuedUnityOpen.task.objectId}:{})}))); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { unityOpening.current=false;setPending(false); }
  }
  const primaryButton = <>{queuedUnityOpen ? <button type="button" className="gs-primary" data-testid="graphics-guide-primary" data-unity-open-delivery={queuedUnityOpen.delivery.id} disabled={pending} onClick={() => void openUnity(true)}>{pending?'Unity 여는 중…':'Unity 열고 가져오기'}</button> : shownImportProblem && !active ? <button type="button" className="gs-primary" data-testid="graphics-guide-primary" disabled={disabled} onClick={openSingleSourceImport}>사용할 모델 다시 가져오기</button> : deliveryCurrent && !active ? <button type="button" className="gs-primary" data-testid="graphics-guide-primary" disabled={disabled} onClick={() => void openUnity()}>Unity에서 확인</button> : leftPrepareOnCards ? <button type="button" className="gs-primary" data-testid="graphics-guide-primary" disabled={prepareDisabled} title={readyProblem || journey?.inputReadiness.problems[0]?.reason || undefined} onClick={() => void prepare()}>{pending ? <><LoaderCircle size={15} className="gs-spin" /> 요청 처리 중…</> : prepareLabel}</button> : guideAction && <button type="button" className="gs-primary" data-testid="graphics-guide-primary" title={guideAction.reason || undefined} disabled={disabled || guideAction.intent === 'prepare' && prepareDisabled || guideTask?.status === 'awaiting_approval' && graphicsApprovalState(guideTask, clock) === 'blocked'} onClick={() => handleGuide(guideAction)}>{pending ? <><LoaderCircle size={15} className="gs-spin" /> 요청 처리 중…</> : actionLabel}</button>}</>;
  const blockedNote = primaryBlockedReason && !pending ? <small className="gs-guide-blocked" role="note" data-testid="graphics-guide-blocked-reason">{primaryBlockedReason}</small> : null;
  function goDelivery(mode: 'unity' | 'files') {
    settingForStage('unity', 'deliveryMode', mode);
    navigateGuide({ stage: 'unity' });
  }
  function runGateFix(fix: JourneyGateFix) {
    if (fix.kind === 'navigate') return navigateGuide(fix.target);
    setImportRole(fix.role);
    window.setTimeout(openImportPanel, 0);
  }
  /** Shown at the top of the settings panel when this step needs something that does not exist yet. */
  const gateCard = gateClosed && stageGate && !active ? <section className="gs-stage-gate" role="note" data-testid="graphics-stage-gate">
    <strong>{stageGate.reason}</strong>
    <p>{stageRow?.optional ? '먼저 만들거나 가져오세요. 이 단계는 건너뛰어도 돼요.' : '먼저 만들거나 가져오세요.'}</p>
    <div>{stageGate.fixes.filter(fix => fix.kind === 'import').map(fix => <button type="button" key={fix.label} data-testid="graphics-stage-gate-import" disabled={disabled} onClick={() => runGateFix(fix)}><FolderInput size={15} aria-hidden="true" /> {fix.label}</button>)}</div>
  </section> : null;
  const guideFooter = <footer className="gs-guide-footer">
    {primaryButton}
    {blockedNote}
    <div className="gs-guide-secondary">
      {!leftPrepareOnCards && (guideAction?.intent !== 'prepare' || deliveryCurrent) && !gateClosed && !active && !shownContact && !contactPartProducer && <button data-testid="graphics-prepare" disabled={prepareDisabled} onClick={() => void prepare()}>{deliveryCurrent ? 'Unity 전달 다시 준비' : `새 ${stage === 'design' ? '이미지' : stage === 'model' ? '모델' : '작업'} 준비`}</button>}
      {journey?.secondaryActions.filter(action => action.intent === 'navigate' && action.target.stage !== 'unity').map(action => <button key={action.label} onClick={() => handleGuide(action)}>{action.label}</button>)}
      <button type="button" data-testid="graphics-open-import" onClick={openImportPanel}><FolderInput size={15} aria-hidden="true" /> 기존 자료 가져오기</button>
    </div>
    {guideTask?.status === 'awaiting_approval' ? <small>위 카드의 고정된 요청만 실행합니다.</small> : <small className="gs-visually-hidden">화면 이동·후보 비교만으로 생성하거나 과금하지 않습니다.</small>}
  </footer>;
  const stagePill = !stageRow ? undefined : gateClosed ? { text: `${stageGate?.need} 필요`, tone: 'blocked' }
    : ({ running: { text: '진행 중', tone: 'running' }, approval: { text: '확인 필요', tone: 'review' }, blocked: { text: '확인 필요', tone: 'review' }, review: { text: '결과 확인', tone: 'review' }, complete: { text: '사용 중', tone: 'ok' } } as Record<string, { text: string; tone: string }>)[stageRow.status]
      ?? (stageRow.optional ? { text: '선택 사항', tone: 'idle' } : { text: '실행 전', tone: 'idle' });
  const stepHint = stage === 'design' && !stepNextTarget ? (imageStepCards ? '후보에서 ✓ 사용을 누르면 넘어갈 수 있어요' : '이미지 없이 모델부터 시작해도 돼요')
    : gateClosed ? stageGate?.reason ?? '' : '';
  const resultFooter = <footer className="gs-result-footer" role="group" aria-label="단계 이동">
    <small className="gs-result-hint" data-testid="graphics-step-hint">{stepHint}</small>
    {journey?.deliveryShortcut && stepNext?.stage !== 'unity' && <>
      <button type="button" className="gs-step-shortcut" data-testid="graphics-go-unity" disabled={disabled} title="사용 중인 모델을 바로 Unity로 보내요 · 재질·리깅 없이도 돼요" onClick={() => goDelivery('unity')}>Unity 전달</button>
      <button type="button" className="gs-step-shortcut" data-testid="graphics-go-files" disabled={disabled} title="사용 중인 모델을 FBX · GLB 파일로 내보내요" onClick={() => goDelivery('files')}>파일 내보내기</button>
    </>}
    <button type="button" className="gs-step-prev" data-testid="graphics-step-prev" disabled={!stepPrev} title={stepPrev ? `${stageName(stepPrev.stage)} 단계로` : '첫 단계예요'} onClick={() => { if (stepPrev) navigateGuide(stepPrev); }}><ArrowLeft size={17} aria-hidden="true" /> 이전 단계</button>
    {stepNext && <button type="button" className="gs-step-next" data-testid="graphics-step-next" data-skip={stepSkip ? 'true' : undefined}
      title={`${stageName(stepNext.stage)} 단계로 이동 · 생성하지 않아요`}
      disabled={disabled || (imageStepCards && !stepNextTarget)} onClick={() => navigateGuide(stepNext)}>{stepSkip ? '건너뛰기' : '다음 단계'} <ArrowRight size={17} aria-hidden="true" /></button>}
  </footer>;
  useEffect(() => {
    const close = (event: PointerEvent) => document.querySelectorAll<HTMLDetailsElement>('.gs-header-popover[open]').forEach(item => { if (!item.contains(event.target as Node)) item.open = false; });
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);
  const autoRigRuns = workspace?.autoRigRuns?.filter(item => item.objectId === objectId) ?? [];
  const autoRigRun = autoRigRuns.find(item=>item.state==='running') ?? autoRigRuns.at(-1);
  const autoRigLatestResultRun = [...autoRigRuns].reverse().find(item => item.candidateVersionId);
  // History selection is the edit/adoption target. Never use an unseen latest result.
  const autoRigCandidate = shownVersion?.role === 'rig' ? shownVersion : undefined;
  const autoRigResultRun = [...autoRigRuns].reverse().find(item => item.candidateVersionId === autoRigCandidate?.id);
  const autoRigInspectionRun = rigInspectionForCandidate(autoRigCandidate,autoRigRuns);
  const autoRigInspectedPreview = inspectedRigPreview(autoRigCandidate,autoRigInspectionRun);
  const autoRigInspection = autoRigInspectedPreview ? autoRigInspectionRun?.inspection : autoRigResultRun?.inspection;
  useEffect(()=>{rigCorrectionReceipts.current.clear();setRigRegionReady(false);},[autoRigCandidate?.id,autoRigInspectionRun?.id]);
  function confirmRigCorrection(repair:AutoRigCorrection['repair']):AutoRigCorrection|undefined {
    const island=autoRigInspectionRun?.inspection?.islands.find(item=>item.mesh===repair.mesh&&item.islandId===repair.islandId);
    if(!autoRigCandidate||!autoRigInspectionRun||!autoRigInspectedPreview||shownVersion?.id!==autoRigCandidate.id||!rigRegionReady||rigRegion?.versionId!==autoRigCandidate.id||rigRegion.mesh!==repair.mesh||rigRegion.islandId!==repair.islandId||!island?.vertexIndices?.length||JSON.stringify(rigRegion.vertexIndices)!==JSON.stringify(island.vertexIndices))return;
    const known=autoRigInspectionRun.inspection!.boneNames;
    if(repair.kind==='remove-influence'&&(!repair.bones?.length||new Set(repair.bones).size!==repair.bones.length||repair.bones.some(name=>!known.includes(name)||!island.bones.some(bone=>bone.name===name)))||repair.kind==='rigid-bind'&&(!repair.targetBone||!known.includes(repair.targetBone)))return;
    const item:AutoRigCorrection={repair:structuredClone(repair),confirmationId:String(++rigCorrectionSequence.current),versionId:autoRigCandidate.id,inspectionId:autoRigInspectionRun.id};
    rigCorrectionReceipts.current.set(item.confirmationId,{item:structuredClone(item),indices:[...island.vertexIndices],previewPath:autoRigInspectedPreview.path,previewSha:autoRigInspectedPreview.sha256,sourceSha:autoRigInspectionRun.source.sha256});
    return item;
  }
  async function correctRigBatch(items:AutoRigCorrection[]) {
    if(rigCorrectionDispatching.current)return false;
    const seen=new Set<string>();
    const valid=!!autoRigCandidate&&!!autoRigInspectionRun&&!!autoRigInspectedPreview&&shownVersion?.id===autoRigCandidate.id&&autoRigInspectionRun.operation==='inspect'&&autoRigInspectionRun.state==='review'&&items.length>0&&items.length<=32&&items.every(item=>{
      const receipt=rigCorrectionReceipts.current.get(item.confirmationId),island=autoRigInspectionRun.inspection?.islands.find(value=>value.mesh===item.repair.mesh&&value.islandId===item.repair.islandId),key=JSON.stringify([item.repair.mesh,item.repair.islandId]);
      if(seen.has(key))return false;seen.add(key);
      return !!receipt&&JSON.stringify(receipt.item)===JSON.stringify(item)&&item.versionId===autoRigCandidate.id&&item.inspectionId===autoRigInspectionRun.id&&receipt.previewPath===autoRigInspectedPreview.path&&receipt.previewSha===autoRigInspectedPreview.sha256&&receipt.sourceSha===autoRigInspectionRun.source.sha256&&JSON.stringify(receipt.indices)===JSON.stringify(island?.vertexIndices);
    });
    if(!valid){setError('현재 리그와 검사에서 강조 확인한 보정 목록만 실행할 수 있습니다. 부위를 다시 확인하세요.');return false;}
    rigCorrectionDispatching.current=true;
    try {const result=await run({kind:'repair-auto-rig',objectId:object!.id,versionId:autoRigCandidate!.id,inspectionRunId:autoRigInspectionRun!.id,repairs:items.map(item=>structuredClone(item.repair))});if(result)rigCorrectionReceipts.current.clear();return result;}finally{rigCorrectionDispatching.current=false;}
  }
  const autoRigView: AutoRigView = {
    ready: workspace?.autoRigReadiness?.available === true && supportsHumanoidAutoRig(creation.subject),
    checked: !!workspace?.autoRigReadiness,
    readiness: workspace?.autoRigReadiness ? [workspace.autoRigReadiness.message, [workspace.autoRigReadiness.blenderVersion && `Blender ${workspace.autoRigReadiness.blenderVersion}`, workspace.autoRigReadiness.addonVersion && `Auto-Rig Pro ${workspace.autoRigReadiness.addonVersion}`, workspace.autoRigReadiness.aiVersion && `AI ${workspace.autoRigReadiness.aiVersion}`].filter(Boolean).join(' · ')].filter(Boolean) : [],
    running: autoRigRuns.some(item => item.state === 'running'),
    state: autoRigRun ? ({ running: '로컬 작업 진행 중', review: '저장된 결과 검토', blocked: '확인이 필요합니다', failed: '작업을 완료하지 못했습니다', cancelled: '작업 중단됨' })[autoRigRun.state] : undefined,
    progress: autoRigRun?.message, error: autoRigRun?.error,
    sourceLabel: versions.find(version => version.id === autoRigRun?.sourceVersionId)?.label,
    sourceSha256: autoRigRun?.source.sha256, runId: autoRigRun?.id,
    recoverable: !!autoRigRun && ['failed', 'blocked'].includes(autoRigRun.state),
    candidate: autoRigCandidate, adopted: !!autoRigCandidate && object?.accepted[`rig:${autoRigCandidate.slot}`] === autoRigCandidate.id,
    videos: (autoRigResultRun?.files ?? []).filter(file => /\.(mp4|webm)$/i.test(file.path)).map(file => ({ label: /before|after|compar/i.test(file.path) ? '수정 전후 · 같은 동작 비교' : '팔·손가락·양쪽 무릎 동작 검토', url: window.desktop.assetUrl(project.id, file.path) })),
    checks: (autoRigInspection?.checks ?? []).map(check => ({ label: autoRigPresentation(check.message ?? check.id), passed: check.passed })),
    warnings: [...new Set([...(!supportsHumanoidAutoRig(creation.subject) ? ['사람형 모델 전용이에요. 네 발 동물과 새는 위에서 ‘동물’을 선택하세요.'] : creation.subject !== 'human' ? ['두 발로 서고 팔다리가 사람과 비슷한 모델만 맞아요.'] : []), ...(autoRigInspection?.warnings ?? []).map(autoRigPresentation)])],
    poses: autoRigInspection?.poses?.map(pose=>({...pose,label:autoRigPresentation(pose.label),warning:pose.warning?autoRigPresentation(pose.warning):undefined})),
    bones: autoRigInspection?.boneNames ?? [], islands: autoRigInspection?.islands ?? [],
    correctionAvailable: !!autoRigInspectedPreview && !!autoRigCandidate,
    highlightReady: rigRegionReady && rigRegion?.versionId === autoRigCandidate?.id && shownVersion?.id === autoRigCandidate?.id,
    hasMotionPreview: !!autoRigInspectedPreview || !!autoRigCandidate?.files.some(file=>/\.glb$/i.test(file.path)),
    inspectionId: autoRigInspectionRun?.id,
  };
  // A running / approval-waiting R0x task lives in the "기타 도구" panel; never hide its card
  // behind the auto-rig view (the user could not approve or cancel it).
  const pendingLegacyRigTask = stage === 'rig' && !!object && !!workspace?.tasks.some(task => task.objectId === object.id && /^R\d/.test(task.taskId) &&
    ['running', 'awaiting_approval', 'submission_unknown'].includes(task.status));
  useEffect(() => { if (pendingLegacyRigTask) setLegacyRig(true); }, [pendingLegacyRigTask]);
  // An animal opens on its own rigging panel; the person can still switch.
  useEffect(() => { if (stage === 'rig' && animalRig) setLegacyRig(true); }, [stage, objectId]);
  // A rig step without a model shows the requirement card and the normal footer instead of the auto-rig panel.
  const useAutoRig = stage === 'rig' && !legacyRig && !pendingLegacyRigTask && !gateClosed;
  useEffect(()=>{
    const key=`${objectId}:${autoRigLatestResultRun?.id ?? ''}`;
    const previous=autoRigSeenCandidate.current;
    autoRigSeenCandidate.current=key;
    const newResult=previous.startsWith(`${objectId}:`) && previous!==key;
    if(stage==='rig' && (newResult || !shownVersionId) && autoRigLatestResultRun?.objectId===objectId && autoRigLatestResultRun.candidateVersionId) setShownVersionId(autoRigLatestResultRun.candidateVersionId);
  },[objectId,stage,autoRigLatestResultRun?.id]);
  const autoRigPanel = object && <GraphicsAutoRig key={object.id} object={object} versions={versions} view={autoRigView} disabled={disabled || active}
    previewVersionId={shownVersion?.id}
    footerHost={autoRigFooterHost}
    onCheck={async () => { await run({ kind: 'probe-auto-rig' }); }}
    onRun={async draft => { if(shownVersion?.id!==draft.versionId){setNotice('실행 원본 3D 보기로 선택한 원본을 확인한 뒤 리깅하세요.');return;}const front = { '+X': 'pos-x', '-X': 'neg-x', '+Y': 'pos-y', '-Y': 'neg-y' } as const; await run({ kind: 'start-auto-rig', objectId: object.id, versionId: draft.versionId, frontAxis: front[draft.frontAxis], fingers: draft.fingers }); }}
    onCancel={async () => { const running = autoRigRuns.find(item => item.state === 'running'); if (running) { try { await onAction({ kind: 'cancel-auto-rig', objectId: object.id, runId: running.id }); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } } }}
    onRecover={async () => { if (autoRigRun) await run({ kind: 'recover-auto-rig', objectId: object.id, runId: autoRigRun.id }); }}
    onInspect={async () => { if (autoRigCandidate) await run({ kind: 'inspect-auto-rig', objectId: object.id, versionId: autoRigCandidate.id }); }}
    onConfirmCorrection={async repair=>confirmRigCorrection(repair)}
    onCorrectBatch={correctRigBatch}
    onCorrect={async repair=>{const item=confirmRigCorrection(repair);if(item)await correctRigBatch([item]);}}

    onShow={version => { setShownVersionId(version.id); revealResult(); }}
    onAdopt={async () => { if (autoRigCandidate && await run({ kind: 'accept', objectId: object.id, versionId: autoRigCandidate.id }, '이 리그를 사용할 원본으로 저장했습니다.')) changeStage('unity'); }}
    onUnity={() => changeStage('unity')}
    onRegion={island => { setRigRegionReady(false); if(island?.vertexIndices && autoRigCandidate) { setShownVersionId(autoRigCandidate.id);setRigRegion({mesh:island.mesh,islandId:island.islandId,vertexIndices:island.vertexIndices,versionId:autoRigCandidate.id}); } else setRigRegion(undefined); }} />;
  const currentJobs = (<>
            {visibleTasks.some(task => task.id !== centerTask?.id) && (
              <div className="gs-current-jobs" aria-label="현재 작업 상태">
                {visibleTasks.filter(task => task.id !== centerTask?.id).map((task) => (
                  <div
                    className={`gs-current-job gs-job-${task.status}`}
                    key={task.id}
                    data-testid={`graphics-current-task-${task.id}`}
                    aria-busy={
                      task.status === "running" && !task.runtimeApproval
                    }
                    role={
                      ["failed", "submission_unknown"].includes(task.status)
                        ? "alert"
                        : "status"
                    }
                  >
                    <div className="gs-current-job-copy">
                      <strong>
                        {task.status === "running" && !task.runtimeApproval && (
                          <LoaderCircle
                            className="gs-progress-spinner"
                            size={14}
                            aria-label="작업 진행 중"
                          />
                        )}
                        {task.settings.clipName
                          ? `${task.settings.clipName} · `
                          : task.settings.partLabel || task.settings.partId ? `${task.settings.partLabel ?? task.settings.partId} · ` : ""}
                        {task.surfaceRecoveryVersionId ? '빈 면 UV 복구' : task.settings.contactPhase ? task.settings.contactPhase === 'analyze' ? '목·헤어 접합 영역 분석' : task.settings.contactPhase === 'reconstruct' ? '목·헤어 구조 보정' : '목·헤어 접합 보정' : findGraphicsTask(task.taskId)?.name ?? task.taskId} ·{" "}
                        {task.runtimeApproval && task.status === "running"
                          ? "사용자 확인 대기"
                          : task.surfaceRecoveryVersionId && task.status === 'running' ? '로컬 빈 면 UV 복구 중'
                          : task.surfaceRecoveryVersionId && task.status === 'cancelled' ? '로컬 빈 면 UV 복구 중지'
                          : task.surfaceRecoveryVersionId && task.status === 'failed' ? '로컬 빈 면 UV 복구 실패'
                          : task.partSourceRecoveryVersionId && task.status === 'running' ? '로컬 파트 작업 원본 준비 중'
                          : task.partSourceRecoveryVersionId && task.status === 'cancelled' ? '로컬 원본 준비 중지'
                          : task.partSpaceRecoveryVersionId && task.status === 'running' ? '로컬 크기·위치 복원 중'
                          : task.partSpaceRecoveryVersionId && task.status === 'cancelled' ? '로컬 복원 중지'
                          : task.status === 'review' && contactResultForTask(task)?.status === 'blocked' ? task.settings.contactPhase === 'analyze' ? '영역 분석 완료 · 보정 불가' : '보정 중단 · 범위 제한'
                          : task.status === 'review' && task.settings.contactPhase === 'analyze' && task.outputVersionIds.length ? '분석 완료 · 영역 검토'
                          : task.status === 'review' && task.outputVersionIds.length ? '완료 · 결과 확인'
                          : task.status === 'cancelled' && task.paidApproval && !task.surfaceRecoveryVersionId ? '요청 취소됨 · 원격 상태 확인 필요'
                          : taskStatuses[task.status]}
                      </strong>
                      <p>{contactResultForTask(task)?.status === 'blocked' ? contactResultForTask(task)?.warnings[0] || '보호 영역과 수정 범위를 확정하지 못해 중단했습니다. 기존 조립·파트와 채택 상태는 유지됩니다.' : task.status === 'review' && contactResultForTask(task)?.status === 'repaired' ? '수정 후보의 보존 검사를 통과했습니다. 외형은 전후 비교에서 검토한 뒤 채택하세요. 이전 중단 진단과 원본은 유지됩니다.' : task.status === 'review' && task.settings.contactPhase === 'analyze' ? '분석한 수정 영역을 먼저 확인하세요. 이 결과는 모델 채택 대상이 아닙니다.' : task.message || "작업 상태를 확인하고 있습니다."}</p>
                      {task.status === 'cancelled' && task.paidApproval && !task.partSpaceRecoveryVersionId && !task.partSourceRecoveryVersionId && !task.surfaceRecoveryVersionId && <p className="gs-warning">유료 실행이 승인된 요청입니다. 요청 취소는 원격 처리나 과금 취소를 뜻하지 않습니다. 이전에 완료된 결과는 별도로 유지됩니다.</p>}
                      {task.errorCode && <code>{task.errorCode}</code>}
                      {task.runtimeApproval && task.status === "running" && (
                        <RuntimeApprovalCard
                          key={task.runtimeApproval.id}
                          task={task}
                          disabled={disabled}
                          onAnswer={(answer) =>
                            void run({
                              kind: "runtime-approval",
                              taskId: task.id,
                              approvalId: task.runtimeApproval!.id,
                              answer,
                            })
                          }
                        />
                      )}
                    </div>
                    <div className="gs-current-job-actions">
                      {task.status === "awaiting_approval" && (
                        <button
                          onClick={() =>
                            document
                              .querySelector(
                                `[data-testid="graphics-cost-${task.id}"]`,
                              )
                              ?.scrollIntoView({
                                block: "start",
                                behavior: "smooth",
                              })
                          }
                        >
                          비용·입력 확인
                        </button>
                      )}
                      {(["failed", "submission_unknown"].includes(
                        task.status,
                      ) || canCollectCancelled(task, project.jobs)) && (
                        <button
                          disabled={disabled}
                          data-testid={`graphics-recover-${task.id}`}
                          onClick={() =>
                            void run({ kind: "recover", taskId: task.id })
                          }
                        >
                          {task.surfaceRecoveryVersionId ? '저장된 빈 면 UV 복구 · 무료' : task.partSourceRecoveryVersionId ? '저장된 파트 작업 원본 준비 · 무료' : task.partSpaceRecoveryVersionId ? '저장된 파트 크기·위치 복원 · 무료' : recoveryLabel(task)}
                        </button>
                      )}
                      {task.status === "submission_unknown" && (
                        <button
                          disabled={disabled}
                          data-testid={`graphics-close-unknown-${task.id}`}
                          onClick={() => setCancelTaskId(task.id)}
                        >
                          확인했어요 · 닫기
                        </button>
                      )}
                      {task.status === "running" && (
                        <button
                          disabled={disabled}
                          onClick={() =>
                            remoteTask(task) ? setCancelTaskId(task.id) : void run({ kind: "cancel", taskId: task.id })
                          }
                        >
                          {task.surfaceRecoveryVersionId ? '로컬 빈 면 UV 복구 중지' : task.partSourceRecoveryVersionId ? '로컬 원본 준비 중지' : task.partSpaceRecoveryVersionId ? '로컬 복원 중지' : remoteTask(task) ? '요청 취소' : '취소'}
                        </button>
                      )}
                      {task.status === "review" && task.outputVersionIds.some(id => versions.some(version => version.id === id)) && (
                        <button
                          className={isShownContactContinuation(task) ? 'gs-primary' : undefined}
                          data-testid={`graphics-task-result-${task.id}`}
                          aria-label={isShownContactContinuation(task) ? undefined : '완료 · 결과 보기'}
                          onClick={() => showTaskResult(task)}
                        >
                          {isShownContactContinuation(task) ? contactResultForTask(task)?.status === 'blocked' ? '중단 이유 보기' : '새 보정 결과 보기' : '결과 보기'}
                        </button>
                      )}
                      {task.status === "review" && task.taskId === "M07" && (
                        <button disabled={disabled} data-testid={`graphics-refresh-parts-${task.id}`}
                          onClick={() => void run({ kind: "refresh-parts", taskId: task.id })}>
                          파츠 미리보기 갱신 · 생성 없음
                        </button>
                      )}
                      <button title="작업 기록" onClick={() => showAuxiliary("history")}>
                        <History size={14} aria-hidden="true" /> 기록
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
  </>);
  const approvalCards = (<>
              {waiting.map((task) => {
                const approval = graphicsApprovalState(task, clock);
                const nativeUsage =
                  task.cost?.provider === "Codex" &&
                  ["codex-image", "astra"].includes(
                    findGraphicsTask(task.taskId)?.executor ?? "",
                  );
                const expired =
                  task.cost?.expiresAt !== undefined &&
                  task.cost.expiresAt <= clock;
                // The frozen input no longer matches what this slot uses now (the user picked another result after preparing).
                const staleInput = object && task.inputVersionIds.some(id => {
                  const input = workspace?.versions.find(version => version.id === id);
                  const current = input && object.accepted[`${input.role}:${input.slot}`];
                  return Boolean(current && current !== id);
                });
                return (
                  <div
                    className="gs-cost"
                    key={task.id}
                    data-testid={`graphics-cost-${task.id}`}
                  >
                    <div>
                      <span className="gs-eyebrow">실행 전 요청 확인</span>
                      {staleInput && <span className="gs-stale-badge" role="note" data-testid={`graphics-cost-stale-${task.id}`}>현재 사용 중과 다름 → 취소 후 다시 준비</span>}
                      <h3>
                        {findGraphicsTask(task.taskId)?.name ?? task.taskId}
                      </h3>
                      <p>
                        {task.cost?.provider ?? "제공자 확인 필요"} ·{" "}
                        {task.cost?.credits == null
                          ? nativeUsage
                            ? "Codex 계정 사용량"
                            : "비용 확인 필요"
                          : `${task.cost.credits.toLocaleString()} 크레딧`}
                      </p>
                      <p>{task.cost?.basis ?? task.message}</p>
                      {task.cost?.basis && task.message && <p className="gs-cost-note" data-testid={`graphics-cost-note-${task.id}`}>{task.message}</p>}
                      {task.objectSnapshot && (
                        <p className="gs-fine">
                          고정 대상: {task.objectSnapshot.name} ·{" "}
                          {kinds[task.objectSnapshot.kind]}
                        </p>
                      )}
                      {task.targetProfile && (
                        <p className="gs-fine" title={`${task.targetProfile.projectPath} · Unity ${task.targetProfile.unityVersion} · ${task.targetProfile.pipeline.toUpperCase()}`}>
                          Unity 대상: {fileName(task.targetProfile.projectPath.replace(/[\\/]+$/, ''))}
                        </p>
                      )}
                      <p className="gs-frozen-instruction">
                        {task.instruction || "추가 지시 없음"}
                      </p>
                      <div
                        className="gs-frozen-inputs"
                        aria-label="고정된 입력 버전"
                      >
                        {task.inputVersionIds.map((versionId, inputIndex) => {
                          const input = workspace?.versions.find(
                            (version) => version.id === versionId,
                          );
                          const inputFile =
                            task.taskId === "N02"
                              ? input?.files.find(
                                  (file) =>
                                    file.path ===
                                    task.settings.motionSourcePath,
                                )
                              : (input?.files.find((file) =>
                                  /\.(png|jpe?g|webp)$/i.test(file.path),
                                ) ?? input?.files[0]);
                          const imagePath =
                            inputFile &&
                            /\.(png|jpe?g|webp)$/i.test(inputFile.path)
                              ? inputFile.path
                              : undefined;
                          const direction = usesModelMultiview(
                            task.taskId,
                            task.settings,
                          )
                            ? directions.find(
                                ([value]) =>
                                  task.settings[`${value}VersionId`] ===
                                  versionId,
                              )?.[1]
                            : task.taskId === "N02"
                              ? task.settings.motionSourceView === "right"
                                ? "오른쪽"
                                : "왼쪽"
                              : undefined;
                          return (
                            <div
                              className="gs-frozen-input"
                              key={`${versionId}-${inputIndex}`}
                            >
                              {imagePath ? (
                                <img
                                  alt={`${direction ? direction + " · " : ""}${input?.label ?? "고정 입력"}`}
                                  src={window.desktop.assetUrl(
                                    project.id,
                                    imagePath,
                                  )}
                                />
                              ) : (
                                <Box size={23} />
                              )}
                              <span>
                                <strong>
                                  {direction ? `${direction} · ` : ""}
                                  {input?.label ??
                                    "입력 버전을 찾을 수 없습니다."}
                                </strong>
                                <small>
                                  {input
                                    ? `${roles[input.role]} / ${input.slot}`
                                    : versionId}
                                </small>
                                {task.objectSnapshot?.references.some(
                                  (reference) =>
                                    reference.versionId === versionId,
                                ) && (
                                  <small>
                                    참고 역할:{" "}
                                    {task.objectSnapshot.references
                                      .filter(
                                        (reference) =>
                                          reference.versionId === versionId,
                                      )
                                      .map(
                                        (reference) =>
                                          referenceRoles[reference.role],
                                      )
                                      .join(" · ")}
                                  </small>
                                )}
                                <code>{inputFile?.sha256}</code>
                              </span>
                            </div>
                          );
                        })}
                      </div>
                      {task.cost?.expiresAt && (
                        <small>
                          {expired
                            ? "견적 유효 시간이 지났습니다."
                            : <span title={new Date(task.cost.expiresAt).toLocaleString("ko-KR")}>견적 유효</span>}
                        </small>
                      )}
                      <details>
                        <summary>고정된 요청 확인</summary>
                        <p>{task.instruction || "추가 지시 없음"}</p>
                        <p>
                          입력 {task.inputVersionIds.length}개 · 요청{" "}
                          {task.requestHash}
                        </p>
                        <pre>{JSON.stringify(task.settings, null, 2)}</pre>
                      </details>
                    </div>
                    <div className="gs-cost-actions">
                      <button
                        className="gs-secondary"
                        data-testid={`graphics-approve-${task.id}`}
                        disabled={disabled || approval === "blocked"}
                        onClick={() =>
                          void run({ kind: "approve", taskId: task.id })
                        }
                      >
                        {approval === "refresh"
                          ? "견적 다시 확인"
                          : nativeUsage
                            ? "Codex 사용량으로 실행"
                            : task.localOnly
                              ? "로컬 작업 실행"
                              : "이 비용으로 실행"}
                      </button>
                      <button
                        disabled={disabled}
                        onClick={() =>
                          void run({ kind: "cancel", taskId: task.id })
                        }
                      >
                        취소
                      </button>
                    </div>
                  </div>
                );
              })}

  </>);
  const executionSummary = object && (<>
            <div className="gs-execution-summary" aria-label="실행 설정 요약">
              <span><b>대상</b> {creationSubjects.find(item => item.id === creation.subject)?.label ?? object.name}</span>
              <span><b>도구·모델</b> {activeTask.executor === 'tripo' && stage !== 'model' ? `Tripo API · ${activeTask.name}` : activeTask.executor === 'tripo' ? `Tripo · ${catalog.model.find(model => model.id === String(settings.model ?? 'P2-20260801'))?.label ?? settings.model}` : activeTask.executor === 'astra' ? 'Blender + Astra' : activeTask.executor === 'local' ? '로컬 처리' : activeTask.executor === 'runway' ? 'Runway' : activeTask.executor === 'codex-image' ? 'Codex 이미지' : '설정 확인'}</span>
              <span><b>후보</b> {String(settings.count ?? 1)}개</span>
              {stage === 'model' && <span><b>목표 면 수</b> {Number(settings.faceLimit ?? 5000).toLocaleString()}</span>}
              {taskId === 'M09' && <span><b>보완 원본</b> {versions.find(version => version.id === settings.sourceVersionId)?.label ?? '미리보기에서 선택 필요'}</span>}
              {taskId === 'M05' && settings.editSourceMode === 'candidate' && <span><b>보정 원본</b> {versions.find(version => version.id === settings.sourceVersionId)?.label ?? '미리보기에서 선택 필요'}</span>}
              {taskId === 'M09' && <span><b>추가 상한</b> {String(settings.repairMaxAddedFaces ?? 1500)}면 · {String(settings.repairMaxAddedVertices ?? 1000)}정점</span>}
              {stage === 'surface' && <span><b>실행할 모델</b> {surfaceModel?.label ?? '모델 채택 필요'}{texturePart ? ` · ${texturePart.label}` : ''}</span>}
              <span><b>목표 크기</b> {physicalSizeSummary(creation.physicalSize)}</span>
              <span><b>예상 비용</b> {activeTask.executor === 'local' ? '무료 · GPT 0회' : '준비 후 비용 카드 확인'}</span>
            </div>  </>);
  const optionsUnchanged = !object || JSON.stringify(effectiveCreation(object)) === JSON.stringify(creation);
  const optionsSummary = object && (<>
              <section
                className="gs-current-options"
                aria-label="현재 제작 옵션"
              >
                <p><strong>{object.name}</strong> · {summarizeCreation(creation).join(" · ")}</p>
                <button
                  type="button"
                  disabled={disabled || !sizeInputsValid}
                  onClick={() =>
                    void run(
                      {
                        kind: "update-object",
                        objectId: object.id,
                        patch: { creation },
                      },
                      "현재 제작 옵션을 저장했습니다.",
                    )
                  }
                >
                  옵션 저장
                </button>
                {/* Frontend draft only: back to the options last saved on this object. */}
                <button
                  type="button"
                  className="gs-quiet-action"
                  data-testid="graphics-revert-options"
                  disabled={disabled || optionsUnchanged}
                  title="마지막으로 저장한 옵션으로 되돌립니다"
                  onClick={() => {
                    setCreation(effectiveCreation(object));
                    setNotice("저장된 옵션으로 되돌렸습니다.");
                  }}
                >
                  변경 취소
                </button>
              </section>
  </>);
  /** 참고 이미지 한 줄: on the image step it sits in the candidate heading so the results keep the space. */
  const referenceStrip = object && workspace && stage === "design" ? (
    <ReferenceStrip projectId={project.id} object={object} workspace={workspace} disabled={disabled}
      onImportFiles={paths => void importReferences(paths)}
      onAdd={ids => void setReferences([...object.references, ...ids.map(versionId => ({ versionId, role: 'appearance' as const }))], `참고 이미지 ${ids.length}장을 추가했어요`)}
      onRemove={reference => void setReferences(object.references.filter(item => item !== reference), '참고에서 뺐어요')}
      onRole={(reference, role) => void setReferences(object.references.map(item => item === reference ? { ...item, role } : item))} />
  ) : null;
  const referencesPanel = object && (
              <details className="gs-references-disclosure"><summary>참고 자료</summary><section className="gs-references">
                <div className="gs-reference-form">
                  <label>
                    참고 버전
                    <select
                      id="gs-reference-version"
                      data-testid="graphics-reference-version"
                      value={referenceId}
                      onChange={(event) => setReferenceId(event.target.value)}
                    >
                      <option value="">버전을 선택하세요</option>
                      {workspace?.versions.map((version) => (
                        <option key={version.id} value={version.id}>
                          {
                            workspace.objects.find(
                              (item) => item.id === version.objectId,
                            )?.name
                          }{" "}
                          / {version.label} · {roles[version.role]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    참고 역할
                    <select
                      aria-label="참고 역할"
                      value={referenceRole}
                      onChange={(event) =>
                        setReferenceRole(
                          event.target
                            .value as GraphicsObject["references"][number]["role"],
                        )
                      }
                    >
                      {Object.entries(referenceRoles).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    disabled={
                      disabled ||
                      !referenceId ||
                      object.references.some(
                        (reference) =>
                          reference.versionId === referenceId &&
                          reference.role === referenceRole,
                      )
                    }
                    onClick={() =>
                      void run({
                        kind: "update-object",
                        objectId: object.id,
                        patch: {
                          references: [
                            ...object.references,
                            { versionId: referenceId, role: referenceRole },
                          ],
                        },
                      })
                    }
                  >
                    참고 연결
                  </button>
                </div>
                <div className="gs-reference-list">
                  {object.references.map((reference) => {
                    const version = workspace?.versions.find(
                      (item) => item.id === reference.versionId,
                    );
                    return (
                      <div key={`${reference.versionId}-${reference.role}`}>
                        {version?.files.find((file) =>
                          isImagePath(file.path),
                        ) && (
                          <img
                            className="gs-reference-thumb"
                            alt={`${version.label} 참고 원본`}
                            src={window.desktop.assetUrl(
                              project.id,
                              version.files.find((file) =>
                                isImagePath(file.path),
                              )!.path,
                            )}
                          />
                        )}
                        <span>
                          <strong>
                            {version?.label ?? "찾을 수 없는 버전"}
                          </strong>
                          <small>
                            {referenceRoles[reference.role]} ·{" "}
                            {
                              workspace?.objects.find(
                                (item) => item.id === version?.objectId,
                              )?.name
                            }
                          </small>
                        </span>
                        <button
                          disabled={disabled}
                          aria-label={`${version?.label ?? reference.versionId} 참고 연결 해제`}
                          onClick={() =>
                            void run({
                              kind: "update-object",
                              objectId: object.id,
                              patch: {
                                references: object.references.filter(
                                  (item) => item !== reference,
                                ),
                              },
                            })
                          }
                        >
                          해제
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section></details>
  );
  const diagnosticsPanel = (
          <details className="gs-diagnostics-disclosure"><summary>진단 · Unity 상태 · 사용량</summary><div className="gs-bottom-grid">
            <section className="gs-target">
              <div className="gs-section-title">
                <h2>연결 상태</h2>
                <button
                  disabled={disabled}
                  onClick={() => void run({ kind: "probe-connections" })}
                >
                  연결 진단
                </button>
              </div>
              <p className="gs-fine" title="연결 확인은 생성 성공을 뜻하지 않습니다. Tripo API 크레딧과 Studio 구독 잔액은 별도입니다.">
                연결만 확인합니다 · 비용 없음
              </p>
              {workspace?.connections?.map((connection) => (
                <div className="gs-connection" key={connection.name}>
                  <div>
                    <strong>{connection.name}</strong>
                    <span
                      className={`gs-tag ${connection.available ? "gs-ready" : "gs-unverified"}`}
                    >
                      {connection.available ? "메타데이터 확인" : "확인 필요"}
                    </span>
                  </div>
                  <p className="gs-muted">{connection.message}</p>
                  <small>{stamp(connection.checkedAt)}</small>
                </div>
              ))}
              <div className="gs-section-title">
                <h2>Unity 대상</h2>
                <button
                  disabled={disabled}
                  onClick={() => void run({ kind: "inspect-target" })}
                >
                  프로젝트 검사
                </button>
              </div>
              <p className="gs-fine" title="바꾸려면 Unity 전달 단계의 ‘프로젝트 변경’을 누르세요.">전달 대상: {unityTargetPath || '선택 전'}</p>
              {workspace?.target ? (
                <>
                  <strong>{workspace.target.projectPath}</strong>
                  <p>
                    Unity {workspace.target.unityVersion} ·{" "}
                    {workspace.target.pipeline.toUpperCase()} · PC
                  </p>
                  <small>검사 {stamp(workspace.target.inspectedAt)}</small>
                  {workspace.target.warnings.map((warning, index) => (
                    <p className="gs-warning" key={index}>
                      {warning}
                    </p>
                  ))}
                  <details>
                    <summary>
                      설치 패키지{" "}
                      {Object.keys(workspace.target.packages).length}개
                    </summary>
                    {Object.entries(workspace.target.packages).map(
                      ([name, version]) => (
                        <p key={name}>
                          {name} · {version}
                        </p>
                      ),
                    )}
                  </details>
                </>
              ) : (
                <p className="gs-muted">
                  아직 검사하지 않았습니다.
                </p>
              )}
              {workspace?.deliveries
                .filter((delivery) => delivery.objectId === objectId)
                .map((delivery) => (
                  <div className="gs-delivery" key={delivery.id}>
                    <strong>
                      {delivery.status === "imported"
                        ? "에셋 가져오기 완료"
                        : delivery.status === "failed"
                          ? "가져오기 실패"
                          : delivery.status === "conflict"
                            ? "파일 충돌 확인 필요"
                            : "가져오기 대기"}
                    </strong>
                    <p>{delivery.destination}</p>
                    <p>
                      {delivery.playbackVerified
                        ? "실제 재생 확인됨"
                        : "실제 재생은 확인되지 않았습니다."}
                    </p>
                    {[...delivery.warnings, ...delivery.errors].map(
                      (message, index) => (
                        <p className="gs-warning" key={index}>
                          {message}
                        </p>
                      ),
                    )}
                  </div>
                ))}
            </section>
            <section className="gs-usage">
              <div className="gs-section-title">
                <h2>실행 사용량</h2>
                <button
                  disabled={disabled}
                  onClick={() => void run({ kind: "audit-usage" })}
                >
                  사용량 확인
                </button>
              </div>
              {workspace?.usage ? (
                <>
                  <div className="gs-usage-values">
                    <span>
                      입력{" "}
                      <strong>
                        {workspace.usage.inputTokens.toLocaleString()}
                      </strong>
                    </span>
                    <span>
                      캐시 입력{" "}
                      <strong>
                        {workspace.usage.cachedInputTokens.toLocaleString()}
                      </strong>
                    </span>
                    <span>
                      비캐시 입력{" "}
                      <strong>
                        {workspace.usage.uncachedInputTokens.toLocaleString()}
                      </strong>
                    </span>
                    <span>
                      출력{" "}
                      <strong>
                        {workspace.usage.outputTokens.toLocaleString()}
                      </strong>
                    </span>
                  </div>
                  <p className="gs-fine">
                    확인한 작업 {workspace.usage.sampledJobs}개 · 측정된 실행{" "}
                    {workspace.usage.measuredWorkers}개 · 측정 누락{" "}
                    {workspace.usage.missingWorkers}개 · 로컬 실행{" "}
                    {workspace.usage.localExecutions}개
                  </p>
                  {workspace.usage.findings.map((finding, index) => (
                    <p
                      className={
                        finding.severity === "warning"
                          ? "gs-warning"
                          : "gs-muted"
                      }
                      key={index}
                    >
                      {finding.message}
                    </p>
                  ))}
                </>
              ) : (
                <p className="gs-muted">
                  저장된 실행 기록의 사용량을 모아 보여 줍니다.
                </p>
              )}
                  <details className="gs-multiview">
                    <summary>Tripo API 누적 승인 한도</summary>
                    <p>
                      이 프로젝트 승인 누적{" "}
                      {workspace ? graphicsTripoReserved(workspace) : 0} /{" "}
                      {workspace?.tripoBudget?.limit ?? "미설정"} 크레딧
                    </p>
                    {!workspace?.tripoBudget && <p className="gs-fine">한도가 없으면 승인할 때마다 그 건의 비용만 확인합니다.</p>}
                    <label>
                      한도 (API 크레딧)
                      <input
                        aria-label="Tripo API 한도"
                        type="number"
                        min={0}
                        max={100000}
                        value={budget}
                        onChange={(event) =>
                          setBudget(Number(event.target.value))
                        }
                      />
                    </label>
                    <button
                      disabled={disabled}
                      onClick={() =>
                        void run(
                          { kind: "set-tripo-budget", credits: budget },
                          "Tripo 승인 한도를 저장했습니다.",
                        )
                      }
                    >
                      한도 저장
                    </button>
                    <p className="gs-fine">실행 비용은 별도 확인 · 실제 청구 잔액과 다름</p>
                  </details>
                  <details className="gs-multiview" data-testid="graphics-runway-budget">
                    <summary>Runway 누적 승인 한도</summary>
                    <p>
                      이 프로젝트 승인 누적{" "}
                      {workspace ? graphicsRunwayReserved(workspace) : 0} /{" "}
                      {workspace?.runwayBudget?.limit ?? "미설정"} 크레딧
                    </p>
                    {!workspace?.runwayBudget && <p className="gs-fine">한도가 없으면 영상마다 그 건의 비용만 확인합니다.</p>}
                    <label>
                      한도 (Runway 크레딧)
                      <input
                        aria-label="Runway 한도"
                        type="number"
                        min={0}
                        max={100000}
                        value={runwayBudget}
                        onChange={(event) => setRunwayBudget(Number(event.target.value))}
                      />
                    </label>
                    <button
                      disabled={disabled}
                      onClick={() => void run({ kind: "set-runway-budget", credits: runwayBudget }, "Runway 승인 한도를 저장했습니다.")}
                    >
                      한도 저장
                    </button>
                    <p className="gs-fine">영상 승인 때 넘으면 업로드·제출하지 않습니다 · 실제 청구 잔액과 다름</p>
                  </details>
            </section>
          </div></details>
  );
  return (
    <section className={`graphics-studio${planarSourceId ? ' gs-planar-open' : ''}`} data-testid="graphics-studio">
      <header className="gs-header">
        {object && (
          <section className="gs-command-area" aria-label="제작 실행과 현재 상태">
            <StageBar stages={journey?.stages} current={stage} onPick={changeStage} />
          </section>
        )}
        <div className="gs-header-actions">
          <details className="gs-aux-menu">
            <summary aria-label="보조 메뉴">
              <MoreHorizontal size={16} />
              <span>더 보기</span>
            </summary>
            <div>
              <button
                disabled={!object}
                onClick={() => showAuxiliary("history")}
              >
                <History size={14} /> 작업 기록 {objectTasks.length}개
              </button>
              <button onClick={() => showAuxiliary("support")}>
                <ListChecks size={14} /> 기능 지원 현황
              </button>
              <button onClick={() => showAuxiliary('storage')}>저장 공간 현황</button>
            </div>
          </details>
          {onExportProject && (
            <button
              aria-label="프로젝트 백업"
              title="프로젝트 백업"
              disabled={disabled}
              onClick={onExportProject}
            >
              <Download size={14} />
            </button>
          )}
          {onOpenSettings && (
            <button className="gs-open-settings" onClick={() => onOpenSettings()}>
              <Settings2 size={15} /> 연결 설정
            </button>
          )}
        </div>
      </header>
      <ObjectBar workspace={workspace} objectId={objectId} disabled={disabled}
        onSelect={setObjectId}
        onDelete={setTrashObjectId}
        onRename={renameObject}
        onRestore={id => void restoreObject(id)}
        onEmptyTrash={() => setEmptyTrashOpen(true)}
        onNew={trigger => openNewObject(trigger)}
        onLegacy={() => void inspectLegacy()}
        onUnlinkLegacy={() => { setError(""); setUnlinkObjectId(objectId); }}
        onStyleGuide={() => setStyleGuideOpen(true)} />

      <div className="gs-workspace">
        <main className="gs-main">
          {!object && error && (
            <div role="alert" className="gs-alert gs-alert-error">
              <strong>작업을 완료하지 못했습니다.</strong>
              <p>{error}</p>
              <span>기존 원본과 채택 결과는 유지됩니다.</span>
            </div>
          )}
          {notice && auxiliary !== "support" && (
            <div role="status" className="gs-notice">
              {notice}
            </div>
          )}
          {!object ? (
            <div className="gs-empty">
              <Box size={54} strokeWidth={1} />
              <h2>무엇을 만들까요?</h2>
              <button type="button" className="gs-primary" data-testid="graphics-empty-new-object" disabled={disabled} onClick={event => openNewObject(event.currentTarget)}><FilePlus2 size={18} /> 첫 오브젝트 만들기</button>
              {workspace && <button type="button" className="gs-link-button" data-testid="graphics-empty-style-guide" disabled={disabled} onClick={() => setStyleGuideOpen(true)}>{styleGuideSummary(workspace.styleGuide) ? `스타일 가이드 · ${styleGuideSummary(workspace.styleGuide)}` : '스타일 가이드 설정 · 선택 사항'}</button>}
            </div>
          ) : (
            <>
              <div className="gs-work-layout">
                <section className="gs-result" data-testid="graphics-result-card">
                  <header className="gs-result-header">
                    <div className="gs-result-title"><h2>{stageName(stage)} 결과</h2>{stagePill && <span className="gs-status-pill" data-tone={stagePill.tone} data-testid="graphics-result-status">{stagePill.text}</span>}</div>
                    {shownVersion && <div className="gs-preview-caption" data-testid="graphics-preview-context">
                    <div><strong>{shownVersion.label}</strong>{acceptedVersion(object, shownVersion) ? <span className="gs-chip gs-chip-success"><Check size={12} aria-hidden="true" /> 사용 중</span> : <span className="gs-chip gs-chip-review">미사용</span>}</div>
                    {/* Preview only: returns to the version this slot already uses; adoption is unchanged. */}
                    {/* On the image step the cards already mark 사용 중, so this jump is only for other steps. */}
                    {shownAcceptedSibling && !imageStepCards && <button type="button" className="gs-quiet-action" data-testid="graphics-show-accepted" onClick={() => setShownVersionId(shownAcceptedSibling.id)}>사용 중 보기</button>}
                    <button type="button" aria-expanded={editOpen} disabled={disabled || active || !!shownImportProblem} onClick={() => setEditOpen(value => !value)}>수정하기</button>
                  </div>}
                  {versions.length > 0 && <details className="gs-version-history gs-header-popover"><summary title="이 오브젝트의 모든 버전 · 고르면 미리보기만 바뀌어요">전체 버전 {versions.length}</summary><div className="gs-version-list" aria-label="전체 버전">
                    {[...versions].reverse().map((version) => (
                      <button
                        key={version.id}
                        aria-pressed={shownVersion?.id === version.id}
                        data-testid={`graphics-version-${version.id}`}
                        className={
                          shownVersion?.id === version.id ? "is-active" : ""
                        }
                        onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); showVersion(version); }}
                      >
                        <span>
                          <strong>{version.label}</strong>
                          <small>
                            {roles[version.role]} / {version.slot} ·{" "}
                            {stamp(version.createdAt)}
                          </small>
                        </span>
                        {acceptedVersion(object, version) && (
                          <Check size={15} aria-label="채택됨" />
                        )}
                      </button>
                    ))}
                  </div></details>}
                  </header>
                  <div className="gs-result-body">
                  {centerTask && <section className={`gs-progress-view${stage === 'design' && (comparisonGroup || livePlaceholders > 0) ? ' is-compact' : ''}`} role="status" aria-busy="true" data-testid="graphics-progress-view">
                    <LoaderCircle size={30} className="gs-spin" aria-hidden="true" />
                    <div className="gs-progress-copy">
                      <strong>{centerTask.surfaceRecoveryVersionId ? '빈 면 UV 복구' : findGraphicsTask(centerTask.taskId)?.name ?? centerTask.taskId}{centerTask.settings.partLabel ? ` · ${centerTask.settings.partLabel}` : ''}</strong>
                      <span className="gs-progress-time"><ElapsedTime since={centerTask.createdAt} title={`갱신 ${stamp(centerTask.updatedAt)}`} /></span>
                      {centerTask.message && <p>{centerTask.message}</p>}
                    </div>
                    <div className="gs-progress-actions">
                      {!centerTask.surfaceRecoveryVersionId && !centerTask.partSourceRecoveryVersionId && !centerTask.partSpaceRecoveryVersionId && <button type="button" data-testid="graphics-cancel-running" disabled={disabled} onClick={() => setCancelTaskId(centerTask.id)}><X size={15} aria-hidden="true" /> {remoteTask(centerTask) ? '요청 취소' : '취소'}</button>}
                      <button type="button" onClick={() => showAuxiliary('history')}><History size={15} aria-hidden="true" /> 기록</button>
                    </div>
                  </section>}
              {stage === "design" && !(comparisonGroup || livePlaceholders > 0) && referenceStrip}
              {stage === "design" && !comparisonGroup && !livePlaceholders && !centerTask && <div className="gs-result-empty" data-testid="graphics-result-empty"><strong>아직 이미지가 없어요</strong><p>왼쪽에서 만들거나 가진 이미지를 가져오세요.</p></div>}

                  {(comparisonGroup || livePlaceholders > 0) && (() => {
                    const candidates = comparisonGroup?.candidates ?? [];
                    const groupKind = comparisonGroup?.kind ?? 'image';
                    // [✕ 빼기] hides image candidates only; the in-use one is always shown.
                    const visibleCandidates = candidates.filter(({ version }) => groupKind !== 'image' || !isHiddenCandidate(version));
                    const hiddenInGroup = candidates.filter(({ version }) => groupKind === 'image' && isHiddenCandidate(version)).map(({ version }) => version.id);
                    const groupVersions = candidates.map(({ version }) => version);
                    const cardCount = visibleCandidates.length + livePlaceholders;
                    return (
                    <section
                      className="gs-candidate-comparison"
                      aria-label={`${comparisonLabel} 후보 비교`}
                      data-testid="graphics-candidate-comparison"
                      data-batch-id={comparisonGroup?.id ?? `task:${liveImageTask?.id}:image`}
                    >
                      <div className="gs-candidate-heading">
                        <h3>
                          {comparisonLabel} 후보{" "}
                          <span className="gs-count">{visibleCandidates.length}{livePlaceholders > 0 && livePlaceholderState === 'pending' ? ` · 만드는 중 ${livePlaceholders}` : ''}</span>
                        </h3>
                      {comparisonGroup && <label title="같은 제작 작업의 결과만 함께 표시합니다" className={sameKindGroups.length < 2 ? "is-single" : undefined}>
                        <span className="gs-visually-hidden">제작 작업</span>
                        <select
                          aria-label="비교할 제작 작업"
                          value={comparisonGroup.id}
                          onChange={(event) => {
                            const group = mediaGroups.find(
                              (group) => group.id === event.target.value,
                            );
                            if (group)
                              setShownVersionId((group.candidates.find(({ version }) => !isHiddenCandidate(version)) ?? group.candidates[0]).version.id);
                          }}
                        >
                          {sameKindGroups.map((group, index) => (
                              <option value={group.id} key={group.id} title={group.label}>
                                {index === sameKindGroups.length - 1 ? "최근 결과" : `이전 결과 ${sameKindGroups.length - 1 - index}`} · {group.candidates.length}개
                              </option>
                            ))}
                        </select>
                      </label>}
                      {referenceStrip}
                      </div>
                      {/* Even columns for any count (auto-fit); --cards caps the row so 1–2 cards stay a sensible size and centered. */}
                      {cardCount ? <div
                        className={`gs-candidate-grid${cardCount === 1 ? " is-single" : ""}${cardCount > 4 ? " is-many" : ""}`}
                        style={{ '--cards': cardCount, '--cols': Math.min(cardCount, 4) } as React.CSSProperties}
                      >
                        {visibleCandidates.map(
                          ({ version, media }) => {
                            const selected = shownVersion?.id === version.id,
                              accepted = acceptedVersion(object, version);
                            // Numbering follows the whole result, so labels stay put when a card is set aside.
                            const label = `후보 ${candidates.findIndex(candidate => candidate.version.id === version.id) + 1} · ${version.label}`;
                            return (
                              <article
                                className={`gs-candidate-card${selected ? " is-selected" : ""}${accepted ? " is-in-use" : ""}`}
                                key={version.id}
                                data-testid={`graphics-candidate-${version.id}`}
                              >
                                {media.kind === "image" ? (
                                  <button
                                    className="gs-candidate-image"
                                    aria-label={`${label} 미리보기 선택`}
                                    aria-pressed={selected}
                                    onClick={() =>
                                      setShownVersionId(version.id)
                                    }
                                  >
                                    <img
                                      alt={label}
                                      src={window.desktop.assetUrl(
                                        project.id,
                                        media.path,
                                      )}
                                      loading="lazy"
                                      decoding="async"
                                    />
                                  </button>
                                ) : (
                                  <video
                                    className="gs-candidate-video"
                                    aria-label={`${label} 원본 영상`}
                                    controls
                                    playsInline
                                    preload="metadata"
                                    src={window.desktop.assetUrl(
                                      project.id,
                                      media.path,
                                    )}
                                  />
                                )}
                                {accepted && (
                                  <span className="gs-candidate-badge" data-testid={`graphics-candidate-in-use-${version.id}`}>
                                    <Check size={14} aria-hidden="true" />
                                    사용 중
                                  </span>
                                )}
                                <button
                                  className="gs-candidate-select"
                                  aria-label={`${label} 상세 미리보기`}
                                  aria-pressed={selected}
                                  title={label}
                                  onClick={() => setShownVersionId(version.id)}
                                >
                                  <strong>{label}</strong>
                                </button>
                                {media.kind === "image" && <button type="button" className="gs-candidate-zoom" aria-label={`${label} 크게 보기`} title="크게 보기" onClick={() => setFocusedImage({ path: media.path, label })}><Maximize2 size={15} aria-hidden="true" /></button>}
                                {/* Always-visible actions on the card itself: 사용 ↔ 사용 취소 (same spot) · 다시 만들기 · 빼기.
                                    The in-use card has no 빼기 (it cannot be set aside) — its row stays balanced with two buttons.
                                    The right panel's pinned button is only 다음 단계, so each action lives in one place. */}
                                {media.kind === 'image' && <div className="ui-card-actions gs-candidate-actions" role="group" aria-label={`${label} 작업`}>
                                  {accepted
                                    ? <button type="button" className="is-undo" data-testid={`graphics-unaccept-image-${version.id}`} disabled={disabled} aria-label={`${label} 사용 취소`} title="사용 취소" onClick={() => void unuseCandidate(version)}><Ban size={16} aria-hidden="true" /><span className="ui-card-action-label">사용 취소</span></button>
                                    : <button type="button" className="is-primary" data-testid={`graphics-accept-image-${version.id}`} disabled={disabled} aria-label={`${label} 사용`} title="사용" onClick={() => void useCandidate(version)}><Check size={16} aria-hidden="true" /><span className="ui-card-action-label">사용</span></button>}
                                  <button type="button" data-testid={`graphics-remake-image-${version.id}`} disabled={disabled || active} aria-label={`${label} 다시 만들기`} title="다시 만들기" onClick={() => setRemakeOpen(true)}><RefreshCw size={16} aria-hidden="true" /><span className="ui-card-action-label">다시 만들기</span></button>
                                  {!accepted && <button type="button" data-testid={`graphics-hide-image-${version.id}`} disabled={disabled} aria-label={`${label} 빼기`} title="빼기 · 다시 볼 수 있어요" onClick={() => void hideCandidate(version, groupVersions)}><X size={16} aria-hidden="true" /><span className="ui-card-action-label">빼기</span></button>}
                                </div>}
                              </article>
                            );
                          },
                        )}
                        {/* Requested but not ready: same card size, state in words. */}
                        {Array.from({ length: livePlaceholders }, (_, index) => (
                          <article className={`gs-candidate-card is-placeholder is-${livePlaceholderState}`} key={`placeholder-${index}`} data-testid={`graphics-candidate-${livePlaceholderState}-${index}`} aria-label={livePlaceholderState === 'failed' ? '실패한 후보' : livePlaceholderState === 'cancelled' ? '취소된 후보' : '만드는 중인 후보'}>
                            <div className="gs-candidate-image gs-candidate-slot">
                              {livePlaceholderState === 'cancelled'
                                ? <span className="gs-candidate-slot-state"><Ban size={22} aria-hidden="true" />취소됨</span>
                                : livePlaceholderState === 'failed'
                                ? <span className="gs-candidate-slot-state is-failed"><X size={22} aria-hidden="true" />실패</span>
                                : <span className="gs-candidate-slot-state"><LoaderCircle size={22} className="gs-spin" aria-hidden="true" />만드는 중{liveImageTask && <small><ElapsedTime since={liveImageTask.createdAt} /></small>}</span>}
                            </div>
                            <div className="gs-candidate-select" aria-hidden="true"><strong>후보 {candidates.length + index + 1}</strong></div>
                            <div className="ui-card-actions gs-candidate-actions" role="group" aria-label={`후보 ${candidates.length + index + 1} 작업`}>
                              {livePlaceholderState === 'failed' || livePlaceholderState === 'cancelled'
                                ? <button type="button" className="is-primary" data-testid={`graphics-retry-image-${index}`} disabled={disabled || active} title={livePlaceholderState === 'cancelled' ? '다시 만들기' : '다시 시도'} onClick={() => setRemakeOpen(true)}><RefreshCw size={16} aria-hidden="true" /><span className="ui-card-action-label">{livePlaceholderState === 'cancelled' ? '다시 만들기' : '다시 시도'}</span></button>
                                : liveImageTask?.status === 'running'
                                ? <button type="button" data-testid={`graphics-cancel-image-${index}`} disabled={disabled} title={remoteTask(liveImageTask) ? '요청 취소 · 이미 시작된 원격 처리와 비용은 취소되지 않을 수 있어요' : '만들기 취소'} onClick={() => setCancelTaskId(liveImageTask.id)}><X size={16} aria-hidden="true" /><span className="ui-card-action-label">{remoteTask(liveImageTask) ? '요청 취소' : '취소'}</span></button>
                                : <button type="button" disabled title="제출 상태를 확인하는 중이에요"><LoaderCircle size={16} className="gs-spin" aria-hidden="true" /><span className="ui-card-action-label">확인 중</span></button>}
                            </div>
                          </article>
                        ))}
                      </div> : <div className="gs-candidate-empty" data-testid="graphics-candidates-all-hidden">
                        <strong>후보를 모두 뺐어요</strong>
                        <div>
                          <button type="button" className="gs-primary" disabled={disabled} onClick={() => void restoreCandidates(hiddenInGroup)}>다시 보기</button>
                          <button type="button" disabled={disabled || active} onClick={() => setRemakeOpen(true)}><RefreshCw size={16} aria-hidden="true" /> 다시 만들기</button>
                        </div>
                      </div>}
                      {hiddenInGroup.length > 0 && cardCount > 0 && <p className="gs-hidden-note" data-testid="graphics-hidden-candidates">
                        빼낸 후보 {hiddenInGroup.length}개 · <button type="button" className="gs-link-button" disabled={disabled} onClick={() => void restoreCandidates(hiddenInGroup)}>다시 보기</button>
                      </p>}
                    </section>
                    );
                  })()}
                  {versions.filter(version => importedChoiceIds.includes(version.id)).length > 1 && <section className="gs-preview-actions" aria-label="이번에 가져온 모델 후보" data-testid="graphics-import-candidates"><strong>가져온 모델</strong><div>{versions.filter(version => importedChoiceIds.includes(version.id)).map((version, index) => <button key={version.id} type="button" aria-pressed={shownVersion?.id === version.id} onClick={() => showVersion(version)}>{index + 1}. {version.label}{shownVersion?.id === version.id ? ' · 미리보기 중' : ''}</button>)}</div></section>}
                  {shownImportProblem && <section className="gs-result-notes" role="status" data-testid="graphics-import-source-warning"><strong>여러 모델이 하나의 결과에 들어 있습니다</strong><p>{shownImportProblem}</p><p>기존 파일과 사용 기록은 보존했습니다. 다시 가져온 후보에서 사용할 모델을 골라 주세요.</p><button type="button" disabled={disabled || active} onClick={openSingleSourceImport}>사용할 모델 다시 가져오기</button></section>}
                  {editOpen && shownVersion && !shownImportProblem && <div className="gs-edit-menu" aria-label="결과 수정 방법">
                    <p title="수정본은 별도로 저장됩니다."><b>수정 원본</b> {shownVersion.label}</p>
                    {shownVersion.role === 'design' && <button disabled={!acceptedVersion(object, shownVersion)} onClick={() => { changeStage('design'); settingForStage('design', 'designMode', 'revision'); setNotice('현재 사용하는 이미지를 수정합니다. 바꿀 부분과 유지할 부분을 추가 지시에 적어 주세요.'); }}>이미지 수정</button>}
                    {['model', 'material'].includes(shownVersion.role) && <>
                      <button disabled={needsPartPreparation || !!shownContact || !!contactPartProducer} onClick={() => chooseRevisionSource(shownVersion)}>형태·비율 보정</button>
                      <button disabled={needsPartPreparation || !!shownContact || !!contactPartProducer} onClick={() => { setPlanarSourceId(shownVersion.planarRepair?.versionId ?? shownVersion.id); setEditOpen(false); requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-testid=graphics-planar-review]')?.scrollIntoView({ block: 'start', behavior: 'auto' })); }}>빠진 면 검사</button>
                      <button disabled={!acceptedVersion(object, shownVersion)} onClick={() => { changeStage('surface'); settingForStage('surface', 'surfaceOperation', 'texture'); }}>재질·텍스처 변경</button>
                      <button disabled={!acceptedVersion(object, shownVersion)} onClick={() => { changeStage('model'); window.setTimeout(() => document.querySelector('.gs-size-panel')?.scrollIntoView({block:'center'}), 0); }}>실제 크기 변경</button>
                    </>}
                    {!acceptedVersion(object, shownVersion) && <small>이미지·재질·크기 변경은 먼저 이 결과를 사용하세요.</small>}
                    {['rig', 'animation', 'unity', 'motion-reference'].includes(shownVersion.role) && <p>수정은 해당 단계에서 · 메시 수정은 원본 모델에서</p>}
                  </div>}
                  {planarSourceId && workspace && versions.find(version => version.id === planarSourceId) && <GraphicsPlanarReview key={planarSourceId + ':' + (workspace.planarInspections?.[planarSourceId]?.reportFile?.sha256 ?? workspace.planarInspections?.[planarSourceId]?.inspectionId ?? '')} project={project} workspace={workspace} source={versions.find(version => version.id === planarSourceId)!} disabled={disabled || active} onAction={onAction} onClose={() => setPlanarSourceId('')} onAccept={version => { void adoptVersion(version); setPlanarSourceId(''); }} />}
                  {shownVersion && shownContact ? <GraphicsContactReview key={shownVersion.id} projectId={project.id} version={shownVersion} disabled={disabled || active} accepted={shownAcceptanceComplete} sourceAvailable={versions.some(version => version.id === shownContact.sourceVersionId)}
                    procedureRecoveryAvailable={contactProcedureRecoveryAvailable}
                    onPrepareRepair={() => void prepareContact(shownVersion, 'repair')}
                    onPrepareReconstruct={() => void prepareContact(shownVersion, 'reconstruct')}
                    onRecoverProcedure={() => { if (shownContactTask) void run({ kind: 'recover-contact-procedure', taskId: shownContactTask.id }, '저장된 보정 절차의 로컬 호환 복구를 요청했습니다. 추가 GPT 호출 없이 같은 작업의 결과를 확인합니다.'); }}
                    onKeepSource={() => { const source = versions.find(version => version.id === shownContact.sourceVersionId); if (source) showVersion(source); setNotice('기존 조립 결과로 돌아왔습니다. 채택 상태와 파일은 변경하지 않았습니다.'); }}
                    onAccept={() => adoptVersion(shownVersion)} onImage={(path, label) => setFocusedImage({ path, label })} /> : stage === 'design' ? null : !shownVersion ? centerTask ? null : <div className="gs-result-empty" data-testid="graphics-result-empty"><strong>아직 결과가 없어요</strong><p>{gateClosed ? stageGate?.reason : '왼쪽에서 설정하고 만들거나, 가진 자료를 가져오세요.'}</p></div> : <div className={`gs-preview${headComparisonOpen && headCandidate && headBaseline ? ' gs-preview-comparison' : ''}`} data-testid="graphics-preview">
                    {headComparisonOpen && headCandidate && headBaseline && !shownImportProblem
                      ? <HeadComparison projectId={project.id} baseline={headBaseline} candidate={headCandidate} choices={headVersions} acceptedId={acceptedHeadId} onBaseline={setHeadBaselineId} onClose={() => setHeadComparisonOpen(false)} />
                      : <VersionPreview project={project} version={shownVersion} physicalSize={shownVersion?.slot.startsWith("part-") ? undefined : creation.physicalSize} onBounds={setModelBounds} onMeshSelect={setMeshSelection} nativePolygonCount={nativeMeasurement?.versionId === shownVersion?.id ? nativeMeasurement?.faces : undefined} previewFile={stage==='rig' && shownVersion?.id===autoRigCandidate?.id ? autoRigInspectedPreview : undefined} rigRegion={stage==='rig' && rigRegion?.versionId===shownVersion?.id ? rigRegion : undefined} onRigRegionStatus={status=>setRigRegionReady(status.ready)} />}
                  </div>}
                  {shownVersion?.provenance.type === 'import' && shownVersion.files.filter(file => /\.(fbx|blend|obj|stl)$/i.test(file.path)).length === 1 && !shownVersion.files.some(file => /\.glb$/i.test(file.path)) && <section className="gs-result-notes" aria-label="가져온 모델 미리보기">
                    <strong>3D 미리보기 없음</strong>
                    <button type="button" className="gs-primary" data-testid="graphics-prepare-import-preview" disabled={disabled || active} onClick={() => void run({ kind: 'prepare-import-preview', objectId: object.id, versionId: shownVersion.id }, '미리보기 준비가 끝났습니다. 원본과 채택 상태는 유지됩니다.')}>
                      {pending ? <><LoaderCircle size={15} className="gs-spin" /> 미리보기 준비 중…</> : '미리보기 준비 · 무료'}
                    </button>
                    <small>추가 서비스 비용 없음 · 제작용 GPT 사용 없음</small>
                  </section>}
                  {shownVersion && !shownContact && !contactPartProducer && ['model', 'material'].includes(shownVersion.role) && <div className="gs-preview-actions" data-testid="graphics-preview-actions">
                    <strong>{shownVersion.label}</strong>
                    <div>
                      <button className="gs-adopt-secondary" data-testid="graphics-accept-preview" data-accepted={shownAcceptanceComplete} disabled={disabled || needsPartPreparation || shownAcceptanceComplete || !!shownImportProblem} onClick={() => adoptVersion(shownVersion)}>
                        {shownAcceptanceComplete ? shownAssembly ? '현재 채택한 조립·파트' : '현재 채택한 모델' : needsPartSpaceRestoration ? '크기·위치 복원 후 채택' : needsPartSourcePreparation ? '작업 원본 준비 후 채택' : shownAssembly ? '이 조립과 파트 채택' : '이 모델 채택'}
                      </button>
                      {headCandidate && headBaseline && !headComparisonOpen && <button data-testid="graphics-compare-heads" onClick={() => { setHeadBaselineId(headBaseline.id); setHeadComparisonOpen(true); setMeshSelection(null); }}>
                        {headBaseline.id === acceptedHeadId ? '채택 머리와 나란히 비교' : '머리 버전 나란히 비교'}
                      </button>}
                    </div>
                    {shownAssembly && <small>전체 모델과 파트를 함께 채택 · 이후 파트 UV도 이 배치를 사용</small>}
                  </div>}
                  {shownVersion && shownSurfaceRepairSources && <section className="gs-result-notes" aria-label="빈 면의 UV 복구" data-testid="graphics-surface-repair">
                    <strong>보완한 면에 무늬가 빠져 있나요?</strong>
                    <p>기존 같은 재질 면의 무늬를 재사용해 새 면의 UV만 복구합니다. 기존 이미지 맵과 원본은 유지하고 별도 수정본을 만듭니다.</p>
                    {shownSurfaceRepairResult
                      ? <button type="button" className="gs-primary" data-testid="graphics-surface-repair-result" disabled={disabled || active} onClick={() => showVersion(shownSurfaceRepairResult)}>복구한 결과 보기</button>
                      : <button type="button" className="gs-primary" data-testid="graphics-repair-surface-uv" disabled={disabled || active} onClick={() => void run({ kind: 'repair-surface-uv', versionId: shownVersion.id }, '빈 면의 UV 복구를 시작했습니다. 진행 상태를 확인하고 완료 후 복구한 결과를 비교해 직접 채택하세요. 기존 채택은 유지됩니다.')}>
                        기존 재질로 빈 면 복구 · 무료
                      </button>}
                    <small>추가 API 비용·GPT 호출 없음. 무늬 공유·늘어짐·경계 차이는 결과를 보고 확인하세요. 자동으로 채택하지 않습니다.</small>
                  </section>}
                  {shownVersion?.surfaceRepair && <p className="gs-fine" data-testid="graphics-surface-repair-complete">기존 재질을 재사용한 빈 면 UV 복구본입니다. 원본 텍스처 이미지는 유지됐습니다. 새 면의 무늬와 경계를 확인한 뒤 채택하세요.</p>}
                  {shownVersion && shownMissingSurfaceResult && <section className="gs-result-notes" aria-label="보완한 면의 UV 준비" data-testid="graphics-repair-uv-warning">
                    <strong>새로 보완한 면은 UV를 확인해야 합니다</strong>
                    <p>면을 추가해도 새 면의 UV와 텍스처가 자동으로 완성되지는 않습니다. 이 보완 결과를 채택한 뒤 UV 생성 → UV 결과 채택 → 텍스처 생성 순서로 진행하세요.</p>
                    <button type="button" disabled={disabled || active} onClick={() => showUvPreparation(shownVersion)}>UV 준비로 이동</button>
                    <small>무료 로컬 UV 설정으로 이동합니다. 이동만으로 생성하거나 채택하지 않습니다.</small>
                  </section>}
                  {contactPartProducer && <section className="gs-contact-entry" aria-label="접합 보정 파트 채택 안내">
                    <div><strong>이 파트는 수정한 조립과 함께 채택합니다</strong><p>목·헤어 접합의 배치를 유지하도록 전체 비교에서 조립·파트를 한 번에 채택하세요.</p></div>
                    <button type="button" className="gs-primary" data-testid="graphics-contact-part-review" disabled={!contactPartMain} onClick={() => showVersion(contactPartMain!)}>수정한 조립 비교로 돌아가기</button>
                  </section>}
                  {shownVersion && canInspectContact && !shownContact && <section className="gs-contact-entry" aria-label="목·헤어 접합 확인">
                    <div><strong>목 연결부와 헤어 안쪽을 확인하세요</strong><p>현재 조립 후보를 그대로 검사합니다. 먼저 채택하거나 조립을 다시 실행하지 않습니다.</p></div>
                    <button type="button" className="gs-primary" data-testid="graphics-contact-analyze" disabled={disabled || active} onClick={() => void prepareContact(shownVersion, 'analyze')}>목·헤어 접합 확인</button>
                    <small>영역 분석 최대 1회 + 확인한 영역 보정 최대 1회 · GPT 사용량 발생 · 추가 Tripo·fal 비용 없음. 새 모델·UV·텍스처·리깅은 실행하지 않습니다.</small>
                  </section>}
                  {shownVersion && needsPartSourcePreparation && <div className="gs-result-notes" aria-label="파트 작업 원본 준비 필요" data-testid="graphics-part-source-warning">
                    <strong>채택 전 파트 작업 원본 준비 필요</strong>
                    <p>외부에서 생성한 파트의 작업 원본이 아직 준비되지 않았습니다. 무료로 로컬 작업 사본을 준비한 뒤 결과를 확인하고 채택하세요. 외형을 자동으로 판단하거나 다시 생성하지 않으며, 외부 원본 파일은 그대로 보관합니다.</p>
                    <button data-testid="graphics-prepare-part-source" disabled={disabled || active}
                      onClick={() => void run({ kind: 'prepare-part-source', versionId: shownVersion.id }, '파트 작업 원본 준비를 요청했습니다. 새 제작 없이 로컬에서 준비하며, 완료되면 결과 보기를 눌러 주세요.')}>
                      파트 작업 원본 준비 · 무료
                    </button>
                  </div>}
                  {meshSelection && shownVersion && !shownContact && !contactPartProducer && <div className="gs-mesh-correction">
                    <strong>선택 부품: {meshSelection.name}</strong>
                    <button disabled={disabled || active || needsPartPreparation || shownVersion.role !== 'model' || !acceptedVersion(object, shownVersion) || (!meshSelection.sourceId && !meshSelection.sourceName)} onClick={() => {
                      const sourceName = meshSelection.sourceName;
                      setCreation(current => {
                        const next = changeCreationAssemblyMode(current, 'partial');
                        Object.assign(next.stageSettings.assembly!.values, { editMeshIds: JSON.stringify(meshSelection.sourceId ? [meshSelection.sourceId] : []), editMeshNames: JSON.stringify(meshSelection.sourceId ? [] : [sourceName]), meshSelectionVersionId: shownVersion.id });
                        return next;
                      });
                      setStage('assembly'); setTaskId(undefined);
                      setNotice('선택 부품을 수정 대상으로 지정했습니다. 수정할 내용을 적고 실행을 준비하세요.');
                    }}>선택 부품 보정하기</button>
                    <button disabled={disabled || active || needsPartPreparation || !['model', 'material'].includes(shownVersion.role) || Boolean(modelBounds?.hasSkin || modelBounds?.hasMorph || modelBounds?.hasAnimation) || (!meshSelection.sourceId && !meshSelection.sourceName)}
                      onClick={() => chooseRepairSource(shownVersion, meshSelection)}>선택 부품 빠진 면 보완</button>
                    {!meshSelection.sourceId && !meshSelection.sourceName && <small>원본 메시 연결 미확인 · 안전하게 대응되는 이름 또는 ID가 필요합니다.</small>}
                    {meshSelection.sourceName && <small>보정 범위: 원본 메시 {meshSelection.sourceName} 전체. 재질별로 나뉜 미리보기 조각도 같은 원본 메시를 대상으로 합니다.</small>}
                    {(shownVersion.role !== 'model' || !acceptedVersion(object, shownVersion)) && <small>채택한 모델에서 선택하세요. 리그·동작 결과의 직접 메시 보정은 지원하지 않습니다.</small>}
                  </div>}
                  <div className="gs-result-disclosures">
                  {shownVersion && (
                    <details className="gs-version-detail"><summary>상세 · 파일</summary>
                      <div>
                        <strong>{shownVersion.label}</strong>
                        <span className="gs-tag">
                          {roles[shownVersion.role]} / {shownVersion.slot}
                        </span>
                        {acceptedVersion(object, shownVersion) && (
                          <span className="gs-tag gs-ready">
                            <Check size={12} /> 채택됨
                          </span>
                        )}
                      </div>
                      <p>
                        {stamp(shownVersion.createdAt)} ·{" "}
                        {provenanceLabels[shownVersion.provenance.type]} · 저장
                        파일 {shownVersion.files.length}개
                      </p>
                      {shownContact?.phase !== 'analyze' && ["model", "rig", "animation"].includes(shownVersion.role) && <p className="gs-model-provenance">제작 원본: {modelProductionLabel(shownVersion, versions, objectTasks)}<br />{modelProductionGeometry(shownVersion, versions, objectTasks)}</p>}
                      {shownVersion.role === "model" && shownContact?.phase !== 'analyze' && (
                        <ModelStatistics
                          projectId={project.id}
                          version={shownVersion}
                          versions={versions}
                          tasks={objectTasks}
                          onMeasure={setNativeMeasurement}
                        />
                      )}
                      {shownVersion.warnings.length > 0 && <div className="gs-result-notes" aria-label="결과 검토 사항">
                        <strong>검토할 사항</strong>
                        <ul>{shownVersion.warnings.map((warning, index) => <li className="gs-warning" key={index}>{warning}</li>)}</ul>
                      </div>}
                      {needsPartSpaceRestoration && <div className="gs-result-notes" aria-label="파트 크기·위치 확인 필요" data-testid="graphics-part-space-warning">
                        <strong>채택 전 원래 크기·위치 확인 필요</strong>
                        <p>외부 UV·텍스처 결과가 원래 파트의 크기와 위치를 유지했는지 아직 확인하지 않았습니다. 무료 복원을 거친 새 결과를 확인한 뒤 채택하세요. 외부 원본 파일은 그대로 보관합니다.</p>
                        <button data-testid="graphics-restore-part-space" disabled={disabled || active}
                          onClick={() => void run({ kind: 'restore-part-space', versionId: shownVersion.id }, '원래 크기·위치 복원을 요청했습니다. 새 제작 없이 로컬에서 확인하며, 완료되면 결과 보기를 눌러 주세요.')}>
                          원래 크기·위치 복원 · 무료
                        </button>
                      </div>}
                      {shownVersion.partSpace && <p className="gs-fine" data-testid="graphics-part-space-restored">원래 파트의 크기·위치 복원 결과입니다. 외부 원본은 별도 버전으로 보관됩니다.</p>}
                      {shownVersion.partSource && <p className="gs-fine" data-testid="graphics-part-source-prepared">로컬 파트 작업 사본입니다. 외부 원본은 별도 버전으로 보관되며, 외형 검토와 채택은 직접 진행하세요.</p>}
                      {!shownContact && !contactPartProducer && !shownImportProblem && ['model', 'material'].includes(shownVersion.role) && <div className="gs-result-notes" aria-label="결과 추가 보정">
                        <button disabled={disabled || active || needsPartPreparation} title="현재 보는 결과의 형태를 이어서 수정합니다. 원본과 채택 상태는 유지됩니다." onClick={() => chooseRevisionSource(shownVersion)}>이 결과 더 보정</button>
                      </div>}
                      {!contactPartProducer && ['model', 'material'].includes(shownVersion.role) && shownVersion.slot.startsWith('part-') && <div className="gs-result-notes" aria-label="파트 빠진 면 보완">
                        <p>분리된 파트에 두피·뒤통수처럼 빠진 면이 있으면, 이 원본의 기존 면을 보존하면서 보완할 수 있습니다. UV·텍스처는 보완 결과를 채택한 다음 준비하세요.</p>
                        <button disabled={disabled || active || needsPartPreparation || Boolean(modelBounds?.hasSkin || modelBounds?.hasMorph || modelBounds?.hasAnimation)}
                          onClick={() => chooseRepairSource(shownVersion)}>이 파트 빠진 면 보완</button>
                        <small>원본과 채택 상태는 유지됩니다. 단일 메시 파트만 바로 지정할 수 있으며, 여러 메시가 있으면 위 미리보기에서 보완할 메시를 선택하세요.</small>
                      </div>}
                      <div className="gs-file-actions">
                        <button
                          disabled={disabled}
                          onClick={() => void openProjectFolder()}
                        >
                          <FolderOpen size={14} /> 프로젝트 폴더 열기
                        </button>
                        {shownVersion.files.some((file) =>
                          isImagePath(file.path),
                        ) && (
                          <button
                            onClick={() => {
                              const file = shownVersion.files.find((item) =>
                                isImagePath(item.path),
                              )!;
                              setFocusedImage({
                                path: file.path,
                                label: fileName(file.path),
                              });
                            }}
                          >
                            이미지 크게 보기
                          </button>
                        )}
                      </div>
                      <details
                        key={shownVersion.id}
                        open={shownVersion.files.length <= 2}
                      >
                        <summary>
                          원본·결과 파일과 저장 위치 (
                          {shownVersion.files.length})
                        </summary>
                        {shownVersion.files.map((file) => (
                          <div className="gs-file" key={file.path}>
                            <strong>{fileName(file.path)}</strong>
                            <code className="gs-file-path">{file.path}</code>
                            <span>
                              {file.bytes.toLocaleString()} bytes · {file.kind}
                            </span>
                            <div className="gs-file-actions">
                              <button
                                disabled={disabled}
                                onClick={() => void copyFileLocation(file.path)}
                              >
                                저장 경로 복사
                              </button>
                              {isImagePath(file.path) && (
                                <button
                                  onClick={() =>
                                    setFocusedImage({
                                      path: file.path,
                                      label: fileName(file.path),
                                    })
                                  }
                                >
                                  이미지 보기
                                </button>
                              )}
                            </div>
                            <details className="gs-file-hash">
                              <summary>SHA-256 확인</summary>
                              <code>{file.sha256}</code>
                            </details>
                          </div>
                        ))}
                        <p>
                          입력 버전:{" "}
                          {shownVersion.sourceVersionIds.join(", ") ||
                            "가져온 원본"}
                        </p>
                        {shownVersion.provenance.jobId && (
                          <p>작업: {shownVersion.provenance.jobId}</p>
                        )}
                      </details>
                      {!shownContact && !contactPartProducer && <button
                        data-testid="graphics-accept-version"
                        aria-label={shownAssembly ? '상세 결과에서 조립과 파트 함께 채택' : undefined}
                        disabled={
                          disabled || needsPartPreparation || shownAcceptanceComplete || !!shownImportProblem
                        }
                        onClick={() => adoptVersion(shownVersion)}
                      >
                        {shownAcceptanceComplete
                          ? "현재 채택 버전"
                          : needsPartSpaceRestoration ? '크기·위치 복원 후 채택'
                          : needsPartSourcePreparation ? '작업 원본 준비 후 채택'
                          : shownAssembly ? '이 조립과 파트 채택'
                          : `${roles[shownVersion.role]} / ${shownVersion.slot}에 채택`}
                      </button>}
                    </details>
                  )}
                  </div>
                  </div>
                  {resultFooter}
                </section>

                <aside className="gs-guide" aria-label="현재 작업 안내" data-testid="graphics-guide">
                  {useAutoRig ? <div className="gs-guide-heading"><div className="gs-guide-kicker"><h2>{autoRigView.running ? '리깅 중' : autoRigView.candidate ? autoRigRun?.operation==='repair' ? '보정 결과 확인' : '리그 확인' : '자동 리깅'}</h2></div></div> : guideHeading}
                  <div className="gs-guide-scroll">
                  {gateCard}
                  {stage === 'unity' && !fileExport && <section className="gs-guide-inputs" aria-label="현재 Unity 프로젝트">
                      <strong>Unity 프로젝트</strong>
                      <p className="gs-unity-name" title={unityTargetPath || undefined} aria-hidden="true">{unityTargetPath ? fileName(unityTargetPath.replace(/[\\/]+$/, '')) : '선택 안 됨'}</p>
                      <p className="gs-visually-hidden" data-testid="graphics-unity-target-path" title="이 제작 프로젝트의 전달 대상입니다. 앱 기본 경로를 바꿔도 이 대상은 바뀌지 않습니다.">{unityTargetPath || '아직 선택하지 않았습니다. 프로젝트를 선택해 주세요.'}</p>
                      <button type="button" data-testid="graphics-change-unity-target" disabled={unityTargetLocked} onClick={openUnityTarget}>프로젝트 변경</button>
                      {unityTargetLocked && <small title="진행 중이거나 승인·확인을 기다리는 작업과 전달을 완료하거나 취소한 뒤 변경하세요.">작업이 끝난 뒤 변경</small>}
                    </section>}
                    {error && <div role="alert" className="gs-alert gs-alert-error"><strong>요청을 완료하지 못했습니다.</strong><p>{error}</p><small>기존 원본과 사용하는 결과는 유지됩니다.</small></div>}
                    {stage === 'rig' && <div className="gs-file-actions" aria-label="리깅 방법"><button type="button" aria-pressed={!legacyRig} aria-label="자동 리깅 · 권장" title="사람형 · Auto-Rig Pro" onClick={() => setLegacyRig(false)}>사람형</button><button type="button" aria-pressed={legacyRig && animalRig} aria-label="동물 리깅" title="네 발 동물·새 · Auto-Rig Pro" data-testid="graphics-rig-animal" onClick={() => { setLegacyRig(true); if (!animalRig) { setting('rigType', 'generic'); setting('rigBody', creation.subject === 'bird' ? 'bird' : 'quadruped'); } }}>동물</button><button type="button" aria-pressed={legacyRig && !animalRig} aria-label="기타 도구 · Blender + Astra" title="Auto-Rig Pro에 맞는 뼈대가 없는 형태와 가져온 뼈대" onClick={() => { setLegacyRig(true); if (animalRig) setting('rigBody', ''); }}>기타</button></div>}
                    {useAutoRig ? autoRigPanel : <>
                    {approvalCards}
                    {active || journey?.task?.status === 'failed' || journey?.task?.status === 'submission_unknown' ? currentJobs : visibleTasks.length > 0 && <details className="gs-recent-status"><summary>최근 작업</summary>{currentJobs}</details>}
                    {guideInputs}
                    {stage === 'unity' && !fileExport && shownUnityDelivery && <section className="gs-guide-inputs" aria-label="Unity 전달 확인">
                      <strong>{queuedUnityOpen ? '현재 요청 · Unity 가져오기 대기' : deliveryCurrent ? '현재 결과 가져오기 완료' : '이전 전달 기록 · 현재 원본과 다시 확인 필요'}</strong>
                      {currentDeliveryMessage && <p className="gs-fine" data-testid="graphics-unity-delivery-message">{currentDeliveryMessage}</p>}
                      <p className="gs-visually-hidden">{shownUnityDelivery.prefabPath ?? shownUnityDelivery.destination}</p>
                      {queuedUnityOpen&&<p className="gs-visually-hidden" data-testid="graphics-unity-queued-target">{queuedUnityOpen.target.projectPath}</p>}
                      <p title={shownUnityDelivery.prefabPath ?? shownUnityDelivery.destination}><span className={`gs-tag ${shownUnityDelivery.status === 'imported' ? 'gs-ready' : 'gs-unverified'}`}>{shownUnityDelivery.status === 'imported' ? '가져오기 확인' : '파일 준비'}</span> <span className={`gs-tag ${shownUnityDelivery.playbackVerified ? 'gs-ready' : 'gs-planned'}`}>{shownUnityDelivery.playbackVerified ? '재생 검사 완료' : '재생 검사 별도'}</span></p>
                    </section>}
                    <section className="gs-instruction" aria-label="현재 작업 설정">
                  {stage === 'surface' && <section className="gs-result-notes" aria-label="재질 작업의 원본과 UV" data-testid="graphics-surface-input">
                    <strong>대상 모델</strong>
                    <p data-testid="graphics-surface-input-model" data-version-id={surfaceModel?.id ?? ''}>{surfaceModel?.label ?? '모델을 먼저 채택하세요.'}{texturePart ? ` · ${texturePart.label}` : ''}</p>
                    {pendingSurfaceUvs.length > 0 && <div data-testid="graphics-pending-uv-results">
                      <strong>채택 전 UV 결과</strong>
                      <p title="UV 결과를 확인하고 ‘이 모델 채택’을 눌러야 다음 텍스처 요청에 그 UV가 사용됩니다.">채택해야 텍스처에 사용</p>
                      {pendingSurfaceUvs.map(version => <div className="gs-file-actions" key={version.id}>
                        <span>{version.label}</span>
                        <button type="button" data-testid={`graphics-view-pending-uv-${version.id}`} onClick={() => showVersion(version)}>이 UV 결과 보기</button>
                      </div>)}
                    </div>}
                    <p className="gs-fine">UV 생성 → 결과 채택 → 텍스처 생성</p>
                    {settings.surfaceOperation !== 'uv' && <small className="gs-visually-hidden">텍스처 실행이 UV 준비를 대신 실행하지 않습니다.</small>}
                  </section>}
                  <CreationOptions
                    taskId={unityOperationTaskId}
                    autoRigFileExport={autoRigFileExport}
                    kind={object.kind}
                    spec={creation}
                    stage={stage}
                    settings={settings}
                    partStatus={partStatus}
                    disabled={disabled}
                    onChange={changeCreation}
                    onSubjectKindChange={changeSubjectKind}
                    styleGuide={workspace?.styleGuide}
                    modelInputImageUrl={modelInputImage ? window.desktop.assetUrl(project.id, modelInputImage.path) : undefined}
                    onSetting={setting}
                    extra={<>
                  {animalRig && <GraphicsAnimalRig body={settings.rigBody === 'bird' ? 'bird' : 'quadruped'} markers={settings.rigMarkers} disabled={disabled} sourceVersionId={animalSource?.id}
                    url={(file => file && window.desktop.assetUrl(project.id, file.path))(animalSource?.files.find(file => /\.glb$/i.test(file.path)))}
                    onBody={value => { setting('rigType', 'generic'); setting('rigBody', value); }}
                    onPlan={plan => { setting('rigType', 'generic'); setting('rigBody', plan.body); setting('rigMarkers', JSON.stringify(plan)); }} />}
                  {taskId === "T03" && (
                    <div
                      className="gs-reference-strip"
                      data-testid="graphics-texture-reference"
                    >
                      {settings.textureReference !== "text" &&
                        textureReferenceImage && (
                          <img
                            className="gs-reference-thumb"
                            src={window.desktop.assetUrl(
                              project.id,
                              textureReferenceImage.path,
                            )}
                            alt={`텍스처 참조 · ${textureDesign!.label}`}
                            data-version-id={textureDesign!.id}
                          />
                        )}
                      <div>
                        <strong>텍스처 참조</strong>
                        {settings.textureReference === "text" ? (
                          <span className="gs-fine">설명만 사용</span>
                        ) : textureReferenceImage ? (
                          <>
                            <span>
                              {textureDesign!.label}
                              {texturePart ? ` · ${texturePart.label}` : ""}
                            </span>
                            <span className="gs-fine" title="Tripo API는 이미지와 설명 중 하나만 받습니다. 추가 지시는 작업 기록에 보존합니다.">이미지만 사용</span>
                          </>
                        ) : (
                          <span className="gs-fine" title={texturePart ? '파츠 참조를 채택하거나 입력을 설명만 사용으로 변경하세요. 전체 이미지를 대신 사용하지 않습니다.' : '설명만 전송합니다. 이미지의 색과 무늬를 참고하려면 디자인을 먼저 채택하세요.'}>
                            {texturePart
                              ? `${texturePart.label} 파츠에`
                              : "현재 오브젝트에"}{" "}
                            채택한 디자인 이미지가 없습니다.
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                  {taskId === "I06" && (
                    <SegSelect label="장비 결과" selectLabel="장비 결과"
                      value={String(settings.equipmentOutput ?? "standalone")}
                      onPick={(value) => setting("equipmentOutput", value)}
                      options={[
                        { value: "standalone", label: "장비만", selectText: "장비만 독립 이미지로" },
                        { value: "worn", label: "착용 모습", selectText: "캐릭터가 착용한 참고 이미지로" },
                      ]} />
                  )}
                  {taskId === "I07" && (
                    <fieldset className="gs-chip-field gs-multiview">
                      <legend>생성할 방향</legend>
                      <div className="ui-chips">
                        {[
                          ["viewFront", "정면"],
                          ["viewBack", "후면"],
                          ["viewLeft", "좌측"],
                          ["viewRight", "우측"],
                        ].map(([key, label]) => (
                          <label key={key}>
                            <input
                              type="checkbox"
                              checked={settings[key] !== false}
                              onChange={(event) =>
                                setting(key, event.target.checked)
                              }
                            />
                            {label}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}
                  {motionTask && (
                    <div className="gs-multiview">
                      <h3>동작</h3>
                      <label>
                        클립 이름
                        <input
                          aria-label="클립 이름"
                          value={clipNameDraft}
                          placeholder="Idle"
                          onChange={(event) =>
                            setClipNameDraft(event.target.value)
                          }
                          onBlur={(event) => setClipName(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter")
                              event.currentTarget.blur();
                          }}
                        />
                      </label>
                      <div className="gs-toggle-field">
                        <span className="gs-field-label" aria-hidden="true">길이</span>
                        <div className="ui-seg" role="group" aria-label="길이 프리셋">
                          {[2, 3, 5, 10].map((seconds) => (
                            <button type="button" key={seconds} aria-pressed={Number(settings.duration ?? 2) === seconds}
                              onClick={() => setting("duration", seconds)}>{seconds}초</button>
                          ))}
                        </div>
                      </div>
                      <SegSelect label="프레임" selectLabel="3D 프레임 속도"
                        value={String(settings.fps ?? 30)}
                        onPick={(value) => setting("fps", Number(value))}
                        options={[24, 30, 60].map((fps) => ({ value: String(fps), label: `${fps} fps` }))} />
                      <label className="ui-switch">
                        <input
                          type="checkbox"
                          checked={settings.loop === true}
                          onChange={(event) =>
                            setting("loop", event.target.checked)
                          }
                        />
                        반복 동작
                      </label>
                      {taskId === "N02" && (
                        <>
                          <label>
                            영상 입력 원본
                            <select
                              aria-label="영상 입력 원본"
                              value={String(
                                settings.motionSourceVersionId ?? "",
                              )}
                              onChange={(event) => {
                                setting(
                                  "motionSourceVersionId",
                                  event.target.value,
                                );
                                const v = videoSources.find(
                                  (v) => v.id === event.target.value,
                                );
                                setting(
                                  "motionSourcePath",
                                  v?.files.find((f) => /\.png$/i.test(f.path))
                                    ?.path ?? "",
                                );
                              }}
                            >
                              <option value="">채택한 측면 PNG 선택</option>
                              {videoSources.map((v) => (
                                <option key={v.id} value={v.id}>
                                  {v.label}
                                </option>
                              ))}
                            </select>
                          </label>
                          <SegSelect label="측면 방향" selectLabel="영상 측면 방향"
                            value={String(settings.motionSourceView ?? "left")}
                            onPick={(value) => setting("motionSourceView", value)}
                            options={[{ value: "left", label: "왼쪽" }, { value: "right", label: "오른쪽" }]} />
                          <label>
                            사용할 이미지
                            <select
                              aria-label="영상 원본 파일"
                              value={String(settings.motionSourcePath ?? "")}
                              onChange={(event) =>
                                setting("motionSourcePath", event.target.value)
                              }
                            >
                              <option value="">이미지 파일 선택</option>
                              {videoSources
                                .find(
                                  (v) =>
                                    v.id === settings.motionSourceVersionId,
                                )
                                ?.files.filter((f) => /\.png$/i.test(f.path))
                                .map((f) => (
                                  <option key={f.path} value={f.path}>
                                    {fileName(f.path)}
                                  </option>
                                ))}
                            </select>
                          </label>
                          <p className="gs-fine" title="Runway · 720p · 16:9">생성 전 비용 확인</p>
                        </>
                      )}
                    </div>
                  )}
                  {taskId === "N10" && (
                    <div className="gs-multiview" data-testid="graphics-retarget">
                      <h3>옮길 동작</h3>
                      {([["retargetMotionVersionId", retargetSlots.motion, "동작 파일", "FBX · GLB · BLEND 선택"],
                        ["retargetReferenceVersionId", retargetSlots.reference, "기준 캐릭터 (선택)", "없음"]] as const).map(([key, slot, label, empty]) => (
                        <label key={key}>
                          {label}
                          <select aria-label={label} value={String(settings[key] ?? "")} disabled={disabled} onChange={(event) => setting(key, event.target.value)}>
                            <option value="">{empty}</option>
                            {retargetFiles(slot).map((version) => <option key={version.id} value={version.id}>{version.label}</option>)}
                          </select>
                          <button type="button" data-testid={`graphics-import-${slot}`} disabled={disabled} onClick={() => void importRetarget(slot, key)}>파일 가져오기</button>
                        </label>
                      ))}
                      <p className="gs-fine" title="동작만 담긴 파일은 첫 프레임이 기본 자세로 저장된 경우가 많습니다. 같은 뼈 이름의 캐릭터 파일을 고르면 정확한 기본 자세를 사용합니다.">동작만 담긴 파일이면 그 동작의 원래 캐릭터도 고르세요</p>
                      <label>
                        클립 이름
                        <input aria-label="클립 이름" value={clipNameDraft} placeholder="Walk" onChange={(event) => setClipNameDraft(event.target.value)}
                          onBlur={(event) => setClipName(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} />
                      </label>
                      <SegSelect label="프레임" selectLabel="3D 프레임 속도" value={String(settings.fps ?? 30)} onPick={(value) => setting("fps", Number(value))}
                        options={[24, 30, 60].map((fps) => ({ value: String(fps), label: `${fps} fps` }))} />
                      <label className="ui-switch"><input type="checkbox" checked={settings.loop === true} onChange={(event) => setting("loop", event.target.checked)} />반복 동작</label>
                    </div>
                  )}
                  {taskId === "N01" && (
                    <SegSelect label="좌우 축" selectLabel="모델 좌우 축"
                      value={String(settings.motionSourceAxis ?? "X")}
                      onPick={(value) => setting("motionSourceAxis", value)}
                      options={[
                        { value: "X", label: "X축", selectText: "X축 기준 좌·우" },
                        { value: "Y", label: "Y축", selectText: "Y축 기준 좌·우" },
                      ]} />
                  )}
                  {["R01", "R02", "R03"].includes(taskId) && !animalRig && (
                    <fieldset className="gs-chip-field gs-multiview">
                      <legend>리깅할 부위</legend>
                      <div className="ui-chips">
                        {[
                          ["rigEars", "귀"],
                          ["rigTail", "꼬리"],
                          ["rigHair", "머리카락"],
                          ["rigClothing", "옷"],
                          ["rigWings", "날개"],
                          ["rigAccessories", "장비·소품"],
                        ].map(([key, label]) => (
                          <label key={key}>
                            <input
                              type="checkbox"
                              checked={settings[key] === true}
                              onChange={(event) =>
                                setting(key, event.target.checked)
                              }
                            />
                            {label}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}
                  {usesModelMultiview(activeTask.id, settings) && (
                    <div className="gs-multiview">
                      <h3>네 방향 입력</h3>
                      <div className="gs-settings-grid">
                        {directions.map(([value, label]) => (
                          <label key={value}>
                            {label} 원본
                            <select
                              aria-label={`${label} 원본`}
                              value={String(
                                settings[`${value}VersionId`] ?? "",
                              )}
                              onChange={(event) =>
                                setting(`${value}VersionId`, event.target.value)
                              }
                            >
                              <option value="">이미지 선택</option>
                              {imageVersions.map((version) => (
                                <option value={version.id} key={version.id}>
                                  {
                                    workspace?.objects.find(
                                      (item) => item.id === version.objectId,
                                    )?.name
                                  }{" "}
                                  / {version.label}
                                </option>
                              ))}
                            </select>
                          </label>
                        ))}
                      </div>
                      {multiviewProblem && (
                        <p className="gs-warning">{multiviewProblem}</p>
                      )}
                    </div>
                  )}
                  {multipleOutputs &&
                    !(
                      stage === "model" &&
                      creationCompositionStrategy(creation) === "independent-parts"
                    ) && (
                      <div className="gs-toggle-field">
                        <span className="gs-field-label" aria-hidden="true">{taskId === "I07" ? "방향별 후보" : "후보"}</span>
                        <div className="ui-seg" role="group" aria-label="후보 수">
                          {[1, 2, 3, 4].map((n) => (
                            <button type="button" key={n} aria-pressed={Number(settings.count ?? 1) === n}
                              onClick={() => setting("count", n)}>{n}개</button>
                          ))}
                        </div>
                        <input
                          aria-label="후보 개수"
                          className="gs-visually-hidden"
                          tabIndex={-1}
                          type="number"
                          min={1}
                          max={4}
                          value={String(settings.count ?? 1)}
                          onChange={(event) =>
                            setting("count", Number(event.target.value))
                          }
                        />
                      </div>
                    )}
                  {stage === "surface" &&
                    settings.surfaceOperation !== "uv" && (
                      <SegSelect label="텍스처 품질" selectLabel="텍스처 해상도"
                        value={String(settings.textureSize ?? 4096)}
                        onPick={(value) => setting("textureSize", Number(value))}
                        extraOptions={settings.textureSize !== undefined && ![2048, 4096, 8192].includes(Number(settings.textureSize))
                          ? [{ value: String(settings.textureSize), label: `${String(settings.textureSize)}px`, selectText: `${String(settings.textureSize)}px · 저장된 설정 (현재 API 미지원)` }] : undefined}
                        options={[
                          { value: "2048", label: "2K", selectText: "Standard · 2K 목표" },
                          { value: "4096", label: "4K", selectText: "Detailed · 4K 목표" },
                          { value: "8192", label: "8K", selectText: "Extreme · 8K" },
                        ]} />
                    )}
                  {stage === "unity" && (
                    <SegSelect label="형식" selectLabel="출력 형식"
                      value={String(settings.exportFormat ?? "both")}
                      onPick={(value) => setting("exportFormat", value)}
                      options={[
                        { value: "both", label: autoRigFileExport ? "FBX + 검사용 GLB" : "FBX + GLB", selectText: autoRigFileExport ? 'FBX + 변형 검사용 GLB' : 'FBX + GLB' },
                        { value: "fbx", label: "FBX만", selectText: "FBX" },
                        { value: "glb", label: "GLB만", disabled: autoRigFileExport, selectText: autoRigFileExport ? 'GLB만 · 자동 리그는 지원하지 않음' : 'GLB' },
                      ]} />
                  )}
                  {["model", "unity"].includes(stage) && <GraphicsSizePanel key={object.id} value={creation.physicalSize} bounds={!shownVersion?.slot.startsWith("part-") && shownVersion?.files.some(file => /\.glb$/i.test(file.path)) ? modelBounds : undefined} restricted={object.kind === "character" || Boolean(modelBounds?.hasSkin || modelBounds?.hasMorph || modelBounds?.hasAnimation)} disabled={disabled || active} onValidityChange={setSizeInputsValid} onChange={physicalSize => setCreation(current => ({ ...current, physicalSize }))} onSave={() => void run({ kind: "update-object", objectId: object.id, patch: { creation } }, "크기 설정을 저장했습니다. 새 생성은 없습니다.")} onApply={creation.attributes.composition !== "parts" && (object.accepted["model:main"] || object.accepted["rig:main"]) ? () => void prepareSizeCopy() : undefined} />}
                  {modelProblem && (
                    <p role="alert" className="gs-warning">
                      {modelProblem}
                    </p>
                  )}
                  {active && (
                    <p className="gs-warning">진행 중인 작업이 있습니다.</p>
                  )}
                  <details className="gs-import-details">
                    <summary>이미 가진 이미지 · 모델 · 동작 가져오기</summary>
                    <label htmlFor="gs-import-role">가져올 자료의 역할</label>
                    <div className="gs-import-row">
                      <select
                        id="gs-import-role"
                        value={importRole}
                        onChange={(event) =>
                          setImportRole(event.target.value as GraphicsRole)
                        }
                      >
                        {Object.entries(roles).map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                      <button
                        data-testid="graphics-import"
                        disabled={disabled}
                        onClick={() => void importSource()}
                      >
                        <FolderInput size={14} /> 파일 가져오기
                      </button>
                    </div>
                    {['model', 'material', 'rig', 'unity'].includes(importRole) && <p className="gs-fine" data-testid="graphics-import-model-help" title="3D 파일은 하나씩 별도 후보가 됩니다. 이미지·MTL은 같은 폴더에서 함께 선택하세요.">텍스처 이미지는 모델과 함께 선택하세요</p>}
                    {["animation", "motion-reference"].includes(importRole) && (
                      <label>
                        {importRole === "animation"
                          ? "가져올 원본의 Action 이름"
                          : "영상이 참조할 클립 이름"}
                        <input
                          aria-label={
                            importRole === "animation"
                              ? "가져올 Action 이름"
                              : "영상 참조 클립 이름"
                          }
                          placeholder="Idle"
                          value={clipNameDraft}
                          onChange={(event) =>
                            setClipNameDraft(event.target.value)
                          }
                          onBlur={(event) => setClipName(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter")
                              event.currentTarget.blur();
                          }}
                        />
                        <span className="gs-fine" title={importRole === "animation"
                            ? "편집 가능한 .blend 원본의 정확한 Action 이름을 적으세요. 이 이름의 클립으로 보관하며, 수정 전에 실제 Action 존재를 검사합니다."
                            : "실제 영상 원본을 이 클립의 동작 참조로 보관합니다. 가져온 뒤 내용을 확인하고 채택해야 3D 동작에 사용합니다."}>
                          {importRole === "animation" ? ".blend의 Action 이름 그대로" : "가져온 뒤 확인하고 채택"}
                        </span>
                      </label>
                    )}
                  </details>
                    </>}
                    advanced={<>
                  <label htmlFor="gs-instruction">
                    이 단계 추가 지시 · 선택지에 없는 내용
                  </label>
                  <textarea
                    id="gs-instruction"
                    rows={4}
                    placeholder={
                      object.kind === "weapon"
                        ? "예: 연결한 캐릭터의 문양과 색을 살린 대검. 캐릭터 원본은 유지."
                        : "바꿀 부분과 유지할 부분을 적어 주세요."
                    }
                    value={instruction}
                    disabled={!instructionUse.used}
                    aria-describedby={instructionUse.note ? "gs-instruction-note" : undefined}
                    onChange={(event) => setInstruction(event.target.value)}
                    maxLength={12000}
                  />
                  {instructionUse.note && <small id="gs-instruction-note" className="gs-fine">{instructionUse.note}</small>}
                  {motionTask && (
                    <>
                      <label>
                        동작 길이 (초)
                        <input
                          aria-label="동작 길이"
                          type="number"
                          min={1}
                          max={taskId === "N02" ? 10 : 30}
                          value={String(settings.duration ?? 2)}
                          onChange={(event) =>
                            setting("duration", Number(event.target.value))
                          }
                        />
                      </label>
                      <label>
                        기존 클립 설정 불러오기
                        <select
                          aria-label="기존 클립 설정"
                          value={String(settings.clipName ?? "")}
                          onChange={(event) => setClipName(event.target.value)}
                        >
                          {[
                            ...new Set([
                              String(settings.clipName ?? ""),
                              ...Object.keys(creation.clipSettings ?? {}),
                              ...versions
                                .filter((version) =>
                                  ["animation", "motion-reference"].includes(
                                    version.role,
                                  ),
                                )
                                .map((version) => version.slot),
                            ]),
                          ]
                            .filter(Boolean)
                            .map((name) => (
                              <option key={name} value={name}>
                                {name}
                              </option>
                            ))}
                        </select>
                      </label>
                    </>
                  )}
                  <section className="gs-execution-detail" aria-label="제작 기능">
                    <h4>제작 기능 <span className={`gs-tag gs-${activeTask.status}`}>{statusLabels[activeTask.status]}</span></h4>
                    <div className="gs-task-heading" title={[activeTask.id, `입력: ${activeTask.inputs}`, `확인할 결과: ${activeTask.output}`, activeTask.reason].filter(Boolean).join('\n')}>
                      <h3>{activeTask.name}</h3>
                    </div>
                    {activeTask.status === 'planned' && activeTask.reason && (
                      <p className="gs-capability-reason">
                        {activeTask.reason}
                      </p>
                    )}
                  </section>
                  <section className="gs-request-summary" aria-label="실행 정보"><h4>실행 정보</h4>{executionSummary}</section>
                  <section className="gs-request-summary" aria-label="설정 저장"><h4>설정 저장</h4>{optionsSummary}</section>
                    </>}
                  />
                    </section>
                    </>}
                    {referencesPanel}
                    {diagnosticsPanel}
                  </div>
                  {useAutoRig ? <footer className="gs-guide-footer"><div className="gs-auto-rig-primary" ref={setAutoRigFooterHost} /><button type="button" onClick={openImportPanel}>기존 모델·리그 가져오기</button></footer> : guideFooter}
                </aside>
              </div>

            </>
          )}

          {!object && diagnosticsPanel}
        </main>
      </div>
      {(legacyPreview || unlinkObject) && (
        <dialog
          ref={legacyDialog}
          className="gs-aux-dialog gs-legacy-dialog"
          aria-label={
            legacyPreview ? "연결할 기존 자료 선택" : "기존 오브젝트 연결 해제"
          }
          onCancel={(event) => {
            event.preventDefault();
            closeLegacyDialog();
          }}
          onClick={(event) => {
            if (!pending && isBackdropClick(event)) closeLegacyDialog();
          }}
        >
          <header>
            <h2>
              {legacyPreview
                ? "연결할 기존 자료 선택"
                : "기존 오브젝트 연결 해제"}
            </h2>
            <button autoFocus disabled={pending} onClick={closeLegacyDialog}>
              <X size={15} /> 취소
            </button>
          </header>
          <div className="gs-aux-body">

            {error && (
              <p className="gs-error" role="alert">
                {error}
              </p>
            )}
            {legacyPreview ? (
              <>
                <p>
                  현재 프로젝트 ‘{project.name}’에 저장된 기존 자료입니다.
                  선택한 자료를 ‘{legacyPreview.objectName}’ 오브젝트에
                  연결합니다.
                </p>
                <p className="gs-muted">
                  원본 파일은 그대로 보관하며, 연결 후 사용할 버전을 직접 채택할
                  수 있습니다.
                </p>
                {!legacyPreview.versions.length && (
                  <p>
                    새로 연결할 수 있는 자료가 없습니다. 이미 연결했거나 원본
                    파일을 확인할 수 없는 자료는 제외됩니다.
                  </p>
                )}
                <div className="gs-legacy-candidates">
                  {legacyPreview.versions.map((version) => {
                    const thumbnail = version.files.find((file) =>
                      /\.(png|jpe?g|webp)$/i.test(file.path),
                    );
                    return (
                      <label className="gs-legacy-candidate" key={version.id}>
                        <input
                          type="checkbox"
                          aria-label={`${version.label} 연결`}
                          disabled={disabled}
                          checked={legacySelection.includes(version.id)}
                          onChange={(event) =>
                            setLegacySelection((current) =>
                              event.target.checked
                                ? [...current, version.id]
                                : current.filter((id) => id !== version.id),
                            )
                          }
                        />
                        {thumbnail && (
                          <img
                            alt={version.label}
                            src={window.desktop.assetUrl(
                              project.id,
                              thumbnail.path,
                            )}
                          />
                        )}
                        <span>
                          <strong>{version.label}</strong>
                          <small>
                            {roles[version.role]} · {version.files.length}개
                            파일 · {stamp(version.createdAt)}
                          </small>
                          {version.files.map((file) => (
                            <small className="gs-file-path" key={file.path}>
                              {file.path}
                            </small>
                          ))}
                        </span>
                      </label>
                    );
                  })}
                </div>
                {legacySelection.length > 0 && (
                  <button
                    type="button"
                    className="gs-quiet-action"
                    disabled={disabled}
                    onClick={() => setLegacySelection([])}
                  >
                    전체 해제
                  </button>
                )}
                <button
                  className="gs-primary"
                  data-testid="graphics-confirm-legacy-link"
                  disabled={disabled || !legacySelection.length}
                  onClick={async () => {
                    if (
                      await run(
                        {
                          kind: "import-legacy",
                          versionIds: legacySelection,
                          fingerprint: legacyPreview.fingerprint,
                        },
                        "선택한 기존 자료를 연결했습니다.",
                      )
                    )
                      setLegacyPreview(undefined);
                  }}
                >
                  선택한 {legacySelection.length}개 자료 연결
                </button>
              </>
            ) : (
              unlinkObject && (
                <>
                  <strong>{unlinkObject.name}</strong>
                  <p>
                    이 오브젝트와 연결된{" "}
                    {workspace?.versions.filter(
                      (version) => version.objectId === unlinkObject.id,
                    ).length ?? 0}
                    개 버전을 현재 제작실 목록에서 제거합니다.
                  </p>
                  <p>
                    원본 파일과 기존 프로젝트의 작업 기록은 보관됩니다. 필요하면
                    기존 프로젝트 자료 연결에서 다시 선택할 수 있습니다.
                  </p>
                  {unlinkProblem && (
                    <p className="gs-warning" role="alert">
                      {unlinkProblem}
                    </p>
                  )}
                  <button
                    data-testid="graphics-confirm-legacy-unlink"
                    disabled={disabled || !!unlinkProblem}
                    onClick={async () => {
                      if (
                        await run(
                          { kind: "unlink-legacy", objectId: unlinkObject.id },
                          "기존 오브젝트의 연결을 해제했습니다. 원본 자료는 보관됩니다.",
                        )
                      )
                        setUnlinkObjectId(undefined);
                    }}
                  >
                    이 오브젝트 연결 해제
                  </button>
                </>
              )
            )}
          </div>
        </dialog>
      )}
      {auxiliary && (
        <dialog
          ref={auxiliaryDialog}
          className="gs-aux-dialog"
          aria-label={auxiliary === "storage" ? "저장 공간 현황" : auxiliary === "history" ? "작업 기록" : "기능 지원 현황"}
          onCancel={(event) => {
            event.preventDefault();
            setAuxiliary(undefined);
          }}
          onClick={(event) => {
            if (event.target === event.currentTarget) setAuxiliary(undefined);
          }}
        >
          <header>
            <h2>{auxiliary === "storage" ? "저장 공간 현황" : auxiliary === "history" ? "작업 기록" : "기능 지원 현황"}</h2>
            <button
              autoFocus
              aria-label="보조 화면 닫기"
              onClick={() => setAuxiliary(undefined)}
            >
              <X size={15} /> 닫기
            </button>
          </header>
          <div className="gs-aux-body">
            {auxiliary === "storage" && <GraphicsStoragePanel onAction={onAction} />}
            {auxiliary === "support" && notice && (
              <p className="gs-notice" role="status">
                {notice}
              </p>
            )}
            {auxiliary === "support" && (
              <section className="gs-catalog">
                <div className="gs-section-title">
                  <h2>제작 기능 지원 현황</h2>
                  <span>
                    {filteredTasks.length} / {graphicsCatalog.length}
                  </span>
                </div>
                <div className="gs-availability" aria-label="작업 지원 범위">
                  <span>
                    <b className="gs-tag gs-ready">
                      사용 가능 {availabilityCounts.ready}
                    </b>{" "}
                    표시된 로컬 지원 범위 검증
                  </span>
                  <span>
                    <b className="gs-tag gs-unverified">
                      실제 검증 전 {availabilityCounts.unverified}
                    </b>{" "}
                    실행 경로 연결 · 실제 생성 품질 미검증
                  </span>
                  <span>
                    <b className="gs-tag gs-planned">
                      미구현 {availabilityCounts.planned}
                    </b>{" "}
                    실행 불가 · 후속 구현 범위
                  </span>
                </div>
                <div className="gs-catalog-tools">
                  <div
                    className="gs-tabs"
                    role="tablist"
                    aria-label="작업 목록"
                  >
                    {(
                      [
                        ["all", "전체"],
                        ["recommended", "추천"],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        role="tab"
                        key={value}
                        aria-selected={catalogTab === value}
                        onClick={() => setCatalogTab(value)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <label className="gs-search">
                    <Search size={15} />
                    <input
                      aria-label="작업 검색"
                      placeholder="이름, ID, 필요한 입력 검색"
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                    />
                  </label>
                </div>
                <p className="gs-fine">
                  제작은 위의 특징 선택과 단계별 버튼으로 진행합니다. 이 목록은
                  내부 기능의 실제 지원 상태를 보여줍니다. 2D·UI·VFX 제작은 후속
                  범위입니다.
                </p>
                <div className="gs-task-list" data-testid="graphics-task-list">
                  {filteredTasks.map((task) => (
                    <div
                      key={task.id}
                      className={`gs-task-row ${task.id === taskId ? "is-active" : ""}`}
                      data-task-id={task.id}
                    >
                      <button
                        className="gs-task-open"
                        onClick={() =>
                          setNotice(
                            `${task.name}: ${task.reason ?? task.output}`,
                          )
                        }
                      >
                        <span className="gs-task-id">{task.id}</span>
                        <span>
                          <strong>{task.name}</strong>
                          <small>
                            {task.group} · {task.inputs}
                          </small>
                        </span>
                      </button>
                      <span className={`gs-tag gs-${task.status}`}>
                        {statusLabels[task.status]}
                      </span>
                    </div>
                  ))}
                </div>
                {filteredTasks.length === 0 && (
                  <p className="gs-muted">조건에 맞는 작업이 없습니다.</p>
                )}
              </section>
            )}

            {auxiliary === "history" && object && (
              <section className="gs-history">
                <div className="gs-section-title">
                  <h2>작업 이력</h2>
                  <span>{objectTasks.length}</span>
                </div>
                {objectTasks.length === 0 && (
                  <p className="gs-muted">
                    아직 실행한 작업이 없습니다. 가져온 원본은 위 버전 목록에
                    보관됩니다.
                  </p>
                )}
                {[...objectTasks].reverse().map((task) => (
                  <details
                    key={task.id}
                    open={
                      task.status === "failed" ||
                      task.status === "submission_unknown"
                    }
                  >
                    <summary>
                      <span>
                        <strong>
                          {task.taskId} {findGraphicsTask(task.taskId)?.name}
                        </strong>
                        <small>
                          {stamp(task.createdAt)} ·{" "}
                          {task.localOnly ? "로컬 실행" : "외부 실행"}
                        </small>
                      </span>
                      <span
                        className={`gs-tag ${task.status === "failed" || task.status === "submission_unknown" ? "gs-warning" : ""}`}
                      >
                        {taskStatuses[task.status]}
                      </span>
                    </summary>
                    <p>{task.message}</p>
                    {task.errorCode && <code>{task.errorCode}</code>}
                    <p>
                      입력 {task.inputVersionIds.length}개 · 결과{" "}
                      {task.outputVersionIds.length}개 · 요청 {task.requestHash}
                    </p>
                    {task.instruction && <p>{task.instruction}</p>}
                    <p>실행 작업: {task.backendJobIds.join(", ") || "없음"}</p>
                    {task.runtimeApprovalHistory?.map((entry, index) => (
                      <p key={`${entry.id}-${index}`}>
                        도구 확인: {entry.title} ·{" "}
                        {
                          (
                            {
                              accepted: "허용",
                              declined: "거절",
                              cancelled: "취소",
                              interrupted: "중단",
                            } as const
                          )[entry.decision]
                        }{" "}
                        · {stamp(entry.answeredAt)}
                      </p>
                    ))}
                    {task.cost && (
                      <p>
                        기록된 비용: {task.cost.credits ?? "미확인"} 크레딧 ·{" "}
                        {task.cost.basis}
                      </p>
                    )}
                    {(["failed", "submission_unknown"].includes(task.status) || canCollectCancelled(task, project.jobs)) && (
                      <button
                        disabled={disabled}
                        data-testid={`graphics-history-recover-${task.id}`}
                        onClick={() =>
                          void run({ kind: "recover", taskId: task.id })
                        }
                      >
                        {recoveryLabel(task)}
                      </button>
                    )}
                    {task.status === "submission_unknown" && (
                      <button
                        disabled={disabled}
                        data-testid={`graphics-history-close-unknown-${task.id}`}
                        onClick={() => setCancelTaskId(task.id)}
                      >
                        확인했어요 · 닫기
                      </button>
                    )}
                    {task.status === "running" && (
                      <button
                        disabled={disabled}
                        onClick={() => setCancelTaskId(task.id)}
                      >
                        {remoteTask(task) ? '요청 취소' : '취소'}
                      </button>
                    )}
                  </details>
                ))}
              </section>
            )}
          </div>
        </dialog>
      )}
      {newObjectOpen && (
        <dialog ref={newObjectDialog} className="gs-new-object-dialog" data-testid="graphics-create-dialog" aria-labelledby="gs-new-object-title" aria-describedby="gs-new-object-description"
          onCancel={event => { event.preventDefault(); closeNewObject(); }}
          onClick={event => { if (!pending && isBackdropClick(event)) closeNewObject(); }}>
          <form onSubmit={createObject} aria-busy={pending}>
            <header>
              <div><h2 id="gs-new-object-title">새 오브젝트 만들기</h2><p id="gs-new-object-description">대상과 이름만 정합니다.</p>{styleGuideSummary(workspace?.styleGuide) && <p className="gs-style-note" data-testid="graphics-new-object-style">프로젝트 스타일 적용 · {styleGuideSummary(workspace?.styleGuide)}</p>}</div>
              <button type="button" aria-label="새 오브젝트 닫기" disabled={pending} onClick={closeNewObject}><X size={20} /></button>
            </header>
            <div className="gs-new-object-body">
              <CreationSubjectChooser variant="cards" value={newSubject} disabled={disabled} onChange={id => {
                setNewSubject(id);
                if (!newName || newName === creationSubjects.find(item => item.id === newSubject)?.label) setNewName(creationSubjects.find(item => item.id === id)?.label ?? '');
              }} />
              <div className="gs-new-object-name"><label htmlFor="gs-object-name">3. 이름</label><input id="gs-object-name" aria-label="이름" placeholder="예: 기사 대검" value={newName} disabled={disabled} onChange={event => setNewName(event.target.value)} maxLength={100} /></div>
            </div>
            <footer>
              <div><p>{newSubject ? `선택: ${creationSubjects.find(item => item.id === newSubject)?.label}` : '만들 대상을 선택하세요.'}</p>{newObjectError && <p role="alert" className="gs-error">{newObjectError}</p>}</div>
              <div className="gs-new-object-buttons"><button type="button" disabled={pending} onClick={closeNewObject}>취소</button><button type="submit" className="gs-primary" disabled={disabled || !newName.trim() || !newSubject}>{pending ? <><LoaderCircle size={16} className="gs-spin" /> 만드는 중…</> : <><FilePlus2 size={16} /> 오브젝트 만들기</>}</button></div>
            </footer>
          </form>
        </dialog>
      )}
      {/* [↻ 다시 만들기]: one confirm step, then the normal prepare → cost card. Nothing is generated or charged here. */}
      {styleGuideOpen && workspace && <StyleGuideDialog projectId={project.id} workspace={workspace} disabled={disabled} onClose={() => setStyleGuideOpen(false)}
        onSave={async styleGuide => {
          const previous = workspace.styleGuide ?? null;
          if (!await run({ kind: 'set-style-guide', styleGuide }, styleGuide ? '스타일 가이드를 저장했어요. 새로 만드는 결과부터 적용돼요.' : undefined)) return false;
          undoToast.show(styleGuide ? '스타일 가이드를 저장했어요' : '스타일 가이드를 해제했어요', () => run({ kind: 'set-style-guide', styleGuide: previous }));
          return true;
        }} />}
      <dialog ref={cancelDialog} className="gs-unity-target-dialog gs-remake-dialog" aria-labelledby="gs-cancel-title" data-testid="graphics-cancel-dialog"
        onCancel={event => { event.preventDefault(); setCancelTaskId(undefined); }}
        onClick={event => { if (event.target === event.currentTarget) setCancelTaskId(undefined); }}>
        {(() => { const task = workspace?.tasks.find(item => item.id === cancelTaskId); if (!task) return null; const remote = remoteTask(task), unknown = task.status === 'submission_unknown'; return <form onSubmit={event => event.preventDefault()}>
          <header><h2 id="gs-cancel-title">{unknown ? '이 요청을 닫을까요?' : remote ? '요청을 취소할까요?' : '만들기를 취소할까요?'}</h2><button type="button" aria-label="취소 확인 닫기" onClick={() => setCancelTaskId(undefined)}><X size={18} /></button></header>
          <p>{unknown ? '결과를 알 수 없어 다른 작업을 막고 있던 요청이에요. 서비스 화면에서 제출 여부를 먼저 확인하세요. 닫아도 이미 청구된 비용은 취소되지 않고, 다시 만들면 비용이 또 들 수 있어요. 기록은 남아요.' : remote ? '앱의 요청 추적을 멈춰요. 이미 시작된 원격 처리와 청구된 비용은 취소되지 않을 수 있어요.' : '이미 쓴 사용량은 돌아오지 않아요. 만든 결과와 기록은 그대로 남아요.'}</p>
          <footer><button type="button" onClick={() => setCancelTaskId(undefined)}>{unknown ? '그대로 두기' : '계속 만들기'}</button><button type="button" className="gs-danger" data-testid="graphics-cancel-confirm" disabled={disabled} onClick={() => { const id = task.id; setCancelTaskId(undefined); void run({ kind: 'cancel', taskId: id }, unknown ? '요청을 닫았어요. 기록은 남아 있어요.' : remote ? '요청을 취소했어요. 이미 제출했다면 작업 기록의 "결과 가져오기"로 나중에 받을 수 있어요.' : '만들기를 취소했어요.'); }}>{unknown ? '닫기' : remote ? '요청 취소하기' : '취소하기'}</button></footer>
        </form>; })()}
      </dialog>
      <dialog ref={remakeDialog} className="gs-unity-target-dialog gs-remake-dialog" aria-labelledby="gs-remake-title" data-testid="graphics-remake-dialog"
        onCancel={event => { event.preventDefault(); setRemakeOpen(false); }} onClick={event => { if (isBackdropClick(event)) setRemakeOpen(false); }}>
        {remakeOpen && <div>
          <header><h2 id="gs-remake-title">다시 만들기</h2><button type="button" aria-label="다시 만들기 닫기" onClick={() => setRemakeOpen(false)}><X size={18} aria-hidden="true" /></button></header>
          <p>지금 설정으로 새 후보를 만들어요. 지금 후보는 그대로 남아요.</p>
          <p className="gs-remake-cost"><b>실행 전에 비용을 먼저 보여 드려요.</b></p>
          {prepareDisabled && <p role="alert" className="gs-remake-problem">{readyProblem || journey?.inputReadiness.problems[0]?.reason || (active ? '진행 중인 작업이 끝난 뒤 만들 수 있어요.' : '현재 설정을 확인하세요.')}</p>}
          <footer>
            <button type="button" data-testid="graphics-remake-cancel" onClick={() => setRemakeOpen(false)}>취소</button>
            <button type="button" className="gs-primary" data-testid="graphics-remake-confirm" disabled={prepareDisabled} onClick={() => { setRemakeOpen(false); void prepare(); }}>비용 확인으로 <ArrowRight size={16} aria-hidden="true" /></button>
          </footer>
        </div>}
      </dialog>
      {/* 오브젝트 삭제: 휴지통으로 옮기기. 파일·버전·기록은 남고 되살릴 수 있다. */}
      <dialog ref={trashDialog} className="gs-unity-target-dialog gs-remake-dialog gs-trash-dialog" aria-labelledby="gs-trash-title" data-testid="graphics-object-delete-dialog"
        onCancel={event => { event.preventDefault(); if (!pending) setTrashObjectId(undefined); }} onClick={event => { if (!pending && isBackdropClick(event)) setTrashObjectId(undefined); }}>
        {trashObject_ && <div>
          <header><h2 id="gs-trash-title">오브젝트 삭제</h2><button type="button" aria-label="삭제 닫기" disabled={pending} onClick={() => setTrashObjectId(undefined)}><X size={18} aria-hidden="true" /></button></header>
          <p><b>‘{trashObject_.name}’</b>을(를) 휴지통으로 옮겨요.</p>
          <p className="gs-trash-note">만든 파일과 기록은 지워지지 않아요. 위쪽 휴지통에서 되살릴 수 있어요.</p>
          {trashProblem && <p role="alert" className="gs-remake-problem">{trashProblem}</p>}
          <footer>
            <button type="button" disabled={pending} data-testid="graphics-object-delete-cancel" onClick={() => setTrashObjectId(undefined)}>취소</button>
            <button type="button" className="gs-danger" data-testid="graphics-object-delete-confirm" disabled={disabled || !!trashProblem} onClick={() => void trashObject(trashObject_.id)}><Trash2 size={16} aria-hidden="true" /> 삭제</button>
          </footer>
        </div>}
      </dialog>
      <dialog ref={emptyTrashDialog} className="gs-unity-target-dialog gs-remake-dialog gs-trash-dialog" aria-labelledby="gs-empty-trash-title" data-testid="graphics-object-trash-empty-dialog"
        onCancel={event => { event.preventDefault(); if (!pending) setEmptyTrashOpen(false); }} onClick={event => { if (!pending && isBackdropClick(event)) setEmptyTrashOpen(false); }}>
        {emptyTrashOpen && <div>
          <header><h2 id="gs-empty-trash-title">휴지통 비우기</h2><button type="button" aria-label="휴지통 비우기 닫기" disabled={pending} onClick={() => setEmptyTrashOpen(false)}><X size={18} aria-hidden="true" /></button></header>
          <p>오브젝트 <b>{trashedObjects.length}개</b>와 그 결과 파일을 영구히 지워요. <b>되돌릴 수 없어요.</b></p>
          <ul className="gs-trash-names">{trashedObjects.slice(0, 6).map(item => <li key={item.id} title={item.name}>{item.name}</li>)}{trashedObjects.length > 6 && <li>외 {trashedObjects.length - 6}개</li>}</ul>
          <p className="gs-trash-note">쓴 비용 기록과 Unity로 보낸 파일은 남아요.</p>
          {error && <p role="alert" className="gs-remake-problem">{error}</p>}
          <footer>
            <button type="button" disabled={pending} data-testid="graphics-object-trash-empty-cancel" onClick={() => setEmptyTrashOpen(false)}>취소</button>
            <button type="button" className="gs-danger" data-testid="graphics-object-trash-empty-confirm" disabled={disabled || !trashedObjects.length} onClick={() => void emptyTrash()}><Trash2 size={16} aria-hidden="true" /> 영구 삭제</button>
          </footer>
        </div>}
      </dialog>
      <UndoToast toast={undoToast.toast} onClose={undoToast.close} />
      <dialog ref={unityTargetDialog} className="gs-unity-target-dialog" aria-label="Unity 프로젝트 변경" onCancel={event=>{event.preventDefault();if(!pending)setUnityTargetOpen(false);}} onClick={event=>{if(!pending&&isBackdropClick(event))setUnityTargetOpen(false);}}>
        <form onSubmit={event=>void saveUnityTarget(event)}>
          <header><h2>Unity 프로젝트 변경</h2><button type="button" aria-label="Unity 프로젝트 변경 닫기" disabled={pending} onClick={()=>setUnityTargetOpen(false)}><X size={18}/></button></header>
          <p>Assets, Packages, ProjectSettings가 있는 Unity 프로젝트 폴더를 고르거나 입력하세요. 저장하면 폴더 정보를 검사하고 이 제작 프로젝트의 전달 대상으로 설정합니다.</p>
          <label htmlFor="gs-unity-target-path">새 Unity 프로젝트 경로</label>
          <div className="gs-unity-target-row">
            <input id="gs-unity-target-path" autoFocus value={unityTargetDraft} disabled={unityTargetLocked} onChange={event=>setUnityTargetDraft(event.target.value)} />
            <button type="button" data-testid="graphics-unity-target-browse" disabled={unityTargetLocked} onClick={()=>void browseUnityTarget()}>폴더 선택</button>
          </div>
          <small>저장 전까지 현재 대상은 유지됩니다. 파일 전달·생성·Play는 시작하지 않습니다.</small>
          {unityTargetError && <p role="alert" className="gs-error">{unityTargetError}</p>}
          <footer><button type="button" disabled={pending} onClick={()=>setUnityTargetOpen(false)}>취소</button><button type="submit" className="gs-primary" disabled={unityTargetLocked || !unityTargetDraft.trim()}>{pending ? '대상 확인 중…' : '검사하고 저장'}</button></footer>
        </form>
      </dialog>
      {focusedImage && (
        <dialog
          ref={imageDialog}
          className="gs-image-overlay"
          aria-label={`${focusedImage.label} 원본 이미지`}
          onClick={(event) => {
            if (event.target === event.currentTarget)
              setFocusedImage(undefined);
          }}
          onCancel={(event) => {
            event.preventDefault();
            setFocusedImage(undefined);
          }}
        >
          <div className="gs-image-dialog">
            <header>
              <span>
                <strong>{focusedImage.label}</strong>
                <small>저장된 원본 이미지 · 화면에 맞춰 표시</small>
              </span>
              <button autoFocus onClick={() => setFocusedImage(undefined)}>
                이미지 닫기
              </button>
            </header>
            <img
              alt={focusedImage.label}
              src={window.desktop.assetUrl(project.id, focusedImage.path)}
            />
            <code>{focusedImage.path}</code>
          </div>
        </dialog>
      )}
    </section>
  );
}
