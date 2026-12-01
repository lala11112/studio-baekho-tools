import { useState } from "react";
import { Download, LoaderCircle, RefreshCw } from "lucide-react";
import type { UpdateCheck } from "../engine/update-check";

/** 설정의 버전 줄: 누를 때만 확인하고, 설치 파일은 사용자가 직접 받는다. */
export function VersionCheck() {
  const [busy, setBusy] = useState(false),
    [result, setResult] = useState<UpdateCheck | null>(null),
    [error, setError] = useState("");
  const check = async () => {
    setBusy(true);
    setError("");
    try {
      setResult(await window.studio.checkUpdate());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };
  const text = error
    ? error
    : !result
      ? ""
      : result.state === "available"
        ? `새 버전 ${result.version}이 있어요 (지금 ${result.current})`
        : result.state === "none"
          ? `지금 ${result.current} · 아직 올라온 설치 파일이 없어요`
          : result.state === "error"
            ? result.message
            : `지금 ${result.current} · 최신이에요`;
  return (
    <div className="bkh-storage-row" data-testid="version-check">
      <span className="bkh-storage-label" role="status" title="누를 때만 확인하고, 자동으로 받거나 설치하지 않아요">
        {text || "앱 버전"}
      </span>
      <span style={{ display: "flex", flex: "none", gap: 8 }}>
        {result?.state === "available" && (
          <button
            type="button"
            className="bkh-button bkh-button-secondary"
            data-testid="version-open"
            onClick={() => void window.studio.openReleasePage(result.url).catch((cause) => setError(String(cause)))}
          >
            <Download size={16} aria-hidden="true" /> 받는 곳 열기
          </button>
        )}
        <button type="button" className="bkh-button bkh-button-secondary" data-testid="version-check-button" disabled={busy} onClick={() => void check()}>
          {busy ? <LoaderCircle size={16} className="bkh-spin" aria-hidden="true" /> : <RefreshCw size={16} aria-hidden="true" />} 새 버전 확인
        </button>
      </span>
    </div>
  );
}
