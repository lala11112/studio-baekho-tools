import { useCallback, useEffect, useRef, useState } from "react";
import { Undo2, X } from "lucide-react";

/**
 * 공통 되돌리기 알림(스낵바). 화면 아래 가운데에 "○○했어요 · [되돌리기]"를 약 6초 보여 준다.
 * 한 번에 하나만 보이며, 새 알림이 오면 이전 알림을 바꾼다. 마우스를 올리거나 초점이 있으면 멈춘다.
 * 스타일: src/ui-common.css 의 .ui-toast
 */
export type UndoToastState = { id: number; message: string; undo?: () => unknown };

export function useUndoToast() {
  const [toast, setToast] = useState<UndoToastState | null>(null);
  const counter = useRef(0);
  const show = useCallback((message: string, undo?: () => unknown) => setToast({ id: ++counter.current, message, undo }), []);
  const close = useCallback(() => setToast(null), []);
  return { toast, show, close };
}

export function UndoToast({ toast, onClose, duration = 6000 }: { toast: UndoToastState | null; onClose: () => void; duration?: number }) {
  const [paused, setPaused] = useState(false);
  useEffect(() => { setPaused(false); }, [toast?.id]);
  useEffect(() => {
    if (!toast || paused) return;
    const timer = window.setTimeout(onClose, duration);
    return () => window.clearTimeout(timer);
  }, [toast?.id, paused, duration, onClose]);
  if (!toast) return null;
  return (
    <div
      key={toast.id}
      className="ui-toast"
      role="status"
      aria-live="polite"
      data-testid="undo-toast"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <span className="ui-toast-message">{toast.message}</span>
      {toast.undo && <span className="ui-toast-dot" aria-hidden="true">·</span>}
      {toast.undo && (
        <button
          type="button"
          className="ui-toast-action"
          data-testid="undo-toast-undo"
          onClick={() => { const undo = toast.undo; onClose(); void undo?.(); }}
        >
          <Undo2 size={16} aria-hidden="true" /> 되돌리기
        </button>
      )}
      <button type="button" className="ui-toast-close" aria-label="알림 닫기" onClick={onClose}>
        <X size={18} aria-hidden="true" />
      </button>
    </div>
  );
}
