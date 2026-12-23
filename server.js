import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { identifyDevice } from './devices.js';
import { clientAddress, isPrivate, networkPublicIp } from './net.js';
import { checkVisit } from './checks.js';
import { lanAddresses, loadCertificate } from './tls.js';

const ROOT = import.meta.dirname;
const PUBLIC = path.join(ROOT, 'public');
const DATA = process.env.DATA_DIR || path.join(ROOT, 'data');
const PORT = Number(process.env.PORT) || 3000;
const HTTPS_PORT = Number(process.env.HTTPS_PORT) || 3443;
const TRUST_PROXY = process.env.TRUST_PROXY || ''; // voir net.js
const RETENTION_DAYS = 90; // durée annoncée au client dans index.html
const SESSION_MS = 8 * 3600_000;

fs.mkdirSync(DATA, { recursive: true, mode: 0o700 });

// --- Supabase ---
const { SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
  console.error('Configuration manquante : renseignez SUPABASE_URL et SUPABASE_SECRET_KEY dans le fichier .env');
  process.exit(1);
}
if (SUPABASE_SECRET_KEY.startsWith('sb_publishable_')) {
  console.error('SUPABASE_SECRET_KEY contient la clé publique. Il faut la clé secrète (sb_secret_...).');
  process.exit(1);
}
const supabase = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
// supabase-js renvoie les erreurs au lieu de les lever.
async function run(query) {
  const { data, error } = await query;
  if (error) throw new Error(`Supabase : ${error.message} ${error.code ?? ''}`.trim());
  return data;
}

async function purge() {
  try {
    const limit = new Date(Date.now() - RETENTION_DAYS * 86400_000).toISOString();
    await run(supabase.from('visits').delete().lt('created_at', limit));
    return true;
  } catch (e) {
    console.error(e.message);
    return false;
  }
}
setInterval(purge, 3600_000).unref();

// --- Mot de passe admin ---
function loadPassword() {
  if (process.env.ADMIN_PASSWORD) return process.env.ADMIN_PASSWORD;
  const file = path.join(DATA, 'admin-password.txt');
  if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(12).toString('base64url'), { mode: 0o600 });
  console.log(`Mot de passe admin : voir ${file}`);
  return fs.readFileSync(file, 'utf8').trim();
}
const sha = (s) => crypto.createHash('sha256').update(s).digest();
const passwordHash = sha(loadPassword());
const sessions = new Map(); // jeton -> expiration

// --- Utilitaires ---
const text = (v, max = 120) => (typeof v === 'string' ? v.replaceAll('\0', '').slice(0, max).toWellFormed() : null);
const number = (v) => (Number.isFinite(v) ? v : null);
const between = (v, min, max) => typeof v === 'number' && v >= min && v <= max;

const clientIp = (req) => clientAddress(req.headers, req.socket.remoteAddress, TRUST_PROXY).ip;

function parseUserAgent(ua) {
  const browsers = [
    ['Edge', /Edg(?:A|iOS)?\/([\d.]+)/], ['Opera', /OPR\/([\d.]+)/],
    ['Samsung Internet', /SamsungBrowser\/([\d.]+)/],
    ['Firefox', /(?:Firefox|FxiOS)\/([\d.]+)/], ['Chrome', /(?:Chrome|CriOS)\/([\d.]+)/],
    ['Safari', /Version\/([\d.]+).*Safari/],
  ];
  const systems = [
    ['Android', /Android ?([\d.]*)/], ['iOS', /(?:iPhone|iPad).*? OS ([\d_]+)/],
    ['Windows', /Windows NT ([\d.]+)/], ['macOS', /Mac OS X ([\d_.]+)/], ['Linux', /Linux()/],
  ];
  const find = (list) => {
    for (const [name, re] of list) {
      const m = ua.match(re);
      if (m) return `${name} ${(m[1] || '').replaceAll('_', '.')}`.trim();
    }
    return 'Inconnu';
  };
  return { browser: find(browsers), os: find(systems) };
}

// Liste fermée : tout autre champ envoyé par le client est ignoré.
function readDetails(v) {
  const o = v && typeof v === 'object' ? v : {};
  const out = {};
  for (const k of ['screenWidth', 'screenHeight', 'pixelRatio', 'viewportWidth', 'viewportHeight', 'colorDepth', 'touchPoints', 'cpuCores', 'memory', 'downlink', 'rtt']) out[k] = number(o[k]);
  for (const k of ['browserName', 'browserVersion', 'platformVersion', 'architecture', 'bitness', 'gpu', 'connection', 'languages', 'orientation', 'platform']) out[k] = text(o[k], 160);
  out.webdriver = o.webdriver === true;
  return withoutFakes(out);
}

// Brave remplace volontairement ces valeurs par des fausses, et iOS ne donne jamais le vrai
// nombre de cœurs : mieux vaut ne rien afficher.
function withoutFakes(d) {
  if (d.browserName === 'Brave') return { ...d, cpuCores: null, memory: null, gpu: null };
  if (/iPhone|iPad/.test(d.platform) || d.device?.name.startsWith('iPad')) return { ...d, cpuCores: null };
  return d;
}

function systemName(ua, fallback, d) {
  const major = parseInt(d.platformVersion, 10);
  if (/Android/.test(ua) && d.platformVersion) return `Android ${d.platformVersion}`;
  if (/Windows/.test(ua) && major >= 0) return major >= 13 ? 'Windows 11' : major > 0 ? 'Windows 10' : fallback;
  // Depuis iOS 26, Safari fige la version d'iOS dans le User-Agent, mais pas la sienne.
  const safari = ua.match(/Version\/([\d.]+).*Safari/)?.[1];
  if (/iPhone|iPad/.test(ua) && parseInt(safari, 10) >= 26) return `iOS ${safari}`;
  if (/Macintosh/.test(ua) && d.touchPoints > 1) return `iPadOS ${safari ?? ''}`.trim();
  return fallback;
}

const hits = new Map();
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  for (const [k, exp] of sessions) if (exp < now) sessions.delete(k);
}, 60_000).unref();
function limited(key, max, windowMs) {
  const now = Date.now();
  let h = hits.get(key);
  if (!h || h.reset < now) hits.set(key, (h = { n: 0, reset: now + windowMs }));
  return ++h.n > max;
}

const sessionToken = (req) => req.headers.cookie?.match(/(?:^|; )sid=([\w-]+)/)?.[1];
const isAdmin = (req) => (sessions.get(sessionToken(req)) ?? 0) > Date.now();

function json(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
}

async function readJson(req, maxBytes = 10_000) {
  const fail = (status, message) => Object.assign(new Error(message), { status });
  if (!req.headers['content-type']?.startsWith('application/json')) throw fail(415, 'JSON attendu');
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    if ((size += c.length) > maxBytes) throw fail(413, 'Requête trop grande');
    chunks.push(c);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks)); } catch { throw fail(400, 'JSON invalide'); }
  if (!body || typeof body !== 'object') throw fail(400, 'JSON invalide');
  return body;
}

// --- Temps réel ---
let revision = Date.now();
let lastDbState = null;
const waiters = new Set();
function changed() {
  revision++;
  lastDbState = null;
  for (const wake of [...waiters]) wake();
}
// Repère les changements faits ailleurs, par exemple dans le tableau de bord Supabase.
async function detectExternalChange() {
  const { data, count, error } = await supabase.from('visits').select('id', { count: 'exact' }).order('id', { ascending: false }).limit(1);
  if (error) throw new Error(`Supabase : ${error.message}`);
  const state = `${data[0]?.id ?? 0}-${count}`;
  if (lastDbState !== null && state !== lastDbState) changed();
  lastDbState = state;
}

// --- API ---
const routes = {
  'POST /api/visits': async (req, res) => {
    const ip = clientIp(req);
    if (limited(`visit:${ip}`, 30, 60_000)) return json(res, 429, { error: 'Trop de requêtes' });
    const b = await readJson(req);
    if (b.consent !== true) return json(res, 400, { error: 'Accord requis' });
    const ua = text(req.headers['user-agent'], 400) || '';
    const parsed = parseUserAgent(ua);
    const d = readDetails(b.details);
    const device = identifyDevice(ua, text(b.model), d);
    if (device.candidates?.includes(b.declaredModel)) device.declared = b.declaredModel;
    // Le site demande au client de préciser son modèle quand plusieurs restent possibles.
    const models = device.candidates?.length > 1 && !device.declared ? device.candidates : [];
    // Les versions données par le navigateur sont plus précises que le User-Agent.
    const browser = d.browserName ? `${d.browserName} ${d.browserVersion ?? ''}`.trim() : parsed.browser;
    const os = systemName(ua, parsed.os, d);
    const g = b.geo ?? {};
    const valid = g.status === 'ok' && between(g.latitude, -90, 90) && between(g.longitude, -180, 180) && between(g.accuracy, 0, 1e8);
    const status = valid ? 'ok' : g.status === 'denied' ? 'denied' : 'unavailable';
    const visitorId = text(b.visitorId, 40);
    // Deux onglets ou un double envoi dans la même minute ne comptent que pour une visite.
    const duplicateKey = `dup:${visitorId}:${status}`;
    if (visitorId && limited(duplicateKey, 1, 60_000)) return json(res, 200, { ok: true, models });
    let { country } = clientAddress(req.headers, req.socket.remoteAddress, TRUST_PROXY);
    let publicIp = ip;
    let localIp = null;
    if (isPrivate(ip)) {
      const network = await networkPublicIp();
      localIp = ip;
      if (network) ({ ip: publicIp, country } = network);
    }
    const insert = run(supabase.from('visits').insert({
      visitor_id: visitorId, ip: publicIp, user_agent: ua, browser, os, model: device.name,
      screen: `${d.screenWidth ?? '?'}x${d.screenHeight ?? '?'}`,
      language: text(b.language, 20), timezone: text(b.timezone, 60), geo_status: status,
      latitude: valid ? g.latitude : null, longitude: valid ? g.longitude : null, accuracy: valid ? g.accuracy : null,
      details: {
        ...d, device, country, localIp, geoReason: valid ? null : text(g.reason, 20),
        altitude: valid ? number(g.altitude) : null, altitudeAccuracy: valid ? number(g.altitudeAccuracy) : null,
        speed: valid ? number(g.speed) : null, heading: valid ? number(g.heading) : null,
        geoTime: valid ? number(g.time) : null,
      },
    }));
    await insert.catch((e) => { hits.delete(duplicateKey); throw e; });
    changed();
    json(res, 201, { ok: true, models });
  },
  // Le client confirme son modèle. L'identifiant aléatoire du visiteur, connu de lui seul, sert de preuve.
  'POST /api/visits/model': async (req, res) => {
    if (limited(`model:${clientIp(req)}`, 20, 60_000)) return json(res, 429, { error: 'Trop de requêtes' });
    const b = await readJson(req);
    const visitorId = text(b.visitorId, 40);
    if (!visitorId) return json(res, 400, { error: 'Visiteur inconnu' });
    const [visit] = await run(supabase.from('visits').select('id, details').eq('visitor_id', visitorId).order('id', { ascending: false }).limit(1));
    if (!visit) return json(res, 404, { error: 'Visiteur inconnu' });
    const { device } = visit.details;
    if (!device?.candidates?.includes(b.model)) return json(res, 400, { error: 'Modèle incompatible avec cet appareil' });
    await run(supabase.from('visits').update({ details: { ...visit.details, device: { ...device, declared: b.model } } }).eq('id', visit.id));
    changed();
    json(res, 200, { ok: true });
  },
  'POST /api/admin/login': async (req, res) => {
    if (limited(`login:${clientIp(req)}`, 10, 15 * 60_000)) return json(res, 429, { error: 'Trop de tentatives, réessayez dans 15 minutes' });
    const { password } = await readJson(req);
    if (typeof password !== 'string' || !crypto.timingSafeEqual(sha(password), passwordHash)) {
      return json(res, 401, { error: 'Mot de passe incorrect' });
    }
    const token = crypto.randomBytes(32).toString('base64url');
    sessions.set(token, Date.now() + SESSION_MS);
    const secure = req.socket.encrypted || TRUST_PROXY ? '; Secure' : '';
    json(res, 200, { ok: true }, { 'Set-Cookie': `sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}${secure}` });
  },
  'POST /api/admin/logout': (req, res) => {
    sessions.delete(sessionToken(req));
    json(res, 200, { ok: true }, { 'Set-Cookie': 'sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' });
  },
  'GET /api/admin/visits': async (req, res) => {
    if (!isAdmin(req)) return json(res, 401, { error: 'Non connecté' });
    const rows = await run(supabase.from('visits_admin').select('*').order('id', { ascending: false }).limit(1000));
    json(res, 200, rows.map((r) => ({
      ...r, created_at: Date.parse(r.created_at), details: withoutFakes(r.details), checks: checkVisit(r),
    })));
  },
  // Temps réel : la requête reste ouverte et répond dès qu'une visite est ajoutée ou supprimée.
  // Contrairement aux Server-Sent Events, cela traverse aussi les tunnels Cloudflare gratuits.
  'GET /api/admin/wait': async (req, res) => {
    if (!isAdmin(req)) return json(res, 401, { error: 'Non connecté' });
    const seen = new URL(req.url, 'http://localhost').searchParams.get('rev');
    if (seen === String(revision)) {
      await new Promise((resolve) => {
        const done = () => { clearTimeout(timer); waiters.delete(done); resolve(); };
        const timer = setTimeout(done, 25_000);
        waiters.add(done);
        res.on('close', done);
      });
      if (res.destroyed) return;
      if (!isAdmin(req)) return json(res, 401, { error: 'Non connecté' });
      if (seen === String(revision)) await detectExternalChange();
    }
    json(res, 200, { rev: String(revision) });
  },
  // Supprime des visiteurs entiers (visitors) ou des visites précises (visits).
  'POST /api/admin/delete': async (req, res) => {
    if (!isAdmin(req)) return json(res, 401, { error: 'Non connecté' });
    const { visitors = [], visits = [] } = await readJson(req, 200_000);
    const valid = Array.isArray(visitors) && visitors.every((v) => typeof v === 'string')
      && Array.isArray(visits) && visits.every(Number.isSafeInteger);
    if (!valid) return json(res, 400, { error: 'Sélection invalide' });
    const deleted = await run(supabase.rpc('delete_visits', { visitor_ids: visitors, visit_ids: visits }));
    changed();
    json(res, 200, { deleted });
  },
};

// --- Fichiers statiques (liste fermée) ---
const files = {
  '/': ['index.html', 'text/html'], '/admin': ['admin.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'], '/admin.js': ['admin.js', 'text/javascript'],
  '/icons.js': ['icons.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'], '/admin.css': ['admin.css', 'text/css'],
  '/logo.png': ['logo.png', 'image/png'], '/og-image.png': ['og-image.png', 'image/png'],
};

// Origine publique (scheme + domaine) pour les liens absolus des aperçus (Open Graph).
function publicOrigin(req) {
  const host = req.headers.host || 'localhost';
  const proto = req.socket.encrypted || TRUST_PROXY ? 'https' : 'http';
  return `${proto}://${host}`;
}

// Un téléphone qui arrive en HTTP est envoyé vers le HTTPS ; localhost n'en a pas besoin.
function secureUrl(req) {
  if (!certificate || req.socket.encrypted) return null;
  try {
    const { hostname } = new URL(`http://${req.headers.host}`);
    if (['localhost', '127.0.0.1', '[::1]'].includes(hostname)) return null;
    return new URL(req.url, `https://${hostname}:${HTTPS_PORT}`).href;
  } catch {
    return null;
  }
}

async function handler(req, res) {
  const secure = secureUrl(req);
  if (secure) {
    res.writeHead(307, { Location: secure });
    res.end();
    return;
  }
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; frame-src https://www.google.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'geolocation=(self)');
  try {
    const pathname = req.url.split('?')[0];
    const route = routes[`${req.method} ${pathname}`];
    if (route) return await route(req, res);
    const file = req.method === 'GET' && Object.hasOwn(files, pathname) && files[pathname];
    if (!file) return json(res, 404, { error: 'Introuvable' });
    res.writeHead(200, { 'Content-Type': `${file[1]}; charset=utf-8`, 'Cache-Control': 'no-cache' });
    let body = fs.readFileSync(path.join(PUBLIC, file[0]));
    // Les pages HTML reçoivent l'origine publique pour leurs aperçus (Open Graph).
    if (file[1] === 'text/html') body = Buffer.from(body.toString('utf8').replaceAll('%ORIGIN%', publicOrigin(req)));
    res.end(body);
  } catch (e) {
    if (!e.status) console.error(e);
    if (!res.headersSent) json(res, e.status || 500, { error: e.status ? e.message : 'Erreur serveur' });
  }
}

// Derrière un proxy ou un tunnel, c'est lui qui gère le HTTPS.
const certificate = TRUST_PROXY ? null : loadCertificate(path.join(ROOT, 'certs'));
if (certificate) {
  https.createServer(certificate, handler).listen(HTTPS_PORT, process.env.HOST, () => {
    for (const ip of lanAddresses()) console.log(`Téléphone : https://${ip}:${HTTPS_PORT}`);
  });
}
http.createServer(handler).listen(PORT, process.env.HOST, async () => {
  console.log(`Site : http://localhost:${PORT}  |  Admin : http://localhost:${PORT}/admin`);
  if (await purge()) console.log('Supabase : connecté');
  else console.error('Supabase : échec. Vérifiez la clé secrète dans .env et que le SQL a été exécuté.');
});
