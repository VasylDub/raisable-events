/* The only thing this public site shows is the sign-in form. The page itself, with our letters and working rules,
   sits in the database behind the same access rules as the data, and loads after sign-in.
   Who may come in and what they may open stands in members/{uid}. Only an admin writes it, on the Team page. */
const V = 'https://www.gstatic.com/firebasejs/13.5.1/', $ = s => document.querySelector(s);
const say = (t, bad) => { const m = $('#msg'); m.textContent = t; m.hidden = !t; m.setAttribute('role', bad ? 'alert' : 'status'); };
const title = t => { $('#in h1').textContent = t || 'Raisable Event OS'; };
const btn = (t, f, c) => { const x = document.createElement('button'); x.type = 'button'; x.textContent = t; if (c) x.className = c; x.onclick = f; $('#act').append(x, ' '); return x; };
const clear = () => { title(); $('#act').replaceChildren(); }, LIMIT = 'The free daily limit is used up. It starts again at midnight, Pacific time.', NET = 'No connection. Check the internet and try again.';
/* The address changed to #setup in an open tab: the browser does not load the page again by itself. These listeners stand before those of the office. */
['popstate', 'hashchange'].forEach(n => addEventListener(n, e => { if (location.hash === '#setup') { e.stopImmediatePropagation(); location.reload(); } }));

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
  const all = Object.entries(seed); let made = 0, kept = 0, no = 0, i = 0;
  for (const [p, d] of all) { try { if ((await db.doc(p).get()).exists) kept++; else { await db.doc(p).set(d); made++; } } catch (e) { /* One record that the rules do not take must not stop the rest. */ if (!e || e.code !== 'invalid_argument') throw e; no++; } if (++i % 10 === 0) tick(i, all.length); }
  return { made, kept, no };
}

/* A copy of every record for the owner: the free plan makes no backups. Files are not in it, they are too large for one text file. */
async function readData(db, tick) {
  const out = {}, take = async p => { const s = await db.collection(p).get(); s.docs.forEach(d => { out[p + '/' + d.id] = d.data(); }); tick(Object.keys(out).length); return s.docs.map(d => d.id); };
  for (const p of ['crew', 'app', 'members', 'requests', 'prefs', 'year', 'docs', 'mail', 'days', 'private']) await take(p);
  for (const id of new Set([...await take('events'), 'office'])) for (const x of ['tasks', 'records', 'people', 'hours', 'files', 'log']) await take('events/' + id + '/' + x);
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
      if (/\.json$/.test(x.name)) { const r = await writeData(db, JSON.parse(t), (i, n) => say('Saving the data: ' + i + ' of ' + n)); done.push(r.made + ' records added' + (r.kept ? ', ' + r.kept + ' already there and left as they are' : '') + (r.no ? ', ' + r.no + ' refused by the access rules' : '')); }
      else if (/<title>Raisable Event OS<\/title>/.test(t)) { say('Saving the page…'); await writePage(db, t); done.push('the page is saved'); }
      else throw { message: x.name + ' is not the Event OS page' }; }
    clear(); say('Done: ' + done.join('; ') + '.'); btn('Open Event OS', () => location.replace(location.pathname));
  } catch (e) { f.disabled = false; f.value = ''; say('Not saved: ' + (e && e.limit ? 'the free daily limit is used up' : (e && e.message) || 'the connection dropped').replace(/\.?$/, '.') + ' It is safe to pick the files again.', true); } };
}

/* ---------- accounts ---------- */
const hasPassword = u => u.providerData.some(p => p.providerId === 'password'), iso = () => new Date().toISOString();
/* A login for somebody else is made in a second app, so the admin stays signed in here. save(uid) writes the access record with the admin's own rights.
   Without that record the new account would open nothing, so it goes away again when the record could not be saved. “pending” means it may still arrive: then the account stays. */
async function addLogin(A, H, cfg, email, password, save) {
  const app = A.initializeApp(cfg, 'add-person-' + Date.now()), auth = H.initializeAuth(app, { persistence: H.inMemoryPersistence }); let user = null;
  try { user = (await H.createUserWithEmailAndPassword(auth, email, password)).user; await save(user.uid); return { uid: user.uid }; }
  catch (e) { const code = (e && e.code) || 'unknown'; if (user && code === 'pending') return { uid: user.uid, pending: true }; if (user) await H.deleteUser(user).catch(() => {}); return { error: code }; }
  finally { await H.signOut(auth).catch(() => {}); await A.deleteApp(app).catch(() => {}); }
}
/* The current password is always asked for again: Firebase wants a fresh sign-in before a change and does not say how fresh. */
async function change(H, auth, now, next) { const u = auth.currentUser; await H.reauthenticateWithCredential(u, H.EmailAuthProvider.credential(u.email, now)); await H.updatePassword(u, next); }
/* Our own sender (mailer/Code.gs) emails the link: its emails arrive, while Gmail puts those of Firebase into spam. True when it took the request. */
async function bySender(email) {
  if (!window.SENDER) return false; const c = new AbortController(), t = setTimeout(() => c.abort(), 25000);
  /* Plain text, so the browser asks no permission first: the script could not answer that question. */
  try { return (await (await fetch(window.SENDER, { method: 'POST', body: JSON.stringify({ email }), credentials: 'omit', signal: c.signal })).json()).ok === true; } catch { return false; } finally { clearTimeout(t); }
}
/* When the sender is busy or does not answer, Firebase sends the link itself. True: from our sender, false: from Firebase.
   An unknown address gets no error either way, so the text on the screen does not give it away. */
async function reset(H, auth, email) {
  if (await bySender(email)) return true; auth.languageCode = 'en';
  try { await H.sendPasswordResetEmail(auth, email, { url: location.origin + '/' }); }
  catch (e) { const c = (e && e.code) || ''; if (c === 'auth/user-not-found') return false; if (!/continue-uri/.test(c)) throw e; await H.sendPasswordResetEmail(auth, email); }
  return false;
}
const why = c => /invalid-credential|wrong-password|user-not-found|invalid-login/.test(c) ? 'Wrong email or password. If you used Google last time, sign in with Google.' : /invalid-email/.test(c) ? 'Check the email address.' : /too-many/.test(c) ? 'Too many attempts. Wait a few minutes or reset the password.' : /user-disabled/.test(c) ? 'This login is turned off. Ask your admin.'
  : /popup-blocked/.test(c) ? 'The browser blocked the Google window. Allow it for this site and try again.' : /different-credential/.test(c) ? 'This address has a password here. Sign in with email and password.' : /operation-not-allowed/.test(c) ? 'Sign-in with a password is not switched on yet. Ask your admin.' : /network|unavailable|slow|offline|pending/.test(c) ? NET : 'Could not sign in. Try again.';

/* ---------- screens ---------- */
/* A field with a “Show” button when it holds a password. */
const field = (id, label, auto, type, hint) => { const l = document.createElement('label'), i = document.createElement('input'), w = document.createElement('span'); l.htmlFor = i.id = id; l.textContent = label; l.className = 'i'; i.name = id; i.type = type; i.autocomplete = auto; i.autocapitalize = 'off'; i.spellcheck = false; if (type === 'email') i.inputMode = 'email'; w.className = 'w'; w.append(i);
  if (type === 'password') { const s = document.createElement('button'); s.type = 'button'; s.className = 'show'; s.textContent = 'Show'; s.setAttribute('aria-label', 'Show ' + label.toLowerCase()); s.onclick = () => { const on = i.type === 'password'; i.type = on ? 'text' : 'password'; s.textContent = on ? 'Hide' : 'Show'; s.setAttribute('aria-label', s.textContent + ' ' + label.toLowerCase()); }; w.append(s); }
  l.append(w); if (hint) { const h = document.createElement('small'); h.textContent = hint; l.append(h); } return l; };
/* send returns the text of an error or nothing. While it works the button is off, so nothing goes out twice. */
const form = (fields, label, busy, send) => { const f = document.createElement('form'), g = document.createElement('button'), e = document.createElement('p'); f.noValidate = true; g.type = 'submit'; g.textContent = label; e.className = 'e'; e.setAttribute('role', 'alert'); e.hidden = true; f.append(...fields, e, g); f.err = t => { e.textContent = t || ''; e.hidden = !t; };
  f.onsubmit = async ev => { ev.preventDefault(); if (g.disabled) return; f.err(''); g.disabled = true; g.textContent = busy; const t = await send(f); if (t !== true) { g.disabled = false; g.textContent = label; f.err(t); } }; $('#act').append(f); return f; };

async function main() {
  const cfg = window.FB; if (!cfg || !cfg.projectId) return say('This site is not connected to its database yet.', true);
  let A, H, F;
  try { [A, H, F] = window.__FB || await Promise.all(['app', 'auth', 'firestore'].map(n => import(V + 'firebase-' + n + '.js'))); } catch { return say('Could not load. Check your connection and open the page again.', true); }
  const app = A.initializeApp(cfg), auth = H.getAuth(app);
  /* That the daily limit is used up, Firestore says only in the console, so we listen there. */
  let full = 0; const con = console.error; console.error = (...a) => { if (/resource-exhausted/.test(a.map(String).join(' '))) full = Date.now(); con.apply(console, a); };
  /* No copy of the data stays on the computer after sign-out: the store keeps it in memory only. */
  const fdb = F.initializeFirestore(app, { localCache: F.memoryLocalCache(), ignoreUndefinedProperties: true });
  /* The password that was just typed, only until the person has chosen their own. */
  let typed = '', open1 = '', turn = 0;
  const out = () => H.signOut(auth).then(() => location.reload(), () => location.reload());
  const google = async f => { const p = new H.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' }); f.err(''); if (navigator.standalone) f.err('If nothing happens after you sign in, open this address in Safari, not from the Home Screen icon.');
    try { await H.signInWithPopup(auth, p); } catch (e) { const c = (e && e.code) || ''; if (!/popup-closed|cancelled-popup/.test(c)) f.err(why(c)); } };

  function login() {
    clear(); say('');
    const f = form([field('email', 'Email', 'username', 'email'), field('password', 'Password', 'current-password', 'password')], 'Sign in', 'Signing in…', async () => { const e = $('#email').value.trim(), p = $('#password').value; if (!e || !p) return 'Enter your email and password.';
      typed = p; try { await H.signInWithEmailAndPassword(auth, e, p); return true; } catch (x) { typed = ''; return why((x && x.code) || ''); } });
    const l = document.createElement('p'); l.className = 'l'; $('#act').append(l); const a = (t, g) => { const x = btn(t, g, 'q'); l.append(x); };
    let busy = false; a('Forgot password?', async () => { const e = $('#email').value.trim(); if (busy) return; if (!e) { $('#email').focus(); return f.err('Enter your email first.'); } f.err(''); busy = true; say('Sending…');
      /* It takes some seconds. If the person has signed in meanwhile, the text on the screen is no longer ours. */
      try { const own = await reset(H, auth, e); if (f.isConnected) say(own ? 'If this email has access, a message from us arrives within a minute or two. Nothing there? Ask your admin.' : 'If this email has a login, a reset link is on its way. Look in Spam too: Gmail often puts it there.'); } catch (x) { if (!f.isConnected) return; say(''); f.err(/invalid-email/.test(x && x.code) ? why(x.code) : /too-many/.test(x && x.code) ? 'Too many attempts. Wait a few minutes.' : 'Not sent. Check your connection and try again.'); } finally { busy = false; } });
    a('Sign in with Google', () => google(f));
    const n = document.createElement('p'); n.className = 'n'; n.textContent = 'No login yet? Sign in with Google and your admin gets a request to let you in.'; $('#act').append(n); $('#email').focus();
  }

  /* The first sign-in with the temporary password. After the change nothing is loaded anew: the sign-in goes on where it stopped. */
  function choose(u, db, go) {
    clear(); title('Choose your password'); say('You signed in with a temporary password. Choose your own now. Only you will know it.'); let changed = false; const old = typed;
    const who = document.createElement('input'); who.type = 'text'; who.autocomplete = 'username'; who.value = u.email || ''; who.hidden = true;
    form([who, ...(old ? [] : [field('old', 'Temporary password', 'current-password', 'password')]), field('next', 'New password', 'new-password', 'password', 'At least 8 characters')], 'Save and open', 'Saving…', async () => {
      const now = old || $('#old').value, next = $('#next').value;
      if (!changed) { if (!now) return 'Enter the temporary password too.'; if (next.length < 8) return 'Use at least 8 characters.'; if (next === now) return 'Choose a different password, not the temporary one.';
        try { await change(H, auth, now, next); changed = true; typed = ''; } catch (e) { const c = (e && e.code) || ''; return /invalid-credential|wrong-password/.test(c) ? (old ? 'Please sign in again with the temporary password, then choose a new one.' : 'The temporary password is wrong.') : /weak|requirements/.test(c) ? 'This password is too simple. Choose a longer one.' : /too-many/.test(c) ? 'Too many attempts. Wait a few minutes.' : 'Not saved. Check your connection and try again.'; } }
      try { await db.doc('members/' + u.uid).update({ temp: false }); } catch { return 'The password is changed, but the page could not go on. Press the button again.'; }
      say('Password saved. Loading…'); go(); return true; });
    btn('Sign out', out, 'q'); $(old ? '#next' : '#old').focus();
  }

  /* Signed in, but nobody has let this account in. A confirmed Google address may ask, and every admin sees the request in their notifications. */
  async function noAccess(u, db, by) {
    let asked = false; if (by === 'google.com' && u.emailVerified) try { const r = db.doc('requests/' + u.uid); if (!(await r.get()).exists) await r.set({ email: u.email, name: String(u.displayName || '').slice(0, 80), at: iso() }); asked = true; } catch { /* the text below says what to do instead */ }
    clear(); title('No access yet'); say(asked ? 'You are signed in as ' + u.email + '. Your request has gone to the admin. Leave this page open: it opens by itself once they let you in.' : 'You are signed in as ' + (u.email || 'an account without an address') + '. No request was sent. ' + (by === 'google.com' ? 'Check your connection and press “Try again”.' : 'Press “Use another account” and sign in with Google.'));
    if (asked) db.doc('members/' + u.uid).onSnapshot(s => { if (s.exists && s.data().on === true) location.reload(); }, () => {}); btn('Try again', () => location.reload()); btn('Use another account', out, 'q');
  }
  const stop = (t, text) => { clear(); title(t); say(text); btn('Sign out', out); };

  /* The owner needs no invitation. The first time, the owner's account is tied to their card on the team list. */
  async function ownerRec(u, db) {
    const crew = (await db.collection('crew').get()).docs.map(d => ({ ...d.data(), id: d.id })), R = await db.doc('app/roles').get(), lead = R.exists ? ((R.data().lead || {}).who || '') : '', away = R.exists && (R.data().lead || {}).until, name = u.displayName || String(u.email || '').split('@')[0];
    /* First the card tied to this account, then the head manager's, unless that role is only lent out, then the one picked in the old list. A card that belongs to another account is never taken. */
    const old = await db.doc('data/users/' + u.uid + '/me').get(), picked = old.exists ? old.data().member || '' : '', free = id => crew.find(m => m.id === id && !m.uid);
    let card = crew.find(m => m.uid === u.uid) || (!away && free(lead)) || free(picked) || free(lead);
    if (!card) { card = { id: 'm-' + Date.now().toString(36), name }; await db.doc('crew/' + card.id).set({ name, contact: '', active: true, ord: 1 }); }
    const rec = { email: String(u.email || '').toLowerCase(), name: card.name || name, crew: card.id, level: 'admin', on: true, temp: false, seen: iso(), at: iso(), by: u.uid }; await db.doc('members/' + u.uid).set(rec); await db.doc('requests/' + u.uid).delete().catch(() => {}); return rec;
  }

  async function enter(u) {
    const my = ++turn, late = () => my !== turn; clear(); say('Loading…');
    const claude = webClaude(F, fdb, { uid: u.uid }, { limit: () => Date.now() - full < 180000 }), db = await claude.use('db');
    try {
      const by = (await u.getIdTokenResult()).signInProvider, [owner, m] = await Promise.all([claude.use('user').then(x => x.isOwner()), db.doc('members/' + u.uid).get()]); if (late()) return;
      let rec = m.exists ? m.data() : null;
      if (owner && location.hash === '#setup') return setup(db, claude, !(await db.doc('sys/page').get()).exists);
      if (!owner) {
        if (!rec) return await noAccess(u, db, by);
        if (rec.on !== true) return stop('Your access is off', 'Ask your admin if this is a mistake.');
        if (rec.via && rec.via !== by) return stop('Sign in with Google', 'This address was let in with its Google account. Sign out and press “Sign in with Google”.');
        /* A person who came in with Google has no temporary password to replace. */
        if (rec.temp === true) { if (hasPassword(u) && by === 'password' && !u.emailVerified) return choose(u, db, () => enter(u)); await db.doc('members/' + u.uid).update({ temp: false }); rec.temp = false; }
      }
      const html = await readPage(db); if (late()) return;
      if (!html) { if (owner) return setup(db, claude, true); clear(); say('The page is not here yet. The owner has to add it first.', true); return btn('Sign out', out, 'q'); }
      if (owner && !rec) rec = await ownerRec(u, db);
      /* The Team page shows who comes in, and emails go to the address used last. */
      else if (!(Date.now() - Date.parse(rec.seen || '') < 6e5)) db.doc('members/' + u.uid).update({ temp: false, seen: iso() }).catch(() => {});
      if (late()) return; typed = '';
      claude.account = { uid: u.uid, email: u.email || rec.email, owner, rec, password: hasPassword(u), addLogin: (e, p, save) => addLogin(A, H, cfg, e, p, save), reset: e => reset(H, auth, e), change: (a, z) => change(H, auth, a, z), signOut: out }; claude.signOut = out;
      open1 = u.uid; open(html, claude);
    } catch (e) { if (late()) return; clear(); say(e && (e.limit || e.code === 'resource_exhausted') ? LIMIT : 'Could not load the data. Check your connection and try again.', true); btn('Try again', () => location.reload()); btn('Sign out', out, 'q'); }
  }
  H.onAuthStateChanged(auth, u => {
    /* Signed out, or another account came in through a second tab: nothing of the first one may stay on the screen. */
    if (open1) { if (!u || u.uid !== open1) location.reload(); return; }
    if (u) enter(u); else { turn++; login(); }
  });
}
main();
