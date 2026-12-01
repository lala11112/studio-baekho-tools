import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { Plus, Trash2, X } from "lucide-react";
import {
  elementNames,
  elements,
  stats,
  statNames,
  type EffectDraft,
  type ItemDraft,
  type ItemPatch,
  type SainGeomItemProject,
} from "../shared/four-tiger-items";
import { itemSeeds } from "../shared/four-tiger-item-seed";
import { FourTigerMenu } from "./FourTigerMenu";
const jobNames: Record<string, string> = {
  queued: "대기 중",
  running: "만드는 중",
  generated: "검사 중",
  validated: "완료",
  reviewed: "검토됨",
  failed: "실패",
  interrupted: "중단됨",
  unknown: "결과 불명",
  cancelled: "취소됨",
};
export function ItemIcon({
  projectId,
  item,
  size = 64,
}: {
  projectId: string;
  item: ItemDraft;
  size?: number;
}) {
  const [url, setUrl] = useState(""),
    [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    setUrl("");
    setError("");
    if (item.selectedIconVersion)
      void window.fourTigerItems
        .readIcon({
          projectId,
          candidateKey: item.candidateKey,
          versionId: item.selectedIconVersion,
        })
        .then((url) => {
          if (alive) setUrl(url);
        })
        .catch(() => {
          if (alive) setError("파일 확인 필요");
        });
    return () => {
      alive = false;
    };
  }, [projectId, item.candidateKey, item.selectedIconVersion]);
  return (
    <div className="fti-icon" style={{ width: size, height: size }}>
      {url ? (
        <img src={url} alt={`${item.name} 아이콘`} width={size} height={size} />
      ) : (
        <span>{error || "미생성"}</span>
      )}
    </div>
  );
}
type Props = {
  project: SainGeomItemProject;
  item: ItemDraft;
  busy: boolean;
  save: (patch: ItemPatch) => Promise<boolean>;
  act: (fn: () => Promise<unknown>) => Promise<boolean>;
  onDirtyChange?: (dirty: boolean) => void;
  onClose?: () => void;
  /** Filled with this editor's save; resolves true only when everything on screen was saved. */
  saveRef?: MutableRefObject<(() => Promise<boolean>) | null>;
};
export function FourTigerItemEditor({
  project,
  item,
  busy,
  save,
  act,
  onDirtyChange,
  onClose,
  saveRef,
}: Props) {
  const [draft, setDraft] = useState<ItemDraft>(item),
    [dirty, setDirty] = useState(false),
    [light, setLight] = useState(false),
    [abandonJob, setAbandonJob] = useState<string | null>(null);
  const editGeneration = useRef(0),
    currentCandidate = useRef(item.candidateKey);
  currentCandidate.current = item.candidateKey;
  useEffect(() => {
    editGeneration.current++;
    setDraft(item);
    setDirty(false);
  }, [item.candidateKey]);
  useEffect(() => {
    if (!dirty) setDraft(item);
  }, [item, dirty]);
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, item.candidateKey, onDirtyChange]);
  const api = window.fourTigerItems,
    revisionInput = {
      projectId: project.projectId,
      expectedRevision: project.revision,
    },
    input = { ...revisionInput, candidateKey: item.candidateKey };
  const edit = (patch: ItemPatch) => {
    editGeneration.current++;
    setDraft((d) => ({ ...d, ...patch }));
    setDirty(true);
  };
  const effect = (n: number, patch: Partial<EffectDraft>) =>
    edit({
      effects: draft.effects.map((e, i) => (i === n ? { ...e, ...patch } : e)),
    });
  // 취소: 마지막으로 저장된 값으로 되돌린다(화면 상태만)
  const revert = () => {
    editGeneration.current++;
    setDraft(item);
    setDirty(false);
  };
  const seed =
    itemSeeds.find(
      (s) =>
        s.itemId ===
        project.synergyReferences
          .flatMap((s) => s.items)
          .find((r) => r.candidateKey === item.candidateKey)?.originalId,
    ) ||
    itemSeeds.find((s) => s.element === item.element && s.grade === item.grade);
  const commit = async (): Promise<boolean> => {
    const generation = editGeneration.current,
      candidate = item.candidateKey;
    const {
      name,
      itemId,
      description,
      element,
      grade,
      effects,
      unsupportedEffectNotes,
      synergyTags,
      iconPrompt,
    } = draft;
    if (
      (await save({
        name,
        itemId,
        description,
        element,
        grade,
        effects,
        unsupportedEffectNotes,
        synergyTags,
        iconPrompt,
      })) &&
      generation === editGeneration.current &&
      candidate === currentCandidate.current
    ) {
      setDirty(false);
      return true;
    }
    return false;
  };
  if (saveRef) saveRef.current = commit;
  const iconJobs = project.jobs
      .filter((j) => j.candidateKey === item.candidateKey)
      .slice(-2),
    dataChecked = item.review.dataRevision === item.contentRevision,
    iconChecked = item.review.iconContentRevision === item.contentRevision,
    reviewTouched =
      item.review.state !== "draft" ||
      item.review.dataRevision !== null ||
      item.review.iconContentRevision !== null;
  // 고르기 칸(세그먼트)과 숨긴 <select>(테스트·스크립트가 selectOption으로 쓴다)가 같은 변경을 거친다.
  const setStat = (n: number, stat: EffectDraft["stat"]) => {
    const ratio = ["maxHp", "normalDamage", "switchDamage"].includes(stat);
    effect(n, {
      stat,
      unit: ratio ? "ratio" : stat === "spRegen" ? "SPPerSecond" : "SP",
      operation: ratio ? "addRatio" : "add",
    });
  };
  const setTrigger = (n: number, trigger: EffectDraft["trigger"]) => {
    if (draft.effects[n]?.trigger === trigger) return;
    effect(n, {
      trigger,
      durationSeconds: trigger === "whileOwned" ? null : 3,
    });
  };
  const setScope = (n: number, scope: "all" | "selected") => {
    const current = draft.effects[n]?.targetForms === "all" ? "all" : "selected";
    if (current === scope) return;
    effect(n, { targetForms: scope === "all" ? "all" : [item.element] });
  };
  const setGrade = (grade: ItemDraft["grade"]) => {
    if (draft.grade !== grade) edit({ grade });
  };
  return (
    <aside className="fti-editor" data-testid="item-editor">
      <div className="fti-section-title">
        <div>
          <small>
            {elementNames[item.element]} · {item.grade}등급
          </small>
          <h2>{item.name || "이름 없음"}</h2>
        </div>
        <span className="fti-section-tools">
          <span className={`fti-chip ${dirty ? "review" : "neutral"}`}>
            {dirty ? "저장 전" : "저장됨"}
          </span>
          {onClose && (
            <button
              type="button"
              className="fti-icon-btn"
              data-testid="item-deselect"
              aria-label="선택 해제"
              title={dirty ? "저장하거나 취소한 뒤 닫기" : "선택 해제"}
              disabled={dirty}
              onClick={onClose}
            >
              <X size={18} aria-hidden="true" />
            </button>
          )}
        </span>
      </div>

      <section className="fti-editor-group">
        <h3>기본 정보</h3>
        <label>
          이름
          <input
            aria-label="아이템 이름"
            value={draft.name}
            onChange={(e) => edit({ name: e.target.value })}
          />
        </label>
        <div className="fti-field">
          <span className="fti-field-label">오행</span>
          <div className="ui-seg fti-seg-fill" role="group" aria-label="오행 선택">
            {elements.map((el) => (
              <button
                key={el}
                type="button"
                aria-pressed={draft.element === el}
                onClick={() => {
                  if (draft.element !== el) edit({ element: el });
                }}
              >
                {elementNames[el]}
              </button>
            ))}
          </div>
        </div>
        <div className="fti-row fti-grade-row">
          <div className="fti-field">
            <span className="fti-field-label">등급</span>
            <div className="ui-seg" role="group" aria-label="등급 선택">
              {([1, 2, 3, 4] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  aria-pressed={draft.grade === g}
                  onClick={() => setGrade(g)}
                >
                  {g}
                </button>
              ))}
            </div>
            <select
              className="fti-sr"
              tabIndex={-1}
              aria-label="아이템 등급"
              value={draft.grade}
              onChange={(e) =>
                setGrade(Number(e.target.value) as ItemDraft["grade"])
              }
            >
              {[1, 2, 3, 4].map((g) => (
                <option key={g}>{g}</option>
              ))}
            </select>
          </div>
          <label className="fti-price">
            구매가
            <output data-testid="item-price">
              {[20, 40, 80, 160][draft.grade - 1]} G
            </output>
          </label>
        </div>
      </section>

      <section className="fti-editor-group">
        <h3 title="효과 수치는 검토 대기 중인 제안입니다.">효과</h3>
        {draft.effects.map((e, n) => (
          <fieldset key={n} className="fti-effect">
            <legend>효과 {n + 1}</legend>
            <button
              type="button"
              className="fti-quiet fti-effect-delete"
              onClick={() =>
                edit({ effects: draft.effects.filter((_, i) => i !== n) })
              }
            >
              <Trash2 size={15} aria-hidden="true" />
              삭제
            </button>
            <div className="fti-row fti-effect-main">
              <FourTigerMenu
                className="fti-stat-menu"
                value={e.stat}
                options={stats.map((s) => ({ value: s, label: statNames[s] }))}
                onChange={(value) => setStat(n, value as EffectDraft["stat"])}
              />
              <select
                className="fti-sr"
                tabIndex={-1}
                aria-label={`효과 ${n + 1} 종류`}
                value={e.stat}
                onChange={(ev) =>
                  setStat(n, ev.target.value as EffectDraft["stat"])
                }
              >
                {stats.map((s) => (
                  <option key={s} value={s}>
                    {statNames[s]}
                  </option>
                ))}
              </select>
              <label className="fti-inline">
                <input
                  type="number"
                  step="any"
                  aria-label={`효과 ${n + 1} 값`}
                  value={Number(
                    (e.amount * (e.unit === "ratio" ? 100 : 1)).toFixed(5),
                  )}
                  onChange={(ev) =>
                    effect(n, {
                      amount:
                        Number(ev.target.value) /
                        (e.unit === "ratio" ? 100 : 1),
                    })
                  }
                />
                <span className="fti-unit">
                  {e.unit === "ratio"
                    ? "%"
                    : e.unit === "SPPerSecond"
                      ? "SP/초"
                      : "SP"}
                </span>
              </label>
            </div>
            <div className="fti-effect-segs">
            <div
              className="ui-seg fti-seg-fill"
              role="group"
              aria-label={`효과 ${n + 1} 발동 선택`}
            >
              <button
                type="button"
                aria-pressed={e.trigger === "whileOwned"}
                onClick={() => setTrigger(n, "whileOwned")}
              >
                보유 중
              </button>
              <button
                type="button"
                aria-pressed={e.trigger === "formSwitchSucceeded"}
                onClick={() => setTrigger(n, "formSwitchSucceeded")}
              >
                전환 성공 후
              </button>
            </div>
            <select
              className="fti-sr"
              tabIndex={-1}
              aria-label={`효과 ${n + 1} 발동`}
              value={e.trigger}
              onChange={(ev) =>
                setTrigger(n, ev.target.value as EffectDraft["trigger"])
              }
            >
              <option value="whileOwned">보유 중</option>
              <option value="formSwitchSucceeded">전환 성공 후</option>
            </select>
            {e.trigger === "formSwitchSucceeded" && (
              <div className="fti-field fti-field-inline">
                <span className="fti-field-label">지속</span>
                <div
                  className="ui-seg"
                  role="group"
                  aria-label={`효과 ${n + 1} 지속 선택`}
                >
                  {[2, 3, 5, 10].map((s) => (
                    <button
                      key={s}
                      type="button"
                      aria-pressed={(e.durationSeconds ?? 3) === s}
                      onClick={() => effect(n, { durationSeconds: s })}
                    >
                      {s}초
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div
              className="ui-seg fti-seg-fill"
              role="group"
              aria-label={`효과 ${n + 1} 적용 범위 선택`}
            >
              <button
                type="button"
                aria-pressed={e.targetForms === "all"}
                onClick={() => setScope(n, "all")}
              >
                모든 폼
              </button>
              <button
                type="button"
                aria-pressed={e.targetForms !== "all"}
                onClick={() => setScope(n, "selected")}
              >
                고른 폼
              </button>
            </div>
            <select
              className="fti-sr"
              tabIndex={-1}
              aria-label={`효과 ${n + 1} 적용 범위`}
              value={e.targetForms === "all" ? "all" : "selected"}
              onChange={(ev) =>
                setScope(n, ev.target.value === "all" ? "all" : "selected")
              }
            >
              <option value="all">모든 폼</option>
              <option value="selected">고른 폼</option>
            </select>
            </div>
            {e.targetForms !== "all" && (
              <div className="ui-chips fti-form-chips">
                {elements.map((el) => (
                  <label key={el}>
                    <input
                      type="checkbox"
                      aria-label={`효과 ${n + 1} ${elementNames[el]} 폼`}
                      checked={e.targetForms.includes(el)}
                      onChange={(ev) => {
                        const forms =
                          e.targetForms === "all" ? [] : e.targetForms;
                        effect(n, {
                          targetForms: ev.target.checked
                            ? [...forms, el]
                            : forms.filter((f) => f !== el),
                        });
                      }}
                    />
                    {elementNames[el]}
                  </label>
                ))}
              </div>
            )}
          </fieldset>
        ))}
        <button
          className="fti-add"
          onClick={() =>
            edit({
              effects: [
                ...draft.effects,
                {
                  stat: "maxSp",
                  operation: "add",
                  unit: "SP",
                  amount: 1,
                  trigger: "whileOwned",
                  targetForms: "all",
                  durationSeconds: null,
                  stackLimit: 1,
                  refreshPolicy: "refresh",
                  removeOnItemLoss: true,
                },
              ],
            })
          }
        >
          <Plus size={16} aria-hidden="true" />
          효과 추가
        </button>
      </section>

      <section className="fti-editor-group">
        <h3>설명</h3>
        <p className="fti-desc-preview">{draft.description || "설명 없음"}</p>
        {item.descriptionStale && (
          <div className="fti-warning" title="효과 변경 후 설명 확인이 필요합니다.">
            설명 확인 필요
          </div>
        )}
        <div className="fti-row">
          <button
            disabled={busy || dirty}
            onClick={() =>
              void act(() =>
                api.acknowledgeDescription({ ...input, regenerate: true }),
              )
            }
          >
            효과로 설명 만들기
          </button>
          <button
            disabled={busy || dirty}
            onClick={() =>
              void act(() =>
                api.acknowledgeDescription({ ...input, regenerate: false }),
              )
            }
          >
            설명 확인
          </button>
        </div>
      </section>

      <section className="fti-editor-group">
        <h3>아이콘</h3>
        <div className={`fti-previews ${light ? "light" : ""}`}>
          <ItemIcon projectId={project.projectId} item={item} size={64} />
          <ItemIcon projectId={project.projectId} item={item} size={128} />
        </div>
        <label className="ui-switch fti-switch">
          <input
            type="checkbox"
            checked={light}
            onChange={(ev) => setLight(ev.target.checked)}
          />
          밝은 배경
        </label>
        <details className="fti-editor-more">
          <summary>256px 보기</summary>
          <div className={`fti-previews ${light ? "light" : ""}`}>
            <ItemIcon projectId={project.projectId} item={item} size={256} />
          </div>
        </details>
        <div className="fti-field">
          <span className="fti-field-label">아이콘 버전</span>
          <FourTigerMenu
            className="fti-version-menu"
            value={item.selectedIconVersion ?? ""}
            placeholder="선택 없음"
            disabled={busy || dirty || !item.icons.length}
            options={item.icons.map((v, n) => ({
              value: v.versionId,
              label: `${n + 1}번째`,
              note: v.contentRevision !== item.contentRevision ? "이전 내용" : undefined,
            }))}
            onChange={(versionId) =>
              void act(() => api.selectIcon({ ...input, versionId }))
            }
          />
          <select
            className="fti-sr"
            tabIndex={-1}
            aria-label="아이콘 버전"
            value={item.selectedIconVersion ?? ""}
            onChange={(e) =>
              void act(() =>
                api.selectIcon({ ...input, versionId: e.target.value }),
              )
            }
            disabled={busy || dirty}
          >
            <option value="" disabled>
              선택 없음
            </option>
            {item.icons.map((v, n) => (
              <option key={v.versionId} value={v.versionId}>
                {n + 1}번째
                {v.contentRevision !== item.contentRevision ? " · 이전 내용" : ""}
              </option>
            ))}
          </select>
        </div>
        <button
          data-testid="generate-one"
          disabled={
            busy ||
            dirty ||
            project.jobs.some(
              (j) =>
                j.candidateKey === item.candidateKey &&
                ["running", "queued", "unknown", "generated"].includes(
                  j.status,
                ),
            )
          }
          onClick={() =>
            void act(() =>
              api.generateIcons({
                ...revisionInput,
                candidateKeys: [item.candidateKey],
              }),
            )
          }
        >
          {item.icons.length ? "새 버전 만들기" : "아이콘 만들기"}
        </button>
        {iconJobs.map((j) => (
          <div
            className={`fti-job ${["running", "queued", "generated"].includes(j.status) ? "working" : ""}`}
            key={j.jobId}
            title={j.status}
          >
            {jobNames[j.status] ?? j.status}
            {j.error ? ` · ${j.error}` : ""}
            {j.status === "unknown" && (
              <button
                data-testid="abandon-unknown"
                disabled={busy || dirty}
                title="결과 없는 요청의 기록을 종료합니다"
                onClick={() => setAbandonJob(j.jobId)}
              >
                기록 종료
              </button>
            )}
          </div>
        ))}
      </section>

      <section className="fti-editor-group">
        <h3>검토</h3>
        <p className="fti-review-state">
          <span className={`fti-chip ${dataChecked ? "success" : "review"}`}>
            데이터 {dataChecked ? "확인됨" : "미확인"}
          </span>
          <span className={`fti-chip ${iconChecked ? "success" : "review"}`}>
            아이콘 {iconChecked ? "확인됨" : "미확인"}
          </span>
        </p>
        <div className="fti-row">
          <button
            data-testid="review-data"
            disabled={busy || dirty}
            onClick={() =>
              void act(() =>
                api.reviewItems({
                  ...revisionInput,
                  candidateKeys: [item.candidateKey],
                  action: "reviewData",
                  note: "",
                }),
              )
            }
          >
            데이터 검토 완료
          </button>
          <button
            data-testid="review-icon"
            disabled={busy || dirty || !item.selectedIconVersion}
            onClick={() =>
              void act(() =>
                api.reviewItems({
                  ...revisionInput,
                  candidateKeys: [item.candidateKey],
                  action: "reviewIcon",
                  note: "",
                }),
              )
            }
          >
            아이콘 검토 완료
          </button>
          {reviewTouched && (
            <button
              className="fti-quiet-btn"
              data-testid="review-reset"
              disabled={busy || dirty}
              title="검토·보류·채택을 지우고 초안으로 되돌려요"
              onClick={() =>
                void act(() =>
                  api.reviewItems({
                    ...revisionInput,
                    candidateKeys: [item.candidateKey],
                    action: "reset",
                    note: "",
                  }),
                )
              }
            >
              검토 해제
            </button>
          )}
        </div>
        <details className="fti-editor-more">
          <summary>원문 제안</summary>
          <p>
            {seed?.name} ·{" "}
            {seed?.effects
              .map(
                (e) =>
                  `${statNames[e.stat]} ${e.unit === "ratio" ? `${e.amount * 100}%` : e.amount}`,
              )
              .join(", ")}
          </p>
          <p title={`현재 내용 r${item.contentRevision}`}>
            저장 이력{" "}
            {
              project.reviewHistory.filter(
                (h) => h.candidateKey === item.candidateKey,
              ).length
            }
            건
          </p>
        </details>
      </section>

      <details className="ui-advanced fti-advanced">
        <summary>
          고급 설정
          {draft.synergyTags.length ? (
            <span className="fti-chip neutral">태그 {draft.synergyTags.length}</span>
          ) : null}
        </summary>
        <label>
          ID
          <input
            aria-label="아이템 ID"
            value={draft.itemId}
            onChange={(e) => edit({ itemId: e.target.value })}
          />
        </label>
        <label>
          설명
          <textarea
            aria-label="아이템 설명"
            rows={3}
            value={draft.description}
            onChange={(e) => edit({ description: e.target.value })}
          />
        </label>
        <label>
          아이콘 요청
          <textarea
            aria-label="아이콘 요청"
            rows={3}
            value={draft.iconPrompt}
            onChange={(e) => edit({ iconPrompt: e.target.value })}
          />
        </label>
        {draft.effects.map((e, n) =>
          e.trigger === "formSwitchSucceeded" ? (
            <label key={n}>
              효과 {n + 1} 지속(초)
              <input
                type="number"
                min="0.1"
                step="0.1"
                aria-label={`효과 ${n + 1} 지속 초`}
                value={e.durationSeconds ?? 3}
                onChange={(ev) =>
                  effect(n, { durationSeconds: Number(ev.target.value) })
                }
              />
            </label>
          ) : null,
        )}
        <label>
          태그
          <input
            value={draft.synergyTags.join(", ")}
            onChange={(e) =>
              edit({
                synergyTags: e.target.value
                  .split(",")
                  .map((s) => s.trim())
                  .filter(Boolean),
              })
            }
          />
        </label>
        <label>
          미지원 효과
          <textarea
            rows={2}
            value={draft.unsupportedEffectNotes}
            onChange={(e) => edit({ unsupportedEffectNotes: e.target.value })}
          />
        </label>
      </details>

      <div className={`fti-editor-save ${dirty ? "dirty" : ""}`}>
        {dirty && (
          <button
            type="button"
            className="fti-editor-cancel"
            data-testid="cancel-item"
            disabled={busy}
            title="마지막 저장 상태로 되돌려요"
            onClick={revert}
          >
            취소
          </button>
        )}
        <button
          className="fti-primary"
          data-testid="save-item"
          disabled={busy || !dirty}
          title="저장한 다음 검토하거나 아이콘을 생성할 수 있어요"
          onClick={() => void commit()}
        >
          저장
        </button>
      </div>

      {abandonJob && (
        <div
          className="fti-modal"
          role="dialog"
          aria-modal="true"
          aria-label="불명 요청 기록 종료 확인"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) setAbandonJob(null);
          }}
        >
          <div>
            <button
              type="button"
              className="fti-icon-btn fti-modal-close"
              aria-label="닫기"
              disabled={busy}
              onClick={() => setAbandonJob(null)}
            >
              <X size={18} aria-hidden="true" />
            </button>
            <h2>기존 결과를 확인했나요?</h2>
            <p>
              먼저 ‘기존 결과 복구’를 해 보세요. 원격 작업은 취소되지 않고
              기록·파일은 보존돼요.
            </p>
            <div className="fti-modal-actions">
              <button disabled={busy} onClick={() => setAbandonJob(null)}>
                취소
              </button>
              <button
                className="fti-primary"
                data-testid="confirm-abandon"
                disabled={busy}
                onClick={() =>
                  void act(() =>
                    api.abandonUnknown({ ...revisionInput, jobId: abandonJob }),
                  ).then((ok) => {
                    if (ok) setAbandonJob(null);
                  })
                }
              >
                기록 종료
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
