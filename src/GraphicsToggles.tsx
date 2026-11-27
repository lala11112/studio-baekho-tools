import type { ReactNode } from 'react';

/** One choice shown as a segmented control (or chips), with the original <select> kept in the DOM.
 *  The select stays visually hidden but labelled, so getByLabel(...).selectOption()/inputValue() and
 *  its options keep working; both the buttons and the select call the same handler. */
export type ToggleOption = { value: string; label: string; disabled?: boolean; title?: string; /** text of the hidden <option>, when it differs */ selectText?: string };
export function SegSelect({ label, selectLabel, value, options, onPick, disabled, variant = 'seg', extraOptions }: {
  label: ReactNode;
  selectLabel: string;
  value: string;
  options: ToggleOption[];
  onPick: (value: string) => void;
  disabled?: boolean;
  variant?: 'seg' | 'chips';
  /** Options only reachable through the select (e.g. a stored legacy value). */
  extraOptions?: ToggleOption[];
}) {
  return <div className="gs-toggle-field">
    <span className="gs-field-label" aria-hidden="true">{label}</span>
    <div className={variant === 'seg' ? 'ui-seg' : 'ui-chips'} role="group" aria-label={typeof label === 'string' && !label.includes(selectLabel) ? label : undefined}>
      {options.map(option => <button type="button" key={option.value} aria-pressed={value === option.value} title={option.title}
        disabled={disabled || option.disabled} onClick={() => onPick(option.value)}>{option.label}</button>)}
    </div>
    <select className="gs-visually-hidden" tabIndex={-1} aria-label={selectLabel} value={value} disabled={disabled} onChange={event => onPick(event.target.value)}>
      {[...(extraOptions ?? []), ...options].map(option => <option key={option.value} value={option.value} disabled={option.disabled}>{option.selectText ?? option.label}</option>)}
    </select>
  </div>;
}

/** Shared closing area for free text, notes and exact numbers. Stays in the DOM while closed. */
export function Advanced({ children, hint, className }: { children: ReactNode; hint?: ReactNode; className?: string }) {
  return <details className={`ui-advanced${className ? ' ' + className : ''}`}>
    <summary>고급 설정{hint && <small className="gs-advanced-hint">{hint}</small>}</summary>
    <div className="ui-advanced-body">{children}</div>
  </details>;
}
