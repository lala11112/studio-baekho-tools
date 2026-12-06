// Copied from Apps/AutoMapPrefabMaker/src/ui-controls.ts so Enemy Forge uses the same app-style menus and segmented controls as Map Forge.
// Shared toggle markup for the Map Forge panels (styles: .ui-seg / .ui-chips / .ui-switch / .ui-advanced in forge-ui.css).
// A segmented control never owns state: it drives an existing <select>/<input> that stays in the DOM
// (visually hidden with .ui-native) by setting its value and dispatching the same bubbling 'change' event,
// so every existing change handler, saved value, test and smoke selector keeps working.
const esc = (value: unknown) => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export type SegOption = readonly [value: string, label: string];

/** Attributes that visually hide a native control the segmented buttons drive (kept focusable for scripts only). */
export const NATIVE = 'class="ui-native" tabindex="-1"';

/**
 * Buttons for one-of-few choices. Without `target` the control is the element right before the group
 * (so identical markup rendered in two panels stays independent); with `target` it is a CSS selector.
 */
export function seg(options: readonly SegOption[], current: string, disabled = false, { target = '', kind = 'seg', label = '' }: { target?: string; kind?: 'seg' | 'chips'; label?: string } = {}): string {
  return `<span class="${kind === 'chips' ? 'ui-chips' : 'ui-seg'}" role="group"${label ? ` aria-label="${esc(label)}"` : ''}>${options.map(([value, text]) => `<button type="button" data-seg-value="${esc(value)}"${target ? ` data-seg-target="${esc(target)}"` : ''} aria-pressed="${value === current}" class="${value === current ? 'selected' : ''}" ${disabled ? 'disabled' : ''}>${esc(text)}</button>`).join('')}</span>`;
}

/** Collapsed expert area at the end of a panel; contents stay in the DOM so values, saving and tests keep working. */
export function advanced(body: string, summary = '고급 설정'): string {
  return body.trim() ? `<details class="ui-advanced"><summary>${summary}</summary><div class="ui-advanced-body">${body}</div></details>` : '';
}

/**
 * App-style menus for the remaining native <select>s (prefab pickers, tile type, scopes…).
 * Like seg(), the menu never owns state: the original <select> stays in the DOM (visually hidden with
 * .ui-menu-source, same id/data-* attributes, same handlers) and a choice sets its value and dispatches the
 * same bubbling 'input' + 'change' events a native pick would. Scripts and tests keep using selectOption().
 */
export function installSelectMenus(root: HTMLElement): void {
  type Open = { select: HTMLSelectElement; button: HTMLButtonElement; pop: HTMLDivElement };
  let open: Open | null = null;
  const labelOf = (select: HTMLSelectElement) => select.selectedOptions[0]?.textContent?.trim() || select.options[0]?.textContent?.trim() || '선택';
  const nameOf = (select: HTMLSelectElement) => select.getAttribute('aria-label') || select.closest('label')?.querySelector(':scope > span')?.textContent?.trim() || '';
  const sync = (select: HTMLSelectElement, button: HTMLButtonElement) => {
    const text = labelOf(select), name = nameOf(select);
    const label = button.querySelector<HTMLElement>('.ui-menu-label')!;
    // Write only what changed: re-setting an attribute still queues a mutation and would wake the observer again.
    if (label.textContent !== text) label.textContent = text;
    if (button.disabled !== select.disabled) button.disabled = select.disabled;
    if (button.hidden !== select.hidden) button.hidden = select.hidden;
    const title = select.title || text, aria = name ? `${name}: ${text}` : text;
    if (button.title !== title) button.title = title;
    if (button.getAttribute('aria-label') !== aria) button.setAttribute('aria-label', aria);
  };
  const pairOf = (select: HTMLSelectElement) => select.nextElementSibling instanceof HTMLButtonElement && select.nextElementSibling.classList.contains('ui-menu-btn') ? select.nextElementSibling : null;
  const close = (focusButton = false) => {
    if (!open) return;
    const { button, pop } = open;
    open = null;
    pop.remove();
    button.setAttribute('aria-expanded', 'false');
    if (focusButton && button.isConnected) button.focus();
  };
  const place = (button: HTMLElement, pop: HTMLElement) => {
    const r = button.getBoundingClientRect(), gap = 6, edge = 8;
    const below = innerHeight - r.bottom - gap - edge, above = r.top - gap - edge;
    const up = below < 200 && above > below;
    pop.style.maxHeight = `${Math.max(120, Math.min(340, up ? above : below))}px`;
    const width = Math.min(Math.max(r.width, 200), innerWidth - edge * 2);
    pop.style.width = `${width}px`;
    pop.style.left = `${Math.min(Math.max(edge, r.left), innerWidth - width - edge)}px`;
    if (up) { pop.style.top = ''; pop.style.bottom = `${innerHeight - r.top + gap}px`; }
    else { pop.style.bottom = ''; pop.style.top = `${r.bottom + gap}px`; }
  };
  const openMenu = (select: HTMLSelectElement, button: HTMLButtonElement) => {
    close();
    if (select.disabled) return;
    const pop = document.createElement('div');
    pop.className = 'ui-menu-pop';
    pop.setAttribute('role', 'listbox');
    const name = nameOf(select);
    if (name) pop.setAttribute('aria-label', name);
    for (const child of Array.from(select.children)) {
      const items = child instanceof HTMLOptGroupElement ? Array.from(child.children) : [child];
      if (child instanceof HTMLOptGroupElement) { const head = document.createElement('p'); head.className = 'ui-menu-group'; head.textContent = child.label; pop.append(head); }
      for (const item of items) {
        if (!(item instanceof HTMLOptionElement) || item.hidden) continue;
        const option = document.createElement('button');
        option.type = 'button';
        option.className = 'ui-menu-option';
        option.setAttribute('role', 'option');
        option.dataset.value = item.value;
        const on = item.selected;
        option.setAttribute('aria-selected', String(on));
        if (on) option.classList.add('selected');
        option.disabled = item.disabled || (child instanceof HTMLOptGroupElement && child.disabled);
        option.textContent = item.textContent?.trim() || item.value;
        option.title = item.title || option.textContent;
        pop.append(option);
      }
    }
    (select.closest('dialog') ?? document.body).append(pop);
    open = { select, button, pop };
    button.setAttribute('aria-expanded', 'true');
    place(button, pop);
    const current = pop.querySelector<HTMLElement>('.ui-menu-option.selected') ?? pop.querySelector<HTMLElement>('.ui-menu-option:not(:disabled)');
    current?.scrollIntoView({ block: 'nearest' });
    current?.focus({ preventScroll: true });
  };
  const choose = (option: HTMLButtonElement) => {
    if (!open) return;
    const { select } = open, value = option.dataset.value ?? '';
    close(true);
    if (!select.isConnected || select.disabled || select.value === value) return;
    select.value = value;
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
    const button = pairOf(select);
    if (button) sync(select, button);
  };
  const enhance = () => {
    if (open && !open.select.isConnected) close();
    root.querySelectorAll<HTMLSelectElement>('select:not(.ui-native):not([multiple])').forEach(select => {
      if (select.size > 1) return;
      let button = pairOf(select);
      if (!button) {
        select.classList.add('ui-menu-source');
        if (select.tabIndex !== -1) select.tabIndex = -1;
        button = document.createElement('button');
        button.type = 'button';
        button.className = 'ui-menu-btn';
        button.setAttribute('aria-haspopup', 'listbox');
        button.setAttribute('aria-expanded', 'false');
        button.innerHTML = '<span class="ui-menu-label"></span><span class="ui-menu-caret" aria-hidden="true"></span>';
        select.after(button);
      }
      sync(select, button);
    });
  };
  let queued = false;
  // Our own menu buttons and popover never need a rescan (also guards against feedback loops).
  const ours = (record: MutationRecord) => record.target instanceof Element && !!record.target.closest('.ui-menu-btn, .ui-menu-pop');
  new MutationObserver(records => { if (queued || records.every(ours)) return; queued = true; queueMicrotask(() => { queued = false; enhance(); }); })
    .observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'hidden'] });
  enhance();
  root.addEventListener('change', event => { const select = event.target; if (select instanceof HTMLSelectElement) { const button = pairOf(select); if (button) sync(select, button); } }, true);
  document.addEventListener('click', event => {
    const target = event.target as HTMLElement;
    const option = target.closest<HTMLButtonElement>('.ui-menu-option');
    if (option && open?.pop.contains(option)) { event.stopPropagation(); if (!option.disabled) choose(option); return; }
    const button = target.closest<HTMLButtonElement>('.ui-menu-btn');
    if (button) {
      const select = button.previousElementSibling;
      if (select instanceof HTMLSelectElement) { event.stopPropagation(); if (open?.button === button) close(); else openMenu(select, button); }
      return;
    }
    // A click on the field's own label text is forwarded to the hidden select: open the menu instead.
    if (target instanceof HTMLSelectElement && target.classList.contains('ui-menu-source')) { const paired = pairOf(target); if (paired && !paired.disabled) { event.preventDefault(); openMenu(target, paired); } return; }
    if (open && !open.pop.contains(target)) close();
  }, true);
  document.addEventListener('keydown', event => {
    if (!open) return;
    const options = Array.from(open.pop.querySelectorAll<HTMLButtonElement>('.ui-menu-option:not(:disabled)'));
    const index = options.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); }
    else if (event.key === 'Tab') close();
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = options[(index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length];
      next?.focus();
    }
  }, true);
  const dismiss = (event: Event) => { if (open && !(event.target instanceof Node && open.pop.contains(event.target))) close(); };
  document.addEventListener('scroll', dismiss, true);
  addEventListener('resize', () => close());
}

/** Click handler for segmented buttons; returns true when the click was one. */
export function handleSegClick(button: HTMLElement): boolean {
  if (button.dataset.segValue === undefined) return false;
  const group = button.closest('.ui-seg, .ui-chips');
  const target = button.dataset.segTarget ? document.querySelector(button.dataset.segTarget) : group?.previousElementSibling;
  if (!(target instanceof HTMLSelectElement || target instanceof HTMLInputElement) || target.disabled) return true;
  if (target.value === button.dataset.segValue) return true;
  target.value = button.dataset.segValue;
  target.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}
