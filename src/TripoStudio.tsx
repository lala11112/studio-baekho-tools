import {
  Children,
  Fragment,
  cloneElement,
  isValidElement,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import {
  Box,
  Scissors,
  Grid3X3,
  Layers,
  Paintbrush,
  Workflow,
  Upload,
  Sparkles,
  FolderOpen,
  X,
} from "lucide-react";
import type { Asset, Command, Generation, Project } from "../shared/types";
import { catalog } from "../shared/catalog";
import { Viewport } from "./Viewport";

export const operationLabels: Record<string, string> = {
  image: "이미지 생성",
  edit: "이미지 편집",
  model: "모델 생성",
  segment: "메시 분할",
  smartsegment: "스마트 분할",
  complete: "분할 부위 보완",
  retopology: "리토폴로지",
  "uv-pack": "Tripo UV 패킹",
  texture: "텍스처",
  convert: "형식 변환",
  "rig-check": "리깅 적합성 검사",
  rig: "자동 리깅",
  animate: "애니메이션",
};
const tabs = [
  ["model", "모델 생성", Box],
  ["segment", "분할", Scissors],
  ["retopology", "리토폴로지", Grid3X3],
  ["uv-pack", "Smart UV", Layers],
  ["texture", "텍스처", Paintbrush],
  ["rig", "리깅", Workflow],
] as const;
function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}
/* 공통 토글 부품 (ui-common의 .ui-switch / .ui-seg / .ui-chips / .ui-advanced 모양을 쓴다). */
export function Switch({
  label,
  checked,
  onChange,
  disabled,
  title,
}: {
  label: ReactNode;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <label className="ui-switch" title={title}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>{label}</span>
    </label>
  );
}
const Toggle = Switch;
export function Seg<T extends string | number>({
  label,
  value,
  options,
  onChange,
  disabled,
  chips,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, ReactNode])[];
  onChange: (v: T) => void;
  disabled?: boolean;
  chips?: boolean;
}) {
  return (
    <div className="ui-field">
      <span className="ui-field-label">{label}</span>
      <div
        className={chips ? "ui-chips" : "ui-seg"}
        role="group"
        aria-label={label}
      >
        {options.map(([v, text]) => (
          <button
            type="button"
            key={String(v)}
            aria-pressed={v === value}
            className={v === value ? "active" : ""}
            disabled={disabled}
            onClick={() => onChange(v)}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}
export function Advanced({
  children,
  open,
}: {
  children: ReactNode;
  open?: boolean;
}) {
  return (
    <details className="ui-advanced" open={open || undefined}>
      <summary>고급 설정</summary>
      <div className="ui-advanced-body">{children}</div>
    </details>
  );
}
function textOf(node: ReactNode): string {
  let out = "";
  Children.forEach(node, (n) => {
    if (typeof n === "string" || typeof n === "number") out += String(n);
    else if (isValidElement(n))
      out += textOf((n.props as { children?: ReactNode }).children);
  });
  return out;
}
/* 기존 <select>를 그대로 두고(화면에서만 숨김, 값·이름·테스트 선택자 유지)
   옵션이 2~max개면 같은 onChange를 부르는 세그먼트/칩 버튼을 함께 그린다. */
export function SegSelect({
  children,
  short,
  max = 6,
}: {
  children: ReactElement;
  short?: Record<string, string>;
  max?: number;
}) {
  const select = children as ReactElement<{
    value?: unknown;
    disabled?: boolean;
    className?: string;
    onChange?: (event: unknown) => void;
    children?: ReactNode;
  }>;
  const options: { value: string; text: string; disabled: boolean }[] = [];
  const walk = (nodes: ReactNode) =>
    Children.forEach(nodes, (node) => {
      if (!isValidElement(node)) return;
      const props = node.props as {
        value?: unknown;
        disabled?: boolean;
        children?: ReactNode;
      };
      if (node.type === "option")
        options.push({
          value: String(props.value ?? textOf(props.children)),
          text: textOf(props.children).trim(),
          disabled: Boolean(props.disabled),
        });
      else if (node.type === Fragment) walk(props.children);
    });
  walk(select.props.children);
  if (options.length < 2 || options.length > max) return select;
  const value = String(select.props.value ?? "");
  const pick = (next: string) => {
    if (next === value) return;
    const target = { value: next };
    select.props.onChange?.({ target, currentTarget: target });
  };
  return (
    <>
      {cloneElement(select, {
        className: [select.props.className, "ps-visually-hidden"]
          .filter(Boolean)
          .join(" "),
        tabIndex: -1,
      } as Record<string, unknown>)}
      <div
        className={options.length > 3 ? "ui-chips" : "ui-seg"}
        role="group"
      >
        {options.map((option) => (
          <button
            type="button"
            key={option.value}
            aria-pressed={option.value === value}
            className={option.value === value ? "active" : ""}
            disabled={select.props.disabled || option.disabled}
            title={option.text}
            onClick={() => pick(option.value)}
          >
            {short?.[option.value] ?? option.text.split(" · ")[0]}
          </button>
        ))}
      </div>
    </>
  );
}
/* 글자 입력이 핵심인 칸: 자주 쓰는 문구 칩이 같은 칸을 채운다. */
export function PresetChips({
  label,
  presets,
  value,
  onPick,
}: {
  label: string;
  presets: readonly (readonly [string, string])[];
  value: string;
  onPick: (text: string) => void;
}) {
  return (
    <Seg
      chips
      label={label}
      value={presets.find(([, text]) => text === value)?.[1] ?? ""}
      options={presets.map(([name, text]) => [text, name] as const)}
      onChange={onPick}
    />
  );
}
export const modelPresets = [
  ["전사", "판타지 전사 캐릭터, 정면 T 포즈, 단색 배경, 스타일라이즈드 3D 게임 캐릭터"],
  ["탐험가", "짧은 민트색 머리의 탐험가, 정면 T 포즈, 단색 배경, 스타일라이즈드 3D 게임 캐릭터"],
  ["동물", "귀여운 흰 토끼 캐릭터, 정면, 단색 배경, 스타일라이즈드 3D 게임 캐릭터"],
  ["무기", "판타지 대검, 단색 배경, 스타일라이즈드 3D 게임 소품"],
] as const;
const faceOptions = [
  ["", "자동"],
  ["5000", "5천"],
  ["12000", "1.2만"],
  ["20000", "2만"],
] as const;
export function canPreview(a: Asset) {
  return a.kind === "model" && /\.glb$/i.test(a.file);
}

export function TripoStudio({
  project: p,
  request,
  run,
  busy,
  navigate,
}: {
  project: Project;
  request: (r: Generation) => void;
  run: (c: Command, s?: string) => Promise<any>;
  busy: boolean;
  navigate: (tab: string) => void;
}) {
  const [tab, setTab] = useState<(typeof tabs)[number][0]>("model");
  const [mode, setMode] =
    useState<NonNullable<Generation["inputMode"]>>("image");
  const [model, setModel] = useState(catalog.model[0].id);
  const [source, setSource] = useState("");
  const [views, setViews] = useState(["", "", "", ""]);
  const [inputModel, setInputModel] = useState("");
  const [selected, setSelected] = useState("");
  const [prompt, setPrompt] = useState("");
  const [face, setFace] = useState("12000");
  const [quad, setQuad] = useState(false);
  const [texture, setTexture] = useState(true);
  const [pbr, setPbr] = useState(true);
  const [uv, setUv] = useState(true);
  const [quality, setQuality] =
    useState<Generation["textureQuality"]>("standard");
  const [textureModel, setTextureModel] = useState(catalog.texture[0].id);
  const [segmentMode, setSegmentMode] = useState<
    "segment" | "smartsegment" | "complete"
  >("segment");
  const [segmentModel, setSegmentModel] = useState(catalog.segment[0].id);
  const [granularity, setGranularity] =
    useState<Generation["segmentationGranularity"]>("balanced");
  const [connectivity, setConnectivity] = useState(true);
  const [smartGranularity, setSmartGranularity] =
    useState<Generation["smartGranularity"]>("medium");
  const [segType, setSegType] = useState<Generation["segType"]>("model");
  const [completion, setCompletion] =
    useState<Generation["completionMode"]>("quick_cap");
  const [segmentTask, setSegmentTask] = useState("");
  const [partNames, setPartNames] = useState("");
  const [retopoModel, setRetopoModel] = useState(catalog.retopology[0].id);
  const [retopoFace, setRetopoFace] = useState("5000");
  const [retopoQuad, setRetopoQuad] = useState(false);
  const [bake, setBake] = useState(true);
  const [textureSize, setTextureSize] = useState(2048);
  const [textureRef, setTextureRef] = useState("");
  const [rigTask, setRigTask] = useState("");
  const [animation, setAnimation] = useState(catalog.animation[0].id);
  const [assignPart, setAssignPart] = useState(p.parts[0]?.id ?? "");
  const [format, setFormat] = useState<Generation["format"]>("FBX");
  const images = p.assets.filter((a) => a.kind === "image");
  const models = p.assets.filter(canPreview);
  const modelId = inputModel || models.at(-1)?.id || "";
  const imageId = source || p.selectedImageId || images.at(-1)?.id || "";
  const shown = p.assets.find((a) => a.id === selected) ?? models.at(-1);
  const segmentJobs = p.jobs.filter(
    (j) =>
      ["segment", "smartsegment"].includes(j.kind) &&
      j.status === "success" &&
      j.remoteId,
  );
  const rigJobs = p.jobs.filter(
    (j) =>
      j.kind === "rig" &&
      j.status === "success" &&
      j.remoteId &&
      j.revision === p.revision,
  );
  const activeSegment = segmentTask || segmentJobs.at(-1)?.remoteId || "";
  const segmentOutput = segmentJobs.find(
    (j) => j.remoteId === activeSegment,
  )?.output;
  const partInfo =
    segmentOutput?.part_names ?? segmentOutput?.parts ?? segmentOutput?.prompt;
  const partInfoText = partInfo
    ? (typeof partInfo === "string"
        ? partInfo
        : JSON.stringify(partInfo)
      ).slice(0, 2000)
    : "";
  const activeRig = rigTask || rigJobs.at(-1)?.remoteId || "";
  const passedRig = p.jobs.some(
    (j) =>
      j.kind === "rig-check" &&
      j.status === "success" &&
      j.request.sourceId === modelId &&
      j.revision === p.revision &&
      j.output?.riggable === true,
  );
  const isP2 = model.startsWith("P2");
  const isP = model.startsWith("P");
  const names = partNames
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  function selectImage(value: string, change: (id: string) => void) {
    return (
      <select value={value} onChange={(e) => change(e.target.value)}>
        <option value="">이미지 선택</option>
        {images.map((a) => (
          <option key={a.id} value={a.id}>
            {a.label}
          </option>
        ))}
      </select>
    );
  }
  const imageInput = (
    <>
      <Field label="입력 이미지">{selectImage(imageId, setSource)}</Field>
      {images.find((a) => a.id === imageId) && (
        <img
          className="studio-reference"
          alt="Tripo에 보낼 입력 이미지"
          src={window.desktop.assetUrl(
            p.id,
            images.find((a) => a.id === imageId)!.file,
          )}
        />
      )}
      <button
        className="full"
        disabled={busy}
        title="PNG · JPG · WebP / 20MB 이하"
        onClick={async () => {
          const a = await run({
            type: "asset.import",
            id: p.id,
            kind: "image",
          });
          if (a?.id) setSource(a.id);
        }}
      >
        <Upload size={15} /> 이미지 가져오기
      </button>
    </>
  );
  function send(kind: Generation["kind"], options: Partial<Generation> = {}) {
    request({
      kind,
      model: "",
      prompt: "",
      count: 1,
      sourceId: modelId,
      ...options,
    });
  }
  function submit() {
    if (tab === "model")
      request({
        kind: "model",
        model,
        prompt: mode === "text" ? prompt : "",
        count: 1,
        inputMode: mode,
        ...(mode === "image"
          ? { sourceId: imageId }
          : mode === "multiview"
            ? { sourceIds: views }
            : {}),
        ...(face ? { faceLimit: Number(face) } : {}),
        ...(isP2 ? { quad } : {}),
        texture,
        pbr: texture && pbr,
        ...(isP ? { exportUv: uv } : {}),
        ...(texture
          ? { textureQuality: quality, textureVersion: textureModel }
          : {}),
      });
    else if (tab === "segment") {
      if (segmentMode === "segment")
        send("segment", {
          model: segmentModel,
          ...(segmentModel.startsWith("v2")
            ? {
                segmentationGranularity: granularity,
                splitByConnectivity: connectivity,
              }
            : {}),
        });
      else if (segmentMode === "smartsegment")
        send("smartsegment", {
          model: "smartsegment",
          sourceId: segType === "image" ? imageId : modelId,
          segType,
          smartGranularity,
          prompt,
        });
      else
        send("complete", {
          model: "v1.0-20250506",
          sourceId: undefined,
          sourceTaskId: activeSegment,
          completionMode: completion,
          partNames: names,
        });
    } else if (tab === "retopology")
      send("retopology", {
        model: retopoModel,
        ...(retopoFace ? { faceLimit: Number(retopoFace) } : {}),
        quad: retopoQuad,
        ...(retopoModel === "v2.0" ? { bake, partNames: names } : {}),
      });
    else if (tab === "uv-pack")
      send("uv-pack", { model: "convert", format: "GLTF", textureSize, bake });
    else if (tab === "texture")
      send("texture", {
        model: textureModel,
        prompt: textureRef ? "" : prompt,
        ...(textureRef ? { sourceIds: [textureRef] } : {}),
        textureQuality: quality,
        pbr,
        partNames: names,
      });
  }
  const qualityField = (
    <Seg
      label="텍스처 품질"
      value={quality ?? "standard"}
      onChange={(v) => setQuality(v)}
      options={[
        ["standard", "표준"],
        ["detailed", "고화질"],
        ["extreme", "최고"],
      ]}
    />
  );
  const textureModelField = (
    <Field label="텍스처 AI 모델">
      <select
        value={textureModel}
        onChange={(e) => setTextureModel(e.target.value)}
      >
        {catalog.texture.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label}
          </option>
        ))}
      </select>
    </Field>
  );
  const partsField = (
    <Field label="대상 파트 이름 (선택)">
      <input
        value={partNames}
        onChange={(e) => setPartNames(e.target.value)}
        placeholder="분할 결과의 이름, 쉼표로 구분"
      />
    </Field>
  );
  return (
    <main className="studio">
      <nav className="studio-tabs" aria-label="Tripo 기능">
        {tabs.map(([id, title, Icon]) => (
          <button
            key={id}
            className={tab === id ? "active" : ""}
            onClick={() => setTab(id)}
          >
            <Icon size={17} />
            {title}
          </button>
        ))}
      </nav>
      <div className="studio-layout">
        <aside className="studio-controls">
          <div className="ps-panel-scroll">
          {tab !== "model" &&
            !(
              tab === "segment" &&
              (segmentMode === "complete" ||
                (segmentMode === "smartsegment" && segType === "image"))
            ) && (
              <>
                <Field label="처리할 모델">
                  <select
                    value={modelId}
                    onChange={(e) => {
                      setInputModel(e.target.value);
                      setSelected(e.target.value);
                    }}
                  >
                    <option value="">모델 선택</option>
                    {models.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <button
                  className="full"
                  disabled={busy}
                  onClick={async () => {
                    const a = await run({
                      type: "asset.import",
                      id: p.id,
                      kind: "model",
                    });
                    if (a?.id) {
                      setInputModel(a.id);
                      setSelected(a.id);
                    }
                  }}
                >
                  <Upload size={15} /> GLB 가져오기
                </button>
              </>
            )}
          {tab === "model" && (
            <>
              <Seg
                label="입력 방식"
                value={mode}
                onChange={setMode}
                options={[
                  ["image", "이미지"],
                  ["text", "텍스트"],
                  ["multiview", "멀티뷰"],
                ]}
              />
              {mode === "image" && imageInput}
              {mode === "text" && (
                <PresetChips
                  label="모델 설명"
                  presets={modelPresets}
                  value={prompt}
                  onPick={setPrompt}
                />
              )}
              {mode === "multiview" && (
                <>
                  {["정면 (필수)", "왼쪽", "뒷면", "오른쪽"].map((name, i) => (
                    <Field key={name} label={name}>
                      {selectImage(views[i], (v) =>
                        setViews((prev) =>
                          prev.map((x, n) => (n === i ? v : x)),
                        ),
                      )}
                    </Field>
                  ))}
                  <div className="ps-hint-row">
                    <small className="ps-field-hint">정면 포함 2~4장</small>
                    {views.some(Boolean) && (
                      <button
                        type="button"
                        className="ps-text-btn"
                        onClick={() => setViews(["", "", "", ""])}
                      >
                        전체 해제
                      </button>
                    )}
                  </div>
                  <button
                    className="full"
                    disabled={busy}
                    onClick={() =>
                      run({ type: "asset.import", id: p.id, kind: "image" })
                    }
                  >
                    <Upload size={15} /> 이미지 추가
                  </button>
                </>
              )}
              <div className="studio-divider" />
              {isP2 && (
                <div title="사각면은 FBX 원본을 보존하고 Blender로 미리보기 GLB를 만듭니다.">
                  <Seg
                    label="토폴로지"
                    value={quad ? "quad" : "triangle"}
                    onChange={(v) => setQuad(v === "quad")}
                    options={[
                      ["triangle", "삼각면"],
                      ["quad", "사각면"],
                    ]}
                  />
                </div>
              )}
              <Seg
                label="폴리곤 수"
                value={face}
                onChange={setFace}
                options={faceOptions}
              />
              {isP && (
                <Toggle label="UV 전개" checked={uv} onChange={setUv} />
              )}
              <Toggle
                label="텍스처 생성"
                checked={texture}
                onChange={setTexture}
              />
              {texture && (
                <>
                  <Toggle label="PBR 재질" checked={pbr} onChange={setPbr} />
                  {qualityField}
                </>
              )}
            </>
          )}
          {tab === "segment" && (
            <>
              <Seg
                label="분할 작업"
                value={segmentMode}
                onChange={setSegmentMode}
                options={[
                  ["segment", "메시 분할"],
                  ["smartsegment", "스마트 분할"],
                  ["complete", "부위 보완"],
                ]}
              />
              {segmentMode === "segment" && segmentModel.startsWith("v2") && (
                <>
                  <Seg
                    label="분할 세밀도"
                    value={granularity ?? "balanced"}
                    onChange={setGranularity}
                    options={[
                      ["simple", "간단히"],
                      ["balanced", "균형"],
                      ["detailed", "세밀하게"],
                    ]}
                  />
                  <Toggle
                    label="떨어진 메시 분리"
                    title="떨어진 메시를 개별 파트로 분리"
                    checked={connectivity}
                    onChange={setConnectivity}
                  />
                </>
              )}
              {segmentMode === "smartsegment" && (
                <>
                  <Seg
                    label="스마트 분할 입력"
                    value={segType ?? "model"}
                    onChange={setSegType}
                    options={[
                      ["model", "모델"],
                      ["image", "이미지"],
                    ]}
                  />
                  {segType === "image" && imageInput}
                  <Seg
                    label="스마트 분할 세밀도"
                    value={smartGranularity ?? "medium"}
                    onChange={setSmartGranularity}
                    options={[
                      ["coarse", "크게"],
                      ["medium", "중간"],
                      ["fine", "작게"],
                    ]}
                  />
                </>
              )}
              {segmentMode === "complete" && (
                <>
                  <Field label="완료된 분할 작업">
                    <select
                      value={activeSegment}
                      onChange={(e) => setSegmentTask(e.target.value)}
                    >
                      <option value="">분할 작업 선택</option>
                      {segmentJobs.map((j, i) => (
                        <option key={j.id} value={j.remoteId} title={j.remoteId}>
                          {operationLabels[j.kind]} {i + 1}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Seg
                    label="보완 방식"
                    value={completion ?? "quick_cap"}
                    onChange={setCompletion}
                    options={[
                      ["quick_cap", "열린 면 닫기"],
                      ["ai_completion", "AI 보완"],
                    ]}
                  />
                </>
              )}
            </>
          )}
          {tab === "retopology" && (
            <>
              <Toggle
                label="사각면 요청"
                checked={retopoQuad}
                onChange={setRetopoQuad}
              />
              {retopoModel === "v2.0" && (
                <Toggle
                  label="텍스처 베이크"
                  checked={bake}
                  onChange={setBake}
                />
              )}
            </>
          )}
          {tab === "uv-pack" && (
            <>
              <div
                className="note amber"
                title="공개 API로 확인된 범위는 Tripo의 UV 패킹입니다. 웹 Studio의 Smart UV 전체 기능과 같다고 보장하지 않습니다."
              >
                <span>UV 패킹만 지원</span>
              </div>
              <Seg
                label="텍스처 크기"
                value={textureSize}
                onChange={setTextureSize}
                options={[
                  [1024, "1K"],
                  [2048, "2K"],
                  [4096, "4K"],
                ]}
              />
              <Toggle label="텍스처 베이크" checked={bake} onChange={setBake} />
            </>
          )}
          {tab === "texture" && (
            <>
              {qualityField}
              <Toggle label="PBR 재질" checked={pbr} onChange={setPbr} />
              <Field label="참조 이미지">
                <div className="ps-input-clear">
                  {selectImage(textureRef, setTextureRef)}
                  {textureRef && (
                    <button
                      type="button"
                      className="ps-clear-x"
                      aria-label="참조 이미지 지우기"
                      title="지우기"
                      onClick={() => setTextureRef("")}
                    >
                      <X size={16} />
                    </button>
                  )}
                </div>
              </Field>
            </>
          )}
          {tab !== "rig" && tab !== "uv-pack" && (
            <Advanced>
              {tab === "model" && (
                <>
                  <Field label="AI 모델">
                    <select
                      value={model}
                      onChange={(e) => {
                        setModel(e.target.value);
                        setQuad(false);
                      }}
                    >
                      {catalog.model.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  {isP2 && (
                    <small
                      className="ps-field-hint"
                      title="공식 v3 API 문서에 등재된 Preview 모델입니다. 이 계정의 생성 권한과 실제 동작은 미검증입니다."
                    >
                      Preview · 계정 권한 미검증
                    </small>
                  )}
                  <Field label="폴리곤 목표 수">
                    <input
                      type="number"
                      min={isP2 ? 48 : isP ? 50 : 500}
                      max={
                        isP2 ? (quad ? 25000 : 50000) : isP ? 20000 : 1000000
                      }
                      step="1"
                      value={face}
                      onChange={(e) => setFace(e.target.value)}
                      placeholder="비워 두면 자동"
                    />
                  </Field>
                  {texture && textureModelField}
                  {mode === "text" && (
                    <Field label="모델 설명">
                      <textarea
                        rows={4}
                        maxLength={1024}
                        value={prompt}
                        onChange={(e) => setPrompt(e.target.value)}
                        placeholder="만들 캐릭터의 외형, 자세, 스타일을 입력하세요."
                      />
                    </Field>
                  )}
                </>
              )}
              {tab === "segment" && (
                <>
                  {segmentMode === "segment" && (
                    <Field label="분할 AI 모델">
                      <select
                        value={segmentModel}
                        onChange={(e) => setSegmentModel(e.target.value)}
                      >
                        {catalog.segment.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    </Field>
                  )}
                  {segmentMode === "smartsegment" && (
                    <Field label="분할 힌트 (선택)">
                      <textarea
                        rows={3}
                        value={prompt}
                        onChange={(e) => setPrompt(e.target.value)}
                        placeholder="head, hair, body"
                      />
                    </Field>
                  )}
                  {segmentMode === "complete" && (
                    <>
                      {partsField}
                      {partInfoText && (
                        <div className="note">
                          <span>Tripo 분할 정보: {partInfoText}</span>
                        </div>
                      )}
                    </>
                  )}
                </>
              )}
              {tab === "retopology" && (
                <>
                  <Field label="리토폴로지 AI 모델">
                    <select
                      value={retopoModel}
                      onChange={(e) => setRetopoModel(e.target.value)}
                    >
                      {catalog.retopology.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="리토폴로지 목표 폴리곤">
                    <input
                      type="number"
                      min={500}
                      max={
                        retopoModel === "v2.0"
                          ? retopoQuad
                            ? 10000
                            : 20000
                          : retopoQuad
                            ? 150000
                            : 1000000
                      }
                      value={retopoFace}
                      title="목표 면 수와 최종 결과는 다를 수 있습니다."
                      onChange={(e) => setRetopoFace(e.target.value)}
                      placeholder="v2는 비워 두면 자동"
                    />
                  </Field>
                  {retopoModel === "v2.0" && partsField}
                </>
              )}
              {tab === "texture" && (
                <>
                  {textureModelField}
                  {!textureRef && (
                    <Field label="텍스처 설명 (선택)">
                      <textarea
                        rows={4}
                        value={prompt}
                        onChange={(e) => setPrompt(e.target.value)}
                        placeholder="색상, 재질, 표면 스타일"
                      />
                    </Field>
                  )}
                  {partsField}
                </>
              )}
            </Advanced>
          )}
          </div>
          {tab === "rig" ? (
            <div className="studio-rig ps-panel-foot">
              <div className="ps-action-row">
                <button
                  disabled={busy || !modelId}
                  onClick={() => send("rig-check", { model: "rig-check" })}
                >
                  1. 적합성 검사
                </button>
                <span className="ps-cost free">무료</span>
              </div>
              <div className="ps-action-row">
                <button
                  disabled={busy || !passedRig}
                  onClick={() =>
                    send("rig", { model: catalog.rig[0].id, rigType: "biped" })
                  }
                >
                  2. 자동 리깅
                </button>
                <span className="ps-cost">유료</span>
              </div>
              <span
                className="ps-state-chip"
                data-tone={passedRig ? "ok" : "review"}
                title={
                  passedRig
                    ? "선택한 모델의 적합성 검사를 통과했습니다."
                    : "현재 모델의 적합성 검사 통과 후 리깅할 수 있습니다."
                }
              >
                {passedRig ? "검사 통과" : "검사 필요"}
              </span>
              <Field label="완료된 리깅">
                <select
                  value={activeRig}
                  onChange={(e) => setRigTask(e.target.value)}
                >
                  <option value="">리깅 작업 선택</option>
                  {rigJobs.map((j, i) => (
                    <option key={j.id} value={j.remoteId} title={j.remoteId}>
                      리깅 {i + 1}
                    </option>
                  ))}
                </select>
              </Field>
              <Seg
                label="애니메이션"
                value={animation}
                onChange={setAnimation}
                options={catalog.animation.map(
                  (a) => [a.id, a.label.replace(/\s*\(.*\)$/, "")] as const,
                )}
              />
              <div className="ps-action-row">
                <button
                  disabled={busy || !activeRig}
                  onClick={() =>
                    send("animate", {
                      model: catalog.rig[0].id,
                      sourceId: undefined,
                      sourceTaskId: activeRig,
                      animation,
                    })
                  }
                >
                  3. 애니메이션
                </button>
                <span className="ps-cost">유료</span>
              </div>
              <button onClick={() => navigate("rig")}>
                리깅 검수 · Unity 변환
              </button>
            </div>
          ) : (
            <div className="ps-panel-foot">
              <span
                className="ps-cost"
                title="비용과 입력을 확인한 뒤 승인하면 제출됩니다."
              >
                유료 · 승인 후 실행
              </span>
              <button
                className="primary full studio-submit"
                disabled={busy}
                onClick={submit}
              >
                <Sparkles size={16} />{" "}
                {tab === "model" ? "모델 만들기" : "요청 검토"}
              </button>
            </div>
          )}
        </aside>
        <section className="studio-results">
          <div className="studio-preview">
            {shown && canPreview(shown) ? (
              <Viewport project={p} previewId={shown.id} animation />
            ) : shown?.kind === "image" ? (
              <img
                className="studio-result-image"
                alt={shown.label}
                src={window.desktop.assetUrl(p.id, shown.file)}
              />
            ) : (
              <div className="empty">
                <Box size={44} strokeWidth={1} />
                <h3>{shown ? "원본 파일 저장됨" : "결과 없음"}</h3>
                {shown && (
                  <p>
                    {`${shown.format?.toUpperCase() ?? "이 형식"} 미리보기 미지원`}
                  </p>
                )}
                <button
                  onClick={() =>
                    run({ type: "asset.import", id: p.id, kind: "model" })
                  }
                >
                  <Upload size={15} /> GLB 가져오기
                </button>
              </div>
            )}
          </div>
          <div className="studio-result-heading">
            <div>
              <strong>{shown?.label ?? "결과"}</strong>
              {shown && (
                <small>
                  {`${shown.origin === "tripo" ? "Tripo 결과" : shown.origin === "demo" ? "로컬 데모" : "로컬 파일"}${shown.nativeFile && shown.nativeFile !== shown.file && canPreview(shown) ? ` · 원본 ${shown.format?.toUpperCase()} 보존 / GLB 미리보기` : ""}`}
                </small>
              )}
            </div>
            <button
              title="결과 폴더 열기"
              onClick={() => run({ type: "folder.open", id: p.id })}
            >
              <FolderOpen size={16} />
            </button>
          </div>
          <div className="studio-assets">
            {p.assets.toReversed().map((a) => (
              <button
                key={a.id}
                className={`studio-asset ${shown?.id === a.id ? "selected" : ""}`}
                onClick={() => setSelected(a.id)}
              >
                {a.kind === "image" ? (
                  <img alt="" src={window.desktop.assetUrl(p.id, a.file)} />
                ) : (
                  <Box size={26} />
                )}
                <span>
                  {a.label}
                  <small>
                    {a.kind === "image"
                      ? "이미지"
                      : (a.format?.toUpperCase() ?? "GLB")}{" "}
                    ·{" "}
                    {a.origin === "tripo"
                      ? "Tripo"
                      : a.origin === "demo"
                        ? "데모"
                        : "로컬"}
                  </small>
                </span>
              </button>
            ))}
          </div>
          {shown && canPreview(shown) && (
            <div className="studio-result-actions">
              <button
                onClick={() => {
                  setInputModel(shown.id);
                  setTab("segment");
                }}
              >
                이 결과 후처리
              </button>
              <select
                aria-label="결과를 사용할 파츠"
                value={assignPart}
                onChange={(e) => setAssignPart(e.target.value)}
              >
                {p.parts.map((part) => (
                  <option key={part.id} value={part.id}>
                    {part.name}
                    {part.locked ? " (고정됨)" : ""}
                  </option>
                ))}
              </select>
              <button
                disabled={
                  !assignPart ||
                  p.parts.find((part) => part.id === assignPart)?.locked ||
                  busy
                }
                onClick={() =>
                  run(
                    {
                      type: "part.assign",
                      id: p.id,
                      partId: assignPart,
                      assetId: shown.id,
                    },
                    "파츠에 모델을 적용했습니다.",
                  )
                }
              >
                파츠에 적용
              </button>
              {p.parts.find((part) => part.id === assignPart)?.selectedId ===
                shown.id && (
                <button
                  className="ps-undo"
                  title="이 파츠의 모델 선택을 비웁니다"
                  disabled={
                    busy ||
                    p.parts.find((part) => part.id === assignPart)?.locked
                  }
                  onClick={() =>
                    run(
                      {
                        type: "part.update",
                        id: p.id,
                        partId: assignPart,
                        patch: { selectedId: "" },
                      },
                      "파츠 적용을 취소했습니다.",
                    )
                  }
                >
                  사용 취소
                </button>
              )}
              <button
                disabled={busy}
                onClick={() =>
                  run(
                    {
                      type: "blender.build",
                      id: p.id,
                      mode: "convert",
                      assetId: shown.id,
                    },
                    "Unity용 FBX·GLB 출력 완료",
                  )
                }
              >
                Unity용 출력
              </button>
            </div>
          )}
          {shown && canPreview(shown) && (
            <details className="studio-export">
              <summary>Tripo에서 파일 형식 변환</summary>
              <div className="ps-export-row">
                <Seg
                  label="Tripo 출력 형식"
                  value={format ?? "FBX"}
                  onChange={setFormat}
                  options={(
                    ["GLTF", "FBX", "OBJ", "STL", "USDZ", "3MF"] as const
                  ).map((f) => [f, f] as const)}
                />
                <button
                  disabled={busy}
                  onClick={() =>
                    send("convert", {
                      model: "convert",
                      sourceId: shown.id,
                      format,
                      bake: true,
                      textureSize: 2048,
                    })
                  }
                >
                  변환 요청 검토
                </button>
              </div>
            </details>
          )}
        </section>
      </div>
    </main>
  );
}

export function RequestOptions({ request: r }: { request: Generation }) {
  const items: [string, string][] = [];
  if (r.inputMode)
    items.push([
      "입력 방식",
      { image: "이미지", text: "텍스트", multiview: "멀티뷰" }[r.inputMode],
    ]);
  if (r.faceLimit !== undefined)
    items.push(["폴리곤 목표", r.faceLimit.toLocaleString()]);
  if (r.quad !== undefined)
    items.push(["토폴로지", r.quad ? "사각면" : "삼각면"]);
  if (r.texture !== undefined)
    items.push(["텍스처 생성", r.texture ? "사용" : "해제"]);
  if (r.pbr !== undefined) items.push(["PBR", r.pbr ? "사용" : "해제"]);
  if (r.exportUv !== undefined)
    items.push(["UV 전개", r.exportUv ? "사용" : "해제"]);
  if (r.textureQuality) items.push(["텍스처 품질", r.textureQuality]);
  if (r.textureVersion) items.push(["텍스처 모델", r.textureVersion]);
  if (r.segmentationGranularity || r.smartGranularity)
    items.push([
      "분할 세밀도",
      r.segmentationGranularity ?? r.smartGranularity!,
    ]);
  if (r.splitByConnectivity !== undefined)
    items.push(["연결요소 분리", r.splitByConnectivity ? "사용" : "해제"]);
  if (r.completionMode)
    items.push([
      "보완 방식",
      r.completionMode === "quick_cap" ? "열린 면 닫기" : "AI 보완",
    ]);
  if (r.partNames?.length) items.push(["대상 파트", r.partNames.join(", ")]);
  if (r.bake !== undefined)
    items.push(["텍스처 베이크", r.bake ? "사용" : "해제"]);
  if (r.textureSize) items.push(["텍스처 크기", `${r.textureSize}px`]);
  if (r.format) items.push(["출력 형식", r.format]);
  if (r.animation) items.push(["애니메이션", r.animation]);
  if (r.prompt)
    items.push([
      r.kind === "model" && r.inputMode !== "text"
        ? "파츠 메모 (전송 안 함)"
        : "프롬프트",
      r.prompt,
    ]);
  return items.length ? (
    <div className="request-options">
      <dl>
        {items.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  ) : null;
}
