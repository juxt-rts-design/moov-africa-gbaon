import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

// Adresses de cette machine sur le réseau local, sans les réseaux internes de Docker.
export function lanAddresses() {
  return Object.entries(os.networkInterfaces())
    .filter(([name]) => !/^(docker|br-|veth|virbr)/.test(name))
    .flatMap(([, list]) => list)
    .filter((a) => a.family === 'IPv4' && !a.internal)
    .map((a) => a.address);
}

// Certificat de développement, créé au premier lancement. Les téléphones refusent de donner
// leur position sans HTTPS. En ligne, c'est le tunnel ou l'hébergeur qui fournit un vrai certificat.
export function loadCertificate(dir) {
  const key = path.join(dir, 'key.pem');
  const cert = path.join(dir, 'cert.pem');
  try {
    if (!fs.existsSync(cert) || !fs.existsSync(key)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const names = ['DNS:localhost', 'IP:127.0.0.1', ...lanAddresses().map((ip) => `IP:${ip}`)].join(',');
      execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '365', '-subj', '/CN=Hotel (developpement)',
        '-addext', `subjectAltName=${names}`, '-addext', 'extendedKeyUsage=serverAuth', '-keyout', key, '-out', cert], { stdio: 'pipe' });
      fs.chmodSync(key, 0o600);
    }
    return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
  } catch (e) {
    console.error(`HTTPS indisponible (${e.message.split('\n')[0]}) : les téléphones ne pourront pas donner leur position.`);
    return null;
  }
}
