import { icon } from './icons.js';

const $ = (id) => document.getElementById(id);
// Tout passe par textContent / append : ces valeurs viennent des visiteurs, jamais de innerHTML.
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
}
const post = (url, body = {}) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

let visitors = [];
let current = null; // clé du visiteur dont la fiche est ouverte, null sur la liste
const selected = new Set();
let filter = 'all';

// --- Mise en forme ---
const known = (v) => v !== null && v !== undefined && v !== '';
const unit = (v, u, digits = 0) => (known(v) ? `${v.toFixed(digits)} ${u}` : null);
const size = (w, h) => (known(w) && known(h) ? `${w} × ${h}` : null);
const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
const date = (t) => new Date(t).toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'medium' });
const mapUrl = (v) => `https://www.google.com/maps/search/?api=1&query=${v.latitude},${v.longitude}`;

function ago(t) {
  const s = (t - Date.now()) / 1000;
  const f = new Intl.RelativeTimeFormat('fr', { numeric: 'auto' });
  if (s > -60) return 'à l’instant';
  if (s > -3600) return f.format(Math.round(s / 60), 'minute');
  if (s > -86400) return f.format(Math.round(s / 3600), 'hour');
  return f.format(Math.round(s / 86400), 'day');
}

const alerts = (v) => v.checks.filter((c) => c.state === 'warn');
// Durée relative tenue à jour par tick(), sans redessiner la page.
function agoNode(t) {
  const node = el('span', { textContent: ago(t) });
  node.dataset.ago = t;
  return node;
}
const shortBrowser = (name) => name.replace(/(\d+)\.[\d.]+$/, '$1'); // « Chrome 143.0.7 » -> « Chrome 143 »
const isLocal = (ip) => ip === '::1' || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
function countryName(code) {
  try { return code ? new Intl.DisplayNames('fr', { type: 'region' }).of(code) : null; } catch { return code; }
}

function deviceName(v) {
  const device = v.details.device;
  if (!device) return v.model || v.os;
  if (device.declared) return device.declared;
  if (device.certainty !== 'unknown') return device.name;
  const short = device.name.replace(/ \(.*\)$/, '');
  return short === 'Ordinateur' && v.os !== 'Inconnu' ? `Ordinateur ${v.os}` : short;
}

function deviceIcon(v) {
  const type = v.details.device?.type ?? (/Android|iOS/.test(v.os) ? 'Téléphone' : 'Ordinateur');
  return el('span', { className: 'device' }, icon({ 'Téléphone': 'phone', 'Tablette': 'tablet' }[type] ?? 'laptop', type));
}

// --- Regroupement par visiteur (visites déjà triées de la plus récente à la plus ancienne) ---
function group(visits) {
  const map = new Map();
  for (const v of visits) {
    const key = v.visitor_id ?? `visite-${v.id}`;
    if (!map.has(key)) map.set(key, { key, id: v.visitor_id, visits: [] });
    map.get(key).visits.push(v);
  }
  return [...map.values()];
}

const filters = {
  all: () => true,
  mobile: (p) => /Android|iOS|iPadOS/.test(p.visits[0].os),
  computer: (p) => !filters.mobile(p),
  alert: (p) => alerts(p.visits[0]).length > 0,
};
let query = '';
const matches = (p) => {
  const v = p.visits[0];
  const haystack = [deviceName(v), v.ip, countryName(v.details.country), v.browser, v.os, v.details.device?.code, p.id].join(' ').toLowerCase();
  return query.split(/\s+/).every((word) => haystack.includes(word));
};
const shown = () => visitors.filter((p) => filters[filter](p) && matches(p));

// --- Liste ---
function renderList() {
  const list = shown();
  for (const b of $('filters').children) {
    if (b.dataset.filter === filter) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    b.querySelector('b').textContent = visitors.filter(filters[b.dataset.filter]).length;
  }
  $('view-title').textContent = $('filters').querySelector(`[data-filter=${filter}] span`).textContent;
  $('search-box').hidden = !visitors.length;
  $('tools').hidden = !list.length;
  $('all').checked = list.length > 0 && selected.size === list.length;
  $('all').indeterminate = selected.size > 0 && selected.size < list.length;
  $('all-label').textContent = selected.size ? plural(selected.size, 'sélectionné') : 'Tout sélectionner';
  $('remove').hidden = !selected.size;
  if (!list.length) {
    const message = visitors.length ? 'Aucun visiteur ne correspond.' : 'Aucun visiteur pour le moment. Ils apparaîtront ici après avoir accepté la vérification.';
    $('visitors').replaceChildren(el('li', {}, el('p', { className: 'empty' }, icon('user'), message)));
    return;
  }
  $('visitors').replaceChildren(...list.map((p) => {
    const last = p.visits[0];
    const name = deviceName(last);
    const box = el('input', { type: 'checkbox', checked: selected.has(p.key), ariaLabel: `Sélectionner ${name}` });
    box.onchange = () => {
      if (box.checked) selected.add(p.key); else selected.delete(p.key);
      updateSelection();
    };
    const state = { ok: `Position à ± ${Math.round(last.accuracy)} m`, denied: 'Position refusée', unavailable: 'Sans position' }[last.geo_status];
    const col = (top, bottom) => el('span', { className: 'col' }, el('span', { textContent: top }), bottom ? el('small', { textContent: bottom }) : null);
    const warn = alerts(last).length;
    const pick = el('button', { className: 'pick' }, deviceIcon(last),
      el('span', { className: 'who' }, el('strong', { textContent: name }), el('small', {}, agoNode(last.created_at), `, ${plural(p.visits.length, 'visite')}`)),
      col(isLocal(last.ip) ? 'Réseau local' : last.ip, countryName(last.details.country)),
      col(shortBrowser(last.browser), last.os),
      el('span', { className: 'col state' }, el('span', { className: `status ${warn ? 'warn' : 'ok'}` }, icon(warn ? 'alert' : 'check'), warn ? 'À vérifier' : 'Rien à signaler'), el('small', { textContent: state })));
    pick.onclick = () => {
      history.pushState({ visitor: p.key }, '');
      open(p.key);
    };
    const li = el('li', { className: fresh.has(p.key) ? 'fresh' : '' }, el('label', { className: 'check' }, box), pick);
    return li;
  }));
}
// Met à jour la barre sans perdre le focus clavier sur la case cochée.
function updateSelection() {
  const index = [...$('visitors').querySelectorAll('input')].indexOf(document.activeElement);
  renderList();
  if (index >= 0) $('visitors').querySelectorAll('input')[index]?.focus();
}

// --- Fiche ---
function card(title, titleIcon, fields) {
  const items = fields.filter(([, , value]) => known(value) && value !== 'Inconnu');
  if (!items.length) return null;
  return el('section', { className: 'card' }, el('h3', {}, icon(titleIcon), title), el('dl', {}, ...items.map(([label, name, value]) =>
    el('div', { className: String(value).length > 60 ? 'wide' : '' }, icon(name),
      el('div', {}, el('dt', { textContent: label }), el('dd', { textContent: value }))))));
}

// La carte envoie la position à Google : elle ne s'affiche qu'après un clic de l'admin, puis le choix est retenu.
const MAP = 'hotel.admin.map';
function place(p) {
  const v = p.visits.find((x) => x.geo_status === 'ok');
  if (!v) return null;
  const d = v.details;
  const coords = `${v.latitude}, ${v.longitude}`;
  const view = el('div', { className: 'map' });
  const show = el('button', { className: 'primary' }, icon('map'), 'Afficher la carte');
  const hide = el('button', {}, icon('map'), 'Masquer la carte');
  const draw = () => {
    const on = localStorage.getItem(MAP) === 'yes';
    hide.hidden = !on;
    view.classList.toggle('on', on);
    view.replaceChildren(on
      ? el('iframe', { src: `https://www.google.com/maps?q=${v.latitude},${v.longitude}&z=17&hl=fr&output=embed`, title: `Carte : ${coords}`, referrerPolicy: 'no-referrer' })
      : show);
  };
  show.onclick = () => { localStorage.setItem(MAP, 'yes'); draw(); hide.focus({ preventScroll: true }); };
  hide.onclick = () => { localStorage.removeItem(MAP); draw(); show.focus({ preventScroll: true }); };
  draw();
  const copy = el('button', { className: 'mini', ariaLabel: 'Copier les coordonnées', title: 'Copier les coordonnées' }, icon('copy'));
  copy.onclick = async () => {
    let ok = true;
    try { await navigator.clipboard.writeText(coords); } catch { ok = false; }
    copy.replaceChildren(icon(ok ? 'check' : 'alert'), ok ? 'Copié' : 'Copie impossible');
    setTimeout(() => copy.replaceChildren(icon('copy')), 2000);
  };
  const extra = [
    `± ${Math.round(v.accuracy)} m annoncés`,
    known(d.altitude) && `altitude ${Math.round(d.altitude)} m`,
    d.speed > 0 && `${(d.speed * 3.6).toFixed(1)} km/h`,
    date(d.geoTime ?? v.created_at),
  ].filter(Boolean).join(', ');
  return el('section', { className: 'card place' }, view, el('div', { className: 'place-info' },
    el('div', {}, el('div', { className: 'coords' }, el('strong', { textContent: coords }), copy), el('p', { textContent: extra })),
    el('div', { className: 'buttons' }, hide,
      el('a', { className: 'button', href: mapUrl(v), target: '_blank', rel: 'noreferrer' }, icon('external'), 'Google Maps'))));
}

function checks(v) {
  const names = { ok: 'check', warn: 'alert', info: 'pin' };
  const words = { ok: 'Cohérent', warn: 'À vérifier', info: 'Information' };
  return el('section', { className: 'card checks' }, el('h3', {}, icon('shield'), 'Contrôles'),
    el('ul', {}, ...v.checks.map((c) => el('li', { className: c.state }, icon(names[c.state], words[c.state]),
      el('div', {}, el('strong', { textContent: c.label }), el('p', { textContent: c.text }))))),
    el('p', { className: 'note', textContent: 'Ces contrôles sont des indices, pas des preuves.' }));
}

function hero(p, remove) {
  const v = p.visits[0];
  const n = alerts(v).length;
  const facts = [
    ['Adresse IP', 'globe', isLocal(v.ip) ? null : v.ip],
    ['Connexion', 'wifi', isLocal(v.ip) ? 'Réseau local' : null],
    ['Pays', 'flag', countryName(v.details.country)],
    ['Navigateur', 'code', shortBrowser(v.browser)],
    ['Système', 'layers', v.os],
  ].filter(([, , value]) => known(value) && value !== 'Inconnu');
  return el('section', { className: 'hero' },
    el('div', { className: 'head' }, deviceIcon(v),
      el('div', {}, el('h2', { textContent: deviceName(v) }),
        el('p', {}, el('span', { className: `status ${n ? 'warn' : 'ok'}` }, icon(n ? 'alert' : 'check'), n ? plural(n, 'point') + ' à vérifier' : 'Rien à signaler'),
          el('span', {}, 'Vu ', agoNode(v.created_at), `, ${date(v.created_at)}`))), remove),
    el('dl', {}, ...facts.map(([label, name, value]) => el('div', {}, el('dt', {}, icon(name), label), el('dd', { textContent: value })))));
}

function visitList(p) {
  const places = { ok: (v) => `Position à ± ${Math.round(v.accuracy)} m`, denied: () => 'Position refusée', unavailable: () => null };
  return el('section', { className: 'card history' }, el('ul', {}, ...p.visits.map((v) => {
    const remove = el('button', { className: 'mini danger', ariaLabel: `Supprimer la visite du ${date(v.created_at)}`, title: 'Supprimer cette visite' }, icon('trash'));
    remove.onclick = () => ask('Supprimer cette visite ?', `Visite du ${date(v.created_at)}. Cette action est définitive.`, { visits: [v.id] });
    const about = [isLocal(v.ip) ? 'Réseau local' : v.ip, countryName(v.details.country), v.browser, places[v.geo_status](v)].filter(Boolean).join(', ');
    return el('li', {}, el('div', {}, el('time', { textContent: date(v.created_at) }), el('p', { textContent: about })),
      v.geo_status === 'ok' ? el('a', { className: 'button mini', href: mapUrl(v), target: '_blank', rel: 'noreferrer', title: 'Ouvrir dans Google Maps', ariaLabel: 'Ouvrir dans Google Maps' }, icon('pin')) : null, remove);
  })));
}

// --- Onglets : le choix est conservé quand on passe d'un visiteur à l'autre ---
let tab = 'resume';
function tabs(sections) {
  const bar = el('div', { className: 'tabs', role: 'tablist', ariaLabel: 'Fiche du visiteur' });
  const body = el('div', { id: 'tab-body', role: 'tabpanel' });
  const choose = (key, focus) => {
    tab = key;
    for (const b of bar.children) {
      const on = b.dataset.tab === key;
      b.setAttribute('aria-selected', on);
      b.tabIndex = on ? 0 : -1;
      if (on) { body.setAttribute('aria-labelledby', b.id); if (focus) b.focus(); }
    }
    body.replaceChildren(...sections[key].content().filter(Boolean));
  };
  const keys = Object.keys(sections);
  for (const key of keys) {
    const b = el('button', { id: `tab-${key}`, role: 'tab' }, icon(sections[key].icon), sections[key].label);
    b.dataset.tab = key;
    b.setAttribute('aria-controls', 'tab-body');
    b.onclick = () => choose(key);
    bar.append(b);
  }
  bar.onkeydown = (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (step) choose(keys[(keys.indexOf(tab) + step + keys.length) % keys.length], true);
  };
  choose(tab);
  return [bar, body];
}

function renderDetail() {
  const p = visitors.find((x) => x.key === current);
  if (!p) {
    $('detail').replaceChildren();
    return;
  }
  const v = p.visits[0];
  const d = v.details;
  const device = d.device ?? {};
  const back = el('button', { className: 'back' }, icon('back'), 'Retour à la liste');
  back.onclick = () => history.back();
  const remove = el('button', { className: 'danger' }, icon('trash'), 'Supprimer');
  remove.onclick = () => askVisitors([p]);
  $('detail').replaceChildren(...[
    back,
    hero(p, remove),
    ...tabs({
      resume: { label: 'Résumé', icon: 'shield', content: () => [el('div', { className: 'columns' }, place(p), checks(v))] },
      appareil: { label: 'Appareil', icon: 'phone', content: () => [
    card('Appareil', 'phone', [
      ['Modèle', 'phone', device.certainty === 'exact' ? device.name : null],
      ['Modèle indiqué par le client', 'phone', device.declared],
      [device.candidates?.length === 1 ? 'Modèle déduit (écran et iOS)' : 'Modèles possibles (écran et iOS)', 'search', device.certainty === 'probable' ? device.name : null],
      ['Code du modèle', 'hash', device.code],
      ['Type', 'laptop', device.type],
      ['Système', 'layers', v.os],
      ['Processeur', 'chip', [d.architecture, d.bitness && `${d.bitness} bits`].filter(Boolean).join(' ')],
      ['Cœurs', 'chip', d.cpuCores],
      ['Mémoire (approximative)', 'memory', unit(d.memory, 'Go')],
      ['Puce graphique', 'screen', d.gpu],
      ['Écran', 'screen', size(d.screenWidth, d.screenHeight) ?? v.screen],
      ['Densité de l’écran', 'screen', known(d.pixelRatio) ? `× ${Number(d.pixelRatio.toFixed(2))}` : null],
      ['Orientation', 'refresh', d.orientation ? (d.orientation.startsWith('portrait') ? 'Portrait' : 'Paysage') : null],
    ]),
      ] },
      connexion: { label: 'Connexion', icon: 'wifi', content: () => [
    card('Connexion', 'globe', [
      ['Adresse IP publique', 'globe', isLocal(v.ip) ? null : v.ip],
      ['Adresse sur le réseau local', 'wifi', d.localIp ?? (isLocal(v.ip) ? v.ip : null)],
      ['Pays de la connexion', 'flag', countryName(d.country)],
      ['Réseau', 'wifi', d.connection],
      ['Débit estimé', 'speed', unit(d.downlink, 'Mb/s', 1)],
      ['Latence estimée', 'clock', d.rtt > 0 ? unit(d.rtt, 'ms') : null],
      ['Autres appareils sur cette IP', 'user', v.ip_devices > 1 ? v.ip_devices - 1 : null],
    ]),
    card('Navigateur', 'code', [
      ['Navigateur', 'globe', v.browser],
      ['Langues', 'chat', d.languages || v.language],
      ['Fuseau horaire', 'clock', v.timezone],
      ['Identifiant du visiteur', 'hash', p.id?.slice(0, 8)],
      ['Signature du navigateur', 'code', v.user_agent],
    ]),
      ] },
      visites: { label: plural(p.visits.length, 'visite'), icon: 'clock', content: () => [visitList(p)] },
    }),
  ].filter(Boolean));
}

// La fiche est une étape de l'historique : le bouton retour du navigateur ramène à la liste.
function open(key) {
  current = key;
  renderDetail();
  $('panel').classList.add('open');
  $('detail').scrollTop = 0;
  $('detail').focus();
}
function showList() {
  const from = current;
  current = null;
  renderDetail();
  $('panel').classList.remove('open');
  const index = shown().findIndex((p) => p.key === from);
  if (index >= 0) $('visitors').querySelectorAll('.pick')[index]?.focus();
}
function closeDetail() {
  if (current === null) return;
  history.replaceState(null, '');
  showList();
}
function followHistory() {
  const key = history.state?.visitor;
  if (key && visitors.some((p) => p.key === key)) open(key); else showList();
}
addEventListener('popstate', followHistory);

// --- Suppression ---
let pending = null;
function ask(title, message, body) {
  pending = body;
  $('confirm-title').textContent = title;
  $('confirm-text').textContent = message;
  $('confirm-error').textContent = '';
  $('confirm').showModal();
}
function askVisitors(list) {
  const total = list.reduce((n, p) => n + p.visits.length, 0);
  ask(list.length > 1 ? `Supprimer ${list.length} visiteurs ?` : `Supprimer ${deviceName(list[0].visits[0])} ?`,
    `${plural(total, 'visite')} et toutes les informations liées seront effacées définitivement.`,
    { visitors: list.filter((p) => p.id).map((p) => p.id), visits: list.filter((p) => !p.id).map((p) => p.visits[0].id) });
}
for (const b of $('filters').children) {
  b.onclick = () => {
    filter = b.dataset.filter;
    selected.clear(); // jamais de suppression d'un visiteur sélectionné mais masqué
    renderList();
    closeDetail();
    if (small.matches) setMenu(false);
  };
}
$('remove').onclick = () => askVisitors(visitors.filter((p) => selected.has(p.key)));
$('confirm-no').onclick = () => $('confirm').close();
$('confirm-yes').onclick = async () => {
  $('confirm-yes').disabled = true;
  try {
    const res = await post('/api/admin/delete', pending);
    if (!res.ok) throw new Error(res.status);
    $('confirm').close();
    await load();
  } catch {
    $('confirm-error').textContent = 'La suppression a échoué. Rechargez la page puis réessayez.';
  } finally {
    $('confirm-yes').disabled = false;
  }
};
$('all').onchange = () => {
  if ($('all').checked) for (const p of shown()) selected.add(p.key);
  else selected.clear();
  renderList();
};

// --- Chargement et connexion ---
const fresh = new Set(); // visiteurs arrivés pendant que la page est ouverte, mis en évidence un instant
let lastId = null;
let loadNumber = 0;
async function load() {
  const me = ++loadNumber;
  const res = await fetch('/api/admin/visits');
  $('login').hidden = res.status !== 401;
  $('panel').hidden = res.status === 401;
  if (res.status === 401) return false;
  if (!res.ok) throw new Error(res.status);
  const visits = await res.json();
  if (me !== loadNumber) return true; // une réponse plus récente est en route
  const before = JSON.stringify(visitors.find((p) => p.key === current));
  visitors = group(visits);
  const visible = new Set(shown().map((p) => p.key));
  for (const key of selected) if (!visible.has(key)) selected.delete(key);
  const first = lastId === null;
  const arrived = first ? [] : visitors.filter((p) => p.visits[0].id > lastId);
  lastId = Math.max(lastId ?? 0, ...visits.map((v) => v.id));
  for (const p of arrived) {
    fresh.add(p.key);
    setTimeout(() => fresh.delete(p.key), 4000);
  }
  if (arrived.length) {
    const [p] = arrived;
    toast(`${p.visits.length > 1 ? 'Nouvelle visite' : 'Nouveau visiteur'} : ${deviceName(p.visits[0])}`);
  }
  updateSelection();
  // Ne pas redessiner une fiche inchangée : la carte se rechargerait.
  const now = visitors.find((p) => p.key === current);
  if (current && !now) closeDetail();
  else if (current && JSON.stringify(now) !== before) renderDetail();
  if (first && history.state?.visitor) followHistory(); // page rechargée sur une fiche
  return true;
}

let toastTimer;
function toast(message) {
  clearTimeout(toastTimer);
  $('toast').replaceChildren(icon('user'), message);
  $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 5000);
}

// --- Temps réel : le serveur répond dès qu'il y a du nouveau, puis on se remet en attente ---
let following = 0;
function setLive(on) {
  $('live').textContent = on ? 'En direct' : 'Reconnexion…';
  $('live').classList.toggle('off', !on);
}
async function follow() {
  const me = ++following;
  let rev = '';
  while (me === following) {
    try {
      const res = await fetch(`/api/admin/wait?rev=${rev}`, { signal: AbortSignal.timeout(40_000) });
      if (me !== following) return;
      if (res.status === 401) { await load(); return; }
      if (!res.ok) throw new Error(res.status);
      const next = (await res.json()).rev;
      if (next !== rev && !(await load())) return;
      rev = next;
      setLive(true);
    } catch {
      if ($('login').hidden) $('panel').hidden = false;
      setLive(false);
      await new Promise((resolve) => { setTimeout(resolve, 3000); });
    }
  }
}

// --- Date complète et heure, à la seconde ---
function tick() {
  const now = new Date();
  const full = now.toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'medium' });
  $('clock').textContent = full[0].toUpperCase() + full.slice(1);
  $('clock').dateTime = now.toISOString();
  for (const node of document.querySelectorAll('[data-ago]')) {
    const value = ago(Number(node.dataset.ago));
    if (node.textContent !== value) node.textContent = value;
  }
}
tick();
setInterval(tick, 1000);

// --- Menu : barre latérale repliable sur ordinateur, tiroir sur mobile ---
const small = matchMedia('(max-width: 800px)');
const MENU = 'hotel.admin.menu';
function setMenu(open, focus) {
  $('panel').classList.toggle('menu', open);
  $('burger').setAttribute('aria-expanded', open);
  for (const node of document.querySelectorAll('.list, #detail')) node.inert = open && small.matches;
  if (!small.matches) localStorage.setItem(MENU, open ? 'open' : 'closed');
  else if (focus) (open ? $('filters').querySelector('[aria-current]') : $('burger')).focus();
}
const resetMenu = () => setMenu(!small.matches && localStorage.getItem(MENU) !== 'closed');
$('burger').onclick = () => setMenu(!$('panel').classList.contains('menu'), true);
$('scrim').onclick = () => setMenu(false, true);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && small.matches && $('panel').classList.contains('menu')) setMenu(false, true);
});
small.addEventListener('change', resetMenu);
resetMenu();

$('search').oninput = () => {
  query = $('search').value.trim().toLowerCase();
  selected.clear(); // même règle que pour les filtres
  renderList();
};

$('login').onsubmit = async (e) => {
  e.preventDefault();
  $('error').textContent = '';
  try {
    const res = await post('/api/admin/login', { password: $('password').value });
    if (!res.ok) { $('error').textContent = (await res.json()).error; return; }
    $('password').value = '';
    follow();
  } catch {
    $('error').textContent = 'Le serveur ne répond pas.';
  }
};
$('logout').onclick = async () => {
  following++;
  await post('/api/admin/logout');
  visitors = [];
  lastId = null;
  closeDetail();
  selected.clear();
  renderList();
  renderDetail();
  if (small.matches) setMenu(false);
  load();
};
follow();
