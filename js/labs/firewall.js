// Firewall lab (since 2.24): one firewall between LAN, DMZ and internet, its rules and test packets.
// First match from top to bottom, default deny at the end. Pure functions, no DOM access.
// Everything shown (messages, goals, test packets, rule notes) comes from walk() and scan(), there is no second set of rules.

import { createSeededRandom } from '../questions.js';

export const MAX_RULES = 12;
export const ZONES = { lan: 'LAN', dmz: 'DMZ', wan: 'Internet' };
export const SERVICES = {
  https: { name: 'HTTPS', port: 'TCP 443' },
  http: { name: 'HTTP', port: 'TCP 80' },
  dns: { name: 'DNS', port: 'UDP 53' },
  ntp: { name: 'NTP', port: 'UDP 123' },
  smtp: { name: 'SMTP', port: 'TCP 25' },
  ssh: { name: 'SSH', port: 'TCP 22' },
  rdp: { name: 'RDP', port: 'TCP 3389' },
  smb: { name: 'SMB', port: 'TCP 445' },
  db: { name: 'Datenbank', port: 'TCP 5432' },
  other: { name: 'anderer Dienst', port: 'z.\u00a0B. TCP 8080' }, // stands for all ports without a name here; only in packets
};
const SERVICE_IDS = Object.keys(SERVICES);
export const RULE_SERVICES = SERVICE_IDS.filter((x) => x !== 'other');

const HOSTS = {
  pc: ['Büro-PC', 'lan', 'pc'], admin: ['Admin-PC', 'lan', 'pc'], file: ['Dateiserver', 'lan', 'server'], db: ['Daten\u00adbank\u00adserver', 'lan', 'db'],
  kasse: ['Kassen-PC', 'lan', 'pc'], praktikum: ['Praktikums-PC', 'lan', 'pc'], drucker: ['Drucker', 'lan', 'printer'], kamera: ['Kamera', 'lan', 'camera'],
  web: ['Webserver', 'dmz', 'server'], mail: ['Mailserver', 'dmz', 'mail'], net: ['Internet', 'wan', 'cloud'],
};

// ---- names ----

const clean = (text) => text.replaceAll('\u00ad', '');
/** "beliebig", a zone or a device; the internet is both. */
export const objectName = (state, id) => (id === 'any' ? 'beliebig' : ZONES[id] ?? clean(hostOf(state, id).name));
export const objectsOf = (state) => ['any', ...['lan', 'dmz'].filter((z) => state.hosts.some((x) => x.zone === z)), ...state.hosts.map((x) => x.id)];
export const serviceText = (svc) => (svc === 'any' ? 'alle Dienste' : `${SERVICES[svc].name} (${SERVICES[svc].port})`);
export const ruleService = (r) => (r.side === 'rep' ? `Antworten von ${SERVICES[r.svc].name} (Quellport ${SERVICES[r.svc].port})` : serviceText(r.svc));
export const ACTIONS = { allow: 'erlauben', deny: 'verweigern' };
export const ruleText = (state, r) => `${objectName(state, r.src)} → ${objectName(state, r.dst)}, ${ruleService(r)}, ${ACTIONS[r.act]}`;
export const packetText = (state, p) => `${objectName(state, p.src)} → ${objectName(state, p.dst)}, ${p.rep ? `Antwort von ${SERVICES[p.svc].name} (Quellport ${SERVICES[p.svc].port})` : serviceText(p.svc)}`;

// ---- the firewall ----

const hostOf = (state, id) => state.hosts.find((x) => x.id === id);
const zoneOf = (state, id) => hostOf(state, id).zone;
const covers = (state, object, host) => object === 'any' || object === host || object === zoneOf(state, host);

/** Why a rule does not fit a packet: 'off' | 'src' | 'dst' | 'svc' | 'side', or null if it fits. */
function mismatch(state, r, p) {
  if (!r.on) return 'off';
  if (!covers(state, r.src, p.src)) return 'src';
  if (!covers(state, r.dst, p.dst)) return 'dst';
  if (r.svc === 'any') return null;
  if (r.svc !== p.svc) return 'svc';
  return (r.side === 'rep') === Boolean(p.rep) ? null : 'side';
}

/** One packet { src, dst, svc, rep } through the rules: every rule looked at, the deciding one (-1: default deny). */
export function walk(state, packet) {
  const steps = [];
  for (const [i, r] of state.rules.entries()) {
    const miss = mismatch(state, r, packet);
    steps.push(miss);
    if (!miss) return { packet, steps, hit: i, allow: r.act === 'allow' };
  }
  return { packet, steps, hit: -1, allow: false };
}

const answerTo = (p) => ({ src: p.dst, dst: p.src, svc: p.svc, rep: true });

/** A whole connection: request and, without connection tracking, the way of the answer. */
export function connect(state, { src, dst, svc }) {
  if (zoneOf(state, src) === zoneOf(state, dst)) return { local: true, req: null, rep: null, ok: true };
  const req = walk(state, { src, dst, svc, rep: false });
  const rep = req.allow && !state.stateful ? walk(state, answerTo(req.packet)) : null;
  return { local: false, req, rep, ok: req.allow && (!rep || rep.allow) };
}

function decision(state, w) {
  if (w.hit >= 0) return `Regel ${w.hit + 1} passt als erste und ${w.allow ? 'erlaubt' : 'verweigert'} das Paket.`;
  return `${state.rules.some((r) => r.on) ? 'Keine Regel passt' : 'Es gibt keine eingeschaltete Regel'}. Dann gilt der feste Schluss: alles verweigern (Default Deny).`;
}

/** Why a connection works or not. */
export function explain(state, c) {
  if (c.local) return 'Beide Geräte stehen in derselben Zone. Das Paket läuft nicht durch die Firewall, ihre Regeln gelten dafür nicht.';
  if (!c.req.allow) return decision(state, c.req);
  if (!c.rep) return `${decision(state, c.req)} Die Firewall merkt sich die Verbindung und lässt die Antworten von selbst zurück.`;
  return `Anfrage: ${decision(state, c.req)} Antwort: ${decision(state, c.rep)} Dieser Paketfilter merkt sich keine Verbindungen und prüft jede Antwort als eigenes Paket.`;
}

/** All packets that cross the firewall; answers only count where the firewall judges them by its rules. */
function packets(state) {
  const list = [];
  for (const rep of state.stateful ? [false] : [false, true]) {
    for (const a of state.hosts) for (const b of state.hosts) if (a.zone !== b.zone) for (const svc of SERVICE_IDS) list.push({ src: a.id, dst: b.id, svc, rep });
  }
  return list;
}

const key = (p) => `${p.src} ${p.dst} ${p.svc}${p.rep ? ' rep' : ''}`;
const connectionsOf = (state, need) => state.hosts.flatMap((a) => state.hosts.filter((b) => a.zone !== b.zone && a.id !== need.not
  && covers(state, need.src, a.id) && covers(state, need.dst, b.id)).map((b) => ({ src: a.id, dst: b.id, svc: need.svc })));

/** The order compared with the rules: broken = needed connections that fail, leaks = packets that pass without need. */
export function scan(state) {
  const wanted = new Set();
  const needs = state.needs.map((need) => {
    const all = connectionsOf(state, need);
    for (const c of all) { wanted.add(key(c)); wanted.add(key(answerTo(c))); }
    return { need, broken: all.map((c) => ({ ...c, way: connect(state, c) })).filter((c) => !c.way.ok) };
  });
  const leaks = packets(state).filter((p) => !wanted.has(key(p))).map((p) => walk(state, p)).filter((w) => w.allow);
  return { needs, leaks };
}

const listOf = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} und ${items.at(-1)}`);

/** Why a rule never decides anything, or null. */
export function idleReason(state, rule) {
  if (!rule.on) return null;
  if (state.stateful && rule.side === 'rep') return 'Greift nie: Diese Firewall lässt Antworten schon von selbst zurück.';
  const index = state.rules.indexOf(rule);
  const hits = packets(state).filter((p) => !mismatch(state, rule, p)).map((p) => walk(state, p).hit);
  if (!hits.length) return 'Greift nie: Quelle und Ziel liegen in derselben Zone. Solche Pakete laufen nicht durch die Firewall.';
  if (hits.includes(index)) return null;
  const earlier = [...new Set(hits)].sort((a, b) => a - b).map((i) => i + 1);
  return `Greift nie: ${earlier.length > 1 ? `Die Regeln ${listOf(earlier)} passen` : `Regel ${earlier[0]} passt`} auf dieselben Pakete und ${earlier.length > 1 ? 'stehen' : 'steht'} weiter oben.`;
}

// ---- actions ----

function readRule(state, a, old) {
  const objects = objectsOf(state);
  if (!objects.includes(a.src) || !objects.includes(a.dst)) return null;
  if (a.svc !== 'any' && !RULE_SERVICES.includes(a.svc)) return null;
  if (a.act !== 'allow' && a.act !== 'deny') return null;
  if (a.side !== 'req' && a.side !== 'rep') return null;
  if (a.side === 'rep' && (a.svc === 'any' || (state.stateful && old?.side !== 'rep'))) return null;
  return { src: a.src, dst: a.dst, svc: a.svc, side: a.side, act: a.act };
}

function apply(state, action) {
  if (!action || typeof action !== 'object') return state;
  const index = state.rules.findIndex((r) => r.id === action.id);
  const rule = state.rules[index];
  const replace = (next) => ({ ...state, rules: state.rules.map((r) => (r === rule ? next : r)) });
  switch (action.type) {
    case 'add': {
      const fields = readRule(state, action);
      if (!fields || state.rules.length >= MAX_RULES) return state;
      return { ...state, next: state.next + 1, rules: [...state.rules, { id: state.next, on: true, ...fields }] };
    }
    case 'set': {
      const fields = rule && readRule(state, action, rule);
      if (!fields || Object.keys(fields).every((k) => fields[k] === rule[k])) return state;
      return replace({ ...rule, ...fields });
    }
    case 'toggle': return rule ? replace({ ...rule, on: !rule.on }) : state;
    case 'delete': return rule ? { ...state, rules: state.rules.filter((r) => r !== rule) } : state;
    case 'move': {
      const to = index + action.by;
      if (!rule || (action.by !== 1 && action.by !== -1) || !state.rules[to]) return state;
      const rules = [...state.rules];
      [rules[index], rules[to]] = [rules[to], rule];
      return { ...state, rules };
    }
    case 'tracking': return state.free && typeof action.on === 'boolean' && action.on !== state.stateful ? { ...state, stateful: action.on } : state;
    default: return state;
  }
}

// ---- messages and goals ----

/** What the people at `c.src` notice when this connection fails. */
function complaint(state, c) {
  if (c.svc === 'https') return c.dst === 'net' ? 'Webseiten im Internet laden nicht.' : 'Die Website lädt nicht.';
  if (c.svc === 'smtp') return c.dst === 'net' ? 'Mails gehen nicht raus.' : 'Meine Mail wird nicht angenommen.';
  if (c.svc === 'ssh') return `Ich komme nicht per SSH auf den ${objectName(state, c.dst)}.`;
  return {
    db: 'Die Datenbank antwortet nicht.', dns: 'Namen von Webseiten werden nicht aufgelöst.', ntp: 'Die Uhr lässt sich nicht stellen.', http: 'Seiten mit http:// laden nicht.',
  }[c.svc];
}

const andMore = (n, one, many) => (n > 0 ? ` Dazu ${n === 1 ? `kommt eine weitere ${one}` : `kommen ${n} weitere ${many}`}.` : '');

function orderStatus(state) {
  const { needs, leaks } = scan(state);
  const list = [];
  const isPlanted = (w) => w.hit >= 0 && state.planted.includes(state.rules[w.hit].id);
  for (const { need, broken } of needs) {
    if (!broken.length) continue;
    const [c] = broken;
    const last = c.way.rep ?? c.way.req;
    list.push({
      id: `need-${need.id}`, kind: 'bad',
      text: `${c.src === 'net' ? 'Von außen' : objectName(state, c.src)}: „${complaint(state, c)}“ Betrifft: ${packetText(state, c)}.${andMore(broken.length - 1, 'gestörte Verbindung', 'gestörte Verbindungen')}`,
      why: explain(state, c.way),
      ...(isPlanted(last) ? { veiled: 'Schick genau dieses Testpaket los und schau, wo es hängen bleibt.' } : {}),
    });
  }
  const groups = new Map();
  for (const w of leaks) {
    const id = `leak-${zoneOf(state, w.packet.src)}-${zoneOf(state, w.packet.dst)}${isPlanted(w) ? '' : '-own'}`;
    groups.set(id, [...(groups.get(id) ?? []), w]);
  }
  for (const [id, ws] of groups) {
    list.push({
      id, kind: 'bad',
      text: `Sicherheitsprüfung: Zu offen. Durch kommt: ${packetText(state, ws[0].packet)}.${andMore(ws.length - 1, 'unnötige Verbindung', 'unnötige Verbindungen')}`,
      why: `${decision(state, ws[0])} Im Auftrag steht diese Verbindung nicht.`,
      ...(isPlanted(ws[0]) ? { veiled: 'Eine Regel lässt das durch, obwohl es im Auftrag nicht vorkommt. Geh die Liste von oben nach unten durch.' } : {}),
    });
  }
  return list.length ? list : [{ id: 'fine', kind: 'ok', text: 'Alles Nötige kommt durch, sonst nichts.' }];
}

/** Free scenes have no order: what stands out in any network. */
function freeStatus(state) {
  const all = packets(state).filter((p) => !p.rep).map((p) => ({ ...p, way: connect(state, p) }));
  const open = all.filter((c) => c.way.req.allow);
  const between = (from, to) => open.filter((c) => zoneOf(state, c.src) === from && zoneOf(state, c.dst) === to);
  const list = [];
  const add = (id, kind, found, text, why) => {
    if (found.length) list.push({ id, kind, text: `${text}: ${packetText(state, found[0])}.${andMore(found.length - 1, 'Verbindung', 'Verbindungen')}`, why: `${decision(state, found[0].way.req)} ${why}` });
  };
  add('f-lan', 'bad', between('wan', 'lan'), 'Das LAN ist aus dem Internet erreichbar', 'So kann jeder von außen interne Geräte angreifen. Von außen gehört nur der nötige Dienst in der DMZ geöffnet.');
  add('f-admin', 'bad', between('wan', 'dmz').filter((c) => ['ssh', 'rdp', 'smb', 'db'].includes(c.svc)), 'Ein interner Dienst ist aus dem Internet offen', 'Fernwartung, Dateifreigaben und Datenbanken gehören nicht offen ins Internet.');
  add('f-dmz', 'warn', between('dmz', 'lan').filter((c) => !(c.svc === 'db' && c.src === 'web' && c.dst === 'db')), 'Aus der DMZ geht es ins LAN', 'Wird ein Server in der DMZ übernommen, steht dem Angreifer dieser Weg offen. Erlaubt sein sollte höchstens das Nötigste.');
  const cut = open.filter((c) => !c.way.ok);
  if (cut.length) list.push({ id: 'f-reply', kind: 'warn', text: `Die Anfrage kommt an, die Antwort bleibt hängen: ${packetText(state, cut[0])}.${andMore(cut.length - 1, 'Verbindung', 'Verbindungen')}`, why: explain(state, cut[0].way) });
  const works = (src, dst) => connect(state, { src, dst, svc: 'https' }).ok;
  if (works('net', 'web')) list.push({ id: 'f-web', kind: 'ok', text: 'Kunden im Internet erreichen die Website.' });
  if (works('pc', 'net')) list.push({ id: 'f-net', kind: 'ok', text: 'Der Büro-PC kommt ins Internet (HTTPS).' });
  if (!open.length) list.push({ id: 'f-none', kind: 'warn', text: 'Gerade kommt keine Anfrage durch.', why: 'Durch kommt eine Anfrage nur, wenn die erste passende Regel sie erlaubt. Passt keine, wird sie verweigert (Default Deny).' });
  return list;
}

const status = (state) => (state.free ? freeStatus(state) : orderStatus(state));

function goals(state) {
  if (state.free) return [];
  const { needs, leaks } = scan(state);
  const inBan = (ban, w) => (w.packet.rep ? false : covers(state, ban.src, w.packet.src) && covers(state, ban.dst, w.packet.dst));
  return [
    ...needs.map(({ need, broken }) => ({ id: need.id, text: need.text, ok: !broken.length })),
    ...state.bans.map((ban) => ({ id: ban.id, text: ban.text, ok: !leaks.some((w) => inBan(ban, w)) })),
    { id: 'tight', text: 'Sonst lässt die Firewall nichts durch.', ok: !leaks.length },
  ];
}

// ---- tasks ----

const WEB = { id: 'web', src: 'any', dst: 'web', svc: 'https', text: 'Die Website auf dem Webserver ist aus dem Internet und aus dem LAN erreichbar (HTTPS).' };
const NET = { id: 'net', src: 'lan', dst: 'net', svc: 'https', text: 'Alle Geräte im LAN kommen per HTTPS ins Internet.' };
const MAIL_IN = { id: 'mailin', src: 'any', dst: 'mail', svc: 'smtp', text: 'Der Mailserver nimmt Mails aus dem Internet und aus dem LAN an (SMTP).' };
const MAIL_OUT = { id: 'mailout', src: 'mail', dst: 'net', svc: 'smtp', text: 'Der Mailserver verschickt Mails ins Internet (SMTP).' };
const DB = { id: 'db', src: 'web', dst: 'db', svc: 'db', text: 'Der Webserver erreicht den Datenbankserver (Datenbank, TCP 5432).' };
const SSH = { id: 'ssh', src: 'admin', dst: 'web', svc: 'ssh', text: 'Der Admin-PC wartet den Webserver per SSH.' };
const EXTRAS = [
  { id: 'extra', src: 'lan', dst: 'net', svc: 'dns', text: 'Alle Geräte im LAN können DNS-Server im Internet fragen.' },
  { id: 'extra', src: 'lan', dst: 'net', svc: 'ntp', text: 'Alle Geräte im LAN holen sich die Uhrzeit aus dem Internet (NTP).' },
  { id: 'extra', src: 'lan', dst: 'net', svc: 'http', text: 'Alle Geräte im LAN erreichen auch alte Webseiten ohne Verschlüsselung (HTTP).' },
];
const NO_WAY_IN = { id: 'ban', src: 'net', dst: 'lan', text: 'Aus dem Internet kommt niemand ins LAN.' };
const COMPANIES = ['Tischlerei Morgenrot', 'Zahnarztpraxis Lindenhof', 'Autohaus Seeblick', 'Bäckerei Kornblume', 'Spedition Nordlicht', 'Hotel Drei Eichen',
  'Druckerei Farbklang', 'Gärtnerei Rosengrund', 'Steuerbüro Hagenau', 'Fahrradladen Kettenblatt'];
const SPECIAL = { kasse: ['Der Kassen-PC', 'den Kassen-PC'], praktikum: ['Der Praktikums-PC', 'den Praktikums-PC'], drucker: ['Der Drucker', 'den Drucker'], kamera: ['Die Kamera', 'die Kamera'] };

const allow = (need, side = 'req') => (side === 'rep'
  ? { src: need.dst, dst: need.src, svc: need.svc, side, act: 'allow' }
  : { src: need.src, dst: need.dst, svc: need.svc, side, act: 'allow' });
const deny = (src, dst) => ({ src, dst, svc: 'any', side: 'req', act: 'deny' });

function makeState(hosts, rules, { needs = [], bans = [], stateful = true, free = false, planted = [] } = {}) {
  const numbered = rules.map((r, i) => ({ id: i + 1, on: true, ...r }));
  return {
    stateful, free, next: rules.length + 1, needs, bans,
    planted: planted.map((r) => rules.indexOf(r) + 1),
    hosts: [...hosts].sort((a, b) => (b === 'net') - (a === 'net')).map((id) => ({ id, name: HOSTS[id][0], zone: HOSTS[id][1], look: HOSTS[id][2] })),
    rules: numbered,
  };
}

const add = (r) => ({ type: 'add', ...r });
const idOf = (state, r) => state.rules.find((x) => ['src', 'dst', 'svc', 'side', 'act'].every((k) => x[k] === r[k])).id;

const SCENES = {
  site: () => {
    const state = makeState(['pc', 'admin', 'web', 'net'], [], { needs: [WEB] });
    return { state, solution: [add(allow(WEB))] };
  },
  office: ({ pick }) => {
    const extra = pick(EXTRAS);
    const state = makeState(['pc', 'admin', pick(['file', 'drucker', 'db']), 'web', 'net'], [allow(WEB)], { needs: [WEB, NET, extra] });
    return { state, vars: { zusatz: serviceText(extra.svc), wofuer: { dns: 'Namen auflösen', ntp: 'die Uhrzeit abgleichen', http: 'auch alte Webseiten ohne Verschlüsselung öffnen' }[extra.svc] }, solution: [add(allow(NET)), add(allow(extra))] };
  },
  exception: ({ pick, shuffle }) => {
    const x = pick(Object.keys(SPECIAL));
    const rules = shuffle([allow(WEB), allow(NET)]);
    const needs = [WEB, { ...NET, not: x, text: 'Alle anderen Geräte im LAN kommen per HTTPS ins Internet.' }];
    const state = makeState(['pc', 'admin', x, 'web', 'net'], rules, { needs, bans: [{ id: 'ban', src: x, dst: 'net', text: `${SPECIAL[x][0]} kommt nicht ins Internet.` }] });
    const up = { type: 'move', id: state.next, by: -1 };
    return { state, vars: { wer: SPECIAL[x][0], wen: SPECIAL[x][1], sperre: ruleText(state, deny(x, 'net')), freigabe: ruleText(state, allow(NET)) }, solution: [add(deny(x, 'net')), ...Array(rules.length - state.rules.findIndex((r) => r.src === 'lan')).fill(up)] };
  },
  dmz: ({ pick }) => {
    const ssh = pick([SSH, { ...SSH, dst: 'mail', text: 'Der Admin-PC wartet den Mailserver per SSH.' }]);
    const given = pick([WEB, MAIL_IN, ssh]);
    const needs = [WEB, MAIL_IN, MAIL_OUT, DB, ssh];
    const state = makeState(['pc', 'admin', 'db', 'web', 'mail', 'net'], [allow(given)], { needs });
    const todo = needs.filter((n) => n !== given).map(allowed);
    return { state, vars: { wartung: objectName(state, ssh.dst), fertig: ruleText(state, allow(given)), regeln: bullets(state, todo) }, solution: todo.map(add) };
  },
  filter: ({ pick }) => {
    const extra = pick(EXTRAS);
    const state = makeState(['pc', 'admin', pick(['file', 'drucker', 'db']), 'web', 'net'], [allow(WEB), allow(WEB, 'rep')], { needs: [WEB, NET, extra], stateful: false });
    const todo = [allow(NET), allow(NET, 'rep'), allow(extra), allow(extra, 'rep')];
    return { state, vars: { zusatz: serviceText(extra.svc), regeln: bullets(state, todo) }, solution: todo.map(add) };
  },
  open: ({ pick, shuffle }) => {
    const [dst, svc] = pick([['pc', 'rdp'], ['admin', 'rdp'], ['admin', 'ssh'], ['file', 'smb'], ['file', 'ssh'], ['file', 'rdp']]);
    const hole = { src: pick(['net', 'any']), dst, svc, side: 'req', act: 'allow' };
    const state = makeState(['pc', 'admin', 'file', 'web', 'net'], shuffle([allow(WEB), allow(NET), hole]), { needs: [WEB, NET], bans: [NO_WAY_IN], planted: [] });
    state.planted = [idOf(state, hole)];
    return { state, vars: { loch: ruleText(state, hole), ziel: objectName(state, dst), dienst: serviceText(svc) }, solution: [{ type: 'delete', id: idOf(state, hole) }] };
  },
  service: ({ pick, shuffle }) => {
    const [need, wrong] = pick([[WEB, 'http'], [NET, 'http'], [DB, 'smb'], [WEB, 'ssh'], [NET, 'dns']]);
    const needs = [WEB, NET, DB];
    const bad = { ...allow(need), svc: wrong };
    const state = makeState(['pc', 'admin', 'db', 'web', 'net'], shuffle(needs.map((n) => (n === need ? bad : allow(n)))), { needs });
    const id = idOf(state, bad);
    state.planted = [id];
    return { state, vars: { falsch: serviceText(wrong), richtig: serviceText(need.svc), regel: ruleText(state, bad) }, solution: [{ type: 'set', id, ...allow(need) }] };
  },
  order: ({ pick, shuffle }) => {
    const [need, block] = pick([[WEB, deny('net', 'any')], [NET, deny('lan', 'net')], [MAIL_OUT, deny('dmz', 'any')]]);
    const needs = [WEB, NET, MAIL_IN, MAIL_OUT];
    const rest = needs.filter((n) => n !== need).map(allowed);
    const state = makeState(['pc', 'admin', 'web', 'mail', 'net'], [block, ...shuffle([allow(need), ...rest])], { needs });
    const id = idOf(state, block);
    state.planted = [id];
    return { state, vars: { sperre: ruleText(state, block), freigabe: ruleText(state, allow(need)) }, solution: Array(needs.length).fill({ type: 'move', id, by: 1 }) };
  },
  late: ({ pick, shuffle }) => {
    const x = pick(Object.keys(SPECIAL));
    const block = deny(x, 'net');
    const rules = shuffle([allow(WEB), allow(NET)]);
    const state = makeState(['pc', 'admin', x, 'web', 'net'], [...rules, block], {
      needs: [WEB, { ...NET, not: x, text: 'Alle anderen Geräte im LAN kommen per HTTPS ins Internet.' }],
      bans: [{ id: 'ban', src: x, dst: 'net', text: `${SPECIAL[x][0]} kommt nicht ins Internet.` }],
    });
    const id = idOf(state, block);
    state.planted = [id, idOf(state, allow(NET))];
    return { state, vars: { wer: SPECIAL[x][0], wen: SPECIAL[x][1], sperre: ruleText(state, block), freigabe: ruleText(state, allow(NET)) }, solution: Array(2 - rules.findIndex((r) => r.src === 'lan')).fill({ type: 'move', id, by: -1 }) };
  },
  reply: ({ pick, shuffle }) => {
    const need = pick([WEB, NET]);
    const how = pick(['off', 'missing', 'svc']);
    const good = allow(need, 'rep');
    const broken = { off: { ...good, on: false }, svc: { ...good, svc: 'http' }, missing: null }[how];
    const others = [allow(WEB), allow(NET), allow(need === WEB ? NET : WEB, 'rep')];
    const state = makeState(['pc', 'admin', 'file', 'web', 'net'], shuffle([...others, ...(broken ? [broken] : [])]), { needs: [WEB, NET], stateful: false });
    const id = broken && idOf(state, broken);
    state.planted = broken ? [id] : [];
    return {
      state,
      vars: {
        antwort: ruleText(state, good), anfrage: ruleText(state, allow(need)),
        was: { off: 'Die Regel für die Antworten war ausgeschaltet.', missing: 'Die Regel für die Antworten fehlte.', svc: 'Die Regel für die Antworten galt für HTTP statt HTTPS.' }[how],
      },
      solution: [{ off: { type: 'toggle', id }, missing: add(good), svc: { type: 'set', id, ...good } }[how]],
    };
  },
  wide: ({ pick, shuffle }) => {
    const wide = { ...pick([{ src: 'web', dst: 'lan' }, { src: 'dmz', dst: 'lan' }, { src: 'dmz', dst: 'any' }]), svc: 'any', side: 'req', act: 'allow' };
    const needs = [WEB, MAIL_IN, DB, SSH];
    const state = makeState(['pc', 'admin', 'db', 'web', 'mail', 'net'], shuffle([allow(WEB), allow(MAIL_IN), allow(SSH), wide]), {
      needs, bans: [{ id: 'ban', src: 'dmz', dst: 'lan', text: 'Aus der DMZ kommt sonst nichts ins LAN.' }],
    });
    const id = idOf(state, wide);
    state.planted = [id];
    return { state, vars: { weit: ruleText(state, wide), eng: ruleText(state, allow(DB)) }, solution: [{ type: 'set', id, ...allow(DB) }] };
  },
  both: ({ pick, shuffle }) => {
    const [need, block] = pick([[WEB, deny('net', 'any')], [NET, deny('lan', 'net')], [MAIL_OUT, deny('dmz', 'net')]]);
    const [dst, svc] = pick([['web', 'ssh'], ['mail', 'ssh'], ['web', 'db'], ['mail', 'rdp']]);
    const hole = { src: 'net', dst, svc, side: 'req', act: 'allow' };
    const needs = [WEB, NET, MAIL_IN, MAIL_OUT];
    // The hole stands above the block, otherwise the block would hide it.
    const state = makeState(['pc', 'admin', 'web', 'mail', 'net'], [hole, block, ...shuffle(needs.map(allowed))], { needs });
    state.planted = [1, 2];
    return {
      state, vars: { loch: ruleText(state, hole), sperre: ruleText(state, block), freigabe: ruleText(state, allow(need)) },
      solution: [{ type: 'delete', id: 1 }, ...Array(needs.length).fill({ type: 'move', id: 2, by: 1 })],
    };
  },
  freeDmz: () => ({ state: makeState(['pc', 'admin', 'db', 'web', 'mail', 'net'], [WEB, NET, MAIL_IN, MAIL_OUT, DB, SSH].map(allowed), { free: true }) }),
  freeFilter: () => ({ state: makeState(['pc', 'admin', 'file', 'web', 'net'], [allow(WEB), allow(WEB, 'rep'), allow(NET)], { free: true, stateful: false }) }),
};

function allowed(need) { return allow(need); }
function bullets(state, rules) { return rules.map((r) => `- ${ruleText(state, r)}`).join('\n'); }

function create(task, seed) {
  const random = createSeededRandom(seed);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const shuffle = (list) => {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };
  const firma = pick(COMPANIES);
  const { state, vars = {}, solution = [] } = SCENES[task.scene]({ pick, shuffle });
  return { state, vars: { firma, ...vars }, solution };
}

export const lab = { create, apply, status, goals };
