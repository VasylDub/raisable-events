/* The only thing this public site shows is a sign-in button. The page itself, with our letters and working rules,
   sits in the database behind the same access rules as the data, and loads after sign-in. */
const V = 'https://www.gstatic.com/firebasejs/13.5.1/', $ = s => document.querySelector(s);
const say = (t, bad) => { const m = $('#msg'); m.textContent = t; m.setAttribute('role', bad ? 'alert' : 'status'); };
const btn = (t, f, c) => { const x = document.createElement('button'); x.type = 'button'; x.textContent = t; if (c) x.className = c; x.onclick = f; $('#act').append(x, ' '); return x; };
const clear = () => $('#act').replaceChildren(), LIMIT = 'The free daily limit of the database is used up. It starts again at midnight, Pacific time.';
/* The address changed to #setup in an open tab: the browser does not load the page again by itself. This listener stands before the one of the office. */
addEventListener('hashchange', e => { if (location.hash === '#setup') { e.stopImmediatePropagation(); location.reload(); } });

/* The page is stored as text in pieces: a record holds up to 1 MB. */
const PART = 300000;
async function readPage(db) {
  const h = await db.doc('sys/page').get(); if (!h.exists) return null;
  const { parts, v } = h.data(), p = await Promise.all(Array.from({ length: parts }, (_, i) => db.doc('sys/page-' + v + '-' + i).get()));
  if (p.some(x => !x.exists)) throw { code: 'broken' }; return p.map(x => x.data().t).join('');
}
/* The new pieces go first and the pointer last: until then everyone opens the old page. */
async function writePage(db, html) {
  const h = await db.doc('sys/page').get(), old = h.exists ? h.data() : null, v = Date.now().toString(36), parts = Math.ceil(html.length / PART);
  for (let i = 0; i < parts; i++) await db.doc('sys/page-' + v + '-' + i).set({ t: html.slice(i * PART, (i + 1) * PART) });
  await db.doc('sys/page').set({ v, parts, at: new Date().toISOString() });
  if (old) for (let i = 0; i < old.parts; i++) await db.doc('sys/page-' + old.v + '-' + i).delete().catch(() => {});
}
/* The first load of the data. It adds only what is not there yet and never changes a record that exists. */
async function writeData(db, seed, tick) {
  const all = Object.entries(seed); let made = 0, kept = 0, i = 0;
  for (const [p, d] of all) { if ((await db.doc(p).get()).exists) kept++; else { await db.doc(p).set(d); made++; } if (++i % 10 === 0) tick(i, all.length); }
  return { made, kept };
}

/* A copy of every record for the owner: the free plan makes no backups. Files are not in it, they are too large for one text file. */
async function readData(db, tick) {
  const out = {}, take = async p => { const s = await db.collection(p).get(); s.docs.forEach(d => { out[p + '/' + d.id] = d.data(); }); tick(Object.keys(out).length); return s.docs.map(d => d.id); };
  for (const p of ['crew', 'app', 'year', 'docs', 'mail', 'days', 'private']) await take(p);
  for (const id of new Set([...await take('events'), 'office'])) for (const x of ['tasks', 'people', 'hours', 'files', 'log']) await take('events/' + id + '/' + x);
  for (const id of new Set([...await take('deals'), 'journal'])) for (const x of ['calls', 'log']) await take('deals/' + id + '/' + x);
  return out;
}
const day = () => { const d = new Date(), z = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()); };

function open(html, claude) {
  const x = new DOMParser().parseFromString(html, 'text/html'), js = [...x.querySelectorAll('script:not([type])')].map(s => s.textContent).join('\n');
  x.querySelectorAll('script').forEach(s => s.remove());
  document.head.querySelectorAll('style').forEach(s => s.remove()); x.head.querySelectorAll('style').forEach(s => document.head.append(document.importNode(s, true)));
  document.title = x.title; document.body.replaceChildren(...[...x.body.childNodes].map(n => document.importNode(n, true)));
  window.claude = claude;
  const s = document.createElement('script'); s.src = URL.createObjectURL(new Blob([js], { type: 'text/javascript' })); document.body.append(s);
}

/* Only the owner sees this: put the page and the data in, or replace the page with a new build. */
function setup(db, claude, first) {
  clear(); say(first ? 'The site is ready. Pick the two files from the build: page.html and, the first time, data.json.' : 'Save a copy of all records to this computer, or pick a file: page.html puts in a new version of the page, a saved copy brings back deleted records. Records that exist are never changed. Uploaded files are not in the copy.');
  const l = document.createElement('label'); l.className = 'f'; l.textContent = 'Pick files'; const f = document.createElement('input'); f.type = 'file'; f.multiple = true; f.accept = '.html,.json'; l.append(f); $('#act').append(l, ' ');
  if (!first) { const c = btn('Save a copy of the data', async () => { c.disabled = true; try {
      const o = await readData(db, n => say('Reading the records: ' + n)), a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(o)], { type: 'application/json' })); a.download = 'event-os-' + day() + '.json'; a.click(); say('The copy is in your downloads: ' + Object.keys(o).length + ' records. It holds prices and contacts, so keep it private.');
    } catch (e) { say('The copy was not made. ' + (e && e.limit ? LIMIT : 'Check your connection and try again.'), true); } c.disabled = false; });
    btn('Back', () => location.replace(location.pathname), 'q'); }
  f.onchange = async () => { f.disabled = true; try {
    let done = [];
    for (const x of [...f.files].sort((a, b) => (/\.json$/.test(a.name) ? 0 : 1) - (/\.json$/.test(b.name) ? 0 : 1))) { const t = await x.text();
      if (/\.json$/.test(x.name)) { const r = await writeData(db, JSON.parse(t), (i, n) => say('Saving the data: ' + i + ' of ' + n)); done.push(r.made + ' records added' + (r.kept ? ', ' + r.kept + ' already there and left as they are' : '')); }
      else if (/<title>Raisable Event OS<\/title>/.test(t)) { say('Saving the page…'); await writePage(db, t); done.push('the page is saved'); }
      else throw { message: x.name + ' is not the Event OS page' }; }
    clear(); say('Done: ' + done.join('; ') + '.'); btn('Open Event OS', () => location.replace(location.pathname));
  } catch (e) { f.disabled = false; f.value = ''; say('Not saved: ' + (e && e.limit ? 'the free daily limit is used up' : (e && e.message) || 'the connection dropped').replace(/\.?$/, '.') + ' It is safe to pick the files again.', true); } };
}

async function main() {
  const cfg = window.FB; if (!cfg || !cfg.projectId) return say('This site is not connected to its database yet.', true);
  let A, H, F;
  try { [A, H, F] = window.__FB || await Promise.all(['app', 'auth', 'firestore'].map(n => import(V + 'firebase-' + n + '.js'))); } catch { return say('Could not load. Check your connection and open the page again.', true); }
  const app = A.initializeApp(cfg), auth = H.getAuth(app);
  /* That the daily limit is used up, Firestore says only in the console, so we listen there. */
  let full = 0; const con = console.error; console.error = (...a) => { if (/resource-exhausted/.test(a.map(String).join(' '))) full = Date.now(); con.apply(console, a); };
  /* No copy of the data stays on the computer after sign-out: the store keeps it in memory only. */
  const fdb = F.initializeFirestore(app, { localCache: F.memoryLocalCache(), ignoreUndefinedProperties: true });
  const signIn = async () => { const p = new H.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' });
    if (navigator.standalone) say('If nothing happens after you sign in, open this address in Safari, not from the Home Screen icon.');
    try { await H.signInWithPopup(auth, p); } catch (e) { if (!/popup-closed|cancelled-popup/.test(e && e.code)) say(/popup-blocked/.test(e && e.code) ? 'The browser blocked the sign-in window. Allow it for this site, or open this address in Safari or Chrome, and try again.' : 'Could not sign in. Try again.', true); } };
  let open1 = '';
  H.onAuthStateChanged(auth, async u => {
    /* Signed out, or another account came in through a second tab: nothing of the first one may stay on the screen. */
    if (open1) { if (!u || u.uid !== open1) location.reload(); return; }
    clear(); if (!u) { say('The internal office of our team. Sign in with the Google address you gave the head manager.'); btn('Sign in with Google', signIn); return; }
    const out = () => H.signOut(auth).then(() => location.reload());
    say('Loading…');
    const claude = webClaude(F, fdb, { uid: u.uid }, { limit: () => Date.now() - full < 180000 }), db = await claude.use('db'); claude.signOut = out;
    try {
      const own = await (await claude.use('user')).isOwner(), html = await readPage(db);
      if (own && (!html || location.hash === '#setup')) return setup(db, claude, !html);
      if (!html) { say('The page is not here yet. The owner has to add it first.', true); return btn('Sign out', out, 'q'); }
      open1 = u.uid; open(html, claude);
    } catch (e) { const no = e && e.code === 'invalid_argument'; say(no ? (u.email || 'This account') + ' has no access yet. Ask the head manager to add this address.' : e && (e.limit || e.code === 'resource_exhausted') ? LIMIT : 'Could not load the data. Check your connection and try again.', true); btn('Try again', () => location.reload()); btn(no ? 'Use another account' : 'Sign out', out, 'q'); }
  });
}
main();
