import type { CreationSpec } from './graphics-creation';
import type { WorkbenchRuntimeApproval, WorkbenchRuntimeAnswer } from './workbench';
/** App-owned Unity graphics tasks. Assets are immutable; acceptance never executes a task. */
export type GraphicsKind = "character" | "weapon" | "prop" | "environment" | "sprite" | "ui" | "vfx";
export type GraphicsRole = "design" | "model" | "material" | "rig" | "motion-reference" | "animation" | "unity";
export type GraphicsFile = { path: string; sha256: string; bytes: number; kind: string };
/** Viewport derivatives never substitute for a native production input. */
export function isGraphicsProductionFile(file: { kind: string }) { return file.kind !== 'preview'; }
export type AssetVersion = {
  id: string; objectId: string; role: GraphicsRole; slot: string; label: string;
  files: GraphicsFile[]; createdAt: string; sourceVersionIds: string[];
  provenance: { type: "import" | "legacy" | "local" | "codex" | "tripo" | "runway"; jobId?: string; remoteId?: string };
  preview?: string; warnings: string[];
  /** Local, hash-verified restoration after a service normalizes an individual part. */
  partSpace?: { schemaVersion: 1; sourceVersionId: string; providerVersionId: string; reportPath: string };
  /** Separate native working copy with stable part/mesh IDs; provider bytes remain immutable. */
  partSource?: { schemaVersion: 1; providerVersionId: string; reportPath: string };
  /** Explicit local recovery reuses existing material pixels; it does not generate texture detail. */
  surfaceRepair?: { schemaVersion: 1; providerVersionId: string; repairVersionId: string; originalVersionId: string; reportPath: string };
  externalRig?: import('./graphics-rig').ExternalRigMetadata;
  autoRig?: import('./graphics-auto-rig').AutoRigMetadata;
  planarRepair?: import('./graphics-planar').PlanarRepairProvenance;
  /** Analysis is review-only; repaired main and placed parts are adopted atomically. */
  contact?: import('./graphics-contact').GraphicsContactReview;
};
/** Imported formats are independent originals, never presumed equivalent exports. */
export function importedModelSourceFiles(version: AssetVersion): GraphicsFile[] {
  return version.files.filter(file => isGraphicsProductionFile(file) && /\.(blend|fbx|glb|obj|stl)$/i.test(file.path));
}
export function importedModelSourceProblem(version: AssetVersion): string | undefined {
  if (version.provenance.type === 'import' && importedModelSourceFiles(version).length > 1)
    return '여러 3D 원본이 한 가져오기 버전에 묶여 있습니다. 사용할 3D 원본 하나와 필요한 동반 이미지만 다시 가져오세요.';
}
export type UnityTargetProfile = {
  id: string; projectPath: string; unityVersion: string;
  pipeline: "urp" | "hdrp" | "builtin" | "unknown"; platform: "pc";
  packages: Record<string, string>; inspectedAt: string; fingerprint: string; warnings: string[];
  fingerprintVersion?: 2;
  /** Only for exact legacy reads; never a canonicalized legacy fallback. */
  legacyRawFingerprint?: string;
  activeColorSpace?: 'gamma'|'linear';
  profilePolicy?: import('./graphics-unity-profile').UnityTargetProfilePolicy;
};
/** Frozen settings from the exact accepted animation's producing task, never current object controls. */
export type UnityClipSettings = { versionId: string; name: string; loop: boolean; rootMotion: boolean; fps: number };
export type UnityDelivery = {
  id: string; objectId: string; versionIds: string[]; profileFingerprint: string;
  /** Content identity stays stable; a cancelled request may have an explicitly approved new attempt. */
  contentId?: string; approvedTaskId?: string; retryOf?: string;
  converterVersion: string; createdAt: string; destination: string;
  status: "queued" | "imported" | "failed" | "conflict";
  files: GraphicsFile[]; guid?: string; prefabPath?: string; userPrefabPath?: string;
  warnings: string[]; errors: string[]; playbackVerified: boolean;
  rig?: import('./graphics-rig').UnityRigReceipt;
};
export type GraphicsObject = {
  id: string; name: string; kind: GraphicsKind; createdAt: string;
  selectedTasks: string[]; instruction: string; settings: Record<string, string | number | boolean>;
  references: { versionId: string; role: "appearance" | "style" | "motion" | "dimensions" }[];
  accepted: Record<string, string>;
  creation?: CreationSpec;
  /** Candidates the user set aside (빼기). View-only: files, history and acceptance are untouched. */
  hiddenVersionIds?: string[];
  /** Set when the user moved the object to 휴지통 (삭제). View-only: files, versions and history stay; restorable. */
  trashedAt?: string;
};
export type GraphicsTaskDefinition = {
  id: string; name: string; group: string; inputs: string; output: string;
  executor: "local" | "tripo" | "codex-image" | "astra" | "runway" | "none";
  status: "ready" | "unverified" | "planned"; reason?: string;
};
export type GraphicsTask = {
  id: string; objectId: string; taskId: string; createdAt: string; updatedAt: string;
  status: "awaiting_approval" | "running" | "review" | "failed" | "cancelled" | "submission_unknown";
  inputVersionIds: string[]; settings: Record<string, string | number | boolean>;
  instruction: string; requestHash: string; outputVersionIds: string[];
  backendJobIds: string[]; quoteId?: string;
  cost?: { provider: string; credits: number | null; basis: string; expiresAt?: number };
  message: string; localOnly: boolean; errorCode?: string;
  usage?: unknown;
  /** Durable, independently registered candidate executions; never repeat them on recovery. */
  completedExecutions?: string[];
  derivativeRefreshRequested?: boolean;
  /** Explicit one-use local compatibility recovery of an already-authored contact procedure; never author again. */
  contactProcedureRecoveryRequested?: boolean;
  partSpaceRecoveryVersionId?: string;
  partSourceRecoveryVersionId?: string;
  surfaceRecoveryVersionId?: string;
  planarSelection?: import('./graphics-planar').PlanarSelection;
  /** Exact saved inspection used by this one local repair attempt, independent of later inspections. */
  planarInspection?: import('./graphics-planar').PlanarInspection;
  objectSnapshot?: Pick<GraphicsObject, "name" | "kind" | "references" | "accepted" | "creation">;
  targetProfile?: UnityTargetProfile;
  deliveryId?: string;
  unityClipSettings?: UnityClipSettings[];
  unityRigContract?: import('./graphics-rig').UnityRigContract;
  paidApproval?: { requestHash: string; provider: string; credits: number; approvedAt: string };
  /** A live tool permission/question, distinct from the frozen service-cost approval. */
  runtimeApproval?: WorkbenchRuntimeApproval & { requestedAt: string; executionId: string };
  /** Keep decisions without storing the user's form values or authentication data. */
  runtimeApprovalHistory?: { id: string; title: string; executionId: string; requestedAt: string; answeredAt: string; decision: "accepted" | "declined" | "cancelled" | "interrupted" }[];
};
export type GraphicsUsageAudit = {
  sampledJobs: number; measuredWorkers: number; missingWorkers: number; localExecutions: number;
  inputTokens: number; cachedInputTokens: number; uncachedInputTokens: number; outputTokens: number;
  findings: { severity: "info" | "warning"; message: string }[];
};
/**
 * Project-wide look shared by every object (optional, backward compatible).
 * Values are short ids; labels and prompt wording live in shared/graphics-creation.ts.
 */
export type ProjectStyleGuide = {
  /** fantasy | scifi | modern | historical | postapoc | horror | cute | custom */
  genre?: string;
  /** Same ids as the creation `style` option: stylized | lowpoly | anime | realistic */
  style?: string;
  /** bright | muted | dark | pastel | reference */
  palette?: string;
  /** Optional free text (≤ 2000 chars), e.g. "두꺼운 외곽선, 손그림 질감". */
  notes?: string;
  /** Up to 4 image versions in this workspace used as shared style references. */
  referenceVersionIds?: string[];
  updatedAt?: string;
};
export type GraphicsWorkspace = {
  schemaVersion: 1; id: string; projectId: string; revision: number;
  objects: GraphicsObject[]; versions: AssetVersion[]; tasks: GraphicsTask[];
  deliveries: UnityDelivery[]; target?: UnityTargetProfile; usage?: GraphicsUsageAudit;
  tripoBudget?: { limit: number; setAt: string };
  /** Cumulative Runway credits this project may approve; absent means only per-video approval. */
  runwayBudget?: { limit: number; setAt: string };
  connections?: { name: string; available: boolean; message: string; checkedAt: string }[];
  /** Read-only inspect-legacy response only; never saved in the workspace. */
  legacyPreview?: { versions: AssetVersion[]; fingerprint: string; objectName: string };
  /** Transient, read-only storage inspection; never persisted with production state. */
  storageReport?: import('./graphics-storage').GraphicsStorageReport;
  externalRigHandoffs?: import('./graphics-external-rig').ExternalRigWorkspaceHandoff[];
  autoRigRuns?: import('./graphics-auto-rig').AutoRigRun[];
  /** 프로젝트 스타일 가이드: 같은 게임의 오브젝트가 같은 풍으로 나오도록 모든 새 생성 요청에 적용한다. */
  styleGuide?: ProjectStyleGuide;
  /** Transient, read-only installation readiness; does not authorize generation. */
  autoRigReadiness?: import('./graphics-auto-rig').AutoRigReadiness;
  planarInspections?: Record<string, import('./graphics-planar').PlanarInspection>;
};

/** Unlink only an unused legacy collection. Never remove production objects or their history. */
export function graphicsLegacyUnlinkProblem(workspace: GraphicsWorkspace, objectId: string): string | undefined {
  const object = workspace.objects.find(item => item.id === objectId);
  const versions = workspace.versions.filter(version => version.objectId === objectId);
  if (!object || object.id !== "legacy" || versions.some(version => version.provenance.type !== "legacy"))
    return "기존 프로젝트에서 연결한 오브젝트만 연결 해제할 수 있습니다.";
  if (workspace.tasks.some(task => task.status === "running" || task.status === "submission_unknown"))
    return "실행 중이거나 제출 여부를 확인 중인 작업이 있습니다. 완료 후 연결을 해제하세요.";
  if (workspace.tasks.some(task => task.objectId === objectId) || workspace.deliveries.some(delivery => delivery.objectId === objectId))
    return "이 오브젝트에 제작 또는 Unity 전달 기록이 있어 연결을 해제할 수 없습니다.";
  const ids = new Set(versions.map(version => version.id));
  const refers = (value: unknown): boolean => typeof value === "string" ? ids.has(value)
    : Array.isArray(value) ? value.some(refers)
    : !!value && typeof value === "object" && Object.values(value).some(refers);
  if (workspace.objects.some(item => item.id !== objectId && refers([item.references, item.accepted, item.settings, item.creation])) ||
    workspace.versions.some(version => version.objectId !== objectId && refers(version.sourceVersionIds)) ||
    workspace.tasks.some(task => refers([task.inputVersionIds, task.outputVersionIds, task.objectSnapshot, task.settings, task.unityClipSettings])) ||
    workspace.deliveries.some(delivery => refers(delivery.versionIds)))
    return "다른 오브젝트나 작업이 이 자료를 참조하고 있어 연결을 해제할 수 없습니다.";
  return undefined;
}
/**
 * A paid request the user stopped watching can still be collected while the service knows its ID.
 * Collecting only reads the existing result; it never submits, uploads or spends anything.
 */
export function canCollectCancelled(task: GraphicsTask, jobs: readonly { quoteId?: string; remoteId?: string; status: string }[]): boolean {
  if (task.status !== "cancelled" || task.partSpaceRecoveryVersionId || task.partSourceRecoveryVersionId || task.surfaceRecoveryVersionId) return false;
  if (task.quoteId) return jobs.some(job => job.quoteId === task.quoteId && !!job.remoteId && !["failed", "cancelled", "cancelled_local"].includes(job.status));
  return task.taskId === "N02" && !!task.paidApproval;
}
/** Files a user picks only to move a motion (N10). They are inputs, never design candidates or adopted results. */
export const retargetSlots = { motion: "retarget-motion", reference: "retarget-reference" } as const;
export type RetargetSlot = (typeof retargetSlots)[keyof typeof retargetSlots];
/** Exact Blender/Unity Action identity, never a filesystem path or sanitized name. */
export function isGraphicsClipName(value: unknown): value is string {
  return typeof value === "string" && value.length <= 100 && value.trim().length > 0 &&
    value !== "." && value !== ".." && !/[\\/\p{Cc}]/u.test(value);
}

export function requiresPartSpaceRestoration(workspace: GraphicsWorkspace, version: AssetVersion): boolean {
  return !version.partSpace && version.provenance.type === 'tripo' && version.slot.startsWith('part-') &&
    workspace.tasks.some(task => ['T01', 'T03'].includes(task.taskId) && !!task.settings.partId && task.outputVersionIds.includes(version.id));
}

export function requiresPartSourcePreparation(workspace: GraphicsWorkspace, version: AssetVersion): boolean {
  return !version.partSource && version.provenance.type === 'tripo' && version.slot.startsWith('part-') &&
    workspace.tasks.some(task => ['M01', 'M02', 'M03'].includes(task.taskId) && !!task.settings.partId && task.outputVersionIds.includes(version.id));
}

/** Only the exact append-only repair -> raw texture branch is eligible for this bounded recovery. */
export function surfaceRepairSources(workspace: GraphicsWorkspace, provider: AssetVersion): { repair: AssetVersion; original: AssetVersion } | undefined {
  if (provider.surfaceRepair || provider.provenance.type !== 'tripo' || provider.role !== 'model' || provider.slot !== 'main') return undefined;
  const producers = workspace.tasks.filter(task => task.taskId === 'T03' && task.objectId === provider.objectId && task.outputVersionIds.includes(provider.id));
  if (producers.length !== 1) return undefined;
  const texture = producers[0];
  const repair = workspace.versions.find(version => version.id === texture.inputVersionIds[0]);
  if (!repair || repair.objectId !== provider.objectId || repair.slot !== provider.slot || repair.role !== 'model' || !provider.sourceVersionIds.includes(repair.id)) return undefined;
  const repairs = workspace.tasks.filter(task => task.taskId === 'M09' && task.status === 'review' && task.objectId === repair.objectId && task.outputVersionIds.includes(repair.id));
  if (repairs.length !== 1) return undefined;
  const original = workspace.versions.find(version => version.id === repairs[0].inputVersionIds[0]);
  if (!original || original.objectId !== provider.objectId || original.slot !== provider.slot || original.role !== 'model' || !repair.sourceVersionIds.includes(original.id)) return undefined;
  return { repair, original };
}

export type GraphicsAction =
  | import('./graphics-auto-rig').AutoRigAction
  | import('./graphics-external-rig').ExternalRigAction
  | { kind: 'prepare-contact'; versionId: string; phase: 'analyze' | 'repair' | 'reconstruct' }
  | { kind: 'recover-contact-procedure'; taskId: string }
  | { kind: "create-object"; name: string; objectKind: GraphicsKind; creation?: CreationSpec }
  /** `kind` may change only while the object has no running/approval-waiting work; existing versions stay. */
  | { kind: "update-object"; objectId: string; patch: Partial<Pick<GraphicsObject, "name" | "kind" | "selectedTasks" | "instruction" | "settings" | "references" | "creation">> }
  /** `paths`: files the user dropped onto the window (validated in main); otherwise a file dialog opens. */
  | { kind: "import"; objectId: string; role: GraphicsRole; clipName?: string; paths?: string[]; retargetSlot?: RetargetSlot }
  | { kind: 'prepare-import-preview'; objectId: string; versionId: string }
  | { kind: 'set-unity-target'; projectPath: string }
  | { kind: "accept"; objectId: string; versionId: string }
  /** Clears the slot only when it still uses exactly this version (사용 취소). */
  | { kind: 'unaccept'; objectId: string; versionId: string }
  /** Sets candidates aside or restores them (빼기 / 다시 보기). Never deletes a version. */
  | { kind: 'set-version-hidden'; objectId: string; versionIds: string[]; hidden: boolean }
  /** Moves an object to 휴지통 or restores it (삭제 / 되살리기). Never deletes files, versions or history. */
  | { kind: 'set-object-trashed'; objectId: string; trashed: boolean }
  /** 프로젝트 스타일 가이드 저장(null = 해제). Applies to NEW requests only; dispatched tasks keep their frozen settings. */
  | { kind: 'set-style-guide'; styleGuide: ProjectStyleGuide | null }
  /** 휴지통 비우기: permanently removes these trashed objects, their versions and app-owned files. Task/billing records stay. */
  | { kind: 'empty-object-trash'; objectIds: string[] }
  | { kind: 'restore-part-space'; versionId: string }
  | { kind: 'prepare-part-source'; versionId: string }
  | { kind: 'repair-surface-uv'; versionId: string }
  | { kind: 'inspect-planar'; versionId: string }
  | ({ kind: 'repair-planar' } & import('./graphics-planar').PlanarSelection)
  | { kind: "prepare"; objectId: string; taskId: string }
  | { kind: "approve" | "cancel" | "recover" | "refresh-parts"; taskId: string }
  | { kind: "runtime-approval"; taskId: string; approvalId: string; answer: WorkbenchRuntimeAnswer }
  | { kind: "set-tripo-budget"; credits: number }
  | { kind: "set-runway-budget"; credits: number }
  | { kind: "import-legacy"; versionIds: string[]; fingerprint: string }
  | { kind: "unlink-legacy"; objectId: string }
  | { kind: "inspect-target" | "audit-usage" | "inspect-legacy" | "probe-connections" | "inspect-storage" };
