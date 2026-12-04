import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  CircleAlert,
  Download,
  Headphones,
  LoaderCircle,
  Music2,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import {
  BGM_GENRES,
  BGM_MAX_BUDGET_USD,
  BGM_MOODS,
  BGM_PRICE_CHECKED,
  BGM_PRICE_USD,
  type BgmState,
  type BgmStatus,
} from "../shared/bgm";

const statusNames: Record<BgmStatus, string> = {
  submitting: "전송 중",
  queued: "대기 중",
  generating: "만드는 중",
  "download-pending": "저장 중",
  ready: "준비됨",
  failed: "실패",
  uncertain: "확인 필요",
};
const pollingStatuses: BgmStatus[] = [
  "submitting",
  "queued",
  "generating",
  "download-pending",
];
const phaseNames = {
  idle: "실행 전",
  working: "진행 중",
  review: "결과 확인",
} as const;
const dollars = (value: number) => `USD ${value.toFixed(2)}`;
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

function dateLabel(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat("ko-KR", {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(date)
    : "저장된 작업";
}

export function BgmWorkshop({ active = true }: { active?: boolean }) {
  const bridge = typeof window.bgm !== "undefined";
  const [state, setState] = useState<BgmState | null>(null);
  const [genres, setGenres] = useState<string[]>([]);
  const [moods, setMoods] = useState<string[]>([]);
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [needsReconcile, setNeedsReconcile] = useState(true);
  const [exportNotice, setExportNotice] = useState<{
    text: string;
    path?: string;
  } | null>(null);
  const [audioErrors, setAudioErrors] = useState<Record<string, boolean>>({});
  const [audioVersions, setAudioVersions] = useState<Record<string, number>>(
    {},
  );
  const [budgetText, setBudgetText] = useState<string | null>(null);
  const [keyText, setKeyText] = useState("");
  const costDetails = useRef<HTMLDetailsElement>(null);
  const alive = useRef(true);
  const locked = useRef(false);
  const latest = useRef<BgmState | null>(null);
  const pollIndex = useRef(0);
  const root = useRef<HTMLElement>(null);

  // Every bridge operation shares one gate, including background status checks.
  // Paid calls are reachable only through explicit button handlers below.
  const runState = useCallback(
    async (kind: string, action: () => Promise<BgmState>) => {
      if (!bridge || locked.current) return;
      locked.current = true;
      setBusy(kind);
      if (kind !== "poll") setError("");
      try {
        const next = await action();
        latest.current = next;
        if (alive.current) {
          setState(next);
          setNeedsReconcile(false);
          setError("");
        }
      } catch (cause) {
        // An IPC rejection is not proof a paid submission failed. Re-read the
        // durable ledger before permitting another paid operation.
        if (kind === "generate" || kind.startsWith("retry:")) {
          if (alive.current) setNeedsReconcile(true);
          try {
            const next = await window.bgm.state();
            latest.current = next;
            if (alive.current) {
              setState(next);
              setNeedsReconcile(false);
            }
          } catch {
            /* Keep paid actions blocked until a successful state read. */
          }
        }
        if (alive.current) setError(errorText(cause));
      } finally {
        locked.current = false;
        if (alive.current) setBusy("");
      }
    },
    [bridge],
  );

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    if (!active || !bridge) return;
    void runState("load", () => window.bgm.state());
    const timer = window.setInterval(() => {
      if (locked.current) return;
      const candidates =
        latest.current?.candidates.filter(
          (candidate) =>
            candidate.requestId && pollingStatuses.includes(candidate.status),
        ) ?? [];
      if (!candidates.length) return;
      const candidate = candidates[pollIndex.current++ % candidates.length];
      void runState("poll", () => window.bgm.refresh(candidate.id));
    }, 3000);
    return () => window.clearInterval(timer);
  }, [active, bridge, runState]);

  useEffect(() => {
    if (!active)
      root.current?.querySelectorAll("audio").forEach((audio) => audio.pause());
  }, [active]);

  const price = state?.priceUsd ?? BGM_PRICE_USD;
  const batchCost = price * 3;
  const reserved = state?.totalReservedUsd ?? 0;
  const remaining = Math.max(0, (state?.budgetUsd ?? 0) - reserved);
  // How much of the app's budget is left, shown beside the button so nobody has to open the cost section.
  const remainingRuns = batchCost > 0 ? Math.floor((remaining + 0.000001) / batchCost) : 0;
  const remainingShare = state?.budgetUsd ? Math.min(100, (remaining / state.budgetUsd) * 100) : 0;
  const hasInput =
    genres.length > 0 || moods.length > 0 || description.trim().length > 0;
  const hasPendingSubmission = state?.candidates.some(
    (candidate) => candidate.status === "submitting",
  );
  const canPay = Boolean(
    state?.configured && !busy && !needsReconcile && !hasPendingSubmission,
  );
  const canGenerate = canPay && hasInput && remaining + 0.000001 >= batchCost;
  const selected = state?.candidates.find(
    (candidate) =>
      candidate.id === state.selectedId &&
      candidate.status === "ready" &&
      candidate.previewUrl,
  );
  const batches = new Map<string, NonNullable<BgmState["candidates"]>>();
  for (const candidate of state?.candidates ?? []) {
    const batch = batches.get(candidate.batchId) ?? [];
    batch.push(candidate);
    batches.set(candidate.batchId, batch);
  }
  const orderedBatches = [...batches.entries()].sort((a, b) =>
    b[1][0].createdAt.localeCompare(a[1][0].createdAt),
  );
  // 결과 카드 머리의 상태 알약(화면 표시용 파생 값)
  const candidateCount = state?.candidates.length ?? 0;
  const phase: keyof typeof phaseNames =
    busy === "generate" ||
    state?.candidates.some((candidate) =>
      pollingStatuses.includes(candidate.status),
    )
      ? "working"
      : candidateCount
        ? "review"
        : "idle";

  const budgetValue = Number((budgetText ?? "").trim());
  const budgetValid =
    budgetText !== null &&
    budgetText.trim() !== "" &&
    Number.isFinite(budgetValue) &&
    budgetValue >= 0 &&
    budgetValue <= BGM_MAX_BUDGET_USD;
  const saveBudget = async () => {
    if (!budgetValid) return;
    await runState("budget", () => window.bgm.setBudget(budgetValue));
    if (alive.current && latest.current?.budgetUsd === Math.round(budgetValue * 100) / 100)
      setBudgetText(null);
  };
  const saveKey = async () => {
    const value = keyText.trim();
    if (!value) return;
    await runState("key", () => window.bgm.saveKey(value));
    // 저장 성공 여부와 관계없이 화면에 키를 남기지 않는다
    if (alive.current) setKeyText("");
  };
  const openCosts = () => {
    if (!costDetails.current) return;
    costDetails.current.open = true;
    costDetails.current.scrollIntoView({ block: "center" });
    costDetails.current.querySelector<HTMLInputElement>("input")?.focus();
  };

  const toggle = (
    value: string,
    values: string[],
    update: (next: string[]) => void,
  ) => {
    update(
      values.includes(value)
        ? values.filter((item) => item !== value)
        : [...values, value],
    );
  };

  const exportSelected = async () => {
    if (!bridge || locked.current || !selected) return;
    locked.current = true;
    setBusy("export");
    setError("");
    setExportNotice(null);
    try {
      const result = await window.bgm.export(selected.id);
      if (alive.current)
        setExportNotice(
          result.canceled
            ? { text: "내보내기 취소 · 원본은 앱에 보관" }
            : { text: "MP3 내보내기 완료", path: result.path },
        );
    } catch (cause) {
      if (alive.current) setError(errorText(cause));
    } finally {
      locked.current = false;
      if (alive.current) setBusy("");
    }
  };

  if (!bridge)
    return (
      <section className="bgm-workshop bgm-unavailable">
        <CircleAlert size={30} />
        <h2>BGM 연결 없음</h2>
        <p>데스크톱 앱에서 열기</p>
      </section>
    );

  return (
    <main className="bgm-workshop bgm-v2" ref={root} aria-label="BGM 작업실">
      {(error || exportNotice) && (
        <div className="bgm-notices">
          {error && (
            <div className="bgm-notice bgm-notice-error" role="alert">
              <CircleAlert size={18} />
              <div>
                <strong>오류</strong>
                <p>{error}</p>
              </div>
              <button
                type="button"
                className="bgm-icon-button"
                aria-label="오류 닫기"
                onClick={() => setError("")}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
          )}
          {exportNotice && (
            <div
              className="bgm-notice"
              role="status"
              title={exportNotice.path || undefined}
            >
              <CheckCircle2 size={18} />
              <div>{exportNotice.text}</div>
              <button
                type="button"
                className="bgm-icon-button"
                aria-label="알림 닫기"
                onClick={() => setExportNotice(null)}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      )}

      <div className="bgm-layout">
        {/* 왼쪽: 음악 설정(회색 판) — 장르·감정 칩, 고급 설정, 맨 아래 비용 + 만들기 */}
        <section className="bgm-compose" aria-labelledby="bgm-compose-title">
          <h2 id="bgm-compose-title" className="bgm-panel-title">
            음악 설정
          </h2>
          <div className="bgm-compose-body">
            <fieldset className="bgm-options" disabled={busy === "generate"}>
              <legend>
                장르
                {genres.length > 0 && (
                  <button
                    type="button"
                    className="bgm-clear"
                    data-testid="bgm-clear-genres"
                    disabled={busy === "generate"}
                    onClick={() => setGenres([])}
                  >
                    <X size={14} aria-hidden="true" />
                    전체 해제
                  </button>
                )}
              </legend>
              <div className="bgm-pills ui-chips">
                {BGM_GENRES.map((genre) => (
                  <button
                    type="button"
                    key={genre}
                    aria-pressed={genres.includes(genre)}
                    className={`ui-chip bgm-pill${genres.includes(genre) ? " bgm-pill-selected" : ""}`}
                    onClick={() => toggle(genre, genres, setGenres)}
                  >
                    {genre}
                  </button>
                ))}
              </div>
            </fieldset>
            <fieldset className="bgm-options" disabled={busy === "generate"}>
              <legend>
                감정
                {moods.length > 0 && (
                  <button
                    type="button"
                    className="bgm-clear"
                    data-testid="bgm-clear-moods"
                    disabled={busy === "generate"}
                    onClick={() => setMoods([])}
                  >
                    <X size={14} aria-hidden="true" />
                    전체 해제
                  </button>
                )}
              </legend>
              <div className="bgm-pills ui-chips">
                {BGM_MOODS.map((mood) => (
                  <button
                    type="button"
                    key={mood}
                    aria-pressed={moods.includes(mood)}
                    className={`ui-chip bgm-pill${moods.includes(mood) ? " bgm-pill-selected" : ""}`}
                    onClick={() => toggle(mood, moods, setMoods)}
                  >
                    {mood}
                  </button>
                ))}
              </div>
            </fieldset>
            {/* 장르·감정만 골라도 만들 수 있다(hasInput). 장면 설명은 고르는 사람만 연다. */}
            <details className="ui-advanced bgm-advanced" data-testid="bgm-advanced">
              <summary>
                고급 설정
                {description.trim() && (
                  <span className="bgm-advanced-flag">장면 설명</span>
                )}
              </summary>
              <div className="bgm-description-field">
                <div className="bgm-description-head">
                  <label htmlFor="bgm-description">장면 설명</label>
                  {description && (
                    <button
                      type="button"
                      className="bgm-clear"
                      data-testid="bgm-clear-description"
                      disabled={busy === "generate"}
                      onClick={() => setDescription("")}
                    >
                      <X size={14} aria-hidden="true" />
                      지우기
                    </button>
                  )}
                </div>
                <textarea
                  id="bgm-description"
                  data-testid="bgm-description"
                  rows={4}
                  maxLength={4000}
                  value={description}
                  disabled={busy === "generate"}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="예: 대나무 숲, 잔잔한 가야금"
                />
              </div>
            </details>

            <details className="ui-advanced bgm-more" ref={costDetails}>
              <summary>비용·저장 위치</summary>
              <dl className="bgm-more-list">
                <div>
                  <dt>1곡</dt>
                  <dd>{dollars(price)}</dd>
                </div>
                <div>
                  <dt>누적 / 예산</dt>
                  <dd>
                    {dollars(reserved)} /{" "}
                    {state ? dollars(state.budgetUsd) : "불러오는 중"}
                  </dd>
                </div>
                <div>
                  <dt>fal 연결</dt>
                  <dd>
                    {state
                      ? state.configured
                        ? `연결됨 · ${state.credentialSource}`
                        : "인증 필요"
                      : "확인 중"}
                  </dd>
                </div>
                {state?.storageRoot && (
                  <div>
                    <dt>저장 위치</dt>
                    <dd>
                      <code className="bgm-path">{state.storageRoot}</code>
                    </dd>
                  </div>
                )}
              </dl>
              <form
                className="bgm-setting"
                onSubmit={(event) => {
                  event.preventDefault();
                  void saveBudget();
                }}
              >
                <label htmlFor="bgm-budget">예산 (USD, 누적)</label>
                <input
                  id="bgm-budget"
                  data-testid="bgm-budget"
                  type="number"
                  min="0"
                  max={BGM_MAX_BUDGET_USD}
                  step="0.01"
                  value={budgetText ?? (state ? String(state.budgetUsd) : "")}
                  disabled={!state || Boolean(busy)}
                  onChange={(event) => setBudgetText(event.target.value)}
                />
                <button
                  type="submit"
                  data-testid="bgm-budget-save"
                  disabled={
                    Boolean(busy) ||
                    !budgetValid ||
                    budgetValue === state?.budgetUsd
                  }
                >
                  예산 저장
                </button>
              </form>
              <p className="bgm-price-note">
                앱이 예약할 수 있는 전체 금액이에요. 한 번에 {dollars(batchCost)}씩 쓰고, 거절된 요청은 빼요. 만들다 실패한 요청은 청구될 수 있어 포함해요.
              </p>
              {state?.credentialSource === "앱에 저장한 키" && (
                <button
                  className="bgm-text-button"
                  type="button"
                  data-testid="bgm-key-delete"
                  disabled={Boolean(busy)}
                  onClick={() => {
                    void runState("key", () => window.bgm.deleteKey());
                  }}
                >
                  <X size={14} aria-hidden="true" />
                  저장한 fal 키 지우기
                </button>
              )}
              <p className="bgm-price-note">
                단가 확인 {state?.priceCheckedAt ?? BGM_PRICE_CHECKED} · 실제 청구액은 fal 결제 내역 기준
              </p>
              <button
                className="bgm-text-button"
                type="button"
                disabled={Boolean(busy)}
                onClick={() => {
                  void runState("load", () => window.bgm.state());
                }}
              >
                <RefreshCw
                  size={14}
                  className={busy === "load" ? "bkh-spin" : ""}
                />
                다시 불러오기
              </button>
            </details>
          </div>

          {state && !state.configured && (
            <div className="bgm-connection" role="status">
              <CircleAlert size={16} />
              <form
                className="bgm-setting"
                onSubmit={(event) => {
                  event.preventDefault();
                  void saveKey();
                }}
              >
                <label htmlFor="bgm-key">
                  <strong>fal 인증 필요</strong> · fal.ai에서 만든 API 키
                </label>
                <input
                  id="bgm-key"
                  data-testid="bgm-key"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="fal API 키"
                  value={keyText}
                  disabled={Boolean(busy)}
                  onChange={(event) => setKeyText(event.target.value)}
                />
                <button
                  type="submit"
                  data-testid="bgm-key-save"
                  disabled={Boolean(busy) || !keyText.trim()}
                >
                  키 저장
                </button>
              </form>
            </div>
          )}

          <div className="bgm-submit">
            <div className="bgm-submit-summary" aria-label="예상 생성 비용">
              <span>후보 3곡 · 유료</span>
              <strong>{dollars(batchCost)}</strong>
            </div>
            {state && (
              <button
                type="button"
                className="bgm-budget-left"
                data-testid="bgm-budget-left"
                title="예산 보기·바꾸기"
                onClick={openCosts}
              >
                <span className="bgm-budget-left-row">
                  <span>남은 예산</span>
                  <strong>
                    {dollars(remaining)} · 약 {remainingRuns}번
                  </strong>
                </span>
                <span className="bgm-budget-meter" aria-hidden="true">
                  <i style={{ width: `${remainingShare}%` }} />
                </span>
                <span className="bgm-budget-left-note">
                  {dollars(state.budgetUsd)} 중 {dollars(reserved)} 사용 · 실제 청구는 fal 기준
                </span>
              </button>
            )}
            <button
              type="button"
              className="bgm-generate"
              data-testid="bgm-generate"
              disabled={!canGenerate}
              onClick={() => {
                if (!canGenerate) return;
                setExportNotice(null);
                void runState("generate", () =>
                  window.bgm.generate({
                    genres,
                    moods,
                    description: description.trim(),
                  }),
                );
              }}
            >
              {busy === "generate" ? (
                <LoaderCircle size={18} className="bkh-spin" />
              ) : (
                <Sparkles size={18} />
              )}
              {busy === "generate" ? "요청 중…" : "만들기"}
            </button>
            {state && !needsReconcile && !hasPendingSubmission && remaining + 0.000001 < batchCost && (
              <p className="bgm-generate-help">
                예산 부족 · 남은 금액 {dollars(remaining)}{" "}
                <button
                  type="button"
                  className="bgm-text-button"
                  data-testid="bgm-budget-open"
                  onClick={openCosts}
                >
                  예산 바꾸기
                </button>
              </p>
            )}
          </div>
        </section>

        {/* 오른쪽: 결과 카드 — 머리(제목·개수·상태 알약), 후보 목록(이 상자만 스크롤), 바닥(선택 + 내보내기) */}
        <section className="bgm-results" aria-labelledby="bgm-results-title">
          <div className="bgm-results-heading">
            <h3 id="bgm-results-title">후보</h3>
            {candidateCount > 0 && (
              <span className="bgm-count">{candidateCount}</span>
            )}
            <span className={`bgm-phase bgm-phase-${phase}`}>
              {phase === "working" && (
                <LoaderCircle size={13} className="bkh-spin" aria-hidden="true" />
              )}
              {phaseNames[phase]}
            </span>
          </div>
          <div className="bgm-results-body">
            {!state?.candidates.length ? (
              <div className="bgm-empty">
                <div className="bgm-empty-art">
                  {busy === "generate" ? (
                    <LoaderCircle size={34} strokeWidth={1.6} className="bkh-spin" />
                  ) : (
                    <Headphones size={34} strokeWidth={1.6} />
                  )}
                </div>
                <h4>{busy === "generate" ? "요청 중" : "후보 없음"}</h4>
              </div>
            ) : (
              <div className="bgm-batches">
                {orderedBatches.map(([batchId, candidates], batchIndex) => (
                  <section
                    key={batchId}
                    className="bgm-batch"
                    aria-label={`${dateLabel(candidates[0].createdAt)} 생성 후보`}
                  >
                    <div className="bgm-batch-heading">
                      <strong>
                        {batchIndex === 0
                          ? "최근"
                          : `${orderedBatches.length - batchIndex}번째`}
                      </strong>
                      <span>{dateLabel(candidates[0].createdAt)}</span>
                    </div>
                    <div className="bgm-candidates">
                      {[...candidates]
                        .sort((a, b) => a.index - b.index)
                        .map((candidate) => {
                          const ready =
                            candidate.status === "ready" &&
                            Boolean(candidate.previewUrl);
                          const isSelected = selected?.id === candidate.id;
                          const pending = pollingStatuses.includes(
                            candidate.status,
                          );
                          const canRefresh =
                            (pending ||
                              candidate.status === "uncertain" ||
                              (ready && audioErrors[candidate.id])) &&
                            Boolean(candidate.requestId);
                          const canRetry =
                            candidate.status === "failed" && candidate.canRetry;
                          return (
                            <article
                              key={candidate.id}
                              data-testid={`bgm-candidate-${candidate.id}`}
                              data-status={candidate.status}
                              className={`bgm-candidate${isSelected ? " bgm-candidate-selected" : ""}${pending ? " bgm-candidate-pending" : ""}`}
                            >
                              <div className="bgm-candidate-heading">
                                <span className="bgm-track-icon">
                                  <Music2 size={18} />
                                </span>
                                <h4>후보 {candidate.index}</h4>
                                <span
                                  className={`bgm-status bgm-status-${candidate.status}`}
                                  role="status"
                                >
                                  {pending && (
                                    <LoaderCircle
                                      size={12}
                                      className="bkh-spin"
                                    />
                                  )}
                                  {ready && <Check size={12} />}
                                  {statusNames[candidate.status]}
                                </span>
                              </div>
                              {ready && (
                                <audio
                                  key={`${candidate.id}:${audioVersions[candidate.id] ?? 0}`}
                                  controls
                                  preload="metadata"
                                  src={candidate.previewUrl}
                                  aria-label={`후보 ${candidate.index} 미리듣기`}
                                  onError={() =>
                                    setAudioErrors((previous) => ({
                                      ...previous,
                                      [candidate.id]: true,
                                    }))
                                  }
                                  onPlay={(event) => {
                                    const current = event.currentTarget;
                                    root.current
                                      ?.querySelectorAll("audio")
                                      .forEach((audio) => {
                                        if (audio !== current) audio.pause();
                                      });
                                  }}
                                />
                              )}
                              {pending && (
                                <div className="bgm-progress" aria-hidden="true">
                                  <span />
                                </div>
                              )}
                              {audioErrors[candidate.id] && (
                                <p className="bgm-candidate-error" role="alert">
                                  재생 실패 · 내보내기로 확인
                                </p>
                              )}
                              {pending && (
                                <p className="bgm-candidate-note">
                                  {candidate.status === "download-pending"
                                    ? "저장 중 · 무료"
                                    : "만드는 중"}
                                </p>
                              )}
                              {candidate.status === "uncertain" && (
                                <p className="bgm-candidate-note">
                                  제출 불확실 · 중복 과금 방지로 재시도 막음
                                </p>
                              )}
                              {candidate.status === "failed" && (
                                <p className="bgm-candidate-note">
                                  다시 시도는 새 유료 요청
                                </p>
                              )}
                              {candidate.error && (
                                <p className="bgm-candidate-error">
                                  {candidate.error}
                                </p>
                              )}
                              {(ready || canRetry || canRefresh) && (
                                <div className="ui-card-actions bgm-candidate-actions">
                                  {ready && (
                                    <button
                                      type="button"
                                      data-testid={`bgm-select-${candidate.id}`}
                                      className={`bgm-select${isSelected ? " bgm-select-active is-undo" : " is-primary"}`}
                                      aria-pressed={isSelected}
                                      disabled={Boolean(busy)}
                                      onClick={() => {
                                        setExportNotice(null);
                                        void runState(
                                          `select:${candidate.id}`,
                                          () => window.bgm.select(candidate.id),
                                        );
                                      }}
                                    >
                                      <Check size={15} />
                                      {isSelected ? "선택됨" : "선택"}
                                    </button>
                                  )}
                                  {canRetry && (
                                    <button
                                      type="button"
                                      data-testid={`bgm-retry-${candidate.id}`}
                                      className="bgm-retry"
                                      disabled={
                                        !canPay || remaining + 0.000001 < price
                                      }
                                      onClick={() => {
                                        void runState(
                                          `retry:${candidate.id}`,
                                          () => window.bgm.retry(candidate.id),
                                        );
                                      }}
                                    >
                                      <RefreshCw size={14} />
                                      다시 시도 · {dollars(price)}
                                    </button>
                                  )}
                                  {canRefresh && (
                                    <button
                                      type="button"
                                      data-testid={`bgm-refresh-${candidate.id}`}
                                      className="bgm-text-button"
                                      disabled={Boolean(busy)}
                                      onClick={() => {
                                        void runState(
                                          `refresh:${candidate.id}`,
                                          async () => {
                                            const next =
                                              await window.bgm.refresh(
                                                candidate.id,
                                              );
                                            if (
                                              alive.current &&
                                              next.candidates.some(
                                                (item) =>
                                                  item.id === candidate.id &&
                                                  item.status === "ready",
                                              )
                                            ) {
                                              setAudioErrors((previous) => ({
                                                ...previous,
                                                [candidate.id]: false,
                                              }));
                                              setAudioVersions((previous) => ({
                                                ...previous,
                                                [candidate.id]:
                                                  (previous[candidate.id] ??
                                                    0) + 1,
                                              }));
                                            }
                                            return next;
                                          },
                                        );
                                      }}
                                    >
                                      <RefreshCw size={14} />
                                      {ready && audioErrors[candidate.id]
                                        ? "다시 받기 · 무료"
                                        : candidate.status === "download-pending"
                                          ? "다시 확인 · 무료"
                                          : "상태 확인 · 무료"}
                                    </button>
                                  )}
                                </div>
                              )}
                              <details className="bgm-prompt">
                                <summary>요청 정보</summary>
                                <p>{candidate.prompt}</p>
                                <p className="bgm-candidate-meta">
                                  {candidate.refused ? "거절됨 · 예산에서 제외" : `예약 예상 ${dollars(candidate.estimatedCostUsd)}`}{" "}
                                  · 요청 ID:{" "}
                                  {candidate.requestId ?? "아직 확인되지 않음"}
                                </p>
                              </details>
                            </article>
                          );
                        })}
                    </div>
                  </section>
                ))}
              </div>
            )}
          </div>
          <div className="bgm-export-bar">
            <p>
              {selected
                ? `후보 ${selected.index} 선택됨`
                : candidateCount
                  ? "들어 보고 하나 선택"
                  : ""}
            </p>
            <button
              type="button"
              className="bgm-export"
              data-testid="bgm-export"
              disabled={!selected || Boolean(busy)}
              onClick={() => {
                void exportSelected();
              }}
            >
              {busy === "export" ? (
                <LoaderCircle size={16} className="bkh-spin" />
              ) : (
                <Download size={16} />
              )}
              MP3 내보내기
            </button>
          </div>
        </section>
      </div>
    </main>
  );
}
