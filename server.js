'use strict';
/*
 College Football Hi-Lo Bowl Pool — Express + Postgres (Railway)
 Env: DATABASE_URL (Railway Postgres), ADMIN_PASSWORD (commissioner), PORT (set by Railway),
      AUTO_SCORES=false to disable ESPN polling, POLL_MINUTES (default 10)
*/
const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { Pool } = require('pg');

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const N = 12, DEFAULT_DEADLINE = '2026-12-24T19:30:00Z', OLD_DEADLINES = ['2026-12-26T17:00:00Z', '2026-12-26T17:00:00.000Z'], TB_GAME = 'rose';

if (!process.env.DATABASE_URL) { console.error('DATABASE_URL is not set'); process.exit(1); }
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_URL.includes('railway.internal') ? false : { rejectUnauthorized: false } });

// ---------- Bowl schedule Dec 24 – Jan 2 (ET). Seeded on boot (new games are added); names/scores editable afterwards. ----------
const G = (id,bowl,date,time,loc,aId,aName,bId,bName,x={}) => ({ id,bowl,date,time,loc,a_id:aId,a_name:aName,b_id:bId,b_name:bName,cfp:!!x.cfp,tb:!!x.tb,espn_date:x.d });
const SEED = [
  G('newmexico','New Mexico Bowl','Thu Dec 24','2:30 PM','Albuquerque, NM','wyoming','Wyoming','tulane','Tulane',{d:'20261224'}),
  G('hawaii',"Hawai'i Bowl",'Thu Dec 24','7:00 PM','Honolulu, HI','sdsu','San Diego State','unlv','UNLV',{d:'20261224'}),
  G('pinstripe','Pinstripe Bowl','Sat Dec 26','12:00 PM','Bronx, NY','virginia','Virginia','northwestern','Northwestern',{d:'20261226'}),
  G('fenway','Fenway Bowl','Sat Dec 26','2:00 PM','Boston, MA','jmu','James Madison','pitt','Pittsburgh',{d:'20261226'}),
  G('mayo',"Duke's Mayo Bowl",'Sat Dec 26','3:30 PM','Charlotte, NC','illinois','Illinois','unc','North Carolina',{d:'20261226'}),
  G('68ventures','68 Ventures Bowl','Sat Dec 26','5:30 PM','Mobile, AL','marshall','Marshall','cmu','Central Michigan',{d:'20261226'}),
  G('cactus','Cactus Bowl','Sat Dec 26','7:30 PM','Tempe, AZ','minnesota','Minnesota','ucf','UCF',{d:'20261226'}),
  G('military','Military Bowl','Mon Dec 28','2:00 PM','Annapolis, MD','army','Army','vt','Virginia Tech',{d:'20261228'}),
  G('holiday','Holiday Bowl','Mon Dec 28','5:00 PM','San Diego, CA','duke','Duke','arizona','Arizona',{d:'20261228'}),
  G('birmingham','Birmingham Bowl','Tue Dec 29','2:00 PM','Birmingham, AL','ecu','East Carolina','scar','South Carolina',{d:'20261229'}),
  G('poptarts','Pop-Tarts Bowl','Tue Dec 29','5:30 PM','Orlando, FL','okstate','Oklahoma State','clemson','Clemson',{d:'20261229'}),
  G('alamo','Alamo Bowl','Tue Dec 29','9:00 PM','San Antonio, TX','houston','Houston','oregon','Oregon',{d:'20261229'}),
  G('gator','Gator Bowl','Wed Dec 30','11:30 AM','Jacksonville, FL','louisville','Louisville','auburn','Auburn',{d:'20261230'}),
  G('musiccity','Music City Bowl','Wed Dec 30','3:00 PM','Nashville, TN','pennstate','Penn State','kentucky','Kentucky',{d:'20261230'}),
  G('fiesta','Fiesta Bowl (CFP Quarterfinal)','Wed Dec 30','7:30 PM','Glendale, AZ','utah','Utah','fiesta-opp','Texas Tech / Miami (FL)',{cfp:true,d:'20261230'}),
  G('reliaquest','ReliaQuest Bowl','Thu Dec 31','12:00 PM','Tampa, FL','florida','Florida','nebraska','Nebraska',{d:'20261231'}),
  G('sun','Sun Bowl','Thu Dec 31','2:00 PM','El Paso, TX','smu','SMU','ucla','UCLA',{d:'20261231'}),
  G('lasvegas','Las Vegas Bowl','Thu Dec 31','3:45 PM','Las Vegas, NV','usc','USC','olemiss','Ole Miss',{d:'20261231'}),
  G('texas','Texas Bowl','Thu Dec 31','7:30 PM','Houston, TX','baylor','Baylor','missouri','Missouri',{d:'20261231'}),
  G('cotton','Cotton Bowl (CFP Quarterfinal)','Fri Jan 1','12:00 PM','Arlington, TX','notredame','Notre Dame','cotton-opp','Tennessee / Iowa',{cfp:true,d:'20270101'}),
  G('peach','Peach Bowl (CFP Quarterfinal)','Fri Jan 1','4:00 PM','Atlanta, GA','georgia','Georgia','peach-opp','BYU / Indiana',{cfp:true,d:'20270101'}),
  G('rose','Rose Bowl (CFP Quarterfinal)','Fri Jan 1','8:00 PM','Pasadena, CA','wakeforest','Wake Forest','rose-opp','Texas / Boise State',{cfp:true,tb:true,d:'20270101'}),
  G('citrus','Citrus Bowl','Sat Jan 2','12:00 PM','Orlando, FL','oklahoma','Oklahoma','wisconsin','Wisconsin',{d:'20270102'}),
  G('firstresponder','First Responder Bowl','Sat Jan 2','3:30 PM','Dallas, TX','memphis','Memphis','latech','Louisiana Tech',{d:'20270102'}),
  G('arizona','Arizona Bowl','Sat Jan 2','4:30 PM','Tucson, AZ','ohio','Ohio','ndsu','North Dakota State',{d:'20270102'}),
  G('liberty','Liberty Bowl','Sat Jan 2','7:30 PM','Memphis, TN','iowastate','Iowa State','lsu','LSU',{d:'20270102'}),
];

// ---------- Schema ----------
async function migrate() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS games (
      id TEXT PRIMARY KEY, sort INT NOT NULL, bowl TEXT NOT NULL, date_label TEXT NOT NULL, time_label TEXT NOT NULL, loc TEXT NOT NULL,
      a_id TEXT NOT NULL, a_name TEXT NOT NULL, b_id TEXT NOT NULL, b_name TEXT NOT NULL,
      a_score INT, b_score INT, final BOOLEAN NOT NULL DEFAULT FALSE, cfp BOOLEAN NOT NULL DEFAULT FALSE, tb BOOLEAN NOT NULL DEFAULT FALSE,
      espn_date TEXT, espn_id TEXT, manual BOOLEAN NOT NULL DEFAULT FALSE, updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS entries (
      id SERIAL PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL DEFAULT '', pin_hash TEXT NOT NULL, token TEXT NOT NULL,
      high JSONB NOT NULL, low JSONB NOT NULL, tb INT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS settings ( key TEXT PRIMARY KEY, value JSONB NOT NULL );
    INSERT INTO settings (key, value) VALUES ('deadline', to_jsonb('${DEFAULT_DEADLINE}'::text)), ('locked', 'false'::jsonb), ('announcement', to_jsonb(''::text)), ('title', to_jsonb('College Football Hi-Lo Bowl Pool'::text)) ON CONFLICT DO NOTHING;
    ALTER TABLE entries ADD COLUMN IF NOT EXISTS paid BOOLEAN NOT NULL DEFAULT FALSE;
  `);
  // Seed any game not yet present (first boot seeds all; later boots add new games) and keep the schedule order.
  let added = 0;
  for (let i = 0; i < SEED.length; i++) {
    const g = SEED[i];
    const r = await pool.query(`INSERT INTO games (id,sort,bowl,date_label,time_label,loc,a_id,a_name,b_id,b_name,cfp,tb,espn_date) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT (id) DO UPDATE SET sort=EXCLUDED.sort RETURNING (xmax = 0) AS inserted`,
      [g.id, i, g.bowl, g.date, g.time, g.loc, g.a_id, g.a_name, g.b_id, g.b_name, g.cfp, g.tb, g.espn_date]);
    if (r.rows[0] && r.rows[0].inserted) added++;
  }
  if (added) console.log('Seeded/added games:', added);
  // If the deadline is still the previous default, move it to the new first kickoff.
  const { rows: dl } = await pool.query(`SELECT value FROM settings WHERE key='deadline'`);
  if (dl.length && OLD_DEADLINES.includes(dl[0].value)) await pool.query(`UPDATE settings SET value=to_jsonb($1::text) WHERE key='deadline'`, [DEFAULT_DEADLINE]);
}

// ---------- Helpers ----------
const hashPin = (pin, salt = crypto.randomBytes(8).toString('hex')) => salt + ':' + crypto.scryptSync(String(pin), salt, 32).toString('hex');
const checkPin = (pin, stored) => { const [salt, h] = String(stored).split(':'); if (!salt || !h) return false; const c = crypto.scryptSync(String(pin), salt, 32).toString('hex'); return c.length === h.length && crypto.timingSafeEqual(Buffer.from(c), Buffer.from(h)); };
const newToken = () => crypto.randomBytes(18).toString('base64url');
const safeEq = (a, b) => { a = Buffer.from(String(a || '')); b = Buffer.from(String(b || '')); return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b); };
const isAdmin = req => ADMIN_PASSWORD && safeEq(req.get('x-admin-key'), ADMIN_PASSWORD);

async function getSettings() {
  const { rows } = await pool.query('SELECT key, value FROM settings');
  const s = { deadline: DEFAULT_DEADLINE, locked: false, announcement: '', title: 'College Football Hi-Lo Bowl Pool' };
  rows.forEach(r => { s[r.key] = r.value; });
  return s;
}
const isLocked = s => s.locked === true || Date.now() >= Date.parse(s.deadline || DEFAULT_DEADLINE);
const getGames = async () => (await pool.query('SELECT * FROM games ORDER BY sort')).rows;
const teamSet = games => new Set(games.flatMap(g => [g.a_id, g.b_id]));
function validatePicks(high, low, games) {
  const ids = teamSet(games);
  if (!Array.isArray(high) || !Array.isArray(low) || high.length !== N || low.length !== N) return `Pick exactly ${N} high and ${N} low teams.`;
  const all = [...high, ...low];
  if (new Set(all).size !== all.length) return 'A team cannot be picked twice.';
  if (!all.every(id => ids.has(id))) return 'Unknown team in picks.';
  return null;
}
function scoreEntry(e, games) {
  const pts = {}, fin = {};
  games.forEach(g => { pts[g.a_id] = g.a_score; pts[g.b_id] = g.b_score; fin[g.a_id] = fin[g.b_id] = !!g.final; });
  const tally = ids => { let sum = 0, played = 0, left = 0; ids.forEach(id => { if (pts[id] != null) { sum += Number(pts[id]); played++; } if (!fin[id]) left++; }); return { sum, played, left, avg: played ? Math.round(sum / played * 10) / 10 : null }; };
  const h = tally(e.high || []), l = tally(e.low || []);
  return { hi: h.sum, lo: l.sum, net: h.sum - l.sum, hiLeft: h.left, loLeft: l.left, hiAvg: h.avg, loAvg: l.avg };
}
const cleanName = s => String(s || '').trim().slice(0, 40);
const cleanEmail = s => String(s || '').trim().slice(0, 120);
const cleanTb = v => { if (v === '' || v == null) return null; const n = Math.floor(Number(v)); return Number.isFinite(n) && n >= 0 && n <= 999 ? n : null; };
const validPin = p => /^\d{4,6}$/.test(String(p || ''));

// Entry names are unique (case-insensitive). A repeat name from the same email+PIN gets " 2", " 3", ...; otherwise it is rejected.
async function resolveName(name, email, pin, excludeId) {
  const base = cleanName(name);
  const { rows } = await pool.query('SELECT id, name, email, pin_hash FROM entries WHERE id IS DISTINCT FROM $1', [excludeId ?? null]);
  const taken = n => rows.find(r => r.name.toLowerCase() === n.toLowerCase());
  const clash = taken(base);
  if (!clash) return { name: base };
  const samePerson = pin && clash.email && clash.email.toLowerCase() === cleanEmail(email).toLowerCase() && checkPin(pin, clash.pin_hash);
  if (!samePerson) return { error: `The entry name "${base}" is already taken. Choose another.` };
  for (let i = 2; i < 100; i++) { const n = `${base} ${i}`.slice(0, 40); if (!taken(n)) return { name: n }; }
  return { error: 'Too many entries with that name.' };
}
async function loadEntry(req, res) {
  const id = Number(req.params.id);
  const { rows } = await pool.query('SELECT * FROM entries WHERE id=$1', [id]);
  if (!rows.length) { res.status(404).json({ error: 'Entry not found.' }); return null; }
  const e = rows[0];
  const pin = req.body && req.body.pin, token = req.body && req.body.token;
  if (isAdmin(req) || (token && safeEq(token, e.token)) || (pin && checkPin(pin, e.pin_hash))) return e;
  res.status(403).json({ error: 'Wrong PIN.' }); return null;
}
const pub = (e, reveal) => ({ id: e.id, name: e.name, updated_at: e.updated_at, ...(reveal ? { high: e.high, low: e.low, tb: e.tb } : {}) });
const own = e => ({ id: e.id, name: e.name, email: e.email, tb: e.tb, high: e.high, low: e.low, token: e.token });

// ---------- App ----------
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '50kb' }));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '5m' }));
const wrap = fn => (req, res) => fn(req, res).catch(err => { console.error(err); res.status(500).json({ error: 'Server error.' }); });

app.get('/api/state', wrap(async (req, res) => {
  const [settings, games] = await Promise.all([getSettings(), getGames()]);
  const locked = isLocked(settings);
  const { rows } = await pool.query('SELECT * FROM entries ORDER BY id');
  const tbGame = games.find(g => g.id === TB_GAME);
  const tbActual = tbGame && tbGame.final ? (tbGame.a_score || 0) + (tbGame.b_score || 0) : null;
  const entries = rows.map(e => ({ ...pub(e, locked), ...scoreEntry(e, games), tbDiff: locked && tbActual != null ? Math.abs(e.tb - tbActual) : null }));
  res.set('Cache-Control', 'no-store');
  res.json({ now: new Date().toISOString(), settings, locked, tbActual, games: games.map(g => ({ ...g, espn_id: undefined })), entries, lastSync: lastSync, lastSyncResult });
}));

app.post('/api/entries', wrap(async (req, res) => {
  const settings = await getSettings();
  if (isLocked(settings)) return res.status(409).json({ error: 'The pool is locked.' });
  const { name, email, pin, high, low, tb } = req.body || {};
  if (!cleanName(name)) return res.status(400).json({ error: 'Entry name is required.' });
  if (!validPin(pin)) return res.status(400).json({ error: 'PIN must be 4–6 digits.' });
  if (cleanTb(tb) === null) return res.status(400).json({ error: 'Enter a tiebreaker: your guess for total points in the Rose Bowl.' });
  const games = await getGames();
  const bad = validatePicks(high, low, games); if (bad) return res.status(400).json({ error: bad });
  const nm = await resolveName(name, email, pin, null); if (nm.error) return res.status(409).json({ error: nm.error });
  const { rows } = await pool.query('INSERT INTO entries (name,email,pin_hash,token,high,low,tb) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
    [nm.name, cleanEmail(email), hashPin(pin), newToken(), JSON.stringify(high), JSON.stringify(low), cleanTb(tb)]);
  res.json({ entry: own(rows[0]), renamed: nm.name !== cleanName(name) });
}));

app.post('/api/entries/:id/unlock', wrap(async (req, res) => { const e = await loadEntry(req, res); if (e) res.json({ entry: own(e) }); }));

app.put('/api/entries/:id', wrap(async (req, res) => {
  const settings = await getSettings();
  if (isLocked(settings) && !isAdmin(req)) return res.status(409).json({ error: 'The pool is locked.' });
  const e = await loadEntry(req, res); if (!e) return;
  const { name, email, high, low, tb, newPin } = req.body || {};
  const games = await getGames();
  const bad = validatePicks(high, low, games); if (bad) return res.status(400).json({ error: bad });
  if (newPin !== undefined && newPin !== '' && !validPin(newPin)) return res.status(400).json({ error: 'PIN must be 4–6 digits.' });
  if (cleanTb(tb) === null) return res.status(400).json({ error: 'Enter a tiebreaker: your guess for total points in the Rose Bowl.' });
  const wanted = cleanName(name) || e.name;
  if (wanted.toLowerCase() !== e.name.toLowerCase()) { const nm = await resolveName(wanted, email, null, e.id); if (nm.error) return res.status(409).json({ error: nm.error }); }
  const { rows } = await pool.query('UPDATE entries SET name=$1,email=$2,high=$3,low=$4,tb=$5,pin_hash=COALESCE($6,pin_hash),updated_at=now() WHERE id=$7 RETURNING *',
    [wanted, cleanEmail(email), JSON.stringify(high), JSON.stringify(low), cleanTb(tb), newPin ? hashPin(newPin) : null, e.id]);
  res.json({ entry: own(rows[0]) });
}));

app.delete('/api/entries/:id', wrap(async (req, res) => {
  const settings = await getSettings();
  if (isLocked(settings) && !isAdmin(req)) return res.status(409).json({ error: 'The pool is locked.' });
  const e = await loadEntry(req, res); if (!e) return;
  await pool.query('DELETE FROM entries WHERE id=$1', [e.id]);
  res.json({ ok: true });
}));

// ---------- Admin ----------
const admin = (req, res, next) => isAdmin(req) ? next() : res.status(403).json({ error: ADMIN_PASSWORD ? 'Wrong commissioner password.' : 'ADMIN_PASSWORD is not set on the server.' });
app.post('/api/admin/login', admin, (req, res) => res.json({ ok: true }));
app.get('/api/admin/entries', admin, wrap(async (req, res) => {
  const games = await getGames();
  const { rows } = await pool.query('SELECT id,name,email,tb,high,low,paid,created_at,updated_at FROM entries ORDER BY id');
  res.json({ entries: rows.map(e => ({ ...e, ...scoreEntry(e, games) })) });
}));
app.put('/api/admin/games/:id', admin, wrap(async (req, res) => {
  const { a_name, b_name, a_score, b_score, final, manual, espn_id } = req.body || {};
  const sc = v => (v === '' || v == null) ? null : Math.max(0, Math.floor(Number(v)) || 0);
  const { rows } = await pool.query(`UPDATE games SET a_name=COALESCE(NULLIF($1,''),a_name), b_name=COALESCE(NULLIF($2,''),b_name), a_score=$3, b_score=$4, final=$5, manual=$6, espn_id=COALESCE($7,espn_id), updated_at=now() WHERE id=$8 RETURNING *`,
    [a_name, b_name, sc(a_score), sc(b_score), !!final, manual !== false, espn_id ?? null, req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Game not found.' });
  res.json({ game: rows[0] });
}));
app.put('/api/admin/settings', admin, wrap(async (req, res) => {
  const { deadline, locked, announcement, title } = req.body || {};
  if (title !== undefined && String(title).trim()) await pool.query(`INSERT INTO settings VALUES ('title',to_jsonb($1::text)) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [String(title).trim().slice(0, 80)]);
  if (announcement !== undefined) await pool.query(`INSERT INTO settings VALUES ('announcement',to_jsonb($1::text)) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [String(announcement).slice(0, 500)]);
  if (deadline !== undefined) { if (isNaN(Date.parse(deadline))) return res.status(400).json({ error: 'Bad deadline.' }); await pool.query(`INSERT INTO settings VALUES ('deadline',to_jsonb($1::text)) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [new Date(deadline).toISOString()]); }
  if (locked !== undefined) await pool.query(`INSERT INTO settings VALUES ('locked',$1::jsonb) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(!!locked)]);
  res.json({ settings: await getSettings() });
}));
app.put('/api/admin/entries/:id/paid', admin, wrap(async (req, res) => {
  const { rows } = await pool.query('UPDATE entries SET paid=$1 WHERE id=$2 RETURNING id, paid', [!!(req.body || {}).paid, Number(req.params.id)]);
  if (!rows.length) return res.status(404).json({ error: 'Entry not found.' });
  res.json(rows[0]);
}));
app.post('/api/admin/entries/:id/reset-pin', admin, wrap(async (req, res) => {
  const { pin } = req.body || {};
  if (!validPin(pin)) return res.status(400).json({ error: 'PIN must be 4–6 digits.' });
  const { rows } = await pool.query('UPDATE entries SET pin_hash=$1, token=$2, updated_at=now() WHERE id=$3 RETURNING id', [hashPin(pin), newToken(), Number(req.params.id)]);
  if (!rows.length) return res.status(404).json({ error: 'Entry not found.' });
  res.json({ ok: true });
}));
app.post('/api/admin/sync', admin, wrap(async (req, res) => { const r = await syncScores(true); res.json(r); }));

// ---------- ESPN score sync ----------
let lastSync = null, lastSyncResult = null;
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\b(bowl|game|presented|by|the|cfp|quarterfinal|college football playoff)\b/g, '').replace(/\s+/g, ' ').trim();
const bowlKey = bowl => norm(bowl.replace(/\(.*?\)/g, ''));
async function syncScores(force) {
  const games = await getGames();
  const today = new Date(Date.now() - 5 * 36e5).toISOString().slice(0, 10).replace(/-/g, ''); // approx ET date
  const pending = games.filter(g => !g.final && !g.manual && g.espn_date);
  const dates = [...new Set(pending.map(g => g.espn_date))].filter(d => force || d <= today).sort();
  if (!dates.length) return { updated: 0, matched: 0, notes: [], note: pending.length ? 'No games to check yet.' : 'All games final.' };
  let updated = 0, matched = 0; const notes = [];
  for (const date of dates) {
    const url = `https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard?dates=${date}&groups=80&limit=200`;
    let events;
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'hilo-bowl-pool/1.0' } });
      if (!r.ok) throw new Error('ESPN responded ' + r.status);
      events = (await r.json()).events || [];
    } catch (e) { notes.push(`${date}: ${e.message}`); continue; }
    for (const g of pending.filter(x => x.espn_date === date)) {
      let ev = g.espn_id ? events.find(e => String(e.id) === String(g.espn_id)) : null;
      if (!ev) {
        const key = bowlKey(g.bowl);
        ev = events.find(e => { const c = e.competitions && e.competitions[0]; const head = c && c.notes && c.notes[0] && c.notes[0].headline; return (head && bowlKey(head).includes(key)) || norm(e.name).includes(key); });
      }
      if (!ev) {
        const an = norm(g.a_name), bn = norm(g.b_name);
        ev = events.find(e => { const c = e.competitions && e.competitions[0]; if (!c) return false; const names = c.competitors.map(x => norm(x.team.displayName) + '|' + norm(x.team.shortDisplayName) + '|' + norm(x.team.location)); return names.some(n => n.includes(an)) && names.some(n => n.includes(bn)); });
      }
      if (!ev) { notes.push(`No match: ${g.bowl}`); continue; }
      matched++;
      const c = ev.competitions[0];
      const find = name => { const n = norm(name); return c.competitors.find(x => [x.team.displayName, x.team.shortDisplayName, x.team.location].some(v => norm(v).includes(n) || n.includes(norm(v)))); };
      let ca = find(g.a_name), cb = find(g.b_name);
      if (!ca && !cb) { ca = c.competitors[0]; cb = c.competitors[1]; }
      else if (!ca) ca = c.competitors.find(x => x !== cb); else if (!cb) cb = c.competitors.find(x => x !== ca);
      if (!ca || !cb) { notes.push(`Teams unresolved: ${g.bowl}`); continue; }
      const st = (ev.status && ev.status.type) || {};
      const started = st.state === 'in' || st.state === 'post';
      const aScore = started ? Number(ca.score) : null, bScore = started ? Number(cb.score) : null;
      const final = st.state === 'post' && st.completed !== false;
      const aName = g.a_name.includes('/') ? ca.team.displayName : g.a_name, bName = g.b_name.includes('/') ? cb.team.displayName : g.b_name;
      const changed = aScore !== g.a_score || bScore !== g.b_score || final !== g.final || aName !== g.a_name || bName !== g.b_name || String(ev.id) !== String(g.espn_id);
      if (changed) {
        await pool.query('UPDATE games SET a_name=$1,b_name=$2,a_score=$3,b_score=$4,final=$5,espn_id=$6,updated_at=now() WHERE id=$7', [aName, bName, aScore, bScore, final, String(ev.id), g.id]);
        updated++;
      }
    }
  }
  lastSync = new Date().toISOString();
  lastSyncResult = { updated, matched, notes, at: lastSync };
  return lastSyncResult;
}

// ---------- Boot ----------
migrate().then(() => {
  app.listen(PORT, () => console.log('Hi-Lo pool listening on', PORT));
  if (process.env.AUTO_SCORES !== 'false') {
    const mins = Math.max(2, Number(process.env.POLL_MINUTES) || 10);
    const tick = () => syncScores(false).then(r => console.log('Score sync:', JSON.stringify(r))).catch(e => { lastSyncResult = { error: e.message, at: new Date().toISOString() }; console.error('Score sync failed:', e.message); });
    setTimeout(tick, 15000);
    setInterval(tick, mins * 60 * 1000);
  }
}).catch(err => { console.error('Startup failed:', err); process.exit(1); });

module.exports = { _internal: { hashPin, checkPin, validatePicks, scoreEntry, norm, bowlKey, SEED, isLocked } };
