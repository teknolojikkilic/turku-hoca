'use strict';
// Türkü Hoca'nın Sahnesi. Bütün veriler (kayıtlar, videolar, şarkılar, konserler) Postgres'te durur.
// Ortam değişkeni: DATABASE_URL (Neon bağlantı adresi). Yoksa site çalışır, veriler tarayıcıda kalır.
// Site herkese açıktır: giriş yoktur, adresi bilen görür ve değiştirir.
// Silinen kayıtlar 30 gün saklanır. Geri getirmek için Neon SQL ekranında:
//   update veri set silindi = null where silindi is not null;
const express = require('express'), crypto = require('crypto'), path = require('path'), { Pool } = require('pg');

const PARCA = 1024 * 1024;
const DOSYA_SINIR = (+process.env.DOSYA_SINIR_MB || 250) * 1024 * 1024;
const TOPLAM_SINIR = (+process.env.TOPLAM_SINIR_MB || 900) * 1024 * 1024;
const TURLER = new Set(['sarki', 'konser', 'eser', 'kayit', 'ayar', 'kaynak', 'proje']);

const havuz = process.env.DATABASE_URL ? new Pool({ connectionString: process.env.DATABASE_URL, max: 6, idleTimeoutMillis: 20000, connectionTimeoutMillis: 15000 }) : null;
if (havuz) havuz.on('error', e => console.error('Havuz:', e.message));
const sor = (q, p) => havuz.query(q, p);

let hazirlik = null;
function hazirla() {
  if (!hazirlik) hazirlik = sor(`
    create table if not exists veri (tur text not null, id text not null, v jsonb not null, silindi timestamptz, primary key (tur, id));
    create table if not exists dosya (id text primary key, tip text not null, boyut bigint not null, tamam boolean not null default false, son timestamptz not null default now());
    create table if not exists parca (dosya_id text not null references dosya(id) on delete cascade, sira int not null, veri bytea not null, primary key (dosya_id, sira));
    alter table parca alter column veri set storage external;`).catch(e => { hazirlik = null; throw e; });
  return hazirlik;
}

/* Silinenler 30 gün geri getirilebilir. Yer gerekirse en eski silinenden başlayarak boşaltılır. */
const KULLANILAN = `select 1 from veri v where v.v->'blob'->>'dosya' = d.id or v.v->'kapak'->>'dosya' = d.id`;
async function temizle() {
  await sor(`delete from veri where silindi < now() - interval '30 days'`);
  await sor(`delete from dosya d where d.son < now() - interval '1 hour' and not exists (${KULLANILAN})`);
}
async function yerAc(gerek) {
  while (await kullanim() + gerek > TOPLAM_SINIR) {
    const e = (await sor(`delete from veri where (tur, id) = (select tur, id from veri where silindi < now() - interval '2 minutes' and v ? 'blob' order by silindi limit 1) returning v`)).rows[0];
    if (!e) return false;
    await sor(`delete from dosya d where d.id = any($1) and not exists (${KULLANILAN})`, [[e.v.blob?.dosya, e.v.kapak?.dosya].filter(Boolean)]);
  }
  return true;
}
const kullanim = async () => +(await sor('select coalesce(sum(boyut),0) t from dosya')).rows[0].t;

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => { res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'SAMEORIGIN' }); next(); });
app.get('/saglik', (req, res) => res.send('ok'));
app.get('/g/:eski', (req, res) => res.redirect('/')); // eski özel linkler de siteyi açsın

const api = express.Router();
const sar = f => (req, res, next) => f(req, res, next).catch(next);
api.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
const json = express.json({ limit: '300kb' });

api.get('/durum', sar(async (req, res) => {
  if (!havuz) return res.json({ vt: 'yok' });
  await hazirla();
  res.json({ vt: 'var', dolu: await kullanim(), sinir: TOPLAM_SINIR, dosyaSinir: DOSYA_SINIR });
}));
api.use((req, res, next) => havuz ? hazirla().then(() => next(), next) : res.status(503).json({ hata: 'Veri tabanı bağlı değil.' }));

const kimlikUygun = s => /^[A-Za-z0-9_-]{1,64}$/.test(s);
api.get('/veri', sar(async (req, res) => {
  const c = { sarki: [], konser: [], eser: [], kayit: [], ayar: [], kaynak: [], proje: [] };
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
  if (!await yerAc(boyut)) return res.status(507).json({ hata: 'Sitede yer kalmadı. Eski bir video ya da kaydı silin.' });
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
