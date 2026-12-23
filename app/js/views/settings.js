import { h, toast, field, confirmBox, dialog } from '../dom.js';
import { S, book, commit } from '../state.js';
import { slug, newId } from '../core.js';
import { page, labelTags, bizTag } from './parts.js';

export function settings({ closeFolder, install }) {
  const b = book(), s = b.settings;
  const rename = (x) => {
    const name = h('input', { type: 'text', value: x.name, maxlength: '40' });
    const d = dialog('Rename business', h('form', { onsubmit: (e) => { e.preventDefault(); const v = name.value.trim(); if (!v) return; commit((bk) => { bk.businesses.find((y) => y.id === x.id).name = v; }); d.close(); } }, field('Name', name), h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Save'))));
  };
  const usedBy = (id) => b.transactions.some((t) => t.label?.shares?.some((y) => y.biz === id)) || Object.values(b.rules).some((r) => r.label?.shares?.some((y) => y.biz === id)) || s.stripeBusiness === id;
  const add = h('input', { type: 'text', maxlength: '40', placeholder: 'New business name', 'aria-label': 'New business name' });
  const owner = h('input', { type: 'text', value: s.ownerName, maxlength: '80' }), abn = h('input', { type: 'text', value: s.abn, maxlength: '14', inputmode: 'numeric' });
  const rules = Object.entries(b.rules).sort((x, y) => x[1].name.localeCompare(y[1].name));
  return page('Settings', null,
    h('section', { class: 'panel narrow' }, h('h2', {}, 'Businesses'),
      h('ul', { class: 'rows' }, b.businesses.map((x) => h('li', {}, bizTag(x), h('span', {}, h('button', { type: 'button', class: 'link', onclick: () => rename(x) }, 'Rename'), !usedBy(x.id) && b.businesses.length > 1 && h('button', { type: 'button', class: 'link quiet', onclick: () => commit((bk) => { bk.businesses = bk.businesses.filter((y) => y.id !== x.id); }) }, 'Remove'))))),
      h('form', { class: 'inline', onsubmit: (e) => { e.preventDefault(); const v = add.value.trim(); if (!v) return; if (b.businesses.some((x) => x.name.toLowerCase() === v.toLowerCase())) { toast('You already have that one.'); return; } commit((bk) => bk.businesses.push({ id: `${slug(v) || 'business'}-${newId().slice(0, 4)}`, name: v, tone: (bk.businesses.length % 6) + 1 })); } }, add, h('button', { class: 'btn', type: 'submit' }, 'Add')),
      field('Stripe sales belong to', h('select', { value: s.stripeBusiness, onchange: (e) => { const v = e.target.value; commit((bk) => { bk.settings.stripeBusiness = v; }); toast('Saved. This applies to future imports.'); } }, b.businesses.map((x) => h('option', { value: x.id }, x.name))))),
    h('section', { class: 'panel narrow' }, h('h2', {}, 'Details for your accountant'),
      h('form', { onsubmit: (e) => { e.preventDefault(); const digits = abn.value.replace(/\D/g, ''); if (digits && digits.length !== 11) { toast('An ABN has 11 digits. Never enter your tax file number.'); return; } commit((bk) => { bk.settings.ownerName = owner.value.trim(); bk.settings.abn = digits.replace(/^(\d\d)(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3 $4'); }); toast('Saved.'); } }, field('Your name', owner), field('ABN', abn, 'Shown on the year-end summary. Leave out your tax file number.'), h('button', { class: 'btn', type: 'submit' }, 'Save'))),
    h('section', { class: 'panel narrow' }, h('h2', {}, 'Remembered labels'),
      rules.length ? h('ul', { class: 'rows' }, rules.map(([k, r]) => h('li', {}, h('span', {}, r.name, h('span', { class: 'hint' }, k.startsWith('in|') ? ' (money in)' : '')), h('span', { class: 'tags' }, labelTags(r), h('button', { type: 'button', class: 'link quiet', onclick: () => { commit((bk) => { delete bk.rules[k]; }); toast('Forgotten. Past transactions keep their labels.'); } }, 'Forget'))))) : h('p', { class: 'hint' }, 'As you label bank lines, the payees I remember appear here.')),
    h('section', { class: 'panel narrow' }, h('h2', {}, S.store.sample ? 'Made-up data' : 'Your data folder'),
      h('p', {}, S.store.sample ? "You're looking around with made-up data. Nothing here is real." : `Everything is saved in the folder \u201c${S.store.dir.name}\u201d on this laptop. Please don't edit the files in it yourself.`),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', onclick: async () => { if (S.store.sample || (await confirmBox('Use a different folder?', 'Your current data stays where it is. You can open it again by choosing the same folder.', 'Continue'))) closeFolder(); } }, S.store.sample ? 'Leave made-up data' : 'Use a different folder'), S.installPrompt && h('button', { type: 'button', class: 'btn', onclick: install }, 'Install as an app'))));
}
