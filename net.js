// TRUST_PROXY : « cloudflare » derrière un tunnel Cloudflare, « 1 » derrière un autre proxy, vide sinon.
// Sans proxy déclaré, les en-têtes sont ignorés : n'importe quel client pourrait les inventer.
export function isPrivate(ip) {
  return /^(::1$|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|f[cd][0-9a-f]{2}:|fe80:)/i.test(ip);
}

export function clientAddress(headers, remote, proxy) {
  let ip = remote || '';
  let country = null;
  if (proxy === 'cloudflare') {
    ip = headers['cf-connecting-ip'] || ip;
    country = headers['cf-ipcountry'] || null;
  } else if (proxy === '1') {
    // Le dernier élément est ajouté par notre proxy ; les précédents viennent du client.
    ip = headers['x-forwarded-for']?.split(',').at(-1).trim() || ip;
  }
  return { ip: ip.replace(/^::ffff:/, '').slice(0, 45), country: /^[A-Z]{2}$/.test(country) && country !== 'XX' ? country : null };
}

// Un appareil du même réseau que le serveur sort sur Internet avec la même IP publique que lui.
let cache = { until: 0, value: null };
export async function networkPublicIp() {
  if (cache.until > Date.now()) return cache.value;
  let value = null;
  try {
    const res = await fetch('https://one.one.one.one/cdn-cgi/trace', { signal: AbortSignal.timeout(4000) });
    const body = await res.text();
    const ip = body.match(/^ip=(.+)$/m)?.[1];
    if (res.ok && ip) value = { ip, country: body.match(/^loc=([A-Z]{2})$/m)?.[1] ?? null };
  } catch { /* hors ligne : on garde l'adresse locale */ }
  cache = { until: Date.now() + (value ? 5 * 60_000 : 30_000), value };
  return value;
}
