import fs from 'node:fs';
import path from 'node:path';

// Source : liste officielle Google Play (supported_devices.csv), code modèle -> nom commercial.
const android = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'android-models.json'), 'utf8'));

// Apple ne transmet jamais le modèle : on déduit les modèles possibles de l'écran (points @ densité)
// et de la version d'iOS. Chaque modèle : [nom, première version d'iOS, dernière version possible].
const iphones = {
  '320x568@2': [['5s', 7, 12], ['SE (1re gén.)', 9, 15]],
  '375x667@2': [['6', 8, 12], ['6s', 9, 15], ['7', 10, 15], ['8', 11, 16], ['SE (2e gén.)', 13], ['SE (3e gén.)', 15]],
  '414x736@3': [['6 Plus', 8, 12], ['6s Plus', 9, 15], ['7 Plus', 10, 15], ['8 Plus', 11, 16]],
  '375x812@3': [['X', 11, 16], ['XS', 12, 18], ['11 Pro', 13], ['12 mini', 14], ['13 mini', 15]],
  '414x896@2': [['XR', 12, 18], ['11', 13]],
  '414x896@3': [['XS Max', 12, 18], ['11 Pro Max', 13]],
  '390x844@3': [['12', 14], ['12 Pro', 14], ['13', 15], ['13 Pro', 15], ['14', 16], ['16e', 18], ['17e', 26]],
  '428x926@3': [['12 Pro Max', 14], ['13 Pro Max', 15], ['14 Plus', 16]],
  '393x852@3': [['14 Pro', 16], ['15', 17], ['15 Pro', 17], ['16', 18]],
  '430x932@3': [['14 Pro Max', 16], ['15 Plus', 17], ['15 Pro Max', 17], ['16 Plus', 18]],
  '402x874@3': [['16 Pro', 18], ['17', 26], ['17 Pro', 26], ['18 Pro', 27]],
  '440x956@3': [['16 Pro Max', 18], ['17 Pro Max', 26], ['18 Pro Max', 27]],
  '420x912@3': [['Air', 26]],
};

function iosRange(ua) {
  const safari = parseInt(ua.match(/Version\/(\d+)/)?.[1], 10);
  if (safari >= 26) return [safari, safari];
  const system = parseInt(ua.match(/iPhone OS (\d+)/)?.[1], 10);
  // Depuis iOS 26, le User-Agent reste bloqué sur 18 : cette valeur est un minimum.
  return system ? [system, system === 18 ? Infinity : system] : [0, Infinity];
}

function possibleIphones(ua, d) {
  const [w, h] = [d.screenWidth, d.screenHeight].sort((a, b) => a - b);
  const [low, high] = iosRange(ua);
  return (iphones[`${w}x${h}@${d.pixelRatio}`] ?? [])
    .filter(([, first, last = Infinity]) => first <= high && last >= low)
    .map(([name]) => `iPhone ${name}`);
}

export function identifyDevice(ua, code, d) {
  if (/iPhone/.test(ua)) {
    const candidates = possibleIphones(ua, d);
    const name = candidates.map((n, i) => (i ? n.replace('iPhone ', '') : n)).join(' / ');
    return { type: 'Téléphone', name: name || 'iPhone (modèle non déterminé)', code: null, certainty: name ? 'probable' : 'unknown', candidates };
  }
  // Un iPad récent se présente comme un Mac, mais un Mac n'a pas d'écran tactile.
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && d.touchPoints > 1)) {
    return { type: 'Tablette', name: 'iPad (modèle non communiqué)', code: null, certainty: 'unknown' };
  }
  if (/Android/.test(ua)) {
    // Repli : anciens navigateurs qui mettent le modèle dans le User-Agent (« K » = masqué).
    const fromUa = ua.match(/Android [\d.]+; (?:[a-z]{2}-[a-z]{2}; )?([^;)]+?)(?: Build\/[^;)]*)?(?:; wv)?\)/i)?.[1];
    const model = code || (fromUa && !/^(K|Mobile|Tablet|rv:.*)$/i.test(fromUa) ? fromUa : null);
    const type = /Mobile/.test(ua) ? 'Téléphone' : 'Tablette';
    if (!model) return { type, name: 'Android (modèle masqué par le navigateur)', code: null, certainty: 'unknown' };
    const known = Object.hasOwn(android, model);
    return { type, name: known ? android[model] : model, code: model, certainty: 'exact' };
  }
  return { type: 'Ordinateur', name: 'Ordinateur (modèle non communiqué)', code: null, certainty: 'unknown' };
}
