'use strict';
// Türkü Hoca'nın Sahnesi. Bütün veriler (kayıtlar, videolar, şarkılar, konserler) Postgres'te durur.
// Ortam değişkeni: DATABASE_URL (Neon bağlantı adresi). Yoksa site çalışır, veriler tarayıcıda kalır.
// Şifre unutulursa Neon SQL ekranında: delete from ayar where anahtar = 'sifre';  Site yeni şifre ister.
const express = require('express'), crypto = require('crypto'), path = require('path'), { Pool } = require('pg');

const PARCA = 1024 * 1024;
const DOSYA_SINIR = (+process.env.DOSYA_SINIR_MB || 250) * 1024 * 1024;
const TOPLAM_SINIR = (+process.env.TOPLAM_SINIR_MB || 900) * 1024 * 1024;
const TURLER = new Set(['sarki', 'konser', 'eser', 'kayit', 'ayar']);
const YIL = 365 * 24 * 3600;

const havuz = process.env.DATABASE_URL ? new Pool({ connectionString: process.env.DATABASE_URL, max: 6, idleTimeoutMillis: 20000, connectionTimeoutMillis: 15000 }) : null;
if (havuz) havuz.on('error', e => console.error('Havuz:', e.message));
const sor = (q, p) => havuz.query(q, p);

let hazirlik = null;
function hazirla() {
  if (!hazirlik) hazirlik = sor(`
    create table if not exists ayar (anahtar text primary key, deger jsonb not null);
    create table if not exists veri (tur text not null, id text not null, v jsonb not null, silindi timestamptz, primary key (tur, id));
    create table if not exists dosya (id text primary key, tip text not null, boyut bigint not null, tamam boolean not null default false, son timestamptz not null default now());
    create table if not exists parca (dosya_id text not null references dosya(id) on delete cascade, sira int not null, veri bytea not null, primary key (dosya_id, sira));
    alter table parca alter column veri set storage external;`).catch(e => { hazirlik = null; throw e; });
  return hazirlik;
}
const ayarOku = async k => (await sor('select deger from ayar where anahtar=$1', [k])).rows[0]?.deger;

/* Şifre ve oturum */
const ozet = (sifre, tuz) => new Promise((o, x) => crypto.scrypt(sifre, tuz, 32, (e, k) => e ? x(e) : o(k.toString('hex'))));
const esit = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const imza = (gizli, son) => crypto.createHmac('sha256', gizli).update('oturum.' + son).digest('hex');
const yeniSifre = async s => { const tuz = crypto.randomBytes(16).toString('hex'); return { tuz, ozet: await ozet(s, tuz), gizli: crypto.randomBytes(32).toString('hex') }; };
function cerezYaz(req, res, kayit) {
  const son = Math.floor(Date.now() / 1000) + YIL;
  res.cookie('oturum', son + '.' + imza(kayit.gizli, son), { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: YIL * 1000, path: '/' });
}
function girisli(req, kayit) {
  const m = /(?:^|;\s*)oturum=(\d+)\.([0-9a-f]{64})/.exec(req.headers.cookie || '');
  return !!(kayit && m && +m[1] > Date.now() / 1000 && esit(m[2], imza(kayit.gizli, m[1])));
}
const denemeler = new Map();
function cokDeneme(ip) { const d = denemeler.get(ip); if (d && Date.now() - d.t > 15 * 60e3) { denemeler.delete(ip); return false; } return !!d && d.n >= 10; }
function hataliDeneme(ip) { const d = denemeler.get(ip) || { n: 0, t: Date.now() }; d.n++; denemeler.set(ip, d); if (denemeler.size > 5000) denemeler.clear(); }

/* Silinenlerin ve yarım kalan yüklemelerin yerini boşaltır */
async function temizle() {
  await sor(`delete from veri where silindi < now() - interval '2 minutes'`);
  await sor(`delete from dosya d where d.son < now() - interval '1 hour' and not exists
    (select 1 from veri v where v.v->'blob'->>'dosya' = d.id or v.v->'kapak'->>'dosya' = d.id)`);
}
const kullanim = async () => +(await sor('select coalesce(sum(boyut),0) t from dosya')).rows[0].t;

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => { res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'SAMEORIGIN' }); next(); });
app.get('/saglik', (req, res) => res.send('ok'));

const api = express.Router();
const sar = f => (req, res, next) => f(req, res, next).catch(next);
api.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
const json = express.json({ limit: '300kb' });

api.get('/durum', sar(async (req, res) => {
  if (!havuz) return res.json({ vt: 'yok' });
  await hazirla();
  const s = await ayarOku('sifre'), g = girisli(req, s);
  res.json({ vt: 'var', kurulu: !!s, giris: g, ...(g ? { dolu: await kullanim(), sinir: TOPLAM_SINIR, dosyaSinir: DOSYA_SINIR } : {}) });
}));
api.use((req, res, next) => havuz ? hazirla().then(() => next(), next) : res.status(503).json({ hata: 'Veri tabanı bağlı değil.' }));

const uygunSifre = s => typeof s === 'string' && s.length >= 6 && s.length <= 200;
api.post('/kur', json, sar(async (req, res) => {
  if (!uygunSifre(req.body?.sifre)) return res.status(400).json({ hata: 'Şifre en az 6 karakter olmalı.' });
  const k = await yeniSifre(req.body.sifre);
  const r = await sor(`insert into ayar values ('sifre', $1) on conflict do nothing`, [k]);
  if (!r.rowCount) return res.status(409).json({ hata: 'Şifre zaten belirlenmiş.' });
  cerezYaz(req, res, k); res.json({ tamam: true });
}));
api.post('/giris', json, sar(async (req, res) => {
  if (cokDeneme(req.ip)) return res.status(429).json({ hata: 'Çok fazla yanlış deneme oldu. 15 dakika sonra yeniden deneyin.' });
  const k = await ayarOku('sifre');
  if (!k || !esit(await ozet(String(req.body?.sifre || '').slice(0, 200), k.tuz), k.ozet)) { hataliDeneme(req.ip); return res.status(401).json({ hata: 'Şifre yanlış.' }); }
  denemeler.delete(req.ip); cerezYaz(req, res, k); res.json({ tamam: true });
}));
api.post('/cikis', (req, res) => { res.clearCookie('oturum', { path: '/' }); res.json({ tamam: true }); });

// Buradan aşağısı yalnız şifreyle girenlere açık
api.use(sar(async (req, res, next) => { req.sifre = await ayarOku('sifre'); if (!girisli(req, req.sifre)) return res.status(401).json({ hata: 'Önce giriş yapın.' }); next(); }));

api.post('/sifre', json, sar(async (req, res) => {
  if (cokDeneme(req.ip)) return res.status(429).json({ hata: 'Çok fazla yanlış deneme oldu. 15 dakika sonra yeniden deneyin.' });
  if (!esit(await ozet(String(req.body?.eski || '').slice(0, 200), req.sifre.tuz), req.sifre.ozet)) { hataliDeneme(req.ip); return res.status(403).json({ hata: 'Şimdiki şifre yanlış.' }); }
  if (!uygunSifre(req.body?.yeni)) return res.status(400).json({ hata: 'Yeni şifre en az 6 karakter olmalı.' });
  const k = await yeniSifre(req.body.yeni);
  await sor(`update ayar set deger=$1 where anahtar='sifre'`, [k]); cerezYaz(req, res, k); res.json({ tamam: true });
}));

const kimlikUygun = s => /^[A-Za-z0-9_-]{1,64}$/.test(s);
api.get('/veri', sar(async (req, res) => {
  const c = { sarki: [], konser: [], eser: [], kayit: [], ayar: [] };
  for (const r of (await sor('select tur, v from veri where silindi is null')).rows) c[r.tur]?.push(r.v);
  res.json(c);
}));
api.put('/veri/:tur/:id', json, sar(async (req, res) => {
  const { tur, id } = req.params;
  if (!TURLER.has(tur) || !kimlikUygun(id) || !req.body || typeof req.body !== 'object' || Array.isArray(req.body)) return res.status(400).json({ hata: 'Geçersiz kayıt.' });
  await sor(`insert into veri (tur, id, v) values ($1,$2,$3) on conflict (tur, id) do update set v=excluded.v, silindi=null`, [tur, id, { ...req.body, id }]);
  res.json({ tamam: true });
}));
api.delete('/veri/:tur/:id', sar(async (req, res) => { await sor('update veri set silindi=now() where tur=$1 and id=$2', [req.params.tur, req.params.id]); res.json({ tamam: true }); }));

/* Dosyalar 1 MB'lık parçalar hâlinde saklanır; böylece büyük video sunucunun belleğini doldurmaz */
api.post('/dosya', json, sar(async (req, res) => {
  const boyut = Math.floor(+req.body?.boyut), ham = String(req.body?.tip || '').toLowerCase().split(';')[0];
  const tip = /^(audio|video|image)\/[a-z0-9.+-]+$/.test(ham) && !ham.includes('svg') ? ham : 'application/octet-stream';
  if (!(boyut > 0)) return res.status(400).json({ hata: 'Dosya boş.' });
  if (boyut > DOSYA_SINIR) return res.status(413).json({ hata: `Dosya çok büyük. En fazla ${DOSYA_SINIR / 1048576} MB olabilir.` });
  await temizle();
  if (await kullanim() + boyut > TOPLAM_SINIR) return res.status(507).json({ hata: 'Sitede yer kalmadı. Eski bir video ya da kaydı silin.' });
  const id = crypto.randomBytes(16).toString('hex');
  await sor('insert into dosya (id, tip, boyut) values ($1,$2,$3)', [id, tip, boyut]);
  res.json({ id, tip, parca: PARCA });
}));
api.put('/dosya/:id/:sira', express.raw({ type: () => true, limit: PARCA + 1024 }), sar(async (req, res) => {
  const sira = +req.params.sira, d = (await sor('select boyut, tamam from dosya where id=$1', [req.params.id])).rows[0];
  if (!d || d.tamam) return res.status(404).json({ hata: 'Yükleme bulunamadı.' });
  const bek = Number.isInteger(sira) && sira >= 0 ? Math.min(PARCA, d.boyut - sira * PARCA) : 0;
  if (!Buffer.isBuffer(req.body) || bek <= 0 || req.body.length !== bek) return res.status(400).json({ hata: 'Parça eksik geldi.' });
  await sor('insert into parca values ($1,$2,$3) on conflict (dosya_id, sira) do update set veri=excluded.veri', [req.params.id, sira, req.body]);
  await sor('update dosya set son=now() where id=$1', [req.params.id]);
  res.json({ tamam: true });
}));
api.post('/dosya/:id/bitir', sar(async (req, res) => {
  const r = await sor(`update dosya set tamam=true, son=now() where id=$1 and (select count(*) from parca where dosya_id=$1) = ceil(boyut / ${PARCA}.0)`, [req.params.id]);
  if (!r.rowCount) return res.status(409).json({ hata: 'Dosya tam yüklenmedi.' });
  res.json({ tamam: true });
}));
api.get('/dosya/:id', sar(async (req, res) => {
  const d = (await sor('select tip, boyut from dosya where id=$1 and tamam', [req.params.id])).rows[0];
  if (!d) return res.status(404).json({ hata: 'Dosya bulunamadı.' });
  const boy = +d.boyut; let a = 0, b = boy - 1, kod = 200;
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (m && (m[1] || m[2])) {
    if (m[1]) { a = +m[1]; if (m[2]) b = Math.min(b, +m[2]); } else a = Math.max(0, boy - m[2]);
    if (a > b) return res.status(416).set('Content-Range', `bytes */${boy}`).end();
    kod = 206; res.set('Content-Range', `bytes ${a}-${b}/${boy}`);
  }
  res.status(kod).set({ 'Content-Type': d.tip, 'Content-Length': String(b - a + 1), 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=31536000, immutable' });
  if (req.method === 'HEAD') return res.end();
  for (let i = Math.floor(a / PARCA); i <= Math.floor(b / PARCA) && !res.destroyed; i++) {
    const p = (await sor('select veri from parca where dosya_id=$1 and sira=$2', [req.params.id, i])).rows[0]?.veri;
    if (!p) return res.destroy();
    const ok = res.write(p.subarray(Math.max(0, a - i * PARCA), Math.min(p.length, b - i * PARCA + 1)));
    if (!ok && !res.destroyed) await new Promise(o => { const f = () => { res.off('drain', f); res.off('close', f); o(); }; res.once('drain', f); res.once('close', f); });
  }
  res.end();
}));
api.use((req, res) => res.status(404).json({ hata: 'Bulunamadı.' }));
api.use((e, req, res, next) => {
  if (res.headersSent) return res.destroy();
  if (e.status && e.status < 500) return res.status(e.status).json({ hata: 'İstek anlaşılamadı.' });
  console.error(req.method, req.path, e.message);
  res.status(503).json({ hata: 'Veri tabanına ulaşılamadı. Biraz sonra yeniden deneyin.' });
});
app.use('/api', api);
app.use(express.static(path.join(__dirname, 'public'), { setHeaders: r => r.set('Cache-Control', 'no-cache') }));

const port = process.env.PORT || 3000;
app.listen(port, () => { console.log('Sahne açık, port', port, havuz ? '' : '(DATABASE_URL yok, veriler tarayıcıda)'); if (havuz) hazirla().then(temizle).then(() => console.log('Veri tabanı hazır')).catch(e => console.error('Veri tabanı:', e.message)); });
