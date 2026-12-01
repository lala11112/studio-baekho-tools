import { isAnimalBody } from '../shared/graphics-animal-rig';
import type { GraphicsKind, ProjectStyleGuide } from "../shared/graphics";
import {
  creationOptions,
  creationSubjects,
  creationLocks,
  creationCompositionStrategy,
  isWholeThenSplitCreation,
  setHumanPartsCreation,
  toggleCreationChoice,
  changeCreationSubject,
  changeCreationAssemblyMode,
  isBiologicalSubject,
  optionAppliesToSubject,
  creationLockAppliesToSubject,
  updateCreationModelGeometry,
  creationSubjectGroups,
  changeCreationDesignMode,
  designImagePlan,
  creationInstructionUse,
  differsFromProjectStyle,
  projectStyleId,
  projectStyleOptions,
  type CreationSubjectGroup,
  type CreationSpec,
  type CreationStage,
} from "../shared/graphics-creation";
import { useEffect, useState } from "react";
import type { ReactNode } from 'react';
import { ModelGeometrySettings } from './ModelGeometrySettings';
import { estimateTripoCredits } from '../shared/graphics-cost';
import { checkModelInputImage, type ImageCheckResult } from '../shared/graphics-image-check';
import { Advanced, SegSelect } from './GraphicsToggles';
import './human-parts-workflow.css';
import './creation-options-guide.css';

type Value = string | number | boolean;
type Props = {
  taskId?: string;
  autoRigFileExport?: boolean;
  kind: GraphicsKind;
  spec: CreationSpec;
  stage: CreationStage;
  settings: Record<string, Value>;
  disabled: boolean;
  partStatus?: Record<string, string>;
  onChange: (next: CreationSpec) => void;
  /** 분류를 바꿔 다른 종류의 대상을 고를 때: 새 spec과 종류를 함께 저장한다. */
  onSubjectKindChange?: (next: CreationSpec, kind: GraphicsKind) => void;
  onSetting: (key: string, value: Value) => void;
  /** Step controls owned by the studio, shown after these choices (before 고급 설정). */
  extra?: ReactNode;
  /** Free text, exact numbers and records owned by the studio, appended inside 고급 설정. */
  advanced?: ReactNode;
  /** URL of the adopted image that image→model will use; enables the local input pre-check. */
  modelInputImageUrl?: string;
  /** Workspace project style guide; an object style that differs from it gets a short (non-blocking) warning. */
  styleGuide?: ProjectStyleGuide | null;
};
/** Decodes the adopted image locally and runs the pure pre-check. No upload, no service call. */
function useModelInputCheck(url: string | undefined): ImageCheckResult | undefined {
  const [result, setResult] = useState<ImageCheckResult>();
  useEffect(() => {
    setResult(undefined);
    if (!url) return;
    let alive = true;
    const image = new Image();
    image.onload = () => {
      if (!alive) return;
      try {
        // Analyse at most 1024px on the long side; the real resolution is checked from the decoded size.
        const ratio = Math.min(1, 1024 / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio)); canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (!context) return;
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
        const checked = checkModelInputImage({ width: canvas.width, height: canvas.height, data: pixels.data });
        const short = Math.min(image.naturalWidth, image.naturalHeight);
        // Resolution findings come from the original size, not the analysis copy.
        const issues = checked.issues.filter(issue => issue.code !== 'low-resolution');
        if (short < 512) issues.unshift({ code: 'low-resolution', message: `해상도가 낮아요 (${image.naturalWidth}×${image.naturalHeight}) · 1024px 이상 권장` });
        setResult({ ...checked, issues, level: checked.level === 'unusable' ? 'unusable' : issues.length ? 'warn' : 'ok' });
      } catch { /* A tainted or unreadable canvas leaves the check silent rather than blocking. */ }
    };
    image.onerror = () => { if (alive) setResult({ level: 'unusable', issues: [{ code: 'unusable', message: '이미지를 읽을 수 없어요. 다른 파일을 채택하세요.' }] }); };
    image.src = url;
    return () => { alive = false; };
  }, [url]);
  return result;
}
/** Short sets fit a segmented control in the step panel without clipping; longer ones wrap as chips. */
const fitsSegment = (values: [string, string][]) =>
  values.length >= 2 && values.length <= 4 && values.every(([, text]) => text.length <= Math.floor((300 / values.length - 22) / 15));
const stageQuestions: Record<CreationStage, string> = {
  design: "어떤 모습으로 만들까요?",
  model: "어떤 모델로 만들까요?",
  surface: "어떤 표면과 색을 입힐까요?",
  assembly: "파츠를 어떻게 완성할까요?",
  rig: "어떻게 움직일 수 있게 할까요?",
  animation: "어떤 동작을 만들까요?",
  unity: "Unity에 어떻게 전달할까요?",
};
function Choices({
  label,
  value,
  values,
  onChange,
  disabled,
}: {
  label: string;
  value: Value | undefined;
  values: [string, string][];
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  return (
    <fieldset className="gs-choice">
      <legend>
        {label}
        {value === "" && <small> · 미선택</small>}
      </legend>
      <div className={fitsSegment(values) ? "ui-seg" : "ui-chips"}>
        {values.map(([key, text]) => (
          <button
            type="button"
            key={key}
            aria-pressed={String(value) === key}
            disabled={disabled}
            onClick={() => onChange(toggleCreationChoice(value, key))}
          >
            {text}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
export function CreationOptions({
  taskId,
  autoRigFileExport,
  kind,
  spec,
  stage,
  settings,
  disabled,
  partStatus,
  onChange,
  onSubjectKindChange,
  onSetting,
  extra,
  advanced,
  modelInputImageUrl,
  styleGuide,
}: Props) {
  const guideStyle = projectStyleId(styleGuide);
  const usesSingleImage = stage === 'model' && (taskId === 'M01' || taskId === 'M15' && settings.inputMode !== 'multiview');
  const inputCheck = useModelInputCheck(usesSingleImage ? modelInputImageUrl : undefined);
  const cost = estimateTripoCredits(taskId ?? '', settings);
  const imagePlan = stage === 'design' && taskId ? designImagePlan(taskId, settings) : undefined;
  const currentGroup = creationSubjects.find((subject) => subject.id === spec.subject)?.group ?? 'living';
  const [browseGroup, setBrowseGroup] = useState<CreationSubjectGroup>(currentGroup);
  useEffect(() => setBrowseGroup(currentGroup), [currentGroup]);
  const strategy = creationCompositionStrategy(spec), splitWhole = isWholeThenSplitCreation(spec);
  const activeModelPart = strategy === 'independent-parts' ? spec.parts.find(part => part.id === spec.activePartId && part.enabled) : undefined;
  const activePart = spec.parts.find(part => part.id === spec.activePartId && part.enabled);
  const attr = (key: string, value: Value) =>
    onChange({ ...spec, attributes: { ...spec.attributes, [key]: value } });
  const options = creationOptions.filter(
    (option) => optionAppliesToSubject(option, spec.subject),
  );
  const biological = isBiologicalSubject(spec.subject);
  const composition = (label: string) => <Choices label={label}
    value={spec.attributes.composition === 'parts' ? strategy : spec.attributes.composition ?? 'whole'}
    values={[
      ['whole', '하나의 모델'],
      ...(spec.subject === 'human' ? [['whole-then-split', '전체 제작 후 3파트 분리']] as [string, string][] : []),
      ['independent-parts', '파트별 독립 제작'],
    ]}
    onChange={value => {
      if (value === 'whole-then-split' || value === 'independent-parts') {
        onChange(spec.subject === 'human' ? setHumanPartsCreation(spec, value) : { ...spec, attributes: { ...spec.attributes, composition: 'parts', compositionStrategy: value } });
      } else attr('composition', value);
    }} disabled={disabled} />;
  const choice = (
    label: string,
    key: string,
    fallback: string,
    values: [string, string][],
  ) => (
    <Choices
      label={label}
      value={settings[key] ?? fallback}
      values={values}
      onChange={(value) => onSetting(key, value)}
      disabled={disabled}
    />
  );
  const attributeOptions = (advanced: boolean) =>
    options
      .filter((option) => Boolean(option.advanced) === advanced)
      .map((option) => (
        <Choices
          key={option.id}
          label={option.label}
          value={spec.attributes[option.id]}
          values={option.values.map((item) => [String(item.value), item.label])}
          onChange={(value) => {
            const original = option.values.find(
              (item) => String(item.value) === value,
            );
            attr(option.id, original?.value ?? value);
          }}
          disabled={disabled}
        />
      ));
  const setPart = (id: string, patch: Partial<CreationSpec["parts"][number]>) =>
    onChange({ ...spec, parts: spec.parts.map((item) => (item.id === id ? { ...item, ...patch } : item)) });
  const editedPart = spec.parts.find((part) => part.id === spec.activePartId && part.enabled);
  const showParts = (stage === "design" || stage === "model" || stage === "surface" || stage === "assembly") && spec.attributes.composition === "parts";
  const localMaterial = stage === "surface" && settings.surfaceOperation !== "uv" && settings.textureMode === "local";
  const meshIds = stage === "assembly" && (settings.assemblyMode === "partial" || settings.assemblyMode === "repair");
  const unityDelivery = stage === "unity" && taskId !== "X04";
  /* 고급 설정 content owned by these options (rarely changed choices, free text, exact numbers). */
  const ownAdvanced = (
    <>
      {splitWhole && (
        <p className="gs-fine" title="몸통에는 팔·손·손가락·다리·발과 의상이 포함됩니다. 분리된 파트는 원본의 실제 면 수를 이어받습니다.">
          전체 모델 → 3파트 분리 → 빠진 면 보완 → 파트별 UV·텍스처 → 조립 → Humanoid → Unity
        </p>
      )}
      {stage === "design" && (
        <>
          {spec.attributes.composition !== 'parts' && composition('완성 모델 구성')}
          {attributeOptions(true)}
          {choice("방향", "direction", "front", [
            ["front", "정면"],
            ["back", "후면"],
            ["left", "왼쪽"],
            ["right", "오른쪽"],
            ["diagonal", "대각선"],
            ["top", "위"],
            ["bottom", "아래"],
          ])}
          {choice("구도", "framing", "full", [
            ["full", "전체"],
            ...(biological ? [["upper", "상반신"], ["face", "얼굴"]] as [string, string][] : []),
            ["part", "지정 부위"],
          ])}
          {biological && choice(
            "자세",
            "pose",
            spec.subject === "human" ? "a" : "natural",
            [
              ["natural", "기본 자세"],
              ["a", "A 포즈"],
              ["t", "T 포즈"],
              ["custom", "직접 지시"],
            ],
          )}
          {choice("배경", "background", "solid", [
            ["solid", "단색"],
            ["transparent", "투명"],
            ["custom", "직접 지시"],
          ])}
          {choice("원근", "perspective", "orthographic", [
            ["orthographic", "모델링 참고용"],
            ["natural", "자연스러운 원근"],
          ])}
          {choice("여백", "margin", "full", [
            ["full", "전체가 보이도록"],
            ["motion", "동작을 위한 넓은 여백"],
          ])}
          <fieldset className="gs-chip-field">
            <legend>수정할 때 유지할 특징</legend>
            <div className="gs-lock-options ui-chips">
              {creationLocks.filter(option => creationLockAppliesToSubject(option.id, spec.subject)).map((option) => (
                <label key={option.id}>
                  <input
                    type="checkbox"
                    disabled={disabled}
                    checked={spec.locks.includes(option.id)}
                    onChange={(event) =>
                      onChange({
                        ...spec,
                        locks: event.target.checked
                          ? [...new Set([...spec.locks, option.id])]
                          : spec.locks.filter((id) => id !== option.id),
                      })
                    }
                  />
                  {option.label} 유지
                </label>
              ))}
            </div>
            {spec.locks.length > 0 && (
              <button type="button" className="gs-clear-all" disabled={disabled}
                onClick={() => onChange({ ...spec, locks: [] })}>
                전체 해제
              </button>
            )}
          </fieldset>
          <label>
            외형 설명
            <textarea
              aria-label="전체 외형 설명"
              rows={3}
              placeholder="예: 윗면은 평평하고 아래쪽만 거친 바위"
              value={spec.instruction}
              disabled={disabled}
              maxLength={12000}
              onChange={(event) =>
                onChange({ ...spec, instruction: event.target.value })
              }
            />
          </label>
        </>
      )}
      {showParts && editedPart && (
        <section className="gs-part-advanced" aria-label={`${editedPart.label} 파트 세부`}>
          <label>
            파트 이름
            <input
              value={editedPart.label}
              disabled={disabled}
              maxLength={60}
              onChange={(event) => setPart(editedPart.id, { label: event.target.value })}
            />
          </label>
          <label>
            이 파트 추가 지시
            <textarea
              rows={2}
              value={editedPart.instruction}
              maxLength={12000}
              disabled={disabled}
              onChange={(event) => setPart(editedPart.id, { instruction: event.target.value })}
            />
          </label>
        </section>
      )}
      {localMaterial && (
        <div className="gs-settings-grid" aria-label="기본 재질 수치">
          <label>
            기본 색
            <input
              aria-label="기본 색"
              disabled={disabled}
              type="color"
              value={String(settings.color ?? "#808080")}
              onChange={(event) => onSetting("color", event.target.value)}
            />
          </label>
          {[
            ["roughness", "거칠기", 0.65],
            ["metallic", "금속성", 0],
            ["emission", "발광", 0],
            ["opacity", "불투명도", 1],
          ].map(([key, label, fallback]) => (
            <label key={String(key)}>
              {label}
              <input
                aria-label={String(label)}
                disabled={disabled}
                type="number"
                min={0}
                max={key === "emission" ? 10 : 1}
                step={0.05}
                value={Number(settings[String(key)] ?? fallback)}
                onChange={(event) =>
                  onSetting(String(key), Number(event.target.value))
                }
              />
            </label>
          ))}
        </div>
      )}
      {meshIds && (
        <label>
          {settings.assemblyMode === "repair" ? "보완할 메시 ID" : "수정할 메시 ID"}
          <textarea
            aria-label="원본 보고서의 메시 ID 목록"
            rows={2}
            disabled={disabled}
            placeholder={'["mesh-id"]'}
            value={String(settings.editMeshIds ?? "")}
            onChange={(event) =>
              onSetting("editMeshIds", event.target.value)
            }
          />
        </label>
      )}
      {unityDelivery && (
        <>
          {settings.lodEnabled === true && (
            <label>
              LOD 면 비율
              <input
                type="number"
                disabled={disabled}
                min={0.05}
                max={0.95}
                step={0.05}
                value={Number(settings.lodRatio ?? 0.5)}
                onChange={(event) =>
                  onSetting("lodRatio", Number(event.target.value))
                }
              />
            </label>
          )}
          <SegSelect label="전달본 텍스처" selectLabel="전달본 텍스처 크기" disabled={disabled}
            value={String(settings.deliveryTextureSize ?? 0)}
            onPick={(value) => onSetting("deliveryTextureSize", Number(value))}
            variant="chips"
            options={[
              { value: "0", label: "원본", selectText: "원본 유지" },
              { value: "512", label: "512" },
              { value: "1024", label: "1K" },
              { value: "2048", label: "2K" },
              { value: "4096", label: "4K" },
            ]} />
          {choice("전달본 압축", "deliveryCompression", "none", [
            ["none", "압축 안 함"],
            ["normal", "일반 압축"],
          ])}
          <p className="gs-fine">전달본에만 적용 · 원본 유지</p>
        </>
      )}
    </>
  );
  const hasOwnAdvanced = splitWhole || stage === "design" || (showParts && !!editedPart) || localMaterial || meshIds || unityDelivery;
  return (
    <div
      className="gs-creation-options"
      data-testid="graphics-creation-options"
    >
      <h2 className="gs-visually-hidden">{stage === 'unity' && taskId === 'X04' ? '파일을 어떻게 내보낼까요?' : stageQuestions[stage]}</h2>
      {splitWhole && <section className="gs-human-workflow" aria-label="인간형 파트 제작 순서">
        <strong>전체 제작 후 3파트 분리</strong>
        <p className="gs-fine">머리 · 몸통 · 머리카락</p>
        {stage === 'model' && <p className="gs-fine">목표 면 수 = 세 파트 합계</p>}
        {stage === 'surface' && <p className="gs-fine">현재 파트: {activePart?.label ?? '선택 필요'}</p>}
      </section>}
      {stage === "design" && (
        <>
          {/* 분류 토글 → 그 분류의 대상 칩. 다른 종류로 바꾸면 오브젝트 종류도 함께 저장한다. */}
          <SegSelect label="분류" selectLabel="분류" disabled={disabled}
            value={browseGroup}
            onPick={(value) => setBrowseGroup(value as CreationSubjectGroup)}
            options={creationSubjectGroups.map((group) => ({ value: group.id, label: group.label }))} />
          <SegSelect label="만들 대상" selectLabel="만들 대상" disabled={disabled} variant="chips"
            value={spec.subject}
            onPick={(value) => {
              const target = creationSubjects.find((subject) => subject.id === value);
              if (!target || value === spec.subject) return;
              const next = changeCreationSubject(spec, value);
              if (target.kind === kind) onChange(next);
              else onSubjectKindChange?.(next, target.kind);
            }}
            options={creationSubjects
              .filter((subject) => subject.group === browseGroup && (!subject.legacy || subject.id === spec.subject))
              .map((subject) => ({ value: subject.id, label: subject.label, disabled: subject.kind !== kind && !onSubjectKindChange }))} />
          {attributeOptions(false)}
          {differsFromProjectStyle(spec, styleGuide) && <div className="gs-toggle-field" data-testid="graphics-project-style-differs">
            <p className="gs-warning">프로젝트 스타일과 달라요 · 프로젝트: {projectStyleOptions.find(option => option.value === guideStyle)?.label}</p>
            <button type="button" className="gs-quiet-action" disabled={disabled}
              onClick={() => onChange({ ...spec, attributes: { ...spec.attributes, style: guideStyle! } })}>프로젝트 스타일 따르기</button>
          </div>}
          <Choices label="이미지 제작 방식" value={settings.designMode ?? 'new'} disabled={disabled}
            onChange={value => onChange(changeCreationDesignMode(spec, value))} values={[
            ["new", "새 이미지"],
            ["reference", "참고 이미지 활용"],
            ["revision", "채택 이미지 수정"],
            ["variation", "디자인 변형"],
            ["equipment", "참조 캐릭터 장비"],
            ["multiview", "멀티뷰"],
            ["parts", "파트별 이미지"],
          ]} />
          {imagePlan && imagePlan.directions.length > 0 && <p className="gs-fine" data-testid="graphics-design-image-total">
            총 {imagePlan.total}장 · {imagePlan.directions.length}방향 × 방향별 {imagePlan.perDirection}개
          </p>}
          {spec.attributes.composition === 'parts' && composition('완성 모델 구성')}
        </>
      )}
      {stage === "model" && (
        <>
          {choice("제작 방식", "modelMethod", "tripo", [
            ["tripo", "Tripo AI 모델"],
            ["local", "규칙형 로컬 모델"],
            ["astra", "Blender + Astra"],
          ])}
          {(strategy !== 'independent-parts' || activeModelPart) && <ModelGeometrySettings
            settings={{ ...settings, ...(activeModelPart ? { faceLimit: activeModelPart.faceLimit } : {}) }} disabled={disabled}
            partLabel={activeModelPart?.label} onChange={(change, adjustToSelection) => {
              const result = updateCreationModelGeometry(spec, change, adjustToSelection);
              onChange(result.spec); return result.notice;
            }} />}
          {settings.modelMethod !== "local" &&
            choice("모델에 사용할 이미지", "inputMode", "image", [
              ["image", "채택 이미지 한 장"],
              ["multiview", "네 방향 원본"],
            ])}
          {inputCheck && inputCheck.issues.length > 0 && <div className="gs-warning" role="status" data-testid="graphics-model-input-check">
            <strong>{inputCheck.level === 'unusable' ? '사용할 수 없는 이미지' : '입력 이미지 확인'}</strong>
            <ul>{inputCheck.issues.map(issue => <li key={issue.code}>{issue.message}</li>)}</ul>
          </div>}
          {inputCheck?.level === 'ok' && <p className="gs-fine" data-testid="graphics-model-input-check">입력 이미지 확인 · {inputCheck.background === 'transparent' ? '투명 배경' : '단색 배경'}</p>}
          {composition('모델 구성')}
        </>
      )}
      {showParts && (
          <div className="gs-parts">
            <h3>파트</h3>
            {spec.parts.map((part) => (
              <div className="gs-part" key={part.id}>
                <div className="gs-part-head">
                  <label className="ui-switch">
                    <input
                      type="checkbox"
                      disabled={disabled}
                      checked={part.enabled}
                      onChange={(event) =>
                        onChange({
                          ...spec,
                          activePartId:
                            !event.target.checked && spec.activePartId === part.id
                              ? spec.parts.find(
                                  (item) => item.id !== part.id && item.enabled,
                                )?.id
                              : spec.activePartId,
                          parts: spec.parts.map((item) =>
                            item.id === part.id
                              ? { ...item, enabled: event.target.checked }
                              : item,
                          ),
                        })
                      }
                    />
                    {part.label}
                  </label>
                  <button
                    type="button"
                    aria-pressed={spec.activePartId === part.id}
                    disabled={disabled || !part.enabled}
                    onClick={() => onChange({ ...spec, activePartId: part.id })}
                  >
                    {spec.activePartId === part.id ? "현재 파트" : "이 파트 설정"}
                  </button>
                </div>
                <p className="gs-part-status">{part.enabled ? partStatus?.[part.id] || '준비 상태 확인 필요' : '이번 제작에서 제외'}</p>
                {spec.activePartId === part.id && stage === "model" && !splitWhole && (
                  <SegSelect label="파트 모델 후보" selectLabel="파트 모델 후보 수" disabled={disabled}
                    value={String(part.count)}
                    onPick={(value) => setPart(part.id, { count: Number(value) })}
                    options={[1, 2, 3, 4].map((n) => ({ value: String(n), label: `${n}개`, selectText: String(n) }))} />
                )}
              </div>
            ))}
            <button
              type="button"
              className="gs-quiet-action"
              disabled={disabled || spec.parts.length >= 12}
              onClick={() => {
                const id = `part-${Date.now().toString(36)}`;
                onChange({
                  ...spec,
                  parts: [
                    ...spec.parts,
                    {
                      id,
                      label: `추가 파트 ${spec.parts.length + 1}`,
                      enabled: true,
                      instruction: "",
                      faceLimit: splitWhole ? '' : 5000,
                      count: 1,
                    },
                  ],
                  activePartId: id,
                });
              }}
            >
              파트 추가
            </button>
          </div>
        )}
      {stage === "surface" && (
        <>
          {choice("이번에 할 작업", "surfaceOperation", "texture", [
            ["uv", "UV 준비"],
            ["texture", "텍스처 · 재질"],
          ])}
          {settings.surfaceOperation === "uv"
            ? choice("UV 방식", "uvMode", "keep", [
                ["keep", "기존 UV 유지"],
                ["local", "로컬 UV"],
                ["tripo", "Tripo Smart UV"],
              ])
            : choice("표면 제작 방식", "textureMode", "tripo", [
                ["tripo", "AI 텍스처"],
                ["local", "로컬 기본 재질"],
              ])}
          {settings.surfaceOperation !== "uv" &&
            settings.textureMode !== "local" &&
            choice("텍스처 참조", "textureReference", "auto", [
              ["auto", "채택 이미지 사용"],
              ["text", "설명만 사용"],
            ])}
          {spec.attributes.composition === 'parts' && settings.surfaceOperation !== 'uv' && settings.textureMode !== 'local' && <p className="gs-fine" title="전체 전신 이미지를 파트 참조로 자동 사용하지 않습니다. 파트 이미지를 준비하거나 ‘설명만 사용’을 직접 선택하세요.">
            채택 이미지 = 현재 파트 이미지
          </p>}
          <p className="gs-fine" title={settings.textureMode === "local" ? "로컬 기본 재질은 선택한 수치 그대로 1개를 만듭니다. 동일한 설정의 복제 후보는 만들지 않습니다." : "후보 수는 스타일 대안 수이며 텍스처 맵 개수가 아닙니다."}>
            {settings.textureMode === "local" ? "설정한 값으로 1개" : "후보마다 다른 스타일로 만들어요"}
          </p>
        </>
      )}
      {stage === "assembly" && (
        <>
          <Choices label="이번에 할 작업" value={settings.assemblyMode ?? 'correct'} disabled={disabled}
            onChange={value => onChange(changeCreationAssemblyMode(spec, value))} values={[
            ["correct", "전체 비율·모양 수정"],
            ["assemble", "채택 파트 조립"],
            ["separate", "모델 파트 분리"],
            ["partial", "지정 메시만 수정"],
            ["repair", "빠진 면 보완"],
          ]} />
          {settings.assemblyMode === 'assemble' && <section className="gs-human-workflow" aria-label="파트 조립 배치 방식">
            {choice('조립 배치', 'assemblyPlacement', 'fit', [
              ['fit', '비율·위치 맞추기 · Astra'],
              ['keep', '기존 배치 유지 · 로컬'],
            ])}
          </section>}
          {settings.assemblyMode === 'correct' && settings.editSourceMode === 'candidate' && <section className="gs-human-workflow" aria-label="선택 결과 추가 보정">
            <strong>선택한 결과에서 이어서 보정</strong>
            <p>{activePart ? `현재 파트: ${activePart.label}. ` : ''}형태·비율만 수정</p>
            <p className="gs-fine">면 연결·UV·재질 유지 · 별도 후보</p>
          </section>}
          {settings.assemblyMode === "repair" && (
            <section className="gs-human-workflow" aria-label="빠진 면 보완 범위">
              <strong>빠진 면만 추가</strong>
              <p title="아직 채택하지 않은 분리 결과도 선택할 수 있습니다. 단일 메시 파트는 전체를 대상으로 하며, 메시가 여럿이면 미리보기에서 하나를 선택하세요.">미리보기에서 원본 파트 선택</p>
              <p className="gs-fine" title="리깅·변형·동작이 없는 원본만 지원합니다. 보완할 위치를 이번 단계 지시에 적고, 목처럼 연결을 위해 열린 경계는 유지하도록 지정하세요.">{activePart ? `현재 파트: ${activePart.label}. ` : ''}리깅 전 원본만</p>
              <div className="gs-settings-grid">
                {([['repairMaxAddedFaces', '추가 면 상한', 1500, 1], ['repairMaxAddedVertices', '추가 정점 상한', 1000, 0]] as const).map(([key, label, fallback, min]) => (
                  <label key={key}>{label}<input aria-label={label} type="number" min={min} max={4000} step={1} disabled={disabled}
                    value={settings[key] === '' ? '' : Number(settings[key] ?? fallback)}
                    onChange={event => onSetting(key, event.target.value === '' ? '' : Number(event.target.value))} /></label>
                ))}
              </div>
              <p className="gs-fine">상한 안에서만 추가 · 기존 면·정점·UV·재질 보존 검사</p>
            </section>
          )}
        </>
      )}
      {stage === "rig" && (
        <>
          {!(settings.rigType === 'generic' && isAnimalBody(settings.rigBody)) && choice("Unity 리그 종류", "rigType", "generic", [
            ["none", "리깅 안 함"],
            // People are rigged by Auto-Rig Pro; an older request keeps showing what it was.
            ...(settings.rigType === 'humanoid' ? [["humanoid", "Humanoid · 사람형"] as [string, string]] : []),
            ["generic", "Generic · 기타 형태"],
            ["existing", "기존 뼈대 웨이트 보정"],
          ])}
          {spec.subject === 'human' && settings.rigType === 'humanoid' &&
            <label className="ui-switch" title="몸통·팔다리 기본 포함 · 표정·물리 제외"><input type="checkbox" aria-label="손가락 본 · 양손" checked={settings.rigFingers !== false} disabled={disabled}
              onChange={event => onSetting('rigFingers', event.target.checked)} />손가락 본 · 양손</label>}
        </>
      )}
      {stage === "animation" && (
        <>
          {choice("이번에 만들 결과", "animationMode", "source", [
            ["source", "측면 참고 이미지"],
            ["video", "AI 동작 영상"],
            ["reference", "채택 영상으로 3D 동작"],
            ["text", "지시로 3D 동작"],
            ["revision", "기존 클립 수정"],
            ["retarget", "다른 동작 옮기기"],
          ])}
          {taskId !== "N10" && choice("동작 프리셋", "motionPreset", "idle", [
            ["idle", "대기"],
            ["walk", "걷기"],
            ["run", "달리기"],
            ["jump", "점프"],
            ["attack", "공격"],
            ["custom", "직접 작성"],
          ])}
          <label className="ui-switch" title="끄면 제자리 동작">
            <input
              type="checkbox"
              disabled={disabled}
              checked={settings.rootMotion === true}
              onChange={(event) =>
                onSetting("rootMotion", event.target.checked)
              }
            />
            이동 동작
          </label>
        </>
      )}
      {stage === "unity" && (
        <>
          {choice("전달 방식", "deliveryMode", "unity", [
            ["unity", "Unity 프로젝트 전달"],
            ["files", "FBX · GLB 파일 내보내기"],
          ])}
          {taskId === 'X04' && autoRigFileExport && <p className="gs-fine" data-testid="graphics-auto-rig-export-note" title="게임용 리그는 이전에 검증한 FBX를 그대로 복사합니다. 함께 내보내는 GLB는 변형 검사용이며 게임용 본 구조를 보장하지 않습니다.">자동 리그 · FBX 필수</p>}
          {taskId === 'X04' && autoRigFileExport && settings.exportFormat === 'glb' && <p role="alert">자동 리그는 GLB만 내보낼 수 없습니다. FBX를 포함하세요.</p>}
          {unityDelivery && <>{choice("충돌체", "collider", "none", [
            ["none", "추가 안 함"],
            ["box", "상자"],
            ["mesh", "메시"],
            ["convex", "볼록 메시"],
          ])}
          <label className="ui-switch">
            <input
              type="checkbox"
              disabled={disabled}
              checked={settings.lodEnabled === true}
              onChange={(event) =>
                onSetting("lodEnabled", event.target.checked)
              }
            />
            정적 모델 LOD 생성
          </label>
          </>}
        </>
      )}
      {cost && <p className="gs-fine" data-testid="graphics-cost-estimate" title="앱에 저장된 공개 요금 기준 추정입니다. 실제 견적과 청구는 준비 후 승인 카드에서 확인하세요.">
        {cost.label} · 실행 전 승인
      </p>}
      {extra}
      {(hasOwnAdvanced || advanced) && (
        <Advanced key={stage} hint={stage === "design" ? "세부 외형 · 구도 옵션" : undefined}>
          {ownAdvanced}
          {advanced}
        </Advanced>
      )}
    </div>
  );
}
