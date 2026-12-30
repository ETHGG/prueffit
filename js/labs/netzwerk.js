// Network lab of the Werkstatt (since 2.24): simulation of layer 2 (cables, switches, VLANs) and layer 3
// (own mask, gateway, router, way back), DHCP, DNS and the Windows console. Pure functions, no DOM access.
//
// State (plain JSON):
//   { rows, next, given, nodes: [{ id, kind, name, x, y, fixed, … }], cables: [{ id, a: {n, p}, b: {n, p}, broken? }] }
//   pc/printer/server: cfg { dhcp, ip, prefix, gw, dns }; server also pool and dns { on, records: [{ name, ip }] }
//   switch: ports [{ trunk, vlan }] (8); router: ifs [{ port, vlan, ip, prefix, pool }], ports 0/1 = LAN 1/2, 2 = WAN

import { createSeededRandom } from '../questions.js';
import { int, pick, shuffle, prefixForHosts, usableHosts } from '../generator.js';

// ---------------------------------------------------------------- addresses

/** '192.168.1.10' → unsigned number, null if it is not an IPv4 address. */
export function toNum(text) {
  const m = typeof text === 'string' ? /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text.trim()) : null;
  const parts = m?.slice(1).map(Number);
  return parts && parts.every((p) => p <= 255) ? parts.reduce((n, p) => n * 256 + p, 0) : null;
}
export const toIp = (n) => [24, 16, 8, 0].map((b) => (n >>> b) & 255).join('.');
const maskOf = (prefix) => (prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0);
export const maskText = (prefix) => toIp(maskOf(prefix));
export const netOf = (n, prefix) => (n & maskOf(prefix)) >>> 0;
export const broadcastOf = (n, prefix) => (n | ~maskOf(prefix)) >>> 0;
const sameNet = (a, b, prefix) => netOf(a, prefix) === netOf(b, prefix);
const netText = (n, prefix) => `${toIp(netOf(n, prefix))}/${prefix}`;

/** '255.255.255.192', '/26' or '26' → { prefix } or { error }. */
export function parseMask(text) {
  const t = String(text ?? '').trim();
  const short = /^\/?(\d{1,2})$/.exec(t);
  if (short) {
    const p = Number(short[1]);
    return p >= 8 && p <= 30 ? { prefix: p } : { error: 'Hier gehen Präfixe von /8 bis /30. Ein /31 oder /32 lässt keinen Platz für normale Geräte.' };
  }
  const n = toNum(t);
  if (n === null) return { error: 'Das ist keine Subnetzmaske. Beispiel: 255.255.255.0 oder /24.' };
  const bits = n.toString(2).padStart(32, '0');
  if (/01/.test(bits)) return { error: `${toIp(n)} hat Lücken. Eine Maske besteht von links aus lauter Einsen und danach nur noch aus Nullen, zum Beispiel 255.255.255.192.` };
  const p = bits.lastIndexOf('1') + 1;
  return p >= 8 && p <= 30 ? { prefix: p } : { error: `${toIp(n)} ist /${p}. Hier gehen Masken von /8 bis /30.` };
}

const isPrefix = (p) => Number.isInteger(p) && p >= 8 && p <= 30;
const isPrivate = (n) => [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['169.254.0.0', 16]].some(([net, p]) => sameNet(n, toNum(net), p));

/** Why `ip`/`prefix` cannot be the address of a device, or null. */
export function hostError(ip, prefix) {
  const n = toNum(ip);
  if (n === null) return 'Das ist keine IPv4-Adresse: vier Zahlen von 0 bis 255 mit Punkten, zum Beispiel 192.168.1.20.';
  const first = Math.floor(n / 2 ** 24);
  if (first === 127) return '127.x.x.x ist Loopback: Damit meint jedes Gerät sich selbst.';
  if (first === 0 || first >= 224) return `Adressen, die mit ${first} beginnen, darf kein einzelnes Gerät haben.`;
  if (n === netOf(n, prefix)) return `${toIp(n)} ist mit /${prefix} die Netzadresse. Sie benennt das ganze Netz, kein Gerät darf sie haben.`;
  if (n === broadcastOf(n, prefix)) return `${toIp(n)} ist mit /${prefix} die Broadcastadresse. Sie geht an alle im Netz, kein Gerät darf sie haben.`;
  return null;
}

/** Checks an address form. `hard` problems are refused (like Windows does), the others are only warned about. */
export function checkHost({ ip, prefix, gw = '', dns = '' }) {
  const out = [];
  const bad = hostError(ip, prefix);
  if (bad) out.push({ field: 'ip', hard: true, text: bad });
  for (const [field, value, name] of [['gw', gw, 'Das Gateway'], ['dns', dns, 'Der DNS-Server']]) {
    if (value !== '' && toNum(value) === null) out.push({ field, hard: true, text: `${name} ist keine gültige IPv4-Adresse. Leer lassen ist erlaubt.` });
  }
  if (!out.length && gw !== '') {
    const g = toNum(gw);
    const n = toNum(ip);
    if (g === n) out.push({ field: 'gw', hard: false, text: 'Das Gateway ist die eigene Adresse. Dort muss der Router stehen.' });
    else if (!sameNet(g, n, prefix)) out.push({ field: 'gw', hard: false, text: `${toIp(g)} liegt außerhalb des eigenen Netzes ${netText(n, prefix)}. Das Gateway muss im eigenen Netz liegen, sonst kann das Gerät es nicht ansprechen.` });
  }
  return out;
}

/** Checks a DHCP range against the address of the device that hands it out. */
export function checkPool(pool, ip, prefix) {
  const out = [];
  const add = (field, text) => out.push({ field, hard: true, text });
  const from = toNum(pool.from);
  const to = toNum(pool.to);
  const own = toNum(ip);
  if (own === null) add('from', 'Das Gerät braucht erst selbst eine feste IP-Adresse, bevor es Adressen verteilen kann.');
  else if (from === null) add('from', 'Die erste Adresse des Bereichs fehlt oder ist ungültig.');
  else if (to === null) add('to', 'Die letzte Adresse des Bereichs fehlt oder ist ungültig.');
  else if (from > to) add('to', 'Die letzte Adresse darf nicht kleiner sein als die erste.');
  else if (!sameNet(from, own, prefix) || !sameNet(to, own, prefix)) add('from', `Der Bereich muss im Netz ${netText(own, prefix)} liegen, denn dort verteilt das Gerät die Adressen.`);
  else if (from === netOf(own, prefix)) add('from', `${toIp(from)} ist die Netzadresse. Beginne eine Adresse später.`);
  else if (to === broadcastOf(own, prefix)) add('to', `${toIp(to)} ist die Broadcastadresse. Höre eine Adresse früher auf.`);
  for (const [field, name] of [['gw', 'Das Gateway'], ['dns', 'Der DNS-Server']]) {
    if (pool[field] !== '' && toNum(pool[field]) === null) add(field, `${name} ist keine gültige IPv4-Adresse.`);
  }
  return out;
}

// ---------------------------------------------------------------- devices and cables

export const KINDS = Object.freeze({ pc: 'PC', printer: 'Drucker', server: 'Server', switch: 'Switch', router: 'Router', internet: 'Internet-Anschluss' });
export const COLS = 3;
export const WAN = 2;
const SWITCH_PORTS = 8;
export const MAX_IFS = 8;
export const MAX_RECORDS = 12;
const PUBLIC_DNS = '9.9.9.9';
export const PUBLIC_NAME = 'www.beispiel.de';
const PUBLIC_IP = '203.0.113.10';
const PROVIDER_IP = '198.51.100.1';
/** The domain that a DNS server of the company answers for itself. */
const ZONE = 'firma.internal';
const PUBLIC = [{ name: PUBLIC_NAME, ip: PUBLIC_IP }, { name: 'dns9.quad9.net', ip: PUBLIC_DNS }];

const noPool = () => ({ on: false, from: '', to: '', gw: '', dns: '' });
const isHost = (n) => n.kind === 'pc' || n.kind === 'printer' || n.kind === 'server';

function makeNode(kind, id, name, x, y) {
  const n = { id, kind, name, x, y, fixed: false };
  if (isHost(n)) n.cfg = { dhcp: kind !== 'server', ip: '', prefix: 24, gw: '', dns: '' };
  if (kind === 'server') { n.pool = noPool(); n.dns = { on: false, records: [] }; }
  if (kind === 'switch') n.ports = Array.from({ length: SWITCH_PORTS }, () => ({ trunk: false, vlan: 1 }));
  if (kind === 'router') n.ifs = [0, 1].map((port) => ({ port, vlan: null, ip: '', prefix: 24, pool: noPool() }));
  return n;
}

export const nodeById = (state, id) => state.nodes.find((n) => n.id === id) ?? null;
export const cablesOf = (state, id) => state.cables.filter((c) => c.a.n === id || c.b.n === id);
export const cableBetween = (state, a, b) => state.cables.find((c) => (c.a.n === a && c.b.n === b) || (c.a.n === b && c.b.n === a)) ?? null;
export const portName = (node, port) => (node.kind === 'switch' ? `Port ${port + 1}` : node.kind === 'router' ? (port === WAN ? 'WAN' : `LAN ${port + 1}`) : 'Netzwerkbuchse');

function freePort(state, node, peer) {
  const used = new Set(cablesOf(state, node.id).map((c) => (c.a.n === node.id ? c.a.p : c.b.p)));
  const list = node.kind === 'switch' ? node.ports.map((_, i) => i) : node.kind === 'router' ? (peer.kind === 'internet' ? [WAN] : [0, 1]) : [0];
  return list.find((p) => !used.has(p)) ?? null;
}

/** Why no cable fits between two devices, or null. */
export function cableProblem(state, a, b) {
  const [x, y] = [nodeById(state, a), nodeById(state, b)];
  if (!x || !y || a === b) return 'Ein Kabel braucht zwei verschiedene Geräte.';
  if (cableBetween(state, a, b)) return 'Zwischen diesen Geräten steckt schon ein Kabel.';
  if ((x.kind === 'internet') !== (y.kind === 'internet') && x.kind !== 'router' && y.kind !== 'router') return 'An den Internet-Anschluss gehört der Router. Er verbindet dein Netz mit dem Provider.';
  if (x.kind === 'internet' && y.kind === 'internet') return 'Zwei Internet-Anschlüsse kann man nicht verbinden.';
  for (const [n, peer] of [[x, y], [y, x]]) {
    if (freePort(state, n, peer) === null) return `${n.name}: Es ist kein passender Anschluss frei.${isHost(n) ? ' Ein PC, Drucker oder Server hat hier nur eine Netzwerkbuchse. Mehrere Geräte verbindet ein Switch.' : ''}`;
  }
  return null;
}

function plug(state, a, b, broken = false) {
  if (cableProblem(state, a, b)) return state;
  const [x, y] = [nodeById(state, a), nodeById(state, b)];
  const cable = { id: `k${state.next}`, a: { n: a, p: freePort(state, x, y) }, b: { n: b, p: freePort(state, y, x) }, ...(broken ? { broken: true } : {}) };
  return { ...state, next: state.next + 1, cables: [...state.cables, cable] };
}

// ---------------------------------------------------------------- actions

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function patch(state, node, change) {
  const next = { ...node, ...change };
  return same(next, node) ? state : { ...state, nodes: state.nodes.map((n) => (n === node ? next : n)) };
}
const isShort = (v) => typeof v === 'string' && v.length <= 15 && /^[0-9.]*$/.test(v);
const isVlan = (v) => Number.isInteger(v) && v >= 1 && v <= 4094;
const canon = (v) => (toNum(v) === null ? v : toIp(toNum(v)));
const freeCell = (state, x, y) => Number.isInteger(x) && Number.isInteger(y) && x >= 0 && x < COLS && y >= 0 && y < state.rows && !state.nodes.some((n) => n.x === x && n.y === y);
const readPool = (p) => (p && typeof p === 'object' && ['from', 'to', 'gw', 'dns'].every((k) => isShort(p[k]))
  ? { on: p.on === true, from: canon(p.from), to: canon(p.to), gw: canon(p.gw), dns: canon(p.dns) } : null);
// A last part made of digits only is never a name, so a mistyped address is none.
const looksLikeName = (v) => /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(v) && !/(^|\.)\d+$/.test(v);
export const isName = (v) => typeof v === 'string' && v.length <= 60 && looksLikeName(v);

const ACTIONS = {
  add(state, { kind, x, y }) {
    if (typeof kind !== 'string' || !Object.hasOwn(KINDS, kind) || !freeCell(state, x, y)) return state;
    const label = kind === 'internet' ? 'Internet' : KINDS[kind];
    let nr = 1;
    while (state.nodes.some((n) => n.name === `${label} ${nr}`)) nr += 1;
    return { ...state, next: state.next + 1, nodes: [...state.nodes, makeNode(kind, `n${state.next}`, `${label} ${nr}`, x, y)] };
  },
  remove(state, { node }) {
    const n = nodeById(state, node);
    if (!n || n.fixed) return state;
    return { ...state, nodes: state.nodes.filter((m) => m !== n), cables: state.cables.filter((c) => c.a.n !== n.id && c.b.n !== n.id) };
  },
  move(state, { node, x, y }) {
    const n = nodeById(state, node);
    return n && freeCell(state, x, y) ? patch(state, n, { x, y }) : state;
  },
  connect: (state, { a, b }) => plug(state, a, b),
  disconnect(state, { cable }) {
    const cables = state.cables.filter((c) => c.id !== cable);
    return cables.length === state.cables.length ? state : { ...state, cables };
  },
  ip(state, { node, dhcp, ip, prefix, gw, dns }) {
    const n = nodeById(state, node);
    if (!n || !isHost(n)) return state;
    if (dhcp === true) return patch(state, n, { cfg: { ...n.cfg, dhcp: true } });
    if (!isPrefix(prefix) || ![ip, gw, dns].every(isShort) || checkHost({ ip, prefix, gw, dns }).some((e) => e.hard)) return state;
    return patch(state, n, { cfg: { dhcp: false, ip: canon(ip), prefix, gw: canon(gw), dns: canon(dns) } });
  },
  port(state, { node, port, trunk, vlan }) {
    const n = nodeById(state, node);
    if (n?.kind !== 'switch' || !Number.isInteger(port) || !n.ports[port]) return state;
    if (trunk !== true && !isVlan(vlan)) return state;
    const next = trunk === true ? { trunk: true, vlan: 1 } : { trunk: false, vlan };
    return patch(state, n, { ports: n.ports.map((p, i) => (i === port ? next : p)) });
  },
  iface(state, { node, i, ip, prefix, pool }) {
    const n = nodeById(state, node);
    const p = readPool(pool);
    if (n?.kind !== 'router' || !Number.isInteger(i) || !n.ifs[i] || !p || !isShort(ip) || !isPrefix(prefix)) return state;
    if (ip !== '' && hostError(ip, prefix)) return state;
    if (p.on && checkPool(p, ip, prefix).length) return state;
    return patch(state, n, { ifs: n.ifs.map((f, k) => (k === i ? { ...f, ip: canon(ip), prefix, pool: p } : f)) });
  },
  subif(state, { node, port, vlan }) {
    const n = nodeById(state, node);
    if (n?.kind !== 'router' || (port !== 0 && port !== 1) || !isVlan(vlan) || vlan === 1 || n.ifs.length >= MAX_IFS || n.ifs.some((f) => f.port === port && f.vlan === vlan)) return state;
    return patch(state, n, { ifs: [...n.ifs, { port, vlan, ip: '', prefix: 24, pool: noPool() }] });
  },
  subdel(state, { node, i }) {
    const n = nodeById(state, node);
    if (n?.kind !== 'router' || !Number.isInteger(i) || !n.ifs[i] || n.ifs[i].vlan === null) return state;
    return patch(state, n, { ifs: n.ifs.filter((_, k) => k !== i) });
  },
  pool(state, { node, pool }) {
    const n = nodeById(state, node);
    const p = readPool(pool);
    if (n?.kind !== 'server' || !p || (p.on && checkPool(p, n.cfg.dhcp ? '' : n.cfg.ip, n.cfg.prefix).length)) return state;
    return patch(state, n, { pool: p });
  },
  dns(state, { node, on }) {
    const n = nodeById(state, node);
    return n?.kind === 'server' && typeof on === 'boolean' ? patch(state, n, { dns: { ...n.dns, on } }) : state;
  },
  record(state, { node, name, ip }) {
    const n = nodeById(state, node);
    if (n?.kind !== 'server' || !isName(name) || (ip !== '' && toNum(ip) === null)) return state;
    const old = n.dns.records;
    const at = old.findIndex((r) => r.name === name);
    let records;
    if (ip === '') records = old.filter((r) => r.name !== name);
    else if (at >= 0) records = old.map((r, k) => (k === at ? { name, ip: canon(ip) } : r));
    else if (old.length < MAX_RECORDS) records = [...old, { name, ip: canon(ip) }];
    else return state;
    return patch(state, n, { dns: { ...n.dns, records } });
  },
  /** A ping that was sent. Changes something only where the order asks for one (`sent` is false) and an answer came back. */
  ping(state, { a, b }) {
    return state.sent === false && [a, b].every((id) => nodeById(state, id)?.fixed) && pingNodes(state, a, b).ok ? { ...state, sent: true } : state;
  },
};

function apply(state, action) {
  if (!action || typeof action !== 'object' || typeof action.type !== 'string' || !Object.hasOwn(ACTIONS, action.type)) return state;
  return ACTIONS[action.type](state, action);
}

// ---------------------------------------------------------------- the network as it works right now

const key = (node, port, vlan) => `${node}:${port}:${vlan ?? ''}`;

/** Self-assigned address 169.254.1.0 to 169.254.254.255, always the same for a device. */
function apipa(id) {
  let hash = 7;
  for (const c of id) hash = (hash * 131 + c.charCodeAt(0) * 977) % 65024;
  return toNum('169.254.1.0') + hash;
}

const worlds = new WeakMap();

/** Everything derived from a state: links, interfaces with their effective addresses, segments. */
function world(state) {
  if (worlds.has(state)) return worlds.get(state);
  const nodes = new Map(state.nodes.map((n) => [n.id, n]));
  const links = new Map();
  for (const c of state.cables) {
    if (c.broken) continue;
    links.set(`${c.a.n}:${c.a.p}`, c.b);
    links.set(`${c.b.n}:${c.b.p}`, c.a);
  }
  const ifaces = new Map();
  for (const n of state.nodes) {
    if (isHost(n)) {
      const { dhcp, ip, prefix, gw, dns } = n.cfg;
      ifaces.set(key(n.id, 0), { node: n.id, port: 0, vlan: null, dhcp, via: dhcp ? null : 'static', ip: dhcp ? null : toNum(ip), prefix, gw: dhcp ? null : toNum(gw), dns: dhcp ? null : toNum(dns), pool: n.pool ?? null });
    } else if (n.kind === 'router') {
      for (const f of n.ifs) ifaces.set(key(n.id, f.port, f.vlan), { node: n.id, port: f.port, vlan: f.vlan, via: 'static', ip: toNum(f.ip), prefix: f.prefix, gw: null, dns: null, pool: f.pool });
    }
  }
  const w = { state, nodes, links, ifaces, segments: new Map(), trips: new Map(), problems: null };
  worlds.set(state, w);
  for (const i of ifaces.values()) if (i.dhcp) lease(w, i);
  return w;
}

const ifacesOf = (w, id) => [...w.ifaces.values()].filter((i) => i.node === id);
const isUp = (w, i) => w.links.has(`${i.node}:${i.port}`);
/** Device name in a sentence: 'N' at the start, 'n' inside, 'd' dative; single words get their article. */
function nameOf(w, id, form = 'N') {
  const name = w.nodes.get(id)?.name ?? 'Gerät';
  if (name.includes(' ')) return name;
  const it = name === 'Internet' || name === 'Gerät';
  return `${{ N: it ? 'Das' : 'Der', n: it ? 'das' : 'der', d: 'dem' }[form]} ${name}`;
}
/** 'beim Drucker', 'bei PC Lager'. */
const zu = (w, id) => `zu ${nameOf(w, id, 'd')}`.replace('zu dem ', 'zum ');
const at = (w, id, b = 'b') => `${b}ei ${nameOf(w, id, 'd')}`.replace('ei dem ', 'eim ');

/**
 * Broadcast domain of an interface: all interfaces its frames reach, with the way there. Untagged frames
 * belong to the VLAN of the access port (on a trunk to VLAN 1); access ports drop tagged frames.
 */
function segment(w, iface) {
  const id = key(iface.node, iface.port, iface.vlan);
  if (w.segments.has(id)) return w.segments.get(id);
  const out = [];
  const seen = new Set();
  const queue = [{ node: iface.node, port: iface.port, tag: iface.vlan, path: [iface.node] }];
  while (queue.length) {
    const at = queue.shift();
    const peer = w.links.get(`${at.node}:${at.port}`);
    if (!peer) continue;
    const path = [...at.path, peer.n];
    const node = w.nodes.get(peer.n);
    if (node.kind !== 'switch') {
      const hit = w.ifaces.get(key(peer.n, peer.p, at.tag));
      if (hit && hit !== iface) out.push({ iface: hit, path });
      continue;
    }
    const inPort = node.ports[peer.p];
    if (!inPort.trunk && at.tag !== null) continue;
    const vlan = inPort.trunk ? at.tag ?? 1 : inPort.vlan;
    if (seen.has(`${node.id}:${vlan}`)) continue;
    seen.add(`${node.id}:${vlan}`);
    node.ports.forEach((p, i) => {
      if (i === peer.p || (!p.trunk && p.vlan !== vlan)) return;
      queue.push({ node: node.id, port: i, tag: p.trunk && vlan !== 1 ? vlan : null, path });
    });
  }
  w.segments.set(id, out);
  return out;
}

const poolWorks = (i) => i.pool?.on && !i.dhcp && i.ip !== null && !checkPool(i.pool, toIp(i.ip), i.prefix).length;

/** DHCP for one client: first server in the broadcast domain with a free address, first address nobody there uses; else 169.254.x.x. */
function lease(w, i) {
  if (!isUp(w, i)) return;
  const near = segment(w, i);
  const servers = near.filter((s) => poolWorks(s.iface));
  const used = new Set(near.map((s) => s.iface.ip));
  i.offer = servers.length ? 'full' : 'none';
  for (const { iface: s } of servers) {
    for (let ip = toNum(s.pool.from); ip <= toNum(s.pool.to); ip += 1) {
      if (used.has(ip)) continue;
      const router = w.nodes.get(s.node).kind === 'router';
      Object.assign(i, { via: 'dhcp', offer: 'ok', from: s.ip, ip, prefix: s.prefix, gw: toNum(s.pool.gw) ?? (router ? s.ip : null), dns: toNum(s.pool.dns) });
      return;
    }
  }
  Object.assign(i, { via: 'apipa', ip: apipa(i.node), prefix: 16 });
}

function arp(w, iface, ip) {
  const near = segment(w, iface);
  const hits = near.filter((s) => s.iface.ip === ip);
  // A router first: with a double gateway address the way through the router is the one that works at times.
  const hit = hits.find((s) => w.first?.includes(s.iface.node)) ?? hits.find((s) => w.nodes.get(s.iface.node).kind === 'router') ?? hits[0] ?? null;
  return { hit, dup: hits.length > 1 ? ip : null, flood: near.map((s) => s.path) };
}

/** One way from a device to an address: { ok, node, path, routers } or { ok: false, reason, at, path, flood? }. */
function send(w, id, dst) {
  const own = ifacesOf(w, id);
  // Without a link Windows takes the address off the adapter, so not even the own address answers.
  if (own.some((i) => i.ip === dst && isUp(w, i))) return { ok: true, node: id, path: [id], routers: [], dup: null };
  if (w.nodes.get(id).kind === 'router') return route(w, id, dst, { path: [id], routers: [], dup: null });
  const [i] = own;
  const fail = (reason, extra = {}) => ({ ok: false, reason, at: id, dst, path: [id], routers: [], iface: i, dup: null, ...extra });
  if (!isUp(w, i)) return fail('nolink');
  if (i.ip === null) return fail('noip');
  if (dst < 2 ** 24 || dst >= 224 * 2 ** 24) return fail('special');
  const local = sameNet(i.ip, dst, i.prefix);
  if (!local && i.gw === null) return fail('nogw');
  if (!local && !sameNet(i.ip, i.gw, i.prefix)) return fail('gwout');
  if (!local && i.gw === i.ip) return fail('gwself'); // it would hand the packet to itself, even if the router has this address, too
  const { hit, dup, flood } = arp(w, i, local ? dst : i.gw);
  if (!hit) return fail(local ? 'arp' : 'gwarp', { flood });
  if (local) return { ok: true, node: hit.iface.node, path: hit.path, routers: [], dup };
  if (w.nodes.get(hit.iface.node).kind !== 'router') return fail('notrouter', { at: hit.iface.node, path: hit.path, dup });
  return route(w, hit.iface.node, dst, { path: hit.path, routers: [{ node: hit.iface.node, ip: hit.iface.ip }], dup });
}

function route(w, id, dst, { path, routers, dup }) {
  const own = ifacesOf(w, id);
  if (own.some((i) => i.ip === dst)) return { ok: true, node: id, path, routers: routers.slice(0, -1), dup };
  const fail = (reason, extra = {}) => ({ ok: false, reason, at: id, dst, path, routers, dup, ...extra });
  const [out] = own.filter((i) => i.ip !== null && isUp(w, i) && sameNet(i.ip, dst, i.prefix)).sort((a, b) => b.prefix - a.prefix);
  if (out) {
    const found = arp(w, out, dst);
    if (!found.hit) return fail('rarp', { iface: out, flood: found.flood });
    return { ok: true, node: found.hit.iface.node, path: [...path, ...found.hit.path.slice(1)], routers, dup: dup ?? found.dup };
  }
  const wan = w.links.get(`${id}:${WAN}`);
  if (!wan) return fail('noroute');
  if (dst === toNum(PROVIDER_IP) || PUBLIC.some((p) => toNum(p.ip) === dst)) return { ok: true, node: wan.n, path: [...path, wan.n], routers, dup };
  return fail(isPrivate(dst) ? 'private' : 'nohost', { at: wan.n, path: [...path, wan.n] });
}

/**
 * Ping: way there and way back. `kind`: ok, flaky (double address), general (nothing sent), unreach / netunreach
 * (`by` reports it), timeout.
 */
function roundtrip(w, id, dst) {
  const trip = `${id} ${dst}`;
  if (!w.trips.has(trip)) {
    let res = measure(w, id, dst);
    // With a double address it works at times if it works with one of the owners, whichever is asked first.
    const twins = res.ok || res.kind === 'flaky' ? [] : [...w.ifaces.values()].filter((i) => i.ip !== null && [res.there.dup, res.back?.dup].includes(i.ip));
    for (const { node } of twins) {
      const other = withFirst(w, [id, node], () => measure(w, id, dst));
      if (other.kind === 'flaky') { res = other; break; }
    }
    w.trips.set(trip, res);
  }
  return w.trips.get(trip);
}

/** Runs `fn` while ARP finds these devices first if they share an address with others. */
function withFirst(w, first, fn) {
  w.first = first;
  try { return fn(); } finally { w.first = null; }
}

function measure(w, id, dst) {
  if (Math.floor(dst / 2 ** 24) === 127) { // loopback needs neither a cable nor an address
    const self = { ok: true, node: id, path: [id], routers: [], dup: null };
    return { from: id, dst, srcIp: dst, there: self, back: self, by: null, ok: true, kind: 'ok' };
  }
  const own = ifacesOf(w, id);
  const srcIp = (own.find((i) => i.ip !== null && isUp(w, i) && sameNet(i.ip, dst, i.prefix)) ?? own.find((i) => i.ip !== null))?.ip ?? null;
  const there = send(w, id, dst);
  const res = { from: id, dst, srcIp, there, back: null, by: null, ok: false };
  if (!there.ok) {
    const { reason } = there;
    if (['nolink', 'noip', 'nogw', 'special'].includes(reason)) return { ...res, kind: 'general' };
    if (['arp', 'gwarp', 'gwout', 'gwself'].includes(reason)) return { ...res, kind: 'unreach', by: srcIp };
    // The router's error message must find its way back, too.
    if (['rarp', 'noroute'].includes(reason) && there.routers.length && send(w, there.at, srcIp).node === id) {
      return { ...res, kind: reason === 'rarp' ? 'unreach' : 'netunreach', by: there.routers.at(-1).ip };
    }
    return { ...res, kind: 'timeout' };
  }
  if (there.node === id) return { ...res, ok: true, kind: 'ok', back: there };
  let back;
  if (w.nodes.get(there.node).kind === 'internet') {
    const router = there.path.at(-2); // NAT: the answer goes to the router, which passes it on
    back = router === id ? { ok: true, node: id, path: [id], routers: [], dup: null } : send(w, router, srcIp);
    back = { ...back, path: [there.node, ...back.path] };
  } else back = send(w, there.node, srcIp);
  const ok = back.ok && back.node === id; // else another device has the sender's address
  const dup = there.dup ?? back.dup;
  if (ok && dup !== null) return { ...res, back, kind: 'flaky', dupIp: dup };
  return { ...res, back, ok, kind: ok ? 'ok' : 'timeout' };
}

/** Round trip to the internet itself: a device of the own network that was given this address does not count. */
function online(w, id) {
  const r = roundtrip(w, id, toNum(PUBLIC_DNS));
  return (r.ok || r.kind === 'flaky') && w.nodes.get(r.there.node).kind !== 'internet' ? { ...r, ok: false, kind: 'local' } : r;
}

/** The DNS server that answers at `dns`: with a double address the real one, whichever comes first in the ARP table. */
function dnsNode(w, trip) {
  const twins = trip.dupIp === trip.dst ? [...w.nodes.values()].filter((n) => n.kind === 'server' && n.dns.on && ifacesOf(w, n.id).some((i) => i.ip === trip.dst)) : [];
  return twins.find((n) => withFirst(w, [trip.from], () => send(w, n.id, trip.srcIp)).node === trip.from) ?? w.nodes.get(trip.there.node);
}

/** DNS lookup by a device: { ip } (with `shaky`: a trip that works at times only) or { error: 'nodns' | 'timeout' | 'noservice' | 'servfail' | 'unknown' }. */
function resolve(w, id, name, server = undefined) {
  const n = String(name).toLowerCase().replace(/\.$/, '');
  const dns = server ?? ifacesOf(w, id)[0]?.dns ?? null;
  if (dns === null) return { error: 'nodns', dns };
  const trip = roundtrip(w, id, dns);
  if (!trip.ok && trip.kind !== 'flaky') return { error: 'timeout', dns, trip };
  const node = dnsNode(w, trip);
  const shaky = trip.ok ? null : trip;
  const known = (list) => list.find((r) => r.name === n)?.ip ?? null;
  const open = PUBLIC.some((p) => p.name === n);
  if (node.kind === 'internet' && dns === toNum(PUBLIC_DNS)) return known(PUBLIC) ? { dns, ip: toNum(known(PUBLIC)), open, shaky } : { error: 'unknown', dns };
  if (node.kind !== 'server' || !node.dns.on) return { error: 'noservice', dns, node: node.id, trip };
  const mine = known(node.dns.records);
  if (mine) return { dns, ip: toNum(mine), open: false, shaky };
  if (n === ZONE || n.endsWith(`.${ZONE}`)) return { error: 'unknown', dns };
  // Not its own zone: the server asks the DNS server on the internet.
  const up = online(w, node.id);
  if (!up.ok && up.kind !== 'flaky') return { error: 'servfail', dns, node: node.id, shaky, trip: up };
  return open ? { dns, ip: toNum(known(PUBLIC)), open, shaky: shaky ?? (up.ok ? null : up) } : { error: 'unknown', dns };
}

// ---------------------------------------------------------------- explanations

const ifText = (i) => (i.vlan === null ? `LAN ${i.port + 1}` : `${i.port ? 'LAN 2, ' : ''}VLAN ${i.vlan}`);

/** Where a wrong gateway has to be changed: a device on DHCP has no field for it. */
const fromDhcp = (i) => (i.via === 'dhcp' ? ' Die Werte kommen vom DHCP-Server, dort musst du sie ändern.' : '');

/** Why a device has an address from 169.254: neither its gateway nor its mask is what has to be repaired. */
const emergency = (w, i) => `${nameOf(w, i.node)} hat nur die Notadresse ${toIp(i.ip)}, weil ${i.offer === 'full' ? 'im Bereich des DHCP-Servers keine Adresse mehr frei ist' : 'kein DHCP-Server antwortet'}.`;

function explainWay(w, r) {
  const [where, why] = wayText(w, r);
  const target = [...w.ifaces.values()].find((x) => x.ip === r.dst && x.via === 'apipa');
  return [where, target && !['nolink', 'noip'].includes(r.reason) ? `${why} ${emergency(w, target)}` : why];
}

function wayText(w, r) {
  const [me, inside] = [nameOf(w, r.at), nameOf(w, r.at, 'n')];
  const dst = toIp(r.dst);
  const i = r.iface;
  const net = i && i.ip !== null ? netText(i.ip, i.prefix) : '';
  const elsewhere = [...w.ifaces.values()].find((x) => x.ip === r.dst);
  // Another interface of the same device is on this wire: ARP asks for one address, and that one belongs to its other side.
  const side = elsewhere && i && segment(w, i).some((x) => x.iface.node === elsewhere.node);
  const apart = side ? `${dst} gehört ${zu(w, elsewhere.node)}, aber zu einer anderen Schnittstelle (${ifText(elsewhere)}). An dieser Seite antwortet er auf die Frage nach ihr nicht.` : elsewhere ? `${nameOf(w, elsewhere.node)} hat diese Adresse, liegt aber nicht in derselben Broadcast-Domäne (Kabel, VLAN oder ein Router dazwischen).` : '';
  // The router that chose the way: an interface without a link does not count for it.
  const router = w.nodes.get(r.at).kind === 'internet' ? r.path.at(-2) : r.at;
  const idle = ifacesOf(w, router).find((x) => x.ip !== null && !isUp(w, x) && sameNet(x.ip, r.dst, x.prefix));
  const noWay = idle ? `${nameOf(w, router)} hat zwar ${ifText(idle)} in diesem Netz, dort leuchtet aber keine Link-Lampe. Ohne Link gilt dieser Weg nicht.` : '';
  const edge = i && i.ip !== null && ['arp', 'rarp'].includes(r.reason) ? { [netOf(i.ip, i.prefix)]: 'Netzadresse', [broadcastOf(i.ip, i.prefix)]: 'Broadcastadresse' }[r.dst] : null;
  if (edge && !elsewhere) return [`${dst} gehört keinem einzelnen Gerät.`, `Das ist die ${edge} des Netzes ${net}. Nimm die Adresse eines Geräts.`];
  const other = r.reason === 'rarp' && elsewhere ? ifacesOf(w, r.at).find((x) => x !== i && x.ip !== null && sameNet(x.ip, r.dst, x.prefix)) : null;
  if (other) return [`${me} sucht ${dst} auf der falschen Seite.`, `${ifText(i)} und ${ifText(other)} am Router liegen im selben Netz. ${me} fragt nur an ${ifText(i)} nach ${dst}. Jede Schnittstelle braucht ein eigenes Netz.`];
  switch (r.reason) {
    case 'special': return [`${dst} gehört keinem einzelnen Gerät.`, 'Adressen, die mit 0 oder mit 224 und mehr beginnen, sind für besondere Zwecke reserviert. Nimm die Adresse eines Geräts.'];
    case 'nolink': return [`${me} hat keine Verbindung. Die Link-Lampe ist aus.`, `Schicht 1 fehlt: ${at(w, r.at, 'B')} steckt kein Kabel oder das Kabel ist defekt.`];
    case 'noip': return [`${me} hat keine IP-Adresse und kann nichts senden.`, 'Ohne eigene Adresse kann ein Gerät weder senden noch eine Antwort bekommen.'];
    case 'nogw': return [`${me} schickt das Paket gar nicht los.`, `${dst} liegt nicht im eigenen Netz ${net}. ${i.via === 'apipa' ? `${emergency(w, i)} Damit fehlt auch das Standardgateway für fremde Netze.` : `Für fremde Netze braucht ${inside} ein Standardgateway, es ist aber keins eingetragen.${fromDhcp(i)}`}`];
    case 'gwout': return [`${me} schickt das Paket gar nicht los.`, `${dst} liegt nicht im eigenen Netz ${net}. Das eingetragene Gateway ${toIp(i.gw)} liegt aber auch nicht darin, also ist es nicht direkt ansprechbar.${fromDhcp(i)}`];
    case 'arp': return [`${me} fragt im eigenen Netz nach ${dst}, aber niemand antwortet.`, `${me} rechnet mit seiner Maske: ${dst} liegt im eigenen Netz ${net}. Also fragt das Gerät per ARP-Broadcast direkt danach. ${apart || 'In dieser Broadcast-Domäne hat kein Gerät diese Adresse.'}`];
    case 'gwself': return [`${me} schickt das Paket gar nicht los.`, `${me} hat ${i.via === 'dhcp' ? 'die eigene Adresse als Gateway bekommen' : 'sich selbst als Gateway eingetragen'}. ${dst} liegt nicht im eigenen Netz ${net}. ${toIp(i.gw)} ist die eigene Adresse, also verlässt das Paket das Gerät nie. Als Gateway gehört hier die Adresse des Routers hin.${fromDhcp(i)}`];
    case 'gwarp': return [`${me} kommt nicht aus dem eigenen Netz heraus. Auf die Anfrage antwortet niemand.`, `${dst} liegt nicht im eigenen Netz ${net}, darum soll das Paket zum Gateway ${toIp(i.gw)}. Unter dieser Adresse ist in seiner Broadcast-Domäne aber kein Gerät zu finden.`];
    case 'notrouter': return [`Das Paket landet ${at(w, r.at)} und bleibt dort liegen.`, `${me} hat genau die Adresse, die beim Absender als Gateway eingetragen ist. Es ist aber kein Router und leitet nichts weiter.`];
    case 'rarp': return [`${me} fragt im Zielnetz nach ${dst}, aber niemand antwortet.`, `${me} hat eine Schnittstelle im Netz ${net}. In dieser Broadcast-Domäne meldet sich aber kein Gerät mit ${dst}.${apart && ` ${apart}`}`];
    case 'noroute': return [`${me} kennt keinen Weg zu ${dst}.`, noWay ? `${noWay} Eine Verbindung zum Internet gibt es auch nicht.` : `${me} hat keine Schnittstelle in diesem Netz und auch keine Verbindung zum Internet.`];
    case 'private': return ['Das Paket geht zum Provider und wird dort verworfen.', `${dst} ist keine öffentliche Adresse. ${noWay ? `${noWay} Das Paket geht deshalb` : 'Der Router hat keine Schnittstelle in diesem Netz und schickt das Paket'} über die Standardroute ins Internet, dort werden solche Adressen nicht weitergeleitet.`];
    default: if (elsewhere) return [`Im Internet antwortet niemand unter ${dst}.`, `${nameOf(w, elsewhere.node)} hat zwar diese Adresse. Für den Absender liegt sie aber in einem fremden Netz. ${noWay ? `${noWay} Deshalb geht das Paket` : 'Der Router hat keine Schnittstelle in diesem Netz und schickt das Paket'} ins Internet. Prüfe Adresse und Maske ${elsewhere.node === r.path[0] ? 'des Absenders' : `von ${nameOf(w, elsewhere.node, 'd')}`.replace('von dem', 'vom')}.`];
      return [`Im Internet antwortet niemand unter ${dst}.`, `Der Weg bis zum Provider stimmt, aber unter ${dst} gibt es kein Gerät. In diesem Labor antworten im Internet nur der Provider-Router, ${PUBLIC_DNS} und ${PUBLIC_NAME}.`];
  }
}

/** { where, why } of a ping: `where` says what happened, `why` names the cause. */
function explain(w, r) {
  if (r.kind === 'flaky') return { where: 'Mal kommt eine Antwort, mal nicht.', why: `Die Adresse ${toIp(r.dupIp)} gibt es doppelt. In den ARP-Tabellen steht abwechselnd die MAC-Adresse des einen und des anderen Geräts.` };
  if (r.kind === 'local') return { where: 'Die Antwort kam nicht aus dem Internet.', why: `Unter ${toIp(r.dst)} antwortet ${nameOf(w, r.there.node, 'n')} und nicht das Internet.` };
  if (r.ok) return { where: 'Hin und zurück alles in Ordnung.', why: null };
  if (!r.there.ok) {
    const [where, why] = explainWay(w, r.there);
    return { where, why };
  }
  if (r.back.ok) return { where: `Das Paket kommt ${at(w, r.there.node)} an, aber die Antwort landet ${at(w, r.back.node)}.`, why: `Auch ${nameOf(w, r.back.node, 'n')} hat die Adresse ${toIp(r.srcIp)}. Jede Adresse darf es nur einmal geben.` };
  const [, why] = explainWay(w, r.back);
  return { where: `Das Paket kommt ${at(w, r.there.node)} an, aber die Antwort findet nicht zurück.`, why: `Auch der Rückweg muss stimmen. ${why}` };
}

/** What was typed is neither an address nor a name: say so instead of blaming the DNS server. Else ''. */
function noTarget(text) {
  if (/^([\da-f]{2}[:-]){5}[\da-f]{2}$/i.test(text)) return `${text} ist eine MAC-Adresse. Dieser Befehl braucht eine IP-Adresse oder einen Namen.`;
  if (toNum(text) !== null || looksLikeName(text.toLowerCase().replace(/\.$/, ''))) return '';
  if (/^[\da-f.]*:[\da-f.]*:[\da-f:.]*(%\w+)?$/i.test(text)) return `${text} sieht aus wie eine IPv6-Adresse. Dieses Labor rechnet nur mit IPv4.`;
  if (/^[\d.,:/-]+$/.test(text)) return `${text} ist keine gültige IPv4-Adresse. Sie braucht vier Zahlen von 0 bis 255 mit Punkten dazwischen und sonst nichts.`;
  return `${text} ist hier weder eine IPv4-Adresse noch ein Name. Ein Name besteht aus Buchstaben ohne Umlaute, Ziffern, Bindestrichen und Punkten. Zwischen den Punkten steht immer etwas, kein Teil beginnt oder endet mit einem Bindestrich, und der letzte besteht nicht nur aus Ziffern.`;
}

/** `asked`: the learner named the server in the command, the device may use another one. */
function explainName(w, id, typed, r, asked = false) {
  const name = typed.replace(/\.$/, ''); // „a.“ would leave a full stop in the middle of the sentence
  const server = r.dns === null ? '' : toIp(r.dns);
  if (r.shaky && !r.error) return shakyText(w, r);
  const which = `Der ${asked ? 'gefragte' : 'eingetragene'} DNS-Server ${server}`;
  switch (r.error) {
    case 'nodns': {
      const [i] = ifacesOf(w, id);
      if (i?.dhcp) return `${nameOf(w, id)} bekommt Adresse und DNS-Server per DHCP. ${!isUp(w, i) ? `Dort ist aber die Link-Lampe aus, also kommt nichts an.` : i.via === 'dhcp' ? 'Der DHCP-Server hat aber keinen DNS-Server mitgeteilt.' : i.offer === 'full' ? 'Im Bereich des DHCP-Servers ist aber keine Adresse mehr frei.' : 'Es hat aber kein DHCP-Server geantwortet.'}`;
      return `${at(w, id, 'B')} ist kein DNS-Server eingetragen. ${toNum(name) === null ? `Niemand übersetzt ${name} in eine IP-Adresse` : `Niemand sucht den Namen zu ${name}`}.`;
    }
    case 'timeout': return `${which} antwortet nicht. ${explain(w, r.trip).why}`;
    case 'noservice':
      if (r.trip.dupIp === r.dns) return `Unter ${server} antwortet kein DNS-Dienst. Außerdem: ${explain(w, r.trip).why}`;
      return w.nodes.get(r.node).kind === 'internet' ? `Unter ${server} läuft kein DNS-Dienst.` : `${server} gehört ${zu(w, r.node)}. Dort läuft kein DNS-Dienst.`;
    case 'servfail': {
      const why = explain(w, r.trip).why;
      const also = !r.shaky ? '' : r.shaky.dupIp === r.dns ? shakyText(w, r) : explain(w, r.shaky).why;
      return `${nameOf(w, r.node)} kennt ${name} nicht selbst und erreicht keinen DNS-Server im Internet. ${why}${also && also !== why ? ` Außerdem: ${also}` : ''}`;
    }
    default: return `Der DNS-Server ${server} hat keinen Eintrag für ${name}.`;
  }
}

/** Why a name is found at times only, or ''. */
const shakyText = (w, r) => (r?.shaky ? `${r.shaky.dupIp === r.dns ? `Der DNS-Server ${toIp(r.dns)} antwortet nicht zuverlässig` : 'Namen werden nur manchmal aufgelöst'}. ${explain(w, r.shaky).why}` : '');

/** Did the packet arrive at the device it was meant for? Every internet symbol stands for the same internet. */
const arrived = (w, node, to) => node === to || (w.nodes.get(node).kind === 'internet' && w.nodes.get(to)?.kind === 'internet');

/** Address under which device `a` would look for device `b` (router: the side that faces `a`). */
function addressFor(w, a, b) {
  if (w.nodes.get(b)?.kind === 'internet') return toNum(PUBLIC_DNS);
  const list = ifacesOf(w, b).filter((i) => i.ip !== null);
  const me = ifacesOf(w, a)[0];
  return (list.find((i) => i.ip === me?.gw) ?? list.find((i) => me && me.ip !== null && sameNet(i.ip, me.ip, i.prefix)) ?? list[0])?.ip ?? null;
}

/**
 * Test "ping from A to B" by tapping two devices.
 * @returns {{ ok, kind, wrong (another device answered), ip, where, why, there: string[], back: string[], flood: string[][] }} ways as lists of device ids
 */
export function pingNodes(state, a, b) {
  const w = world(state);
  const [x, y] = [w.nodes.get(a), w.nodes.get(b)];
  const none = (where, why) => ({ ok: false, kind: 'none', ip: null, where, why, there: [a], back: [], flood: [] });
  if (!x || !y || a === b) return none('Für einen Ping brauchst du zwei verschiedene Geräte.', null);
  if (x.kind === 'internet') return none('Ein Ping aus dem Internet kommt nicht ins private Netz. Starte ihn von innen.', 'Der Router übersetzt Adressen (NAT). Von außen ist nur er selbst zu sehen.');
  for (const n of [x, y]) if (n.kind === 'switch') return none(`${nameOf(w, n.id)} hat hier keine IP-Adresse.`, 'Ein klassischer Switch arbeitet auf Schicht 2 und leitet Frames anhand der MAC-Adresse weiter. Anpingen kannst du die Geräte dahinter.');
  const ip = addressFor(w, a, b);
  if (ip === null) return none(`${nameOf(w, b)} hat keine IP-Adresse, die du anpingen könntest.`, 'Ein Ping braucht eine Zieladresse. Gib dem Gerät zuerst eine IP-Adresse.');
  const r = roundtrip(w, a, ip);
  // Another internet symbol may answer, but only for one that is connected.
  if (r.ok && y.kind === 'internet' && !w.links.has(`${b}:0`)) return none(`${nameOf(w, b)} hängt an keinem Router.`, 'Schicht 1 fehlt: Verbinde das Symbol mit dem Internet-Anschluss eines Routers.');
  const wrong = r.ok && !arrived(w, r.there.node, b);
  const text = wrong ? { where: `Die Antwort kam nicht von ${nameOf(w, b, 'd')}.`.replace('von dem', 'vom'), why: `Geantwortet hat ${nameOf(w, r.there.node, 'n')}. Beide haben die Adresse ${toIp(ip)}. Jede Adresse darf es im Netz nur einmal geben.` } : explain(w, r);
  return { ok: r.ok && !wrong, kind: wrong ? 'flaky' : r.kind, wrong, ip: toIp(ip), ...text, there: r.there.path, back: r.back?.path ?? [], flood: r.there.flood ?? r.back?.flood ?? [] };
}

/** Effective addresses of a device for the display. */
export function addressOf(state, id) {
  const w = world(state);
  const n = w.nodes.get(id);
  if (!n) return null;
  if (n.kind === 'internet') return { ip: PUBLIC_DNS, up: w.links.has(`${id}:0`) };
  const i = ifacesOf(w, id).find((x) => x.ip !== null) ?? ifacesOf(w, id)[0];
  if (!i) return { ip: null, up: cablesOf(state, id).some((c) => !c.broken) };
  const text = (v) => (v === null ? '' : toIp(v));
  return { ip: i.ip === null ? null : toIp(i.ip), prefix: i.prefix, gw: text(i.gw), dns: text(i.dns), via: i.via, up: isHost(n) ? isUp(w, i) : true };
}

/** What a console user would try: [{ label, value, name }]. */
export function consoleTargets(state, id) {
  const w = world(state);
  const me = ifacesOf(w, id)[0];
  const out = [];
  const add = (label, value, name = false) => { if (!out.some((o) => o.value === value)) out.push({ label, value, name }); };
  if (me?.gw !== null && me?.gw !== undefined) add('Gateway', toIp(me.gw));
  for (const n of state.nodes) {
    if (n.id === id || n.kind === 'switch' || n.kind === 'internet') continue;
    const ip = addressFor(w, id, n.id);
    if (ip !== null) add(n.name, toIp(ip));
  }
  add('Internet', PUBLIC_DNS);
  for (const n of state.nodes) for (const r of n.dns?.records ?? []) add(r.name, r.name, true);
  add(PUBLIC_NAME, PUBLIC_NAME, true);
  return out;
}

// ---------------------------------------------------------------- Windows console

const MAX_PINGS = 20;
/** Shorter than in Windows, so that a long mask still fits into the line on a phone. */
const dots = (label) => `   ${label}${Array.from({ length: 19 - label.length }, (_, i) => ((label.length + i) % 2 ? '.' : ' ')).join('')}: `;

function ipconfig(w, id, arg) {
  const [i] = ifacesOf(w, id);
  const all = arg === '/all';
  const head = ['Windows-IP-Konfiguration', '', 'Ethernet-Adapter Ethernet:', ''];
  const change = arg === '/renew' || arg === '/release';
  if (change && i.dhcp && (i.via !== 'dhcp' && arg === '/renew' || !isUp(w, i))) {
    return [head[0], '', isUp(w, i)
      ? 'Beim Aktualisieren der Schnittstelle "Ethernet" ist folgender Fehler aufgetreten: Es kann keine Verbindung mit dem DHCP-Server hergestellt werden. Anforderung wurde wegen Zeitüberschreitung abgebrochen.'
      : 'Es kann kein Vorgang auf Ethernet ausgeführt werden, solange dessen Medium nicht verbunden ist.'];
  }
  if (change && !i.dhcp) return [head[0], '', 'Der Vorgang ist fehlgeschlagen, da kein Adapter in dem für diesen Vorgang zulässigen Zustand ist.'];
  if (!isUp(w, i)) return [...head, `${dots('Medienstatus')}Medium getrennt`];
  if (arg === '/release') return [...head, dots('Standardgateway')];
  const ip = i.ip === null ? '' : toIp(i.ip);
  return [
    ...head,
    all ? `${dots('Physische Adresse')}${macOf(i)}` : null,
    all ? `${dots('DHCP aktiviert')}${i.dhcp ? 'Ja' : 'Nein'}` : null,
    i.via === 'apipa' ? `   IPv4-Adresse (Auto. Konfiguration): ${ip}` : `${dots('IPv4-Adresse')}${ip}`,
    `${dots('Subnetzmaske')}${i.ip === null ? '' : maskText(i.prefix)}`,
    `${dots('Standardgateway')}${i.gw === null ? '' : toIp(i.gw)}`,
    all && i.via === 'dhcp' ? `${dots('DHCP-Server')}${toIp(i.from)}` : null,
    all ? `${dots('DNS-Server')}${i.dns === null ? '' : toIp(i.dns)}` : null,
  ].filter((l) => l !== null);
}

/** Made-up hardware address of a device's port, always the same one. */
const macOf = ({ node, port }) => [2, 0, 94, ...[16, 8, 0].map((bit) => ([...`${node}:${port}`].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 16777213, 7) >> bit) & 255)].map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('-');

/** `arp -a`: everyone who answers in the own network, both owners of a double address. */
function arpTable(w, id) {
  const [i] = ifacesOf(w, id);
  const near = isUp(w, i) && i.ip !== null ? segment(w, i).map((s) => s.iface).filter((x) => x.ip !== null && x.ip !== i.ip && sameNet(x.ip, i.ip, i.prefix)).sort((a, b) => a.ip - b.ip) : [];
  if (!near.length) return ['Es wurden keine ARP-Einträge gefunden.'];
  return [`Schnittstelle: ${toIp(i.ip)} --- 0x4`, '  Internetadresse    Physische Adresse', ...near.map((x) => `  ${toIp(x.ip).padEnd(17)}  ${macOf(x)}`)];
}

/** Target of ping/tracert: address or name. */
function lookup(w, id, target) {
  const n = toNum(target);
  if (n !== null) return { ip: n, label: toIp(n) };
  if (target.toLowerCase() === 'localhost') return { ip: toNum('127.0.0.1'), label: 'localhost [127.0.0.1]' };
  const r = resolve(w, id, target);
  return r.error ? { error: r } : { ip: r.ip, label: `${target} [${toIp(r.ip)}]`, shaky: shakyText(w, r) };
}

/** `count` answers; `endless` is ping -t, which stops here by itself. */
function ping(w, id, target, count = 4, endless = false) {
  const to = lookup(w, id, target);
  if (to.error) return { lines: [`Ping-Anforderung konnte Host "${target}" nicht finden. Überprüfen Sie den Namen, und versuchen Sie es erneut.`], note: noTarget(target) || `${target.replace(/\.$/, '')} ist ein Name. ${explainName(w, id, target, to.error)}` };
  const r = roundtrip(w, id, to.ip);
  const ip = toIp(to.ip);
  const far = r.there.ok && w.nodes.get(r.there.node).kind === 'internet';
  const kind = r.there.ok ? w.nodes.get(r.there.node).kind : '';
  const ttl = far ? 64 - r.there.routers.length - (to.ip === toNum(PROVIDER_IP) ? 0 : 1) : (kind === 'pc' || kind === 'server' ? 128 : 64) - r.there.routers.length;
  const answer = `Antwort von ${ip}: Bytes=32 Zeit${far ? '=12ms' : '<1ms'} TTL=${ttl}`;
  const lost = 'Zeitüberschreitung der Anforderung.';
  const line = {
    ok: answer, general: 'PING: Fehler bei der Übertragung. Allgemeiner Fehler.', timeout: lost,
    unreach: `Antwort von ${r.by === null ? '' : toIp(r.by)}: Zielhost nicht erreichbar.`, netunreach: `Antwort von ${r.by === null ? '' : toIp(r.by)}: Zielnetz nicht erreichbar.`,
  }[r.kind];
  const answers = Array.from({ length: count }, (_, k) => (r.kind === 'flaky' ? [answer, lost][k % 2] : line));
  const got = { ok: count, flaky: Math.ceil(count / 2), unreach: count, netunreach: count }[r.kind] ?? 0;
  const ms = far ? 12 : 0;
  const e = explain(w, r);
  return {
    lines: [
      `Ping wird ausgeführt für ${to.label} mit 32 Bytes Daten:`, ...answers, ...(endless ? ['^C'] : []), '', `Ping-Statistik für ${ip}:`,
      `    Pakete: Gesendet = ${count}, Empfangen = ${got}, Verloren = ${count - got}`, `    (${Math.floor(((count - got) * 100) / count)}% Verlust),`,
      ...(r.kind === 'ok' || r.kind === 'flaky' ? ['Ca. Zeitangaben in Millisek.:', `    Minimum = ${ms}ms, Maximum = ${ms}ms, Mittelwert = ${ms}ms`] : []),
    ],
    where: `${e.where}${r.kind === 'unreach' || r.kind === 'netunreach' ? ` Achtung: „Empfangen = ${count}“ zählt hier nur die Fehlermeldungen.` : ''}${endless ? ` In echt läuft ping -t, bis du Strg+C drückst. Hier ist nach ${count} Versuchen Schluss.` : ''}`,
    note: e.why || to.shaky,
    answered: r.kind === 'ok' ? r.there.node : null,
  };
}

function tracert(w, id, target) {
  const to = lookup(w, id, target);
  if (to.error) return { lines: [`Der Zielname ${target} konnte nicht aufgelöst werden.`], note: noTarget(target) || `${target.replace(/\.$/, '')} ist ein Name. ${explainName(w, id, target, to.error)}` };
  const r = roundtrip(w, id, to.ip);
  const { where, why } = explain(w, r);
  const lines = [`Routenverfolgung zu ${to.label}`, 'über maximal 30 Hops:', ''];
  const hop = (n, time, ip) => `${String(n).padStart(3)}  ${time}  ${r.kind === 'flaky' ? '  *  ' : time}  ${time}  ${ip}`;
  const stars = (n) => `${String(n).padStart(3)}   *     *     *    Zeitüberschreitung der Anforderung.`;
  const done = (rest) => ({ lines: [...lines, ...rest], where, note: why || to.shaky });
  if (r.kind === 'general') return done(['Fehler bei der Übertragung: Allgemeiner Fehler.']);
  let n = 0;
  for (const router of r.there.routers) {
    n += 1;
    lines.push(r.kind === 'flaky' || send(w, router.node, r.srcIp).node === id ? hop(n, '<1 ms', toIp(router.ip)) : stars(n));
  }
  n += 1;
  if (r.kind === 'unreach' || r.kind === 'netunreach') return done([`${String(n).padStart(3)}  ${toIp(r.by)}  meldet: ${r.kind === 'unreach' ? 'Zielhost' : 'Zielnetz'} nicht erreichbar.`, '', 'Ablaufverfolgung beendet.']);
  const far = w.nodes.get(r.there.path.at(-1)).kind === 'internet';
  if (far && to.ip !== toNum(PROVIDER_IP) && (r.kind === 'flaky' || send(w, r.there.routers.at(-1).node, r.srcIp).node === id)) { lines.push(hop(n, ' 8 ms', PROVIDER_IP)); n += 1; }
  if (r.ok || r.kind === 'flaky') return done([hop(n, far ? '12 ms' : '<1 ms', toIp(to.ip)), '', 'Ablaufverfolgung beendet.']);
  return done([stars(n), stars(n + 1), '    … so geht es bis Hop 30 weiter.']);
}

function nslookup(w, id, asked, server) {
  const dns = server === undefined ? undefined : toNum(server);
  if (dns === null) return { lines: [`*** ${server} ist keine IP-Adresse eines DNS-Servers.`] };
  // An IP address is looked up the other way round. Only the DNS server on the internet has such an entry here.
  const reverse = toNum(asked) !== null;
  const name = reverse && toNum(asked) === toNum(PUBLIC_DNS) ? 'dns9.quad9.net' : asked;
  const r = resolve(w, id, name, dns);
  const why = explainName(w, id, asked, r, server !== undefined);
  const odd = noTarget(asked);
  // Without an answer from the DNS server a correct name would not be found either: that comes first.
  const note = !r.error ? shakyText(w, r) || undefined : !odd ? why : r.error === 'unknown' ? odd : `${why} Außerdem: ${odd}`;
  if (r.error === 'nodns') return { lines: ['*** Es ist kein DNS-Server eingetragen.'], note };
  const label = r.dns === toNum(PUBLIC_DNS) && r.error !== 'timeout' && w.nodes.get(roundtrip(w, id, r.dns).there.node).kind === 'internet' ? 'dns9.quad9.net' : 'UnKnown';
  const head = [`Server:  ${label}`, `Address:  ${toIp(r.dns)}`, ''];
  const slow = ['DNS request timed out.', '    timeout was 2 seconds.'];
  if (r.error === 'timeout' || r.error === 'noservice') return { lines: [...slow, ...head, ...slow, `*** Zeitüberschreitung bei Anforderung an ${label}.`], where: `Von ${toIp(r.dns)} kommt keine DNS-Antwort.`, note };
  if (r.error) return { lines: [...head, `*** ${asked} wurde von ${label} nicht gefunden: ${r.error === 'servfail' ? 'Server failed' : 'Non-existent domain'}.`], where: reverse ? 'Der DNS-Server antwortet, findet zu dieser IP-Adresse aber keinen Namen.' : 'Der DNS-Server antwortet, kann den Namen aber nicht auflösen.', note };
  return { lines: [...head, r.open && !reverse ? 'Nicht autorisierende Antwort:' : null, `Name:    ${name}`, `Address:  ${toIp(r.ip)}`].filter((l) => l !== null), ...(note ? { where: 'Diesmal kommt eine Antwort, aber nicht jedes Mal.', note } : {}) };
}

/**
 * One console line on a PC or server, computed from the state.
 * @returns {{ lines: string[], where?: string, note?: string|null, clear?: boolean }} `note` names the cause
 */
export function runCommand(state, id, line) {
  const w = world(state);
  const n = w.nodes.get(id);
  if (n?.kind !== 'pc' && n?.kind !== 'server') return { lines: [] };
  // Windows also takes ipconfig/all, without the blank
  const [raw = '', ...rest] = String(line ?? '').trim().slice(0, 120).replace(/^([a-z.]+)\//i, '$1 /').split(/\s+/);
  const cmd = raw.toLowerCase().replace(/\.exe$/, '');
  // Windows takes options as -t, -T and /t, also -all for /all
  const args = rest.map((a) => (cmd !== 'ipconfig' && /^[-/]/.test(a) ? a.toLowerCase().replace('/', '-') : a)).filter((a) => a !== '-d' && a !== '-4');
  let count;
  const endless = cmd === 'ping' && args.includes('-t');
  if (cmd === 'ping') {
    while (args.includes('-t')) args.splice(args.indexOf('-t'), 1);
    for (let k; (k = args.indexOf('-n')) >= 0;) { // given twice: the last one counts
      const [, value = ''] = args.splice(k, 2);
      if (!/^[1-9]\d?$/.test(value) || Number(value) > MAX_PINGS) return { lines: [`Ungültiger Wert für Option -n. Hier gehen 1 bis ${MAX_PINGS}.`] };
      count = Number(value);
    }
    if (endless) count = 8;
  }
  const option = args.find((a) => a.startsWith('-'));
  if (option && ['ping', 'tracert', 'nslookup'].includes(cmd)) {
    return { lines: [`Die Option ${option} gibt es hier nicht. ${cmd === 'ping' ? `Hier gehen ping Ziel, ping -n Anzahl Ziel und ping -t Ziel.` : cmd === 'tracert' ? 'Hier geht nur tracert Ziel.' : 'Hier geht nur nslookup Name [DNS-Server].'}`] };
  }
  switch (cmd) {
    case '': return { lines: [] };
    case 'cls': return { lines: [], clear: true };
    case 'help': return { lines: ['Diese Befehle gibt es hier:', 'ipconfig, ipconfig /all, ipconfig /release, ipconfig /renew', 'ping <Ziel>, dazu -n <Anzahl> oder -t', 'tracert <Ziel>', 'nslookup <Name> [DNS-Server]', 'arp -a', 'cls'] };
    case 'ipconfig': {
      const arg = (args[0] ?? '').toLowerCase().replace(/^-/, '/');
      if (arg === '/flushdns') return { lines: ['Windows-IP-Konfiguration', '', 'Der DNS-Auflösungscache wurde geleert.'] };
      if (arg === '/release' && addressOf(state, id).via === 'dhcp') return { lines: ipconfig(w, id, arg), where: 'Das Gerät gibt seine Adresse an den DHCP-Server zurück.', note: 'In echt hat es danach keine Adresse, bis du ipconfig /renew eingibst. Hier holt es sich sofort wieder eine.' };
      return ['', '/all', '/release', '/renew'].includes(arg) ? { lines: ipconfig(w, id, arg) } : { lines: ['Fehler: Unbekannte oder unvollständige Befehlszeile. Hier gehen ipconfig, ipconfig /all, ipconfig /release, ipconfig /renew und ipconfig /flushdns.'] };
    }
    case 'ping': case 'tracert':
      if (args.length !== 1) return { lines: [`Syntax: ${cmd} Zielname`, `Beispiel: ${cmd} 9.9.9.9`] };
      return cmd === 'ping' ? ping(w, id, args[0], count, endless) : tracert(w, id, args[0]);
    case 'arp': return { lines: args.join() === '-a' ? arpTable(w, id) : ['Hier geht nur arp -a. Damit siehst du, welche MAC-Adresse zu welcher IP-Adresse gehört.'] };
    case 'nslookup':
      if (args.length < 1 || args.length > 2) return { lines: ['Syntax: nslookup Name [DNS-Server]', `Beispiel: nslookup ${PUBLIC_NAME}`] };
      return nslookup(w, id, args[0], args[1]);
    default: return { lines: [`Der Befehl "${raw}" ist entweder falsch geschrieben oder konnte nicht gefunden werden.`] };
  }
}

// ---------------------------------------------------------------- problems, goals, status

/** Everything that is wrong in the network right now: [{ id, kind, text, why, nodes }]. */
export function problems(state) {
  const w = world(state);
  w.problems ??= findProblems(w);
  return w.problems;
}

function findProblems(w) {
  const { state } = w;
  const out = [];
  const add = (id, kind, nodes, text, why) => { if (!out.some((p) => p.id === id)) out.push({ id, kind, nodes, text, why }); };
  const hosts = state.nodes.filter(isHost);
  for (const n of hosts) {
    const [i] = ifacesOf(w, n.id);
    const { id } = n;
    const name = nameOf(w, id);
    if (!isUp(w, i)) {
      add(`link-${id}`, 'warn', [id], `${name} hat keine Netzwerkverbindung. Die Link-Lampe ist aus.`, cablesOf(state, id).length ? 'Das Kabel steckt, überträgt aber nichts. Es ist defekt und muss getauscht werden.' : 'Es steckt kein Kabel. Ohne Schicht 1 geht darüber gar nichts.');
      continue;
    }
    if (i.via === 'apipa') {
      add(`apipa-${id}`, 'bad', [id], `${name} hat nur die Notadresse ${toIp(i.ip)}.`, i.offer === 'full'
        ? 'Der DHCP-Server ist erreichbar, aber in seinem Bereich ist keine Adresse mehr frei. Dann gibt sich das Gerät selbst eine Adresse aus 169.254.0.0/16 (APIPA).'
        : 'Das Gerät hat per Broadcast nach einem DHCP-Server gefragt und keine Antwort bekommen. Dann gibt es sich selbst eine Adresse aus 169.254.0.0/16 (APIPA). Ins Internet kommt man damit nicht.');
      continue;
    }
    if (i.ip === null) { add(`noip-${id}`, 'warn', [id], `${name} hat noch keine IP-Adresse.`, 'Bei fester Konfiguration musst du die Adresse selbst eintragen.'); continue; }
    if (i.gw !== null) {
      if (i.gw === i.ip || !sameNet(i.gw, i.ip, i.prefix)) add(`gw-${id}`, 'bad', [id], `${name} erreicht keine anderen Netze.`, i.gw === i.ip ? `Als Gateway ist die eigene Adresse ${toIp(i.gw)} eingetragen.${fromDhcp(i)}` : `Das Gateway ${toIp(i.gw)} liegt nicht im eigenen Netz ${netText(i.ip, i.prefix)}. ${i.via === 'dhcp' ? fromDhcp(i).trim() : 'Prüfe Adresse, Maske und Gateway.'}`);
      else {
        const { hit } = arp(w, i, i.gw);
        if (!hit) add(`gw-${id}`, 'bad', [id], `${name} erreicht keine anderen Netze.`, `Unter der Gateway-Adresse ${toIp(i.gw)} antwortet in seiner Broadcast-Domäne niemand.`);
        else if (w.nodes.get(hit.iface.node).kind !== 'router') add(`gw-${id}`, 'bad', [id], `${name} erreicht keine anderen Netze.`, `Als Gateway ist ${toIp(i.gw)} eingetragen. Das ist ${nameOf(w, hit.iface.node, 'n')} und kein Router.`);
      }
    }
    if (i.dns !== null) {
      const r = resolve(w, id, PUBLIC_NAME);
      if (r.error === 'timeout' || r.error === 'noservice') add(`dns-${id}`, 'warn', [id], `${name} kann keine Namen auflösen.`, explainName(w, id, PUBLIC_NAME, r));
    } else if (n.kind === 'pc' && online(w, id).ok) {
      add(`dns-${id}`, 'warn', [id], `${name} kommt ins Internet, kann aber keine Namen auflösen.`, 'Es ist kein DNS-Server eingetragen. Adressen wie 9.9.9.9 gehen, Namen wie www.beispiel.de nicht.');
    }
  }

  // Addresses inside each broadcast domain
  const seen = new Set();
  for (const start of w.ifaces.values()) {
    if (seen.has(start) || !isUp(w, start)) continue;
    const all = [start, ...segment(w, start).map((s) => s.iface)].filter((i) => i.ip !== null);
    [start, ...all].forEach((i) => seen.add(i));
    const byIp = new Map();
    for (const i of all) byIp.set(i.ip, [...(byIp.get(i.ip) ?? []), i]);
    for (const [ip, list] of byIp) {
      if (list.length > 1) add(`dup-${toIp(ip)}`, 'bad', list.map((i) => i.node), `Adresskonflikt: ${listText(list.map((i) => nameOf(w, i.node, 'n') + (list.some((x) => x !== i && x.node === i.node) ? ` (${ifText(i)})` : '')))} sind nur noch manchmal erreichbar.`, `${toIp(ip)} ist ${list.length > 2 ? 'mehrfach' : 'doppelt'} vergeben. Eine IP-Adresse darf es im Netz nur einmal geben, sonst wechselt der ARP-Eintrag ständig zwischen den Geräten.`);
    }
    const normal = all.filter((i) => i.via !== 'apipa');
    const count = new Map();
    for (const i of normal) count.set(i.prefix, (count.get(i.prefix) ?? 0) + 1);
    for (const i of normal) {
      const others = normal.filter((o) => o !== i);
      const mixed = others.find((o) => o.prefix !== i.prefix && sameNet(o.ip, i.ip, Math.min(o.prefix, i.prefix)));
      if (mixed && count.get(i.prefix) <= count.get(mixed.prefix) && !(count.get(i.prefix) === count.get(mixed.prefix) && w.nodes.get(i.node).kind === 'router')) {
        add(`mask-${key(i.node, i.port, i.vlan)}`, 'bad', [i.node], `${nameOf(w, i.node)} rechnet mit einer anderen Subnetzmaske als ${nameOf(w, mixed.node, 'n')}.`, `${nameOf(w, i.node)} hat /${i.prefix} (${maskText(i.prefix)}), ${nameOf(w, mixed.node, 'n')} hat /${mixed.prefix} (${maskText(mixed.prefix)}). Beide sind sich nicht einig, wer im eigenen Netz liegt. Dann geht oft nur ein Teil der Verbindungen.`);
      } else if (!mixed && others.length && isHost(w.nodes.get(i.node)) && !others.some((o) => sameNet(o.ip, i.ip, i.prefix))) {
        add(`net-${i.node}`, 'warn', [i.node], `${nameOf(w, i.node)} ist in seinem IP-Netz allein.`, `${toIp(i.ip)}/${i.prefix} gehört zum Netz ${netText(i.ip, i.prefix)}. Alle anderen in dieser Broadcast-Domäne haben Adressen aus anderen Netzen.`);
      }
    }
    const servers = all.filter(poolWorks);
    if (servers.length > 1) add(`dhcp2-${servers.map((i) => i.node).sort().join('-')}`, 'warn', servers.map((i) => i.node), `${listText(servers.map((i, k) => `${nameOf(w, i.node, k ? 'n' : 'N')}${servers.some((o) => o !== i && o.node === i.node) ? ` (${ifText(i)})` : ''}`))} verteilen ${servers.length > 2 ? 'alle' : 'beide'} Adressen.`, 'Mehrere DHCP-Server in einer Broadcast-Domäne kommen sich in die Quere: Der Client nimmt das erste Angebot, egal ob es passt.');
  }

  for (const i of w.ifaces.values()) {
    if (i.pool?.on && !poolWorks(i)) add(`pool-${key(i.node, i.port, i.vlan)}`, 'bad', [i.node], `${nameOf(w, i.node)} verteilt keine IP-Adressen mehr.`, i.dhcp ? 'Ein DHCP-Server braucht selbst eine feste IP-Adresse. Er steht aber auf „Automatisch (DHCP)“.' : `Der DHCP-Bereich ${i.pool.from} bis ${i.pool.to} passt nicht zur eigenen Adresse des Geräts.`);
  }
  for (const i of [...w.ifaces.values()].filter(poolWorks)) {
    const inside = [i, ...segment(w, i).map((s) => s.iface)].filter((x) => x.via === 'static' && x.ip >= toNum(i.pool.from) && x.ip <= toNum(i.pool.to));
    if (inside.length) add(`fixed-${key(i.node, i.port, i.vlan)}`, 'warn', [i.node], `${nameOf(w, i.node)} verteilt per DHCP auch fest vergebene Adressen.`, `Fest vergeben sind darin: ${[...new Set(inside.map((x) => toIp(x.ip)))].join(', ')}. Hier überspringt der Dienst sie. In echt droht ein Adresskonflikt, darum gehören feste Adressen nicht in den Bereich.`);
  }
  for (const n of state.nodes.filter((x) => x.kind === 'router')) {
    const own = ifacesOf(w, n.id).filter((i) => i.ip !== null);
    own.forEach((i, k) => own.slice(k + 1).forEach((o) => {
      if (sameNet(i.ip, o.ip, Math.min(i.prefix, o.prefix))) add(`lan-${key(n.id, i.port, i.vlan)}-${key(n.id, o.port, o.vlan)}`, 'bad', [n.id], `${ifText(i)} und ${ifText(o)} am Router überschneiden sich.`, `${netText(i.ip, i.prefix)} und ${netText(o.ip, o.prefix)} enthalten dieselben Adressen. Der Router weiß dann nicht, auf welcher Seite ein Gerät steht. Jede Schnittstelle braucht ein eigenes Netz, echte Router lehnen das meist ab.`);
    }));
  }
  for (const c of state.cables) {
    if (c.broken) continue;
    const [a, b] = [w.nodes.get(c.a.n), w.nodes.get(c.b.n)];
    if (a.kind === 'switch' && b.kind === 'switch') {
      const [p, q] = [a.ports[c.a.p], b.ports[c.b.p]];
      if (p.trunk !== q.trunk || p.vlan !== q.vlan) add(`trunk-${c.id}`, 'bad', [a.id, b.id], `Zwischen ${nameOf(w, a.id, 'd')} und ${nameOf(w, b.id, 'd')} kommen nicht alle VLANs richtig durch.`, p.trunk !== q.trunk ? 'Ein Ende ist Trunk, das andere Access. Der Trunk schickt Frames mit VLAN-Tag, der Access-Port verwirft sie.' : `Die beiden Enden stehen in verschiedenen VLANs (${p.vlan} und ${q.vlan}). So werden zwei Netze vermischt.`);
      continue;
    }
    const [sw, port, host] = a.kind === 'switch' ? [a, c.a.p, b] : [b, c.b.p, a];
    if (sw.kind === 'switch' && isHost(host) && sw.ports[port].trunk) add(`access-${host.id}`, 'warn', [sw.id, host.id], `${nameOf(w, host.id)} hängt an einem Trunk-Port.`, 'Ein Trunk schickt die Frames der VLANs mit Tag. Ein normales Endgerät versteht nur Frames ohne Tag, es gehört an einen Access-Port.');
  }
  // Redundant cables between switches, for each VLAN on its own: more links than a tree needs
  const switches = state.nodes.filter((n) => n.kind === 'switch');
  for (const vlan of new Set(switches.flatMap((n) => n.ports.map((p) => p.vlan)))) {
    const group = new Map(switches.map((n) => [n.id, n.id]));
    const top = (id) => (group.get(id) === id ? id : top(group.get(id)));
    const carries = ({ n, p }) => { const port = w.nodes.get(n).ports[p]; return port.trunk || port.vlan === vlan; };
    for (const c of state.cables) {
      if (c.broken || !group.has(c.a.n) || !group.has(c.b.n) || !carries(c.a) || !carries(c.b)) continue;
      if (top(c.a.n) === top(c.b.n)) add(`loop-${c.id}`, 'warn', [c.a.n, c.b.n], 'Deine Switches sind im Kreis verkabelt.', 'Ohne Spanning Tree gäbe es einen Broadcast-Sturm. Hier ist STP eingeschaltet und blockiert den überflüssigen Weg, bis er gebraucht wird.');
      else group.set(top(c.a.n), top(c.b.n));
    }
  }
  return out;
}

const listText = (names) => names.join(', ').replace(/, ([^,]*)$/, ' und $1');

/** How a device reaches another one by address, or by `name`: 'ok', 'flaky' or 'dead'. */
function reach(w, { from, to, name }) {
  const found = name ? resolve(w, from, name) : null;
  const dst = found ? found.ip ?? null : addressFor(w, from, to);
  if (dst === null) return 'dead';
  const r = roundtrip(w, from, dst);
  if (r.ok) return !arrived(w, r.there.node, to) ? 'dead' : found?.shaky ? 'flaky' : 'ok';
  return r.kind === 'flaky' ? 'flaky' : 'dead';
}

/** Checks of the goals by name: true or the reason why the check fails. */
const CHECKS = {
  link: (w, c) => isUp(w, ifacesOf(w, c.node)[0]) || `${at(w, c.node, 'B')} ist die Link-Lampe aus. Das Kabel fehlt oder ist defekt.`,
  ping(w, { from, to, name }) {
    let dst;
    if (name) {
      const r = resolve(w, from, name);
      if (r.error || r.shaky) return shakyText(w, r) || explainName(w, from, name, r);
      dst = r.ip;
    } else dst = addressFor(w, from, to);
    if (dst === null) return `${nameOf(w, to)} hat keine IP-Adresse.`;
    const r = roundtrip(w, from, dst);
    if (r.ok && arrived(w, r.there.node, to)) return true;
    if (r.ok) return `${name ? `Der Name ${name} zeigt auf ${toIp(dst)}. Dort` : `Unter ${toIp(dst)}`} antwortet ${nameOf(w, r.there.node, 'n')} und nicht ${nameOf(w, to, 'n')}.`;
    return `${name ? `Der Name ${name} zeigt auf ${toIp(dst)}. ` : ''}${explain(w, r).why}`;
  },
  /**
   * An interface of the device in this network; `port` (the socket itself, no VLAN on it), `vlan` (as a tag, or because
   * the socket is plugged into an access port of that VLAN) and `ip` say which one and which address if the order does.
   * `sought` says which subnet it is where the learner has to calculate network and mask.
   */
  net(w, { node, net, prefix, port, vlan, ip, sought }) {
    const inVlan = (i) => {
      const peer = w.links.get(`${node}:${i.port}`);
      const access = peer && w.nodes.get(peer.n).ports?.[peer.p];
      return i.vlan === null ? Boolean(access) && !access.trunk && access.vlan === vlan : i.vlan === vlan;
    };
    const fits = (i) => i.ip !== null && i.prefix === prefix && netOf(i.ip, prefix) === toNum(net)
      && (port === undefined || i.port === port) && (port === undefined || i.vlan === null) && (vlan === undefined || inVlan(i)) && (ip === undefined || i.ip === toNum(ip));
    const which = port !== undefined ? `, LAN ${port + 1},` : vlan !== undefined ? `, VLAN ${vlan},` : '';
    return ifacesOf(w, node).some(fits) || `${nameOf(w, node)}${which} ${sought ? `liegt noch nicht im ${sought} Teilnetz mit der passenden Maske` : ip ? `hat nicht die Adresse ${ip} mit der Maske /${prefix}` : `liegt nicht im Netz ${net}/${prefix}`}.`;
  },
  gw: (w, { node, ip }) => ifacesOf(w, node)[0].gw === toNum(ip) || `${nameOf(w, node)} hat nicht ${ip} als Gateway.`,
  dns: (w, { node, ip }) => ifacesOf(w, node)[0].dns === toNum(ip) || `${nameOf(w, node)} hat nicht ${ip} als DNS-Server.`,
  dhcp(w, { node, from }) {
    const [i] = ifacesOf(w, node);
    return (i.via === 'dhcp' && (!from || ifacesOf(w, from).some((s) => s.ip === i.from))) || `${nameOf(w, node)} bekommt keine Adresse per DHCP${from ? ` von ${nameOf(w, from, 'd')}`.replace('von dem', 'vom') : ''}.`;
  },
  /** DHCP range at LAN 1 of the router, large enough and without the fixed addresses. */
  pool(w, { min, avoid }) {
    // Any other DHCP server counts only if it answers in the same broadcast domain.
    const home = w.ifaces.get(key('router', 0));
    const pools = home ? [home, ...segment(w, home).map((s) => s.iface)].filter(poolWorks) : [];
    const fixed = avoid.map((id) => ifacesOf(w, id)[0].ip);
    return (pools.includes(home) && pools.every(({ pool }) => {
      const [from, to] = [toNum(pool.from), toNum(pool.to)];
      return to - from + 1 >= min && !fixed.some((ip) => ip >= from && ip <= to);
    })) || 'Der DHCP-Bereich am Router fehlt, ist zu klein oder enthält eine fest vergebene Adresse.';
  },
  apart(w, { a, b }) {
    return !a.some((x) => ifacesOf(w, x).some((i) => segment(w, i).some((s) => b.includes(s.iface.node)))) || 'Die Geräte liegen noch in derselben Broadcast-Domäne.';
  },
  vlan(w, { node, vlan, sw }) {
    const peer = w.links.get(`${node}:0`);
    if (peer && sw && peer.n !== sw) return `${nameOf(w, node)} hängt nicht am vorgesehenen Switch.`;
    const port = peer && w.nodes.get(peer.n).ports?.[peer.p];
    return (port && !port.trunk && port.vlan === vlan) || `${nameOf(w, node)} hängt nicht in VLAN ${vlan}.`;
  },
  uplink: (w) => w.state.cables.filter((c) => [c.a, c.b].some(({ n, p }) => w.nodes.get(n).kind === 'router' && p !== WAN)).length === 1 || 'Zum Router soll genau ein Kabel führen.',
  fixed: (w, { node }) => ifacesOf(w, node)[0].via === 'static' || `${nameOf(w, node)} hat keine feste Adresse.`,
  own: (w, { node }) => problems(w.state).find((p) => p.id.startsWith('dup-') && p.nodes.includes(node))?.why
    ?? (![...w.ifaces.values()].some((i) => i.node !== node && i.ip !== null && ifacesOf(w, node).some((m) => m.ip === i.ip)) || `Die Adresse von ${nameOf(w, node, 'd')} hat schon ein anderes Gerät.`), // also before the cable is in
  sent: (w) => w.state.sent === true || 'Noch ist kein Ping angekommen.',
  /** No red message, and of the yellow ones none that would break a real network although it runs here. */
  clean: (w) => problems(w.state).find((p) => p.kind === 'bad' || /^(access|dhcp2)-/.test(p.id))?.why ?? true,
  // What people claim in a report (`holds`); only whether it is true counts, nobody reads the reason.
  dead: (w, c) => reach(w, c) === 'dead' || 'Geht noch.',
  flaky: (w, { from }) => w.state.nodes.some((n) => n.id !== from && n.kind !== 'switch' && reach(w, { from, to: n.id }) === 'flaky') || 'Nichts wechselt.',
  unknown: (w, { from, name }) => resolve(w, from, name).error !== undefined || 'Der Name wird gefunden.',
};

/** All values of a device as [path, value]. */
const leaves = (o, path = []) => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? leaves(v, [...path, k]) : [[[...path, k], v]]));
const valueAt = (o, path) => path.reduce((x, k) => x?.[k], o);

const healedStates = new WeakMap();
/** The state as if the faults built in at the start of a repair were gone; everything the learner did stays. */
export function healed(state) {
  if (!state.faults) return state;
  if (!healedStates.has(state)) {
    const copy = structuredClone(state);
    copy.cables.forEach((c) => { delete c.broken; });
    for (const { id, path, wrong, right } of state.faults) {
      const holder = valueAt(nodeById(copy, id), path.slice(0, -1));
      if (holder && holder[path.at(-1)] === wrong) holder[path.at(-1)] = right;
    }
    healedStates.set(state, copy);
  }
  return healedStates.get(state);
}

/** Problems a learner may read while still searching: not the built-in ones and none that only exist because of them. */
export function ownProblems(state) {
  if (!state.faults) return problems(state);
  const own = new Set(problems(healed(state)).map((p) => p.id + p.why));
  return problems(state).filter((p) => !state.given.includes(p.id) && own.has(p.id + p.why));
}

const failed = (w, goal) => goal.checks.map((c) => CHECKS[c.t](w, c)).find((r) => r !== true) ?? null;

/**
 * What people report in a repair task: { id, text, checks } or, with `parts` [{ name, checks }], `text` while the
 * same parts fail as at the start. `holds` are checks for everything else the text claims. Without them it would
 * contradict the network after a new mistake: then `later` [singular, plural] speaks, {x} are the parts that fail.
 */
function report(w, r) {
  const open = (r.parts ?? [r]).filter((p) => failed(w, p) !== null);
  if (!open.length) return { why: null };
  const names = open.map((p) => p.name);
  const same = (!r.parts || names.join() === r.said) && failed(w, { checks: r.holds ?? [] }) === null;
  return { text: same ? r.text : r.later[open.length > 1 ? 1 : 0].replace('{x}', listText(names)), why: failed(w, open[0]) };
}

function goals(state, task, vars) {
  const w = world(state);
  return (vars.goals ?? []).map((g) => ({ id: g.id, text: g.text, ok: failed(w, g) === null }));
}

const STILL = 'Das hängt mit der Störung zusammen, die du gerade suchst.';

function status(state, task, vars) {
  const w = world(state);
  const out = [];
  if (task.mode === 'reparieren') {
    for (const g of vars.reports) {
      const { text, why } = report(w, g);
      // The frame hides the reasons of the first complaints; a later one must not name the built-in fault either.
      if (why) out.push({ id: `goal-${g.id}`, kind: 'bad', text, why, ...(g.first ? {} : { veiled: report(world(healed(state)), g).why ?? STILL }) });
    }
  }
  // In a repair task the faults built in at the start show up only through the complaints.
  out.push(...ownProblems(state).map(({ id, kind, text, why }) => ({ id, kind, text, why })));
  const open = task.mode === 'reparieren' && !out.length ? vars.goals.find((g) => failed(w, g) !== null) : null;
  if (open) out.push({ id: 'goal-open', kind: 'bad', text: 'Die Administration meldet: „Es passen noch nicht alle Einstellungen zusammen.“', why: failed(w, open), veiled: failed(world(healed(state)), open) ?? STILL });
  if (task.mode !== 'reparieren' || !out.length) {
    const todo = (vars.goals ?? []).find((g) => failed(w, g) !== null);
    const cloud = state.nodes.find((n) => n.kind === 'internet');
    const net = state.nodes.filter((n) => isHost(n) && cloud && CHECKS.ping(w, { from: n.id, to: cloud.id, name: PUBLIC_NAME }) === true);
    // Free building has no goal that would say it: who has an address and no other message, but no way out.
    const cut = task.mode === 'frei' && cloud ? state.nodes.filter((n) => n.kind === 'pc' && ifacesOf(w, n.id)[0].ip !== null && !problems(state).some((p) => p.nodes.includes(n.id))
      && reach(w, { from: n.id, to: cloud.id, name: PUBLIC_NAME }) === 'dead') : [];
    if (cut.length) {
      const byIp = CHECKS.ping(w, { from: cut[0].id, to: cloud.id });
      out.push({ id: 'offline', kind: 'warn', text: `Nicht ins Internet ${cut.length > 1 ? 'kommen' : 'kommt'}: ${cut.map((n) => n.name).join(', ')}.`, why: byIp === true ? CHECKS.ping(w, { from: cut[0].id, to: cloud.id, name: PUBLIC_NAME }) : byIp });
    }
    if (!out.length && todo) out.push({ id: 'todo', kind: 'warn', text: 'Der Auftrag ist noch nicht fertig.', why: failed(w, todo) });
    if (net.length) out.push({ id: 'internet', kind: 'ok', text: `Ins Internet kommen: ${net.map((n) => n.name).join(', ')}.`, why: null });
    else if (!out.length) out.push({ id: 'fine', kind: 'ok', text: `Keine Störung zu sehen.${task.mode === 'frei' && !cloud && state.nodes.some((n) => n.kind === 'pc') ? ' Ins Internet kommt hier niemand, dafür fehlt der Anschluss „Internet“ mit einem Router.' : ''}`, why: null });
  }
  return out;
}

// ---------------------------------------------------------------- scenes

/** Builds a start state step by step. */
class Plan {
  constructor(rows) { this.state = { rows, next: 1, given: [], nodes: [], cables: [] }; }

  add(id, kind, name, x, y, change = {}) {
    this.state.nodes.push({ ...makeNode(kind, id, name, x, y), fixed: true, ...change });
    return this;
  }

  cable(a, b, broken = false) { this.state = plug(this.state, a, b, broken); return this; }

  node(id) { return nodeById(this.state, id); }
}

const fix = (ip, prefix, gw = '', dns = '') => ({ cfg: { dhcp: false, ip, prefix, gw, dns } });
const setIp = (node, cfg, change = {}) => ({ type: 'ip', node, dhcp: false, ip: cfg.ip, prefix: cfg.prefix, gw: cfg.gw, dns: cfg.dns, ...change });
const lan = (ip, prefix, pool = {}) => ({ ip, prefix, pool: { ...noPool(), ...pool } });
const PRINTER_NAME = `drucker.${ZONE}`;
const SERVER_NAME = `server.${ZONE}`;

/** Private /24 network as function: at(20) → '192.168.7.20'. */
function randomNet(rnd) {
  const base = rnd() < 0.7 ? `192.168.${int(rnd, 2, 250)}` : `10.${int(rnd, 1, 250)}.${int(rnd, 1, 250)}`;
  return (last) => `${base}.${last}`;
}

const COMPANIES = ['Zahnarztpraxis Morgenthal', 'Tischlerei Wiesner', 'Reisebüro Fernblick', 'Steuerbüro Hagedorn', 'Fahrradladen Kettenwerk', 'Architekturbüro Lindqvist', 'Gärtnerei Moosgrün', 'Physiotherapie am Markt', 'Buchhandlung Seitenweise', 'Malerbetrieb Farbenfroh'];
const PEOPLE = ['Frau Yildiz', 'Herr Brandt', 'Frau Nowak', 'Herr Okafor', 'Frau Sommer', 'Herr Petrov', 'Frau Lehmann', 'Herr Castellano'];
const ROOMS = ['Empfang', 'Büro', 'Lager', 'Werkstatt', 'Beratung', 'Verkauf'];

/**
 * Small company, everything working: internet, router, server (DNS with own zone, optionally DHCP), switch, PCs and
 * printer in one network. `prefix` > 24 puts server and router into the upper half, PCs and printer into the lower half.
 */
function office(rnd, { prefix = 24, vlan = 1, dhcp = false, pcs = 2, cells = [[0, 2], [2, 2]] } = {}) {
  const net = randomNet(rnd);
  const block = 2 ** (32 - prefix);
  const start = prefix === 24 ? 0 : block * int(rnd, 0, 256 / block - 1);
  const half = block / 2;
  const low = prefix === 24 ? [20, 21, 22, 23, 24].map((n) => n + int(rnd, 0, 8) * 5) : [1, 2, 3, 4, 5].map((n) => start + n + int(rnd, 0, Math.min(3, Math.floor((half - 7) / 5))) * 5);
  const gw = net(prefix === 24 ? pick(rnd, [1, 254]) : start + block - 2);
  const srv = net(prefix === 24 ? int(rnd, 5, 15) : start + half + int(rnd, 1, half - 4));
  // Distinct addresses: the steps above are per device in different residues modulo 5.
  const addr = low.map(net);
  const printer = addr[4];
  const rooms = shuffle(rnd, ROOMS).slice(0, pcs);
  const who = shuffle(rnd, PEOPLE);
  const plan = new Plan(3);
  plan.add('server', 'server', 'Server', 0, 0, {
    ...fix(srv, prefix, gw, srv), dns: { on: true, records: [{ name: SERVER_NAME, ip: srv }, { name: PRINTER_NAME, ip: printer }] },
    pool: dhcp ? { on: true, from: net(100), to: net(150), gw, dns: srv } : noPool(),
  });
  plan.add('router', 'router', 'Router', 1, 0);
  Object.assign(plan.node('router').ifs[0], lan(gw, prefix));
  plan.add('net', 'internet', 'Internet', 2, 0);
  plan.add('sw', 'switch', 'Switch', 1, 1);
  const ids = rooms.map((room, i) => {
    plan.add(`pc${i + 1}`, 'pc', `PC ${room}`, ...cells[i], dhcp ? {} : fix(addr[i], prefix, gw, srv));
    return `pc${i + 1}`;
  });
  plan.add('printer', 'printer', 'Drucker', pcs > 2 ? 2 : 1, 2, fix(printer, prefix, gw, srv));
  plan.cable('router', 'net').cable('router', 'sw').cable('server', 'sw');
  for (const id of [...ids, 'printer']) plan.cable(id, 'sw');
  if (vlan !== 1) plan.node('sw').ports.forEach((p) => { p.vlan = vlan; });
  return { plan, net, start, prefix, gw, srv, printer, pcs: ids, who, company: pick(rnd, COMPANIES) };
}

const officeChecks = (id) => [
  { t: 'ping', from: id, to: 'net', name: PUBLIC_NAME },
  { t: 'ping', from: id, to: 'server', name: SERVER_NAME },
  { t: 'ping', from: id, to: 'printer', name: PRINTER_NAME },
];

const CLEAN = { t: 'clean' };
const LATER = (who) => [`${who}: „{x} geht bei mir gerade nicht richtig.“`, `${who}: „{x} gehen bei mir gerade nicht richtig.“`];
/** Claims: no answer at all, neither by address nor by name. */
const gone = (from, names) => names.flatMap(([to, name]) => [{ t: 'dead', from, to }, { t: 'dead', from, to, name }]);
const [WEB, SRV, PRT] = [['net', PUBLIC_NAME], ['server', SERVER_NAME], ['printer', PRINTER_NAME]];

/** Goals and reports of the office scenes. The goals name no device, that would give the search away. */
function officeCase(o, hurt, text, holds) {
  const rest = o.pcs.filter((id) => id !== hurt);
  return {
    goals: [
      { id: 'web', text: `Alle PCs öffnen ${PUBLIC_NAME}.`, checks: o.pcs.map((id) => officeChecks(id)[0]) },
      { id: 'names', text: 'Alle PCs erreichen Server und Drucker über den Namen, und es bleibt kein Fehler zurück.', checks: [...o.pcs.flatMap((id) => officeChecks(id).slice(1)), CLEAN] },
    ],
    reports: [
      { id: 'hurt', text: `${o.who[0]}: „${text}“`, holds, later: LATER(o.who[0]), parts: officeChecks(hurt).map((c, i) => ({ name: ['Internet', 'Server', 'Drucker'][i], checks: [c] })) },
      { id: 'rest', text: 'Jetzt meldet sich noch jemand: Bei mir ging es vorhin noch!', checks: rest.flatMap(officeChecks) },
    ],
  };
}

const REPAIR = {
  /** Broken patch cable. */
  kabel(rnd) {
    const o = office(rnd);
    const hurt = pick(rnd, o.pcs);
    const cable = cablesOf(o.plan.state, hurt)[0];
    cable.broken = true;
    return { o, vars: { pc: o.plan.node(hurt).name }, ...officeCase(o, hurt, 'Bei mir geht gar nichts. Kein Drucker, kein Server, kein Internet.', gone(hurt, [WEB, SRV, PRT])), solution: [{ type: 'disconnect', cable: cable.id }, { type: 'connect', a: hurt, b: 'sw' }] };
  },
  /** Wrong DNS server on one PC. */
  dns(rnd) {
    const o = office(rnd);
    const hurt = pick(rnd, o.pcs);
    const n = o.plan.node(hurt);
    const right = n.cfg.dns;
    const wrong = pick(rnd, [o.net(200 + int(rnd, 0, 40)), o.gw, o.printer]);
    n.cfg.dns = wrong;
    return { o, vars: { pc: n.name, wrong, right }, ...officeCase(o, hurt, 'Bei mir öffnet sich keine Internetseite und der Drucker wird nicht gefunden.', [{ t: 'dead', from: hurt, to: 'net', name: PUBLIC_NAME }, { t: 'unknown', from: hurt, name: PRINTER_NAME }]), solution: [setIp(hurt, n.cfg, { dns: right })] };
  },
  /** Wrong gateway on one PC. */
  gateway(rnd) {
    const o = office(rnd);
    const hurt = pick(rnd, o.pcs);
    const n = o.plan.node(hurt);
    const wrong = pick(rnd, [o.net(200 + int(rnd, 0, 40)), o.net(200 + int(rnd, 0, 40)), o.printer]);
    n.cfg.gw = wrong;
    return { o, vars: { pc: n.name, wrong, right: o.gw }, ...officeCase(o, hurt, 'Drucken geht, der Server auch. Nur ins Internet komme ich nicht.', gone(hurt, [WEB])), solution: [setIp(hurt, n.cfg, { gw: o.gw })] };
  },
  /** A PC with the address of another device. */
  doppelt(rnd) {
    const o = office(rnd);
    const [hurt, other] = shuffle(rnd, o.pcs);
    const twin = pick(rnd, [other, 'printer']);
    const n = o.plan.node(hurt);
    n.cfg.ip = o.plan.node(twin).cfg.ip;
    const free = o.net(70 + int(rnd, 0, 20));
    const spec = officeCase(o, hurt, 'Mal geht das Netz, mal nicht. Seit gestern Abend steht hier mein neuer PC.', [{ t: 'flaky', from: hurt }]);
    Object.assign(spec.reports[1], { text: `${o.who[1]}: „Bei uns im Netz hakt es auch ständig.“`, holds: [{ t: 'flaky', from: other }], later: [`${o.who[1]}: „Bei uns geht gerade auch nicht alles richtig.“`] });
    return { o, vars: { pc: n.name, twin: twin === 'printer' ? 'der Drucker' : o.plan.node(twin).name, dup: n.cfg.ip, free }, ...spec, solution: [setIp(hurt, n.cfg, { ip: free })] };
  },
  /** Switch port in the wrong VLAN. */
  vlan(rnd) {
    const [right, wrong] = shuffle(rnd, [10, 20, 30, 40, 50]);
    const o = office(rnd, { vlan: right });
    const hurt = pick(rnd, o.pcs);
    const c = cablesOf(o.plan.state, hurt)[0];
    const port = c.a.n === 'sw' ? c.a.p : c.b.p;
    o.plan.node('sw').ports[port].vlan = wrong;
    return { o, vars: { pc: o.plan.node(hurt).name, right, wrong, port: port + 1 }, ...officeCase(o, hurt, 'Seit dem Umzug an die neue Dose geht nichts mehr. Das Kabel steckt und die Lampe leuchtet.', [{ t: 'link', node: hurt }, ...gone(hurt, [WEB, SRV, PRT])]), solution: [{ type: 'port', node: 'sw', port, vlan: right }] };
  },
  /** DHCP service off or range used up. */
  dhcp(rnd) {
    const off = rnd() < 0.5;
    const o = office(rnd, { dhcp: true, pcs: 3, cells: [[0, 1], [2, 1], [0, 2]] });
    const server = o.plan.node('server');
    const from = int(rnd, 70, 180); // above every fixed address of the office
    server.pool.from = o.net(from);
    server.pool.to = o.net(from + 50);
    const good = { ...server.pool };
    if (off) server.pool.on = false;
    else server.pool.to = o.net(from + 1);
    const hurt = off ? o.pcs : ['pc3'];
    const name = (id) => o.plan.node(id).name;
    return {
      o,
      vars: {
        off: off ? 'aus' : 'an',
        betroffen: hurt.map(name).join(', '),
        ursache: off ? 'Auf dem Server war der DHCP-Dienst ausgeschaltet.' : `Der DHCP-Bereich ging nur von ${good.from} bis ${server.pool.to}. Das sind 2 Adressen für 3 PCs.`,
        tipp: off ? 'Schau am Server nach, ob der DHCP-Dienst überhaupt läuft.' : `Schau am Server nach, wie viele Adressen im DHCP-Bereich liegen, und zähle die PCs.`,
        loesung: off ? 'Schalte am Server unter „DHCP“ den Dienst wieder ein und übernimm die Einstellung.' : `Setze am Server unter „DHCP“ die letzte Adresse höher, zum Beispiel auf ${good.to}, und übernimm die Einstellung.`,
      },
      goals: [
        { id: 'lease', text: 'Alle PCs bekommen ihre Adresse vom DHCP-Server.', checks: o.pcs.map((node) => ({ t: 'dhcp', node })) },
        { id: 'all', text: 'Alle PCs erreichen Internet, Server und Drucker über den Namen, und es bleibt kein Fehler zurück.', checks: [...o.pcs.flatMap(officeChecks), CLEAN] },
      ],
      reports: [
        { id: 'lease', text: `${o.who[0]}: „${off ? 'Seit dem Neustart des Servers kommt keiner mehr ins Netz.' : `Zwei PCs laufen, nur ${name('pc3')} bekommt keine Verbindung.`}“`, holds: [...(off ? [] : ['pc1', 'pc2'].flatMap(officeChecks)), ...hurt.flatMap((id) => gone(id, [WEB, SRV, PRT]))], later: [`${o.who[0]}: „{x} bekommt keine Adresse vom Server.“`, `${o.who[0]}: „{x} bekommen keine Adresse vom Server.“`], parts: o.pcs.map((node) => ({ name: name(node), checks: [{ t: 'dhcp', node }] })) },
        { id: 'all', text: `${o.who[1]}: „${off ? 'Internet und Drucker gehen bei uns allen nicht.' : `Internet und Drucker gehen an ${name('pc3')} nicht.`}“`, holds: hurt.flatMap((id) => gone(id, [WEB, PRT])), later: Array(2).fill(`${o.who[1]}: „An {x} geht gerade nicht alles richtig.“`), parts: o.pcs.map((id) => ({ name: name(id), checks: officeChecks(id) })) },
      ],
      solution: [{ type: 'pool', node: 'server', pool: good }],
    };
  },
  /** DNS entry with the old address of the printer. */
  eintrag(rnd) {
    const o = office(rnd);
    const server = o.plan.node('server');
    const old = o.net(200 + int(rnd, 0, 40));
    server.dns.records[1].ip = old;
    const print = o.pcs.map((from) => ({ t: 'ping', from, to: 'printer', name: PRINTER_NAME }));
    const rest = o.pcs.flatMap((id) => officeChecks(id).slice(0, 2));
    return {
      o, vars: { old, right: o.printer, name: PRINTER_NAME },
      goals: [
        { id: 'print', text: `Alle PCs erreichen den Drucker unter ${PRINTER_NAME}, und es bleibt kein Fehler zurück.`, checks: [...print, CLEAN] },
        { id: 'rest', text: 'Internet und Server laufen weiter.', checks: rest },
      ],
      reports: [
        { id: 'print', text: `${o.who[0]}: „Seit der Drucker umgezogen ist, klappt das Drucken nicht mehr. Er ist aber an.“`, holds: print.map((c) => ({ ...c, t: 'dead' })), later: Array(2).fill(`${o.who[0]}: „An {x} klappt das Drucken gerade nicht richtig.“`), parts: print.map((c) => ({ name: o.plan.node(c.from).name, checks: [c] })) },
        { id: 'rest', text: 'Jetzt meldet sich noch jemand: Internet und Server gingen vorhin noch!', checks: rest },
      ],
      solution: [{ type: 'record', node: 'server', name: PRINTER_NAME, ip: o.printer }],
    };
  },
  /** Mask one bit too long: gateway and server look like another network. */
  maske(rnd) {
    const prefix = pick(rnd, [25, 26, 27]);
    const o = office(rnd, { prefix });
    const hurt = pick(rnd, o.pcs);
    const n = o.plan.node(hurt);
    n.cfg.prefix = prefix + 1;
    const spec = officeCase(o, hurt, 'Den Drucker kann ich anpingen, aber Server und Internet sind weg.', [{ t: 'ping', from: hurt, to: 'printer' }, ...gone(hurt, [WEB, SRV])]);
    const net = toIp(netOf(toNum(o.gw), prefix));
    const plan = o.pcs.map((node) => ({ t: 'net', node, net, prefix }));
    spec.goals.push({ id: 'plan', text: 'Alle PCs sind nach dem Netzplan eingestellt.', checks: plan });
    spec.reports.push({ id: 'plan', text: 'Die Administration sagt: „Bitte alles genau nach dem Netzplan einstellen.“', checks: plan });
    return {
      o,
      vars: { pc: n.name, net, prefix, right: maskText(prefix), wrong: maskText(prefix + 1), wrongPrefix: prefix + 1, wrongNet: netText(toNum(n.cfg.ip), prefix + 1), wrongEnd: toIp(broadcastOf(toNum(n.cfg.ip), prefix + 1)), gw: o.gw, block: 2 ** (32 - prefix), mask: 256 - 2 ** (32 - prefix) },
      ...spec, solution: [setIp(hurt, n.cfg, { prefix })],
    };
  },
  /** Server in another network cannot answer: gateway missing or mask too short. */
  rueckweg(rnd) {
    const o = twoNets(rnd);
    const { plan, a, b } = o;
    const srv = b(int(rnd, 5, 15));
    plan.add('server', 'server', 'Server', 1, 2, fix(srv, 24, b(1), PUBLIC_DNS)).cable('server', 'sw2');
    plan.node('pc1').cfg = fix(a(int(rnd, 20, 90)), 24, a(1), PUBLIC_DNS).cfg;
    plan.node('pc2').cfg = fix(b(int(rnd, 20, 90)), 24, b(1), PUBLIC_DNS).cfg;
    Object.assign(plan.node('router').ifs[0], lan(a(1), 24));
    Object.assign(plan.node('router').ifs[1], lan(b(1), 24));
    const n = plan.node('server');
    const solution = [setIp('server', n.cfg)];
    const fault = pick(rnd, ['fehlt', 'falsch', 'maske']);
    if (fault === 'fehlt') n.cfg.gw = '';
    if (fault === 'falsch') n.cfg.gw = b(200 + int(rnd, 0, 40));
    if (fault === 'maske') n.cfg.prefix = 16;
    const [p1, p2] = [plan.node('pc1').name, plan.node('pc2').name];
    const [far, near] = ['pc1', 'pc2'].map((from) => ({ t: 'ping', from, to: 'server' }));
    const rest = [...['pc1', 'pc2'].map((from) => ({ t: 'ping', from, to: 'net', name: PUBLIC_NAME })), { t: 'ping', from: 'pc1', to: 'pc2' }];
    const text = {
      fehlt: [`Am Server war kein Standardgateway eingetragen.`, `Trage am Server das Gateway ${b(1)} ein.`],
      falsch: [`Am Server war das falsche Standardgateway ${n.cfg.gw} eingetragen.`, `Trage am Server das Gateway ${b(1)} ein.`],
      maske: [`Am Server stand die Maske 255.255.0.0. Damit hielt er ${p1} für einen Nachbarn im eigenen Netz und schickte die Antwort nie zum Router.`, 'Stelle am Server die Maske 255.255.255.0 (/24) ein.'],
    }[fault];
    return {
      o, vars: { pc1: p1, pc2: p2, srv, netA: `${a(0)}/24`, netB: `${b(0)}/24`, ursache: text[0], loesung: text[1] },
      goals: [
        { id: 'far', text: `Beide PCs erreichen den Server unter ${srv}, und es bleibt kein Fehler zurück.`, checks: [far, near, { t: 'net', node: 'server', net: b(0), prefix: 24, ip: srv }, { t: 'ping', from: 'server', to: 'net' }, CLEAN] },
        { id: 'rest', text: 'Beide PCs kommen ins Internet und erreichen sich gegenseitig.', checks: rest },
      ],
      reports: [
        { id: 'far', text: `${o.who[0]} (${p1}): „Der Server ist für mich tot. Internet geht.“`, holds: [{ ...far, t: 'dead' }], later: LATER(`${o.who[0]} (${p1})`), parts: [{ name: 'Server', checks: [far] }, { name: 'Internet', checks: [rest[0]] }] },
        { id: 'near', text: `${o.who[1]} (${p2}): „Jetzt ist der Server bei mir auch weg!“`, holds: [far, near].map((c) => ({ ...c, t: 'dead' })), later: [`${o.who[1]} (${p2}): „Den Server erreiche ich gerade nicht richtig.“`], checks: [near] },
        { id: 'rest', text: 'Jetzt meldet sich noch jemand: Internet und die Verbindung zwischen den PCs gingen vorhin noch!', checks: rest.slice(1) },
      ],
      solution,
    };
  },
  /** Link between two switches is an access link: only one VLAN passes. */
  trunk(rnd) {
    const [va, vb] = shuffle(rnd, [10, 20, 30, 40, 50]);
    const [x, y] = [int(rnd, 1, 250), int(rnd, 1, 250)];
    const [a, b] = [(n) => `192.168.${x}.${n}`, (n) => `10.${y}.${vb}.${n}`];
    const plan = new Plan(3);
    plan.add('sw1', 'switch', 'Switch EG', 1, 0).add('sw2', 'switch', 'Switch OG', 1, 1);
    const [k, t] = [int(rnd, 10, 40), int(rnd, 50, 90)];
    plan.add('pc1', 'pc', 'PC EG', 0, 0, fix(a(k), 24)).add('tel1', 'pc', 'Gast EG', 2, 0, fix(b(t), 24));
    plan.add('pc2', 'pc', 'PC OG', 0, 1, fix(a(k + 1), 24)).add('tel2', 'pc', 'Gast OG', 2, 1, fix(b(t + 1), 24));
    plan.cable('sw1', 'sw2').cable('pc1', 'sw1').cable('tel1', 'sw1').cable('pc2', 'sw2').cable('tel2', 'sw2');
    for (const id of ['sw1', 'sw2']) {
      const { ports } = plan.node(id);
      ports[0].vlan = va; // the link: access instead of trunk
      ports[1].vlan = va;
      ports[2].vlan = vb;
    }
    const who = shuffle(rnd, PEOPLE);
    const guest = [{ t: 'ping', from: 'tel1', to: 'tel2' }];
    const staff = [{ t: 'ping', from: 'pc1', to: 'pc2' }];
    const inVlan = (nodes, v) => nodes.map((node, i) => ({ t: 'vlan', node, vlan: v, sw: ['sw1', 'sw2'][i] }));
    const apart = [{ t: 'apart', a: ['pc1', 'pc2'], b: ['tel1', 'tel2'] }];
    return {
      o: { plan, company: pick(rnd, COMPANIES), who }, vars: { va, vb },
      goals: [
        { id: 'guest', text: `Gast EG (am Switch EG) und Gast OG (am Switch OG) liegen in VLAN ${vb} und erreichen sich, und es bleibt kein Fehler zurück.`, checks: [...inVlan(['tel1', 'tel2'], vb), ...guest, CLEAN] },
        { id: 'office', text: `PC EG (am Switch EG) und PC OG (am Switch OG) liegen in VLAN ${va} und erreichen sich.`, checks: [...inVlan(['pc1', 'pc2'], va), ...staff] },
        { id: 'apart', text: 'Büro und Gäste bleiben getrennt.', checks: apart },
      ],
      reports: [
        { id: 'guest', text: `${who[0]}: „Die Gäste-PCs im Erdgeschoss und im Obergeschoss finden sich nicht.“`, holds: [{ ...guest[0], t: 'dead' }], later: [`${who[0]}: „Die Verbindung zwischen den Gäste-PCs hakt ständig.“`], checks: guest },
        { id: 'office', text: `${who[1]}: „Jetzt sehen sich die Büro-PCs nicht mehr!“`, holds: [{ ...staff[0], t: 'dead' }], later: [`${who[1]}: „Die Verbindung zwischen den Büro-PCs hakt ständig.“`], checks: staff },
        { id: 'apart', text: 'Die Datenschutzbeauftragte meldet: Gäste hängen im selben Netz wie das Büro!', checks: apart },
      ],
      solution: ['sw1', 'sw2'].map((node) => ({ type: 'port', node, port: 0, trunk: true })),
    };
  },
};

/** Router with two switches, one PC each, cables ready, nothing configured. */
function twoNets(rnd) {
  const plan = new Plan(3);
  const x = int(rnd, 1, 120);
  const [n1, n2] = shuffle(rnd, ROOMS);
  plan.add('router', 'router', 'Router', 1, 0).add('net', 'internet', 'Internet', 2, 0);
  plan.add('sw1', 'switch', 'Switch 1', 0, 1).add('sw2', 'switch', 'Switch 2', 2, 1);
  plan.add('pc1', 'pc', `PC ${n1}`, 0, 2).add('pc2', 'pc', `PC ${n2}`, 2, 2);
  plan.cable('router', 'net').cable('router', 'sw1').cable('router', 'sw2').cable('pc1', 'sw1').cable('pc2', 'sw2');
  return { plan, a: (n) => `192.168.${x}.${n}`, b: (n) => `192.168.${x + 100}.${n}`, who: shuffle(rnd, PEOPLE), company: pick(rnd, COMPANIES), names: [n1, n2] };
}

const BUILD = {
  /** Introduction: plug in one cable, set one address. */
  start(rnd) {
    const net = randomNet(rnd);
    const [r1, r2] = shuffle(rnd, ROOMS);
    const own = int(rnd, 10, 40);
    const free = own + int(rnd, 1, 9);
    const plan = new Plan(2);
    plan.add('sw', 'switch', 'Switch', 1, 0).add('pc1', 'pc', `PC ${r1}`, 0, 1, fix(net(own), 24)).add('pc2', 'pc', `PC ${r2}`, 2, 1, { cfg: { dhcp: false, ip: '', prefix: 24, gw: '', dns: '' } }).cable('pc1', 'sw');
    plan.state.sent = false;
    return {
      o: { plan, company: pick(rnd, COMPANIES) }, vars: { pc1: `PC ${r1}`, pc2: `PC ${r2}`, ip1: net(own), ip2: net(free), mask: maskText(24) },
      goals: [
        { id: 'link', text: `PC ${r2} ist verkabelt.`, checks: [{ t: 'link', node: 'pc2' }] },
        { id: 'addr', text: `PC ${r2} hat eine eigene Adresse im selben Netz wie PC ${r1} (Maske ${maskText(24)}).`, checks: [{ t: 'own', node: 'pc2' }, { t: 'net', node: 'pc2', net: net(0), prefix: 24 }] },
        { id: 'ping', text: `Dein Ping zwischen PC ${r1} und PC ${r2} kommt an, und es bleibt kein Fehler zurück.`, checks: [CLEAN, { t: 'sent' }, { t: 'ping', from: 'pc2', to: 'pc1' }] },
      ],
      solution: [{ type: 'connect', a: 'pc2', b: 'sw' }, setIp('pc2', fix(net(free), 24).cfg), { type: 'ping', a: 'pc2', b: 'pc1' }],
    };
  },
  /** New PC in a working office. */
  neu(rnd) {
    const o = office(rnd);
    const n = o.plan.node('pc2');
    const good = { ...n.cfg };
    n.cfg = { dhcp: false, ip: '', prefix: 24, gw: '', dns: '' };
    const other = o.plan.node('pc1');
    return {
      o,
      vars: { pc: n.name, net: o.net(0), mask: maskText(24), gw: o.gw, dns: o.srv, used: [o.gw, o.srv, other.cfg.ip, o.printer].join(', '), free: good.ip },
      goals: [
        { id: 'local', text: `${n.name} liegt mit einer festen Adresse im Netz ${o.net(0)}/24 und erreicht Server und Drucker.`, checks: [{ t: 'fixed', node: 'pc2' }, { t: 'net', node: 'pc2', net: o.net(0), prefix: 24 }, { t: 'ping', from: 'pc2', to: 'server' }, { t: 'ping', from: 'pc2', to: 'printer' }] },
        { id: 'gw', text: `${n.name} erreicht das Internet (9.9.9.9) über das Gateway ${o.gw}.`, checks: [{ t: 'gw', node: 'pc2', ip: o.gw }, { t: 'ping', from: 'pc2', to: 'net' }] },
        { id: 'dns', text: `${n.name} öffnet ${PUBLIC_NAME} und findet ${PRINTER_NAME} über den DNS-Server ${o.srv}, und es bleibt kein Fehler zurück.`, checks: [{ t: 'dns', node: 'pc2', ip: o.srv }, officeChecks('pc2')[0], officeChecks('pc2')[2], CLEAN] },
        { id: 'rest', text: `${other.name} funktioniert weiter.`, checks: officeChecks('pc1') },
      ],
      solution: [setIp('pc2', good)],
    };
  },
  /** Place a switch, plug everything in, DHCP on the router. */
  dhcp(rnd) {
    const net = randomNet(rnd);
    const [r1, r2] = shuffle(rnd, ROOMS);
    const min = pick(rnd, [20, 25, 30, 40, 50]);
    const printer = int(rnd, 2, 9);
    const plan = new Plan(3);
    plan.add('router', 'router', 'Router', 1, 0).add('net', 'internet', 'Internet', 2, 0);
    Object.assign(plan.node('router').ifs[0], lan(net(1), 24));
    plan.add('pc1', 'pc', `PC ${r1}`, 0, 2).add('printer', 'printer', 'Drucker', 1, 2, fix(net(printer), 24, net(1))).add('pc2', 'pc', `PC ${r2}`, 2, 2);
    plan.cable('router', 'net');
    const from = 100;
    const all = ['pc1', 'pc2'];
    return {
      o: { plan, company: pick(rnd, COMPANIES) },
      vars: { pc1: `PC ${r1}`, pc2: `PC ${r2}`, min, printer: net(printer), gw: net(1), from: net(from), to: net(from + min - 1) },
      goals: [
        { id: 'lease', text: `Beide PCs bekommen ihre Adresse per DHCP vom Router, aus dem Netz ${net(0)}/24.`, checks: all.flatMap((node) => [{ t: 'dhcp', node, from: 'router' }, { t: 'net', node, net: net(0), prefix: 24 }]) },
        { id: 'pool', text: `Der DHCP-Bereich am Router (LAN 1, ${net(1)}) hat mindestens ${min} Adressen und lässt die feste Adresse des Druckers aus.`, checks: [{ t: 'net', node: 'router', net: net(0), prefix: 24, port: 0, ip: net(1) }, { t: 'pool', min, avoid: ['printer'] }] },
        { id: 'print', text: `Beide PCs erreichen den Drucker unter ${net(printer)}, und es bleibt kein Fehler zurück.`, checks: [{ t: 'net', node: 'printer', net: net(0), prefix: 24, ip: net(printer) }, ...all.map((id) => ({ t: 'ping', from: id, to: 'printer' })), CLEAN] },
        { id: 'www', text: `Beide PCs bekommen den DNS-Server ${PUBLIC_DNS} und öffnen ${PUBLIC_NAME}.`, checks: all.flatMap((id) => [{ t: 'dns', node: id, ip: PUBLIC_DNS }, { t: 'ping', from: id, to: 'net', name: PUBLIC_NAME }]) },
      ],
      solution: [
        { type: 'add', kind: 'switch', x: 1, y: 1 },
        ...['router', 'pc1', 'pc2', 'printer'].map((a) => ({ type: 'connect', a, b: `n${plan.state.next}` })),
        { type: 'iface', node: 'router', i: 0, ip: net(1), prefix: 24, pool: { on: true, from: net(from), to: net(from + min - 1), gw: '', dns: PUBLIC_DNS } },
      ],
    };
  },
  /** Separate guests and office on one switch. */
  gaeste(rnd) {
    const net = randomNet(rnd);
    const [va, vb] = shuffle(rnd, [10, 20, 30, 40, 50]);
    const h = shuffle(rnd, Array.from({ length: 60 }, (_, i) => i + 10));
    const plan = new Plan(3);
    plan.add('sw', 'switch', 'Switch', 1, 1);
    plan.add('pc', 'pc', 'PC Büro', 0, 0, fix(net(h[0]), 24)).add('printer', 'printer', 'Drucker Büro', 2, 0, fix(net(h[1]), 24));
    plan.add('g1', 'pc', 'Gast 1', 0, 2, fix(net(h[2]), 24)).add('g2', 'pc', 'Gast 2', 2, 2, fix(net(h[3]), 24));
    for (const id of shuffle(rnd, ['pc', 'printer', 'g1', 'g2'])) plan.cable(id, 'sw');
    const port = (id) => { const [c] = cablesOf(plan.state, id); return c.a.n === 'sw' ? c.a.p : c.b.p; };
    return {
      o: { plan, company: pick(rnd, COMPANIES) },
      vars: { va, vb, portsA: ['pc', 'printer'].map((id) => port(id) + 1).sort().join(' und '), portsB: ['g1', 'g2'].map((id) => port(id) + 1).sort().join(' und ') },
      goals: [
        { id: 'office', text: `PC Büro und Drucker Büro liegen in VLAN ${va} und erreichen sich.`, checks: [...['pc', 'printer'].map((node) => ({ t: 'vlan', node, vlan: va, sw: 'sw' })), { t: 'ping', from: 'pc', to: 'printer' }] },
        { id: 'guest', text: `Gast 1 und Gast 2 liegen in VLAN ${vb} und erreichen sich.`, checks: [...['g1', 'g2'].map((node) => ({ t: 'vlan', node, vlan: vb, sw: 'sw' })), { t: 'ping', from: 'g1', to: 'g2' }] },
        { id: 'apart', text: 'Gäste und Büro sind auf Schicht 2 getrennt, und es bleibt kein Fehler zurück.', checks: [{ t: 'apart', a: ['pc', 'printer'], b: ['g1', 'g2'] }, CLEAN] },
      ],
      solution: [['pc', va], ['printer', va], ['g1', vb], ['g2', vb]].map(([id, vlan]) => ({ type: 'port', node: 'sw', port: port(id), vlan })),
    };
  },
  /** Two subnets of the smallest fitting size. */
  teilnetze(rnd) {
    const o = twoNets(rnd);
    const { plan, a } = o;
    const hosts = int(rnd, 11, 100);
    const prefix = prefixForHosts(hosts);
    const block = 2 ** (32 - prefix);
    const [p1, p2] = o.names.map((n) => `PC ${n}`);
    const nets = [a(0), a(block)];
    const cfg = [0, block].map((s) => fix(a(s + 10), prefix, a(s + 1), PUBLIC_DNS).cfg);
    for (const id of ['pc1', 'pc2']) plan.node(id).cfg = { dhcp: false, ip: '', prefix: 24, gw: '', dns: '' };
    return {
      o,
      vars: {
        net: a(0), hosts, prefix, mask: maskText(prefix), bits: 32 - prefix, block, usable: usableHosts(prefix), less: usableHosts(prefix + 1), dep1: o.names[0], dep2: o.names[1], net1: nets[0], net2: nets[1],
        end1: a(block - 1), end2: a(2 * block - 1), gw1: a(1), gw2: a(block + 1), host1: a(10), host2: a(block + 10), dns: PUBLIC_DNS,
      },
      goals: [
        { id: 'net1', text: `${p1} und LAN 1 des Routers liegen fest eingestellt im ersten Teilnetz, mit der passenden Maske.`, checks: [{ t: 'net', node: 'pc1', net: nets[0], prefix, sought: 'ersten' }, { t: 'fixed', node: 'pc1' }, { t: 'net', node: 'router', net: nets[0], prefix, port: 0, sought: 'ersten' }] },
        { id: 'net2', text: `${p2} und LAN 2 des Routers liegen fest eingestellt im zweiten Teilnetz, mit der passenden Maske.`, checks: [{ t: 'net', node: 'pc2', net: nets[1], prefix, sought: 'zweiten' }, { t: 'fixed', node: 'pc2' }, { t: 'net', node: 'router', net: nets[1], prefix, port: 1, sought: 'zweiten' }] },
        { id: 'route', text: 'Die beiden PCs erreichen sich über den Router.', checks: [{ t: 'ping', from: 'pc1', to: 'pc2' }] },
        { id: 'www', text: `Beide PCs nutzen den DNS-Server ${PUBLIC_DNS} und öffnen ${PUBLIC_NAME}, und es bleibt kein Fehler zurück.`, checks: [...['pc1', 'pc2'].flatMap((from) => [{ t: 'dns', node: from, ip: PUBLIC_DNS }, { t: 'ping', from, to: 'net', name: PUBLIC_NAME }]), CLEAN] },
      ],
      solution: [
        ...[0, 1].map((i) => ({ type: 'iface', node: 'router', i, ip: cfg[i].gw, prefix, pool: noPool() })),
        setIp('pc1', cfg[0]), setIp('pc2', cfg[1]),
      ],
    };
  },
  /** Inter-VLAN routing over one trunk. */
  stick(rnd) {
    const [va, vb] = shuffle(rnd, [10, 20, 30, 40, 50]);
    const x = int(rnd, 1, 250);
    const at = (v, n) => `10.${x}.${v}.${n}`;
    const [r1, r2] = shuffle(rnd, ROOMS);
    const gwLast = pick(rnd, [1, 254]);
    const plan = new Plan(3);
    plan.add('router', 'router', 'Router', 1, 0).add('net', 'internet', 'Internet', 2, 0).add('sw', 'switch', 'Switch', 1, 1);
    plan.add('pc1', 'pc', `PC ${r1}`, 0, 2, fix(at(va, int(rnd, 20, 90)), 24, at(va, gwLast), PUBLIC_DNS));
    plan.add('pc2', 'pc', `PC ${r2}`, 2, 2, fix(at(vb, int(rnd, 20, 90)), 24, at(vb, gwLast), PUBLIC_DNS));
    plan.cable('router', 'net').cable('router', 'sw').cable('pc1', 'sw').cable('pc2', 'sw');
    return {
      o: { plan, company: pick(rnd, COMPANIES) },
      vars: { va, vb, pc1: `PC ${r1}`, pc2: `PC ${r2}`, gw1: at(va, gwLast), gw2: at(vb, gwLast), net1: `${at(va, 0)}/24`, net2: `${at(vb, 0)}/24` },
      goals: [
        { id: 'vlan', text: `PC ${r1} liegt in VLAN ${va} und Netz ${at(va, 0)}/24, PC ${r2} in VLAN ${vb} und Netz ${at(vb, 0)}/24.`, checks: [['pc1', va], ['pc2', vb]].flatMap(([node, vlan]) => [{ t: 'vlan', node, vlan }, { t: 'net', node, net: at(vlan, 0), prefix: 24 }]) },
        { id: 'uplink', text: 'Vom Netz zum Router führt nur ein Kabel (das zum Internet zählt nicht mit).', checks: [{ t: 'uplink' }] },
        { id: 'gw', text: `Der Router hat in VLAN ${va} die Adresse ${at(va, gwLast)} und in VLAN ${vb} die Adresse ${at(vb, gwLast)}, und es bleibt kein Fehler zurück.`, checks: [...[va, vb].map((v) => ({ t: 'net', node: 'router', vlan: v, net: at(v, 0), prefix: 24, ip: at(v, gwLast) })), CLEAN] },
        { id: 'route', text: 'Die beiden PCs erreichen sich über den Router.', checks: [{ t: 'apart', a: ['pc1'], b: ['pc2'] }, { t: 'ping', from: 'pc1', to: 'pc2' }] },
        { id: 'www', text: `Beide PCs öffnen ${PUBLIC_NAME}.`, checks: ['pc1', 'pc2'].map((from) => ({ t: 'ping', from, to: 'net', name: PUBLIC_NAME })) },
      ],
      solution: [
        { type: 'port', node: 'sw', port: 0, trunk: true }, { type: 'port', node: 'sw', port: 1, vlan: va }, { type: 'port', node: 'sw', port: 2, vlan: vb },
        ...[[va, 2], [vb, 3]].flatMap(([vlan, i]) => [{ type: 'subif', node: 'router', port: 0, vlan }, { type: 'iface', node: 'router', i, ip: at(vlan, gwLast), prefix: 24, pool: noPool() }]),
      ],
    };
  },
};

const FREE = {
  /** Almost empty table. */
  leer() {
    const plan = new Plan(5);
    plan.add('net', 'internet', 'Internet', 2, 0).add('router', 'router', 'Router', 1, 0).cable('router', 'net');
    Object.assign(plan.node('router').ifs[0], lan('192.168.1.1', 24, { on: true, from: '192.168.1.100', to: '192.168.1.150', dns: PUBLIC_DNS }));
    return { o: { plan }, vars: {} };
  },
  /** Working company with two VLANs, ready to be broken. */
  firma(rnd) {
    const o = office(rnd, { vlan: 10, dhcp: true, cells: [[0, 1], [2, 1]] });
    const { plan } = o;
    plan.state.rows = 4;
    const guest = (n) => `10.20.20.${n}`;
    // Trunk to the router: one tagged interface per VLAN.
    const { ifs } = plan.node('router');
    ifs.push({ port: 0, vlan: 10, ...lan(ifs[0].ip, 24) }, { port: 0, vlan: 20, ...lan(guest(1), 24, { on: true, from: guest(50), to: guest(99), dns: PUBLIC_DNS }) });
    ifs[0].ip = '';
    plan.add('g1', 'pc', 'Gast 1', 0, 2).add('g2', 'pc', 'Gast 2', 2, 2).cable('g1', 'sw').cable('g2', 'sw');
    const { ports } = plan.node('sw');
    ports[0] = { trunk: true, vlan: 1 };
    ports[5].vlan = 20;
    ports[6].vlan = 20;
    return { o, vars: { company: o.company } };
  },
};

function create(task, seed) {
  const rnd = createSeededRandom(seed);
  const table = { bauen: BUILD, reparieren: REPAIR, frei: FREE }[task.mode];
  const { o, vars, goals: spec = [], reports = [], solution = [] } = table[task.scene](rnd);
  const { state } = o.plan;
  if (task.mode === 'frei') state.nodes.forEach((n) => { n.fixed = false; });
  if (task.mode === 'reparieren') {
    state.given = problems(state).map((p) => p.id);
    const end = solution.reduce(apply, state);
    state.faults = state.nodes.flatMap((n) => leaves(n).map(([path, wrong]) => ({ id: n.id, path, wrong, right: valueAt(nodeById(end, n.id), path) })).filter((f) => f.wrong !== f.right));
    for (const x of reports) x.first = report(world(state), x).why !== null;
    for (const x of reports) if (x.parts) x.said = x.parts.filter((p) => failed(world(state), p) !== null).map((p) => p.name).join();
  }
  return { state: JSON.parse(JSON.stringify(state)), vars: { firma: o.company ?? '', ...vars, goals: spec, reports }, solution };
}

export const lab = { create, apply, status, goals };
