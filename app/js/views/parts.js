import { h } from '../dom.js';
import { S, book, go, refresh } from '../state.js';
import { fmt, fyLabel } from '../core.js';
import { yearsIn } from '../ledger.js';

export const money = (cents, cls = '') => h('span', { class: `num ${cls}` }, fmt(cents));
export function page(title, intro, ...kids) {
  return h('div', { class: 'page' }, h('header', { class: 'page-head' }, h('div', {}, h('h1', {}, title), intro && (typeof intro === 'string' ? h('p', { class: 'lede' }, intro) : intro))), ...kids);
}
export function yearPicker() {
  return h('label', { class: 'year' }, h('span', {}, 'Financial year'),
    h('select', { value: String(S.fy), onchange: (e) => { S.fy = Number(e.target.value); refresh(); } },
      [...new Set([S.fy, ...yearsIn(book())])].sort((a, b) => b - a).map((y) => h('option', { value: String(y) }, fyLabel(y)))));
}
export const bizTag = (b, extra) => h('span', { class: `tag tone${b.tone}` }, b.name + (extra ? ` ${extra}` : ''));
export function labelTags(t) {
  if (!t.label) return h('span', { class: 'tag todo' }, 'To label');
  if (t.label.ignore) return h('span', { class: 'tag' }, { 'stripe-deposit': 'Stripe deposit', payout: 'Stripe payout', reserve: 'Stripe reserve' }[t.label.why] || 'Not business');
  const total = t.label.shares.reduce((a, s) => a + s.pct, 0);
  const split = t.label.shares.length > 1 || total < 99.995;
  return h('span', { class: 'tags' }, t.label.shares.map((s) => {
    const b = book().businesses.find((x) => x.id === s.biz) || { name: s.biz, tone: 1 };
    return bizTag(b, split ? `${s.pct}%` : '');
  }));
}
export const notice = (level, text, action, run) => h('div', { class: `notice ${level}` }, h('div', {}, text), action && h('button', { type: 'button', class: 'btn small', onclick: run }, action));
export const meter = (pct, level, label) => {
  const fill = h('span', { class: `fill ${level}` });
  fill.style.width = `${Math.max(0, Math.min(100, pct * 100))}%`;
  return h('div', { class: 'meter', role: 'img', 'aria-label': label }, fill);
};
// Password managers such as LastPass look for a named account beside the password. The app itself never keeps the password.
export const account = (name) => h('input', { type: 'text', name: 'username', autocomplete: 'username', value: name, class: 'visually-hidden', readonly: true, tabindex: '-1', 'aria-hidden': 'true' });
export { go };
