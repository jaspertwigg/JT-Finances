// Building blocks for the screens. Text always goes in as text, never as HTML,
// so nothing in a bank description or file name can run as code.
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'required') el[k] = true;
    else el.setAttribute(k, v === true ? '' : v);
  }
  add(el, kids);
  if (tag === 'select' && props?.value !== undefined) el.value = props.value;
  return el;
}
function add(el, kids) {
  for (const k of kids) {
    if (k === null || k === undefined || k === false) continue;
    if (Array.isArray(k)) add(el, k); else el.append(k);
  }
}
export const field = (label, control, hint) => h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), control, hint && h('span', { class: 'hint' }, hint));

export function dialog(title, body, { wide = false, onclose } = {}) {
  const d = h('dialog', { class: wide ? 'dialog wide' : 'dialog', 'aria-label': title },
    h('header', { class: 'dialog-head' }, h('h2', {}, title), h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Close', onclick: () => d.close() }, '\u00d7')),
    h('div', { class: 'dialog-body' }, body));
  d.addEventListener('close', () => { d.remove(); onclose?.(); });
  document.body.append(d);
  d.showModal();
  return d;
}

export function confirmBox(title, text, yes = 'Continue', danger = false) {
  return new Promise((resolve) => {
    let answer = false;
    const d = dialog(title, [
      ...[].concat(text).map((t) => h('p', {}, t)),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: danger ? 'btn danger' : 'btn primary', onclick: () => { answer = true; d.close(); } }, yes),
        h('button', { type: 'button', class: 'btn', onclick: () => d.close() }, 'Cancel')),
    ], { onclose: () => resolve(answer) });
  });
}

// Shows progress and can't be closed until the work is done. work gets a function to call with 0 to 1.
export async function working(title, text, work) {
  const bar = h('progress', { max: '1', value: '0', 'aria-label': title });
  const d = h('dialog', { class: 'dialog', 'aria-label': title }, h('div', { class: 'dialog-body' }, h('h2', {}, title), h('p', {}, text), bar));
  let done = false;
  d.addEventListener('cancel', (e) => e.preventDefault());
  d.addEventListener('close', () => { if (!done) d.showModal(); });
  document.body.append(d); d.showModal();
  try { return await work((f) => { bar.value = f; }); } finally { done = true; d.close(); d.remove(); }
}

let toastTimer;
export function toast(text, action, run) {
  document.querySelector('.toast')?.remove();
  clearTimeout(toastTimer);
  const t = h('div', { class: 'toast', role: 'status' }, h('span', {}, text), action && h('button', { type: 'button', onclick: () => { t.remove(); run(); } }, action));
  document.body.append(t);
  toastTimer = setTimeout(() => t.remove(), action ? 9000 : 5000);
}

export function download(name, content, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export const cancelled = (e) => e?.name === 'AbortError';
export function plainError(e) {
  if (e?.name === 'NotFoundError') return "I can't find that folder or file. If it's on your external drive, check the drive is plugged in.";
  if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') return 'Edge was not given permission. Please try again and choose Allow.';
  if (e?.name === 'QuotaExceededError') return 'There is not enough free space there.';
  if (e?.name === 'NoModificationAllowedError' || e?.name === 'InvalidStateError') return 'Something else is using that file. Close other programs using it and try again.';
  return e?.message || 'Something went wrong. Please try again.';
}
