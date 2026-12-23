import './icons.js';

const $ = (id) => document.getElementById(id);
// À incrémenter dès que la liste des données collectées change : l'accord est alors redemandé.
const KEY = 'hotel.consent.v4';
const VISITOR = 'hotel.visitor';
const MODEL = 'hotel.model'; // modèle choisi par le client, ou « ? » s'il ne sait pas

function showView() {
  const views = [...document.querySelectorAll('[data-view]')];
  const wanted = location.hash.slice(1);
  const name = views.some((v) => v.dataset.view === wanted) ? wanted : 'accueil';
  for (const v of views) v.hidden = v.dataset.view !== name;
  for (const a of document.querySelectorAll('nav a')) {
    if (a.hash === `#${name}`) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  scrollTo(0, 0);
}

// La page des forfaits reste toujours visible ; seul le bandeau de confidentialité
// apparaît tant que le visiteur n'a pas fait son choix.
function showApp(open) {
  $('app').hidden = false;
  $('consent').hidden = open;
}

// Le premier point GPS est souvent approximatif : on garde le meilleur pendant 15 s,
// ou on s'arrête dès que la précision atteint 10 m.
function getPosition() {
  if (!isSecureContext) return Promise.resolve({ status: 'unavailable', reason: 'insecure' });
  if (!navigator.geolocation) return Promise.resolve({ status: 'unavailable', reason: 'unsupported' });
  return new Promise((resolve) => {
    let best = null;
    let timer;
    const read = ({ coords: c, timestamp }) => ({
      status: 'ok', latitude: c.latitude, longitude: c.longitude, accuracy: c.accuracy,
      altitude: c.altitude, altitudeAccuracy: c.altitudeAccuracy, speed: c.speed, heading: c.heading, time: timestamp,
    });
    const failure = (err) => (err.code === err.PERMISSION_DENIED
      ? { status: 'denied' }
      : { status: 'unavailable', reason: err.code === err.TIMEOUT ? 'timeout' : 'failed' });
    const finish = (result) => {
      clearTimeout(timer);
      clearTimeout(guard);
      navigator.geolocation.clearWatch(watch);
      resolve(result);
    };
    // iOS/Safari n'affiche l'invite qu'après une interaction et peut ne jamais rappeler :
    // ce garde-fou garantit que l'envoi de la visite n'est jamais bloqué.
    const guard = setTimeout(() => finish({ status: 'unavailable', reason: 'timeout' }), 12_000);
    const watch = navigator.geolocation.watchPosition(
      (position) => {
        if (!best || position.coords.accuracy < best.accuracy) best = read(position);
        if (best.accuracy <= 10) finish(best);
        else timer ??= setTimeout(() => finish(best), 15_000);
      },
      (err) => {
        if (best) return finish(best);
        if (err.code === err.PERMISSION_DENIED) return finish(failure(err));
        // Pas de signal GPS (à l'intérieur par exemple) : on tente la position par Wi-Fi et antennes.
        navigator.geolocation.clearWatch(watch);
        return navigator.geolocation.getCurrentPosition((p) => finish(read(p)), (e) => finish(failure(e)),
          { enableHighAccuracy: false, timeout: 15_000, maximumAge: 60_000 });
      },
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 },
    );
  });
}

function getGpu() {
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    return gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  } catch {
    return null;
  }
}

async function getDevice() {
  let hints = {};
  try {
    hints = await navigator.userAgentData.getHighEntropyValues(['model', 'platformVersion', 'architecture', 'bitness', 'fullVersionList']);
  } catch { /* Safari et Firefox ne proposent pas cette fonction */ }
  // La liste contient un faux nom (« Not A Brand ») et le moteur Chromium.
  const brand = hints.fullVersionList?.find((x) => !/not.*brand|^chromium$/i.test(x.brand));
  // Sur iPhone, Brave se présente comme Safari mais se signale par navigator.brave.
  const brave = Boolean(navigator.brave);
  const net = navigator.connection ?? {};
  return {
    model: hints.model || null,
    details: {
      browserName: brave ? 'Brave' : brand?.brand, browserVersion: brand?.version,
      platform: hints.platform || navigator.platform, webdriver: navigator.webdriver === true,
      platformVersion: hints.platformVersion, architecture: hints.architecture, bitness: hints.bitness,
      screenWidth: screen.width, screenHeight: screen.height, pixelRatio: devicePixelRatio,
      viewportWidth: innerWidth, viewportHeight: innerHeight, colorDepth: screen.colorDepth,
      orientation: screen.orientation?.type, touchPoints: navigator.maxTouchPoints,
      cpuCores: navigator.hardwareConcurrency, memory: navigator.deviceMemory, gpu: getGpu(),
      connection: [net.type, net.effectiveType].filter(Boolean).join(' / '), downlink: net.downlink, rtt: net.rtt,
      languages: navigator.languages?.join(', '),
    },
  };
}

function visitorId() {
  let id = localStorage.getItem(VISITOR);
  if (!id) {
    // getRandomValues fonctionne aussi en HTTP, contrairement à randomUUID
    id = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(VISITOR, id);
  }
  return id;
}

const messages = {
  ok: 'Vérification faite, position comprise.',
  denied: 'Position bloquée. Sur iPhone : Réglages, Confidentialité et sécurité, Service de localisation, puis votre navigateur, et choisissez « Lorsque l’app est active ». Revenez ensuite ici et réessayez.',
  insecure: 'Position bloquée car la connexion n’est pas sécurisée. Ouvrez le site avec une adresse qui commence par https.',
  unsupported: 'Votre navigateur ne permet pas de partager la position.',
  timeout: 'Votre appareil n’a pas trouvé sa position. Approchez-vous d’une fenêtre et réessayez.',
  failed: 'Votre appareil n’a pas trouvé sa position. Vérifiez que la localisation est activée et réessayez.',
};
// Suivi silencieux : on garde le statut (visible seulement dans Profil), sans jamais
// afficher de bannière ni solliciter le visiteur.
function showStatus(message) {
  $('status').textContent = message;
  $('geo-help').hidden = true;
}

// Suivi silencieux : on ne demande pas son modèle au visiteur. Le serveur conserve
// sa meilleure estimation ; la question « Quel est votre iPhone ? » n'est jamais affichée.
function askModel() {
  $('model-help').hidden = true;
}

let located = false; // passe à true dès qu'une position a été obtenue

async function sendVisit() {
  showStatus('Vérification en cours…');
  const [geo, device] = await Promise.all([getPosition(), getDevice()]);
  if (geo.status === 'ok') located = true;
  if (localStorage.getItem(KEY) !== 'yes') return; // accord retiré entre-temps
  try {
    const res = await fetch('/api/visits', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        consent: true, visitorId: visitorId(), geo, ...device, declaredModel: localStorage.getItem(MODEL),
        language: navigator.language,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }),
    });
    if (!res.ok) throw new Error(res.status);
    showStatus(messages[geo.reason ?? geo.status], geo.status !== 'ok');
    askModel((await res.json()).models);
  } catch {
    showStatus('La vérification n’a pas pu être envoyée. Vérifiez votre connexion et réessayez.', true);
  }
}

$('retry').onclick = sendVisit;
addEventListener('hashchange', showView);

showView();
// Le suivi démarre dès l'arrivée : appareil, connexion et, si le navigateur l'autorise, position.
localStorage.setItem(KEY, 'yes');
sendVisit();
// iOS/Safari n'autorise l'invite de localisation qu'après une interaction de l'utilisateur :
// au premier tap, on retente une fois si la position n'a pas encore été obtenue.
addEventListener('pointerdown', () => { if (!located) sendVisit(); }, { once: true });
