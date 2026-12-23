const circle = (cx, cy, r) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0-${2 * r} 0`;
const paths = {
  home: 'M3 11l9-7 9 7M5 9.5V20h14V9.5M10 20v-6h4v6',
  bed: `M3 5v14M3 16h18M21 19v-6a3 3 0 0 0-3-3h-7v6${circle(7, 12, 2)}`,
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  user: `${circle(12, 8, 4)}M4 21a8 8 0 0 1 16 0`,
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9.5C7.500 20 4 17 4 12V6zM9 12l2 2 4-4',
  pin: `M12 21.500s7-6.500 7-12a7 7 0 0 0-14 0c0 5.500 7 12 7 12z${circle(12, 9.5, 2.5)}`,
  phone: 'M8 2.500h8a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2zM11 18.500h2',
  tablet: 'M5.500 2.500h13a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2zM11 18.500h2',
  laptop: 'M5 4.500h14a1 1 0 0 1 1 1v10H4v-10a1 1 0 0 1 1-1zM2 19h20',
  globe: `${circle(12, 12, 9)}M3 12h18M12 3c5 5 5 13 0 18M12 3c-5 5-5 13 0 18`,
  wifi: 'M2.500 9a14 14 0 0 1 19 0M5.500 12.500a9.500 9.500 0 0 1 13 0M8.500 16a5 5 0 0 1 7 0M12 19.500h.01',
  flag: 'M5 21V4M5 4h13l-3 4.500 3 4.500H5',
  chip: 'M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4',
  memory: 'M3 8h18v8H3zM7 8v4M11 8v4M15 8v4M6 16v3M18 16v3',
  screen: 'M3 5h18v12H3zM9 21h6M12 17v4',
  layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',
  clock: `${circle(12, 12, 9)}M12 7v5l3 2`,
  chat: 'M4 5h16v11H10l-4 4v-4H4z',
  hash: 'M9 4L7 20M17 4l-2 16M4 9h16M3 15h16',
  speed: 'M4 18a9 9 0 1 1 16 0M12 14l4-5',
  code: 'M8 7l-5 5 5 5M16 7l5 5-5 5',
  lock: 'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
  refresh: 'M20 11a8 8 0 0 0-14-4.500L4 9M4 4v5h5M4 13a8 8 0 0 0 14 4.500L20 15M20 20v-5h-5',
  logout: 'M10 4H5v16h5M15 8l4 4-4 4M19 12H9',
  alert: 'M12 4l9.500 16h-19zM12 10v4M12 17h.01',
  check: 'M5 12.500l4.500 4.500L19 7.500',
  back: 'M15 5l-7 7 7 7',
  search: `${circle(11, 11, 7)}M16 16l5 5`,
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  map: 'M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14',
  menu: 'M4 7h16M4 12h16M4 17h16',
  external: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
};

export function icon(name, label) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  if (label) { svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', label); } else svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', paths[name]);
  svg.append(path);
  return svg;
}
// Remplit les éléments <… data-icon="nom"> du HTML.
for (const node of document.querySelectorAll('[data-icon]')) node.prepend(icon(node.dataset.icon));
