// Incohérences à faire vérifier par un humain : ce sont des indices, pas des preuves de fraude.
function offsetHours(timezone, date) {
  try {
    const name = new Intl.DateTimeFormat('en', { timeZone: timezone, timeZoneName: 'longOffset' })
      .formatToParts(date).find((p) => p.type === 'timeZoneName').value;
    const m = name.match(/GMT(?:([+-])(\d+):(\d+))?/);
    return m[1] ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) + Number(m[3]) / 60) : 0;
  } catch {
    return null;
  }
}
const decimals = (n) => (String(n).split('.')[1] ?? '').length;

const reasons = {
  insecure: 'Bloquée par le navigateur : le site a été ouvert sans HTTPS.',
  failed: 'L’appareil n’a pas réussi à se localiser.',
  timeout: 'L’appareil n’a pas répondu à temps.',
};
// state : ok (cohérent), warn (à vérifier), info (donnée absente). Un contrôle impossible n'est pas listé.
export function checkVisit(v) {
  const checks = [];
  const add = (label, problem, success) => checks.push({ label, state: problem ? 'warn' : 'ok', text: problem || success });
  const d = v.details;
  const ua = v.user_agent ?? '';

  if (v.geo_status === 'ok') {
    const rounded = decimals(v.latitude) <= 4 && decimals(v.longitude) <= 4;
    add('Position', (rounded && 'Coordonnées arrondies : position approximative ou simulée, malgré la précision annoncée.')
      || (v.accuracy > 1000 && 'Très imprécise, à plus de 1 km près.'), `Coordonnées détaillées, à ${Math.round(v.accuracy)} m près.`);
    const offset = v.timezone ? offsetHours(v.timezone, new Date(v.created_at)) : null;
    if (offset !== null) {
      const gap = Math.abs(offset - v.longitude / 15);
      add('Fuseau horaire', Math.min(gap, 24 - gap) > 4 && `${v.timezone} ne correspond pas à la position.`, 'Correspond à la position.');
    }
  } else {
    checks.push({ label: 'Position', state: 'info', text: v.geo_status === 'denied' ? 'Refusée par le client ou bloquée dans les réglages du téléphone.' : reasons[d.geoReason] ?? 'Non disponible sur cet appareil.' });
  }
  if (d.platform) {
    const fake = (/iPhone/.test(ua) && !/iPhone|iOS/.test(d.platform))
      || (/Android/.test(ua) && !/Android|Linux/.test(d.platform))
      || (/Windows/.test(ua) && !/Win/.test(d.platform));
    const noTouch = /iPhone|Android/.test(ua) && d.touchPoints === 0;
    add('Appareil', (fake && `L’appareil annoncé ne correspond pas au système réel (${d.platform}).`)
      || (noTouch && 'Se présente comme un téléphone, mais sans écran tactile.'), 'Correspond au système annoncé.');
  }
  if (d.device?.declared) {
    add('Modèle', null, `${d.device.declared}, indiqué par le client et compatible avec son écran et sa version d’iOS.`);
  }
  if (typeof d.webdriver === 'boolean') {
    add('Navigation', d.webdriver && 'Navigateur piloté par un programme, pas par une personne.', 'Aucun signe d’automatisation.');
  }
  return checks;
}
