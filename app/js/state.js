// What the app currently has open, and the one way to change it.
import { fyOf, today } from './core.js';

export const S = {
  store: null, page: 'overview', fy: fyOf(today()), filter: 'todo', search: '', biz: '', limit: 200,
  importing: null, photosDir: null, backupDir: null, installPrompt: null, updateReady: null,
  howToPay: '', // bank details for invoices. Kept only while the app is open, never saved.
};
export const book = () => S.store.book;

let draw = () => {};
export const onDraw = (fn) => { draw = fn; };
export const refresh = () => draw();
export function go(page, extra = {}) { Object.assign(S, { page, limit: 200 }, extra); draw(); document.querySelector('main')?.scrollTo(0, 0); }

// Every change goes through here: change the book, save it to the laptop, redraw.
export function commit(change) {
  const result = change(S.store.book);
  // A failed save is shown in the bar at the top, so don't also claim it worked.
  S.store.save().catch(() => document.querySelector('.toast')?.remove());
  draw();
  return result;
}
