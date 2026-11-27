import { useEffect, useRef, useState, type ComponentType } from "react";
import { Check, ChevronDown } from "lucide-react";

type Item = readonly [key: string, label: string, Icon: ComponentType<{ size?: number; "aria-hidden"?: boolean }>];

/**
 * 수동 도구 메뉴: 버튼을 누르면 아이콘과 이름이 있는 목록이 열린다.
 * 바깥 클릭·Esc·항목 선택으로 닫힌다. 원래 <select>는 화면에서만 숨겨 두어
 * 스크립트와 접근성 도구가 그대로 쓸 수 있다.
 */
export function ManualToolMenu({ items, value, disabled, onPick }: {
  items: readonly Item[];
  value: string;
  disabled?: boolean;
  onPick: (key: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const current = items.find(([key]) => key === value);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { setOpen(false); trigger.current?.focus(); } };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [open]);
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);

  const pick = (key: string) => { setOpen(false); onPick(key); };
  const CurrentIcon = current?.[2];

  return (
    <div className="ps-manual-picker" ref={root}>
      <button
        ref={trigger}
        type="button"
        className={`ps-manual-trigger${current ? " selected" : ""}${open ? " is-open" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(next => !next)}
      >
        {CurrentIcon && <CurrentIcon size={15} aria-hidden />}
        <span>{current ? current[1] : "수동 도구"}</span>
        <ChevronDown size={15} aria-hidden="true" className="ps-manual-chevron" />
      </button>
      {open && (
        <div className="ps-manual-menu" role="menu" aria-label="수동 도구">
          {items.map(([key, label, Icon]) => (
            <button
              type="button"
              role="menuitemradio"
              aria-checked={key === value}
              key={key}
              onClick={() => pick(key)}
            >
              <Icon size={16} aria-hidden />
              <span>{label}</span>
              {key === value && <Check size={16} aria-hidden="true" className="ps-manual-check" />}
            </button>
          ))}
        </div>
      )}
      <select
        className="ps-visually-hidden"
        tabIndex={-1}
        aria-label="기존 작업 · 수동 도구"
        disabled={disabled}
        value={current ? value : ""}
        onChange={(event) => onPick(event.target.value)}
      >
        <option value="" disabled>수동 도구</option>
        {items.map(([key, label]) => <option value={key} key={key}>{label}</option>)}
      </select>
    </div>
  );
}
