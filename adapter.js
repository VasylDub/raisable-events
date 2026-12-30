/* The page was written for the store inside Claude. This file gives it the same store on our own site:
   Firestore for the data, and files kept in Firestore in pieces, so no paid plan is needed.
   F holds the Firebase functions, so test pages can pass their own. */
function webClaude(F, fdb, me, opt) {
  opt = opt || {};
  const CODE = { 'permission-denied': 'invalid_argument', unauthenticated: 'invalid_argument', 'resource-exhausted': 'resource_exhausted', unavailable: 'unavailable', 'deadline-exceeded': 'unavailable', 'not-found': 'not_found' };
  /* Firestore does not say that the free daily limit is used up, it only goes silent. The sign-in page hears it in the log and tells us here. */
  const bad = e => { const c = (e && e.code) || 'unknown', limit = /^(unavailable|slow|pending)$/.test(c) && !!opt.limit && opt.limit(); throw { code: limit && c !== 'pending' ? 'resource_exhausted' : CODE[c] || c, message: (e && e.message) || '', limit: limit || c === 'resource-exhausted' }; };
  const online = () => { if (typeof navigator !== 'undefined' && navigator.onLine === false) throw { code: 'offline', message: 'You are offline' }; };
  /* Without an answer Firestore waits forever, so we stop waiting. A read is then “slow”. A write is “pending”: it stays in Firestore's own queue
     and goes out when the connection is back, so nobody may send it a second time. File pieces are large and get more time. */
  const WAIT = opt.wait || 20000, LONG = opt.wait || 300000, timed = (p, ms, code) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no({ code }), ms); })]).finally(() => clearTimeout(t)); };
  const run = async (f, ms) => { online(); try { return await timed(f(), ms || WAIT, 'slow'); } catch (e) { return bad(e); } };
  let waiting = 0; const hold = p => { waiting++; const d = () => { waiting--; }; p.then(d, d); return p; };
  const write = async (f, ms) => { online(); try { return await timed(hold(f()), ms || WAIT, 'pending'); } catch (e) { return bad(e); } };
  if (typeof window !== 'undefined') window.addEventListener('beforeunload', e => { if (waiting) e.preventDefault(); });
  const plain = v => v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
  /* The page sends only what changed, also deep inside. Firestore would replace the whole inner object, so we name each changed field. */
  const fields = (o, pre) => Object.entries(o).flatMap(([k, v]) => v === undefined ? [] : plain(v) ? fields(v, [...pre, k]) : [[[...pre, k], v]]);
  const one = s => ({ id: s.id, exists: typeof s.exists === 'function' ? s.exists() : !!s.exists, data: () => s.data(), metadata: s.metadata });
  const many = s => ({ docs: s.docs.map(one), size: s.size, empty: s.empty, metadata: s.metadata, docChanges: () => [] });
  const listen = (ref, map, f, err) => { let last = null; return F.onSnapshot(ref, { includeMetadataChanges: true }, s => {
    /* A message that only says “sent to the server” is no news for the page. */
    const c = s.metadata.fromCache, same = s.docChanges && last === c && !s.docChanges().length; last = c; if (!same) f(map(s)); }, e => { if (err) err({ code: CODE[e && e.code] || 'unavailable' }); }); };
  const doc = path => { const ref = F.doc(fdb, path); return { path,
    /* Always from the server: a copy in memory would pass for “there is nothing” when the connection is down. */
    get: ms => run(async () => one(await F.getDocFromServer(ref)), ms),
    set: (d, ms) => write(async () => F.setDoc(ref, d), ms),
    update: d => write(async () => { const a = fields(d, []).flatMap(([p, v]) => [new F.FieldPath(...p), v]); return a.length ? F.updateDoc(ref, ...a) : undefined; }),
    delete: () => write(async () => F.deleteDoc(ref)),
    onSnapshot: (f, err) => listen(ref, one, f, err) }; };
  const collection = path => { const ref = F.collection(fdb, path);
    const Q = parts => { const q = () => parts.length ? F.query(ref, ...parts) : ref; return {
      where: (f, op, v) => Q([...parts, F.where(f, op, v)]), orderBy: (f, dir) => Q([...parts, F.orderBy(f, dir || 'asc')]), limit: n => Q([...parts, F.limit(n)]),
      get: () => run(async () => many(await F.getDocsFromServer(q()))), onSnapshot: (f, err) => listen(q(), many, f, err) }; };
    return { ...Q([]), doc: id => doc(path + '/' + id) }; };

  /* Several records at once: all of them or none. First it reads the records in paths from the server and gives them to make, which answers with the writes or throws, and then nothing is written.
     Unlike a single write it never waits in a queue: without an answer the person hears that it is not saved, and the same call again must recognise its own work. */
  const commit = (paths, make) => { online(); return timed(hold(F.runTransaction(fdb, async tx => { const got = []; for (const p of paths) got.push(one(await tx.get(F.doc(fdb, p))));
    for (const w of make(got)) { const ref = F.doc(fdb, w.path); if (w.op === 'delete') tx.delete(ref); else if (w.op === 'set') tx.set(ref, w.data); else { const a = fields(w.data, []).flatMap(([p, v]) => [new F.FieldPath(...p), v]); if (a.length) tx.update(ref, ...a); } } })), WAIT, 'slow').catch(bad); };

  /* ---------- files ---------- */
  const MAX = 8 * 1048576, PART = 900000, seen = new Map(), going = new Set(), no = m => { throw { code: 'unsupported_type', message: m }; };
  const SHOW = /^(image\/(png|jpeg|gif|webp|avif|svg\+xml)|application\/pdf)$/;
  /* A drawing can carry a script. We keep only the drawing. */
  const cleanSvg = text => { const x = new DOMParser().parseFromString(text, 'image/svg+xml'); if (x.querySelector('parsererror') || !x.documentElement || x.documentElement.nodeName.toLowerCase() !== 'svg') no('This SVG file is damaged. Ask for a PNG.');
    x.querySelectorAll('*').forEach(n => { if (/^(script|foreignobject|iframe|embed|object|handler|listener|set|animate.*|a)$/i.test(n.localName)) { if (n.localName.toLowerCase() === 'a') n.replaceWith(...n.childNodes); else n.remove(); return; }
      [...n.attributes].forEach(a => { if (/^on/i.test(a.localName) || (/^(href|src)$/i.test(a.localName) && !/^(#|data:image\/(png|jpeg|gif|webp);)/i.test(a.value.trim()))) n.removeAttributeNode(a); }); });
    return new XMLSerializer().serializeToString(x); };
  const link = (bytes, type) => URL.createObjectURL(new Blob([bytes], { type: SHOW.test(type) ? type : 'application/octet-stream' }));
  const fill = (id, u) => { if (typeof document === 'undefined') return; const m = '#file-' + id; document.querySelectorAll('img[src="' + m + '"]').forEach(x => { x.src = u; }); document.querySelectorAll('a[href="' + m + '"]').forEach(x => { x.href = u; x.textContent = 'Open'; }); };
  /* The file is still on its way: without this the link would open the office a second time. */
  if (typeof document !== 'undefined') document.addEventListener('click', e => { const a = e.target.closest && e.target.closest('a[href^="#file-"]'); if (a) { e.preventDefault(); a.textContent = 'Still loading…'; load(a.getAttribute('href').slice(6)); } }, true);
  const load = async id => { if (going.has(id)) return; going.add(id); try {
    const h = await doc('blobs/' + id).get(); if (!h.exists) return; const { parts, type } = h.data();
    const all = await Promise.all(Array.from({ length: parts }, (_, i) => doc('blobs/' + id + '/parts/' + i).get(LONG))); if (all.some(p => !p.exists)) return;
    /* Cleaned again on the way out: a drawing could also be put into the storage past this page. */
    let body = new Blob(all.map(p => p.data().d.toUint8Array())); if (/svg/i.test(type)) body = cleanSvg(await body.text()); const u = link(body, type); seen.set(id, u); fill(id, u);
  } catch { /* the page shows the file name, the next view tries again */ } finally { going.delete(id); } };
  const assets = { max: MAX,
    upload: async f => {
      if (f.size > MAX) no('The file is larger than 8 MB. Put it on the drive and add a link.');
      let type = f.type || 'application/octet-stream', bytes = new Uint8Array(await f.arrayBuffer());
      if (/svg/i.test(type) || /\.svg$/i.test(f.name || '')) { type = 'image/svg+xml'; bytes = new TextEncoder().encode(cleanSvg(new TextDecoder().decode(bytes))); }
      const id = 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), parts = Math.max(1, Math.ceil(bytes.length / PART)); let sent = 0;
      try { for (; sent < parts; sent++) await doc('blobs/' + id + '/parts/' + sent).set({ d: F.Bytes.fromUint8Array(bytes.slice(sent * PART, (sent + 1) * PART)) }, LONG);
        await doc('blobs/' + id).set({ type, name: f.name || '', size: bytes.length, parts, by: me.uid, at: new Date().toISOString() });
      } catch (e) { /* Nothing half-saved stays behind. The removals wait in the same queue, behind the pieces. */
        for (let i = 0; i <= Math.min(sent, parts - 1); i++) doc('blobs/' + id + '/parts/' + i).delete().catch(() => {}); if (sent === parts) doc('blobs/' + id).delete().catch(() => {});
        throw { code: 'not_saved', message: e.code === 'invalid_argument' ? 'your account cannot add files.' : e.limit ? 'the free daily limit of the database is used up. It starts again at midnight, Pacific time.' : 'check your connection and try again.' }; }
      seen.set(id, link(bytes, type)); return { id, url: seen.get(id), sizeBytes: bytes.length, contentType: type }; },
    delete: async id => { const h = await doc('blobs/' + id).get(), n = h.exists ? h.data().parts : 0; for (let i = 0; i < n; i++) await doc('blobs/' + id + '/parts/' + i).delete(); await doc('blobs/' + id).delete(); const u = seen.get(id); if (u) URL.revokeObjectURL(u); seen.delete(id); },
    src: id => { if (seen.has(id)) return seen.get(id); load(id); return '#file-' + id; } };

  /* ---------- who is here ---------- */
  /* Only the owner may read this record, so a refusal is the answer. */
  let own; const user = { id: async () => me.uid, isOwner: () => (own = own || doc('owner/me').get().then(() => true, e => { if (e.code === 'invalid_argument') return false; own = null; throw e; })), canEdit: async () => true, can: async () => true };
  const ns = { db: { doc, collection, commit }, user, assets };
  return { web: true, use: async n => ns[n] || null };
}
