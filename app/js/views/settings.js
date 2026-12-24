import { h, toast, field, confirmBox, dialog, working, plainError } from '../dom.js';
import { S, book, commit, refresh } from '../state.js';
import { slug, newId } from '../core.js';
import { page, labelTags, bizTag, notice, account } from './parts.js';

const secret = (fresh) => h('input', { type: 'password', name: fresh ? 'new-password' : 'password', autocomplete: fresh ? 'new-password' : 'current-password', required: true });

// Locks or unlocks every file, then redraws. Used here and when the app finds a job that was cut short.
export async function lockJob(title, run) {
  try {
    const { skipped } = await working(title, 'Please keep the app open. If this is interrupted, nothing is lost and the app finishes it next time.', run);
    toast(skipped ? `Done, but ${skipped} damaged ${skipped === 1 ? 'file' : 'files'} could not be read and ${skipped === 1 ? 'was' : 'were'} left alone.` : 'Done.');
  } finally { refresh(); }
}
export const finishLock = () => lockJob(book().lockWork === 'off' ? 'Unlocking your files' : 'Locking your files', (p) => S.store.finishLockWork(p)).catch((e) => toast(plainError(e)));

function passwordDialog(kind) {
  const st = S.store, old = secret(false), one = secret(true), two = h('input', { type: 'password', name: 'password-again', autocomplete: 'new-password', required: true });
  const safe = h('input', { type: 'checkbox' }), err = h('p', { class: 'error', role: 'alert' });
  const off = kind === 'off', on = kind === 'on';
  const btn = h('button', { type: 'submit', class: off ? 'btn danger' : 'btn primary' }, { on: 'Turn on the password', change: 'Change it', off: 'Turn it off' }[kind]);
  const submit = async (e) => {
    e.preventDefault(); err.textContent = '';
    if (!off) {
      if (one.value.length < 12) { err.textContent = 'Use at least 12 characters. Four random words work well.'; return; }
      if (one.value !== two.value) { err.textContent = "The two new passwords don't match."; return; }
      if (!safe.checked) { err.textContent = 'Save the password somewhere safe first, then tick the box.'; return; }
    }
    btn.disabled = true;
    try {
      await lockJob(off ? 'Unlocking your files' : 'Locking your files', (p) => (on ? st.setPassword(one.value, p) : off ? st.removePassword(old.value, p) : st.changePassword(old.value, one.value, p)));
      d.close();
    } catch (x) { btn.disabled = false; if (book().lockWork) { d.close(); toast(`That didn't finish. ${plainError(x)}`); } else err.textContent = plainError(x); }
  };
  const d = dialog({ on: 'Turn on a password', change: 'Change the password', off: 'Turn off the password?' }[kind], h('form', { onsubmit: submit, novalidate: true },
    on && h('p', {}, 'The app will ask for it each time it opens. Your figures and receipts in the data folder are locked with it too.'),
    off && h('p', {}, 'Anyone who can use this laptop will be able to open the app and the files in your data folder.'),
    !off && h('div', { class: 'callout' }, h('strong', {}, 'If you forget this password, nobody can open your data.'), h('p', {}, "It can't be reset, by you or by me. The only other way back is a backup, which opens with its own backup password.")),
    on && !book().backup.last && notice('warn', "You haven't made a backup yet. Please make one first."),
    account('JT Finances app'), !on && field('Current password', old),
    !off && [field('New password', one, 'At least 12 characters.'), field('Type it again', two), h('label', { class: 'check' }, safe, h('span', {}, 'I have saved this password somewhere safe'))],
    err, h('div', { class: 'actions' }, btn, h('button', { type: 'button', class: 'btn', onclick: () => d.close() }, 'Cancel'))));
  (on ? one : old).focus();
}

function passwordPanel() {
  const locked = !!S.store.key, button = (text, kind) => h('button', { type: 'button', class: 'btn', onclick: () => passwordDialog(kind) }, text);
  return h('section', { class: 'panel narrow' }, h('h2', {}, 'Password'),
    S.store.sample ? h('p', { class: 'hint' }, 'You can set a password once you are using your own data.')
      : book().lockWork ? [notice('warn', 'Some files still need to be locked or unlocked.'), h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn primary', onclick: finishLock }, 'Finish now'))]
        : locked ? [h('p', {}, 'On. The app asks for your password when it opens, and the files in your data folder are locked. Use Lock in the menu when you step away.'), h('div', { class: 'actions' }, button('Change password', 'change'), button('Turn off', 'off'))]
          : [h('p', {}, 'Off. Anyone who can use this laptop can open the app and your data folder.'), h('div', { class: 'actions' }, button('Turn on a password', 'on'))]);
}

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
    passwordPanel(),
    h('section', { class: 'panel narrow' }, h('h2', {}, 'Details for your accountant'),
      h('form', { onsubmit: (e) => { e.preventDefault(); const digits = abn.value.replace(/\D/g, ''); if (digits && digits.length !== 11) { toast('An ABN has 11 digits. Never enter your tax file number.'); return; } commit((bk) => { bk.settings.ownerName = owner.value.trim(); bk.settings.abn = digits.replace(/^(\d\d)(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3 $4'); }); toast('Saved.'); } }, field('Your name', owner), field('ABN', abn, 'Shown on the year-end summary. Leave out your tax file number.'), h('button', { class: 'btn', type: 'submit' }, 'Save'))),
    h('section', { class: 'panel narrow' }, h('h2', {}, 'Remembered labels'),
      rules.length ? h('ul', { class: 'rows' }, rules.map(([k, r]) => h('li', {}, h('span', {}, r.name, h('span', { class: 'hint' }, k.startsWith('in|') ? ' (money in)' : '')), h('span', { class: 'tags' }, labelTags(r), h('button', { type: 'button', class: 'link quiet', onclick: () => { commit((bk) => { delete bk.rules[k]; }); toast('Forgotten. Past transactions keep their labels.'); } }, 'Forget'))))) : h('p', { class: 'hint' }, 'As you label bank lines, the payees I remember appear here.')),
    h('section', { class: 'panel narrow' }, h('h2', {}, S.store.sample ? 'Made-up data' : 'Your data folder'),
      h('p', {}, S.store.sample ? "You're looking around with made-up data. Nothing here is real." : `Everything is saved in the folder \u201c${S.store.dir.name}\u201d on this laptop. Please don't edit the files in it yourself.`),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', onclick: async () => { if (S.store.sample || (await confirmBox('Use a different folder?', 'Your current data stays where it is. You can open it again by choosing the same folder.', 'Continue'))) closeFolder(); } }, S.store.sample ? 'Leave made-up data' : 'Use a different folder'), S.installPrompt && h('button', { type: 'button', class: 'btn', onclick: install }, 'Install as an app'))));
}
