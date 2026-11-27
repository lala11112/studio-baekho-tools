import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, X } from "lucide-react";

// 사인검 아이템 작업실의 앱 모양 고르기 메뉴(네이티브 <select> 대신 보이는 것).
// 테스트·스크립트가 쓰는 원래 <select>는 부모가 같은 처리 함수로 숨겨 둔 채 그대로 둔다.
// 목록은 document.body로 띄워(스크롤 상자에 잘리지 않게) 버튼 바로 아래(자리가 없으면 위)에 붙인다.
// 바깥을 누르거나, 화면을 굴리거나, 창 크기가 바뀌면 닫힌다. 단축키는 없다.
export type MenuOption = {
  value: string;
  label: string;
  note?: string;
  disabled?: boolean;
};

export function FourTigerMenu({
  value,
  options,
  onChange,
  placeholder = "선택",
  disabled = false,
  className = "",
  leading,
  clearLabel,
  onClear,
}: {
  value: string;
  options: MenuOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  leading?: ReactNode;
  clearLabel?: string;
  onClear?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<{
    left: number;
    width: number;
    top?: number;
    bottom?: number;
    maxHeight: number;
  } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const current = options.find((option) => option.value === value);

  useEffect(() => {
    if (!open || !button.current) return;
    const rect = button.current.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom - 12;
    const above = rect.top - 12;
    const up = below < 220 && above > below;
    const width = Math.max(rect.width, 200);
    setPlace({
      left: Math.min(rect.left, window.innerWidth - width - 12),
      width,
      ...(up
        ? { bottom: window.innerHeight - rect.top + 6 }
        : { top: rect.bottom + 6 }),
      maxHeight: Math.max(160, Math.min(360, up ? above : below)),
    });
    const inside = (target: EventTarget | null) =>
      target instanceof Node &&
      (button.current?.contains(target) || list.current?.contains(target));
    const onPointer = (event: Event) => {
      if (!inside(event.target)) setOpen(false);
    };
    const onScroll = (event: Event) => {
      if (!list.current?.contains(event.target as Node)) setOpen(false);
    };
    const onResize = () => setOpen(false);
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  return (
    <>
      <button
        ref={button}
        type="button"
        className={`ftm-button ${className}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((was) => !was)}
      >
        {leading}
        <span className={`ftm-value ${current ? "" : "is-placeholder"}`}>
          {current?.label ?? placeholder}
        </span>
        {current?.note && <span className="ftm-note">{current.note}</span>}
        <ChevronDown size={16} className="ftm-chevron" aria-hidden="true" />
      </button>
      {open &&
        place &&
        createPortal(
          <div
            ref={list}
            className="ftm-list"
            role="listbox"
            style={{
              left: place.left,
              width: place.width,
              top: place.top,
              bottom: place.bottom,
              maxHeight: place.maxHeight,
            }}
          >
            {options.length === 0 && <p className="ftm-empty">항목 없음</p>}
            {options.map((option) => {
              const selected = option.value === value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  disabled={option.disabled}
                  className="ftm-option"
                  onClick={() => {
                    setOpen(false);
                    if (!selected) onChange(option.value);
                  }}
                >
                  <span className="ftm-option-label">{option.label}</span>
                  {option.note && (
                    <span className="ftm-option-note">{option.note}</span>
                  )}
                  {selected && (
                    <Check size={16} className="ftm-check" aria-hidden="true" />
                  )}
                </button>
              );
            })}
            {onClear && clearLabel && (
              <button
                type="button"
                className="ftm-option ftm-clear"
                onClick={() => {
                  setOpen(false);
                  onClear();
                }}
              >
                <X size={15} aria-hidden="true" />
                <span className="ftm-option-label">{clearLabel}</span>
              </button>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
