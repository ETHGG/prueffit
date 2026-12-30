// Permissions lab (since 2.25): people, groups, folders, share and NTFS permissions of a Windows file server.
// Pure functions, no DOM access. There is ONE evaluation, access(), and ONE text for it, reason(): trial, overview,
// messages and goals all use them.
//
// state = {
//   people: [{ id, name, team }], groups: [{ id, name, kind: 'G' | 'DL' }], members: { [group]: [person or global group] },
//   folders: [{ id, name, file }]   the first one is the shared folder, all others lie directly in it
//   inherit: { [folder]: boolean }  (not for the first), acl: { share: [entry], [folder]: [entry] }
//   entry = { who, allow: level | null, deny: level | null }
//   wants: [{ g, who, f, level: level | null, local }], targets: [{ id, text }], agdlp: boolean }

import { createSeededRandom } from '../questions.js';
import { pick, shuffle } from '../generator.js';

/** Single rights: read (with execute), write, delete, change permissions. */
export const RIGHTS = ['r', 'w', 'd', 'p'];
export const RIGHT_NAMES = Object.freeze({ r: 'Lesen', w: 'Schreiben', d: 'Löschen', p: 'Rechte ändern' });
/** Windows levels and what they contain. Denying „Ändern“ therefore denies reading, too. */
export const LEVELS = Object.freeze({ lesen: 'r', aendern: 'rwd', voll: 'rwdp' });
export const LEVEL_NAMES = Object.freeze({ lesen: 'Lesen', aendern: 'Ändern', voll: 'Vollzugriff' });
export const EVERYONE = 'jeder';
const NEW = 'neu:'; // `neu:<group>`: somebody who is only in this global group

const has = (o, k) => typeof k === 'string' && Object.hasOwn(o, k);
const covers = (level, right) => level !== null && LEVELS[level].includes(right);
const wider = (a, b) => ((LEVELS[a] ?? '').length >= (LEVELS[b] ?? '').length ? a : b);

export const rootOf = (st) => st.folders[0];
export const folderOf = (st, id) => st.folders.find((f) => f.id === id);
export const groupOf = (st, id) => st.groups.find((g) => g.id === id);
const personOf = (st, id) => st.people.find((p) => p.id === id);
export const inherits = (st, f) => f !== rootOf(st).id && st.inherit[f];
export function nameOf(st, id) {
  if (id === EVERYONE) return 'Jeder';
  if (id.startsWith(NEW)) return `eine neue Person in „${nameOf(st, id.slice(NEW.length))}“`;
  return (personOf(st, id) ?? groupOf(st, id)).name;
}
const quote = (st, id) => `„${nameOf(st, id)}“`;
const join = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} und ${list.at(-1)}`);
const capital = (t) => t[0].toUpperCase() + t.slice(1);

/** Who can be put into a permission list. */
export const principals = (st) => [EVERYONE, ...st.groups.filter((g) => g.kind === 'DL').map((g) => g.id), ...st.groups.filter((g) => g.kind === 'G').map((g) => g.id), ...st.people.map((p) => p.id)];

// ================================================================ evaluation

/** Everything a person is: themselves, „Jeder“, their groups and the domain local groups around those. */
const directGroups = (st, who) => (who.startsWith(NEW) ? [who.slice(NEW.length)] : st.groups.filter((g) => st.members[g.id].includes(who)).map((g) => g.id));
function identity(st, who) {
  const direct = directGroups(st, who);
  const outer = st.groups.filter((g) => direct.some((d) => st.members[g.id].includes(d))).map((g) => g.id);
  return new Set([who, EVERYONE, ...direct, ...outer]);
}

/**
 * Decision of one list for one right. `levels`: entries at the folder itself, then the inherited ones. The first level with
 * a matching entry decides, and on the same level „Verweigern“ goes before „Zulassen“. No entry: no access.
 */
function decide(levels, ids, right) {
  const matching = (level, kind) => level.filter((e) => ids.has(e.who) && covers(e[kind], right));
  for (const [i, level] of levels.entries()) {
    for (const kind of ['deny', 'allow']) {
      const entries = matching(level, kind);
      if (!entries.length) continue;
      const other = kind === 'deny' ? 'allow' : 'deny';
      return { ok: kind === 'allow', kind, entries, inherited: i > 0, beaten: levels.slice(i).flatMap((l) => matching(l, other)) };
    }
  }
  return { ok: false, kind: 'none', entries: [], inherited: false, beaten: [] };
}

/** May `who` do this in folder `f`? Over the network share and NTFS must both agree, at the server itself only NTFS counts. */
export function access(st, who, f, right, local = false) {
  const ids = identity(st, who);
  const levels = [st.acl[f], inherits(st, f) ? st.acl[rootOf(st).id] : []];
  const ntfs = decide(levels, ids, right);
  const share = local ? null : decide([st.acl.share], ids, right);
  const read = right === 'r' ? null : access(st, who, f, 'r', local); // who cannot open the folder does not get at its files
  const own = { ok: ntfs.ok && (share?.ok ?? true) && (read?.ok ?? true), who, f, right, local, ntfs, share, read, child: false };
  if (right !== 'd' || own.ok) return own;
  // „Vollzugriff“ alone contains „Unterordner und Dateien löschen“: in NTFS the same entries as for changing permissions,
  // the share only has to allow deleting.
  const full = decide(levels, ids, 'p');
  return full.ok && (share?.ok ?? true) && read.ok ? { ...own, ok: true, ntfs: full, child: true } : own;
}

/** Effective single rights as text, e.g. 'rwd'. */
export const rightsOf = (st, who, f, local = false) => RIGHTS.filter((x) => access(st, who, f, x, local).ok).join('');

const ACT = { r: 'das Lesen', w: 'das Schreiben', d: 'das Löschen', p: 'das Ändern der Rechte' };

function entryText(st, who, entry, kind) {
  const mine = directGroups(st, who);
  const via = groupOf(st, entry.who) && !mine.includes(entry.who) ? ` (über ${join(st.members[entry.who].filter((g) => mine.includes(g)).map((g) => quote(st, g)))})` : '';
  return `„${LEVEL_NAMES[entry[kind]]}“ für ${quote(st, entry.who)}${via}`;
}

function sideText(st, a, side, label, brief) {
  if (brief) return `${label}: ${{ allow: 'Ein Eintrag erlaubt es', deny: 'Ein Eintrag verweigert es', none: 'Kein Eintrag erlaubt es' }[side.kind]}.`;
  if (side.kind === 'none') return `${label}: Kein Eintrag erlaubt ${nameOf(st, a.who).replace(/^eine neue/, 'einer neuen')} ${ACT[a.right]}.`;
  const list = (entries, kind) => join(entries.map((e) => entryText(st, a.who, e, kind)));
  const from = side.inherited ? `, geerbt von „${rootOf(st).name}“` : '';
  let text = `${label}: ${side.kind === 'deny' ? 'Verweigern' : 'Zulassen'} ${list(side.entries, side.kind)}${from}.`;
  if (side.kind === 'deny') {
    if (a.right === 'r' && side.entries.every((e) => e.deny !== 'lesen')) text += ` In „${LEVEL_NAMES[side.entries[0].deny]}“ steckt auch das Lesen.`;
    if (side.beaten.length) text += ' Verweigern geht hier vor Zulassen.';
  } else if (side.beaten.length) text += ' Der Eintrag steht direkt am Ordner und geht dem geerbten Verweigern vor.';
  return text;
}

/** Why access() came out like this. `brief`: only which list decides, not which entry (while a fault is searched). */
export function reason(st, a, brief = false) {
  if (a.read && !a.read.ok) return `Schon das Öffnen des Ordners geht nicht. ${reason(st, a.read, brief)}`;
  return [
    a.child ? 'Vollzugriff enthält ein eigenes Recht zum Löschen aller Dateien im Ordner.' : null,
    sideText(st, a, a.ntfs, 'NTFS', brief),
    a.share ? sideText(st, a, a.share, 'Freigabe', brief) : 'Direkt am Server zählt die Freigabe nicht.',
  ].filter(Boolean).join(' ');
}

/** „Ausprobieren“: what happens and why. Nothing changes, the file is there again for the next try. */
export function attempt(st, who, f, right, local, brief) {
  const a = access(st, who, f, right, local);
  const { name, file } = folderOf(st, f);
  const person = nameOf(st, who);
  let text;
  if (a.read && !a.read.ok) text = `${person} kommt gar nicht erst in „${name}“ hinein: „Zugriff verweigert“.`;
  else if (a.ok) text = { r: `${person} öffnet „${name}“ und sieht den Inhalt.`, w: `${person} speichert eine Änderung in „${file}“.`, d: `${person} löscht „${file}“. Die Datei ist weg.`, p: `${person} kann hier Rechte ändern, auch die eigenen.` }[right];
  else text = { r: `„${name}“ geht bei ${person} nicht auf: „Zugriff verweigert“.`, w: `${person} kann „${file}“ öffnen, aber nicht speichern: „Zugriff verweigert“.`, d: `${person} kann „${file}“ nicht löschen: „Zugriff verweigert“.`, p: `${person} sieht die Rechte, kann sie aber nicht ändern.` }[right];
  return { ok: a.ok, text, why: reason(st, a, brief) };
}

/** What a step changed for the people, e.g. „Ada Kern in „Angebote“: jetzt Lesen“; at most three lines. */
export function changes(st, next) {
  const found = new Map();
  for (const local of [false, true]) {
    for (const { id: f, name } of next.folders) {
      for (const p of next.people) {
        const now = rightsOf(next, p.id, f, local);
        if (now === rightsOf(st, p.id, f, local)) continue;
        if (local && now === rightsOf(next, p.id, f) && rightsOf(st, p.id, f, true) === rightsOf(st, p.id, f)) continue; // the same as over the network
        const key = `in „${name}“${local ? ' direkt am Server' : now === rightsOf(next, p.id, f, true) ? '' : ' über das Netzwerk'}: jetzt ${now ? join([...now].map((x) => RIGHT_NAMES[x])) : 'kein Zugriff'}.`;
        found.set(key, [...(found.get(key) ?? []), p.name]);
      }
    }
  }
  const lines = [...found].map(([text, people]) => `${join(people)} ${text}`);
  if (!lines.length) return ['An den Rechten der Personen ändert sich dadurch nichts.'];
  return lines.length > 3 ? [...lines.slice(0, 3), `Dazu ${lines.length === 4 ? 'eine weitere Änderung' : `${lines.length - 3} weitere Änderungen`}.`] : lines;
}

/** Global groups of a person, each with the domain local groups around it, and direct domain local groups. */
export const pathsOf = (st, who) => directGroups(st, who).map((g) => ({ g, outer: st.groups.filter((x) => st.members[x.id].includes(g)).map((x) => x.id) }));

// ================================================================ actions

const withEntry = (list, who, change) => {
  const old = list.find((e) => e.who === who);
  const next = { ...(old ?? { who, allow: null, deny: null }), ...change };
  if (!next.allow && !next.deny) return list.filter((e) => e !== old);
  return old ? list.map((e) => (e === old ? next : e)) : [...list, next];
};

function apply(st, action) {
  if (!action || typeof action !== 'object') return st;
  switch (action.type) {
    case 'right': { // level null removes it
      const { at, who, kind, level } = action;
      if (!has(st.acl, at) || !principals(st).includes(who) || !['allow', 'deny'].includes(kind) || !(level === null || has(LEVELS, level))) return st;
      if ((st.acl[at].find((e) => e.who === who)?.[kind] ?? null) === level) return st;
      return { ...st, acl: { ...st.acl, [at]: withEntry(st.acl[at], who, { [kind]: level }) } };
    }
    case 'member': {
      const { g, m, on } = action;
      const group = groupOf(st, g);
      // As in Active Directory: a global group takes people, a domain local group takes people and global groups.
      if (!group || typeof on !== 'boolean' || !(personOf(st, m) || (group.kind === 'DL' && groupOf(st, m)?.kind === 'G')) || st.members[g].includes(m) === on) return st;
      return { ...st, members: { ...st.members, [g]: on ? [...st.members[g], m] : st.members[g].filter((x) => x !== m) } };
    }
    case 'inherit': { // off with `copy`: the inherited entries become entries of the folder itself
      const { f, on, copy } = action;
      if (!has(st.inherit, f) || typeof on !== 'boolean' || st.inherit[f] === on) return st;
      const next = { ...st, inherit: { ...st.inherit, [f]: on } };
      if (on || copy !== true) return next;
      const list = st.acl[rootOf(st).id].reduce((l, e) => {
        const own = l.find((x) => x.who === e.who);
        return withEntry(l, e.who, { allow: wider(own?.allow ?? null, e.allow), deny: wider(own?.deny ?? null, e.deny) });
      }, st.acl[f]);
      return { ...next, acl: { ...st.acl, [f]: list } };
    }
    default: return st;
  }
}

// ================================================================ messages and goals

/** What a person has too little and too much, compared with what is wanted. */
export function deviation(st, want) {
  const have = rightsOf(st, want.who, want.f, want.local);
  const should = LEVELS[want.level] ?? '';
  return { less: [...should].filter((x) => !have.includes(x)).join(''), more: [...have].filter((x) => !should.includes(x)).join('') };
}
const isMet = (st, want) => { const d = deviation(st, want); return !d.less && !d.more; };

/** The level somebody should have in a folder: a level, null for no access, undefined if nothing is wanted. */
export const wantedLevel = (st, who, f) => st.wants.find((w) => w.who === who && w.f === f)?.level;

/** First place that is not built the AGDLP way, or null. */
function agdlpIssue(st) {
  for (const at of [...st.folders.map((f) => f.id), 'share']) {
    const bad = st.acl[at].find((e) => groupOf(st, e.who)?.kind !== 'DL' && !(at === 'share' && e.who === EVERYONE));
    if (bad) return `${quote(st, bad.who)} steht direkt in der ${at === 'share' ? 'Freigabeliste' : `NTFS-Liste von „${folderOf(st, at).name}“`}.`;
  }
  for (const g of st.groups) {
    const p = g.kind === 'DL' && st.members[g.id].find((m) => personOf(st, m));
    if (p) return `${quote(st, p)} steckt direkt in der domänenlokalen Gruppe „${g.name}“.`;
  }
  return null;
}

const CANNOT = { r: 'nicht lesen', w: 'nichts speichern', d: 'nichts löschen', p: 'keine Rechte ändern' };
const CAN = { r: 'lesen', w: 'speichern', d: 'löschen', p: 'Rechte ändern' };

function wantMessages(st, repair) {
  const found = new Map();
  for (const want of st.wants) {
    const d = deviation(st, want);
    for (const side of ['less', 'more']) {
      if (!d[side]) continue;
      const id = `${side}-${want.g}-${want.f}-${d[side]}${want.local ? '-local' : ''}`;
      if (!found.has(id)) found.set(id, { id, side, rights: d[side], want, who: [] });
      found.get(id).who.push(want.who);
    }
  }
  // At the server itself the same problem of the same people is not told twice.
  const list = [...found.values()].filter((x) => !x.want.local || !x.who.every((w) => found.get(x.id.replace(/-local$/, ''))?.who.includes(w)));
  return list.map(({ id, side, rights, want, who }) => {
    const names = capital(join(who.map((x) => nameOf(st, x))));
    const [can, come, shall] = who.length > 1 ? ['können', 'kommen', 'sollen'] : ['kann', 'kommt', 'soll'];
    const place = `${want.local ? 'direkt am Server ' : ''}in „${folderOf(st, want.f).name}“`;
    const text = side === 'more' ? `${names} ${can} ${place} ${join([...rights].map((x) => CAN[x]))}, ${shall} das aber nicht.`
      : rights.includes('r') ? `${names} ${come} ${want.local ? 'direkt am Server ' : ''}nicht in „${folderOf(st, want.f).name}“ hinein.`
        : `${names} ${can} ${place} ${join([...rights].map((x) => CANNOT[x]))}.`;
    const a = access(st, who[0], want.f, rights[0], want.local);
    const lead = who.length > 1 ? `Bei ${nameOf(st, who[0])}: ` : '';
    return { id, kind: 'bad', text, why: lead + reason(st, a), ...(repair ? { veiled: lead + reason(st, a, true) } : {}) };
  });
}

function status(st, task) {
  const repair = task?.mode === 'reparieren';
  const out = wantMessages(st, repair);
  if (!out.length && st.wants.length) out.push({ id: 'passt', kind: 'ok', text: 'Alle haben genau die Rechte, die sie brauchen.' });
  if (!st.wants.length) {
    for (const f of st.folders) {
      if (st.people.every((p) => !access(st, p.id, f.id, 'r').ok)) out.push({ id: `niemand-${f.id}`, kind: 'warn', text: `Über das Netzwerk kommt gerade niemand in „${f.name}“ hinein.`, why: 'Zugriff gibt es nur, wenn Freigabe und NTFS ihn beide erlauben. Was fehlt, zeigt „Ausprobieren“ bei jeder Person.' });
    }
  }
  const issue = repair ? null : agdlpIssue(st);
  if (issue) out.push({ id: 'agdlp', kind: 'warn', text: issue, why: 'Das ist möglich, aber nicht AGDLP. Dort kommen Personen in globale Gruppen, globale Gruppen in domänenlokale, und nur die stehen in der Rechteliste. Dann genügt bei neuen Leuten eine einzige Gruppe.' });
  return out;
}

function goals(st, task) {
  if (task?.mode === 'frei') return [];
  return [
    ...st.targets.map((t) => ({ id: t.id, text: t.text, ok: st.wants.filter((w) => w.g === t.id).every((w) => isMet(st, w)) })),
    ...(st.agdlp ? [{ id: 'agdlp', text: 'Alles nach AGDLP: Personen nur in globalen Gruppen, in den Rechtelisten nur domänenlokale Gruppen (in der Freigabe auch „Jeder“).', ok: !agdlpIssue(st) }] : []),
  ];
}

// ================================================================ variants

const TEAMS = [
  { team: 'Vertrieb', folder: 'Angebote', file: 'Angebot.docx' },
  { team: 'Einkauf', folder: 'Bestellungen', file: 'Bestellung.xlsx' },
  { team: 'Buchhaltung', folder: 'Rechnungen', file: 'Rechnung.pdf' },
  { team: 'Marketing', folder: 'Kampagnen', file: 'Flyer.pptx' },
  { team: 'Technik', folder: 'Anleitungen', file: 'Anleitung.docx' },
  { team: 'Personal', folder: 'Bewerbungen', file: 'Bewerbung.pdf' },
  { team: 'Lager', folder: 'Lieferscheine', file: 'Lieferschein.pdf' },
];
const NAMES = ['Ada Kern', 'Ben Roth', 'Cem Aydin', 'Dana Wolf', 'Elif Sahin', 'Finn Krause', 'Greta Lang', 'Hugo Baum', 'Ines Falk', 'Jonas Reich', 'Lea Winter', 'Milan Novak', 'Nora Busch', 'Omar Haddad', 'Paula Stein', 'Timo Frey'];
const FIRMS = ['Holzbau Lindner', 'Optik Sommerfeld', 'Fahrrad Petersen', 'Druckerei Morgenrot', 'Gartenbau Eichhorn', 'Metallbau Harms', 'Backhaus Kornblume', 'Reisebüro Fernblick'];
const ALL_DATA = { folder: 'Daten', file: 'Telefonliste.xlsx' };

/** Small builder: ids are p1…, g1…, d1…, f0…; the state itself stays plain JSON. */
function builder(r) {
  const names = shuffle(r, NAMES);
  const st = { people: [], groups: [], members: {}, folders: [], inherit: {}, acl: { share: [{ who: EVERYONE, allow: 'voll', deny: null }] }, wants: [], targets: [], agdlp: false };
  const b = {
    st,
    firma: pick(r, FIRMS),
    person(team) { const id = `p${st.people.length + 1}`; st.people.push({ id, name: names[st.people.length], team }); return id; },
    group(kind, name, members = []) { const id = `${kind === 'G' ? 'g' : 'd'}${st.groups.length + 1}`; st.groups.push({ id, name: `${kind}-${name}`, kind }); st.members[id] = members; return id; },
    folder({ folder, file }, inherit = true) { const id = `f${st.folders.length}`; st.folders.push({ id, name: folder, file }); st.acl[id] = []; if (id !== 'f0') st.inherit[id] = inherit; return id; },
    allow(at, who, level) { st.acl[at] = withEntry(st.acl[at], who, { allow: level }); },
    deny(at, who, level) { st.acl[at] = withEntry(st.acl[at], who, { deny: level }); },
    /** Two people of a team in their global group. */
    team(t, n = 2) { const people = Array.from({ length: n }, () => b.person(t.team)); return { ...t, people, g: b.group('G', t.team, people) }; },
    /** Domain local group for one folder and level. */
    dl(folder, level, members = []) { return b.group('DL', `${folder}-${LEVEL_NAMES[level]}`, members); },
    /** Goal: these people have exactly this level (null: no access) in the folder, over the network and at the server itself. */
    want(id, who, f, level, { text } = {}) {
      for (const x of who) for (const local of [false, true]) st.wants.push({ g: id, who: x, f, level, local });
      if (st.targets.some((t) => t.id === id)) return;
      const [can, come] = who.length > 1 ? ['können', 'kommen'] : ['kann', 'kommt'];
      const place = `„${folderOf(st, f).name}“`;
      const what = { null: `${come} nicht in ${place} hinein.`, lesen: `${can} in ${place} nur lesen.`, aendern: `${can} in ${place} lesen, schreiben und löschen, aber keine Rechte ändern.` }[level];
      st.targets.push({ id, text: text ?? `${capital(join(who.map((x) => nameOf(st, x))))} ${what}` });
    },
    /** Everybody else keeps what they have now (called before the fault is built in). */
    keep(text = 'Alle anderen Rechte sind so, wie sie sein sollen.') {
      for (const p of st.people) {
        for (const f of st.folders) {
          if (st.wants.some((w) => w.who === p.id && w.f === f.id)) continue;
          b.want('rest', [p.id], f.id, levelOf(rightsOf(st, p.id, f.id)), { text });
        }
      }
    },
    name: (id) => nameOf(st, id),
  };
  return b;
}
/** Level with exactly these single rights; null: no access. */
export const levelOf = (rights) => (rights ? Object.keys(LEVELS).find((l) => LEVELS[l] === rights) : null);

/** Shared folder „Daten“ everybody may read, and one closed folder for each team. */
function office(b, r, n) {
  const teams = shuffle(r, TEAMS).slice(0, n).map((t) => b.team(t));
  const all = b.dl('Daten', 'lesen', teams.map((t) => t.g));
  b.folder(ALL_DATA);
  b.allow('f0', all, 'lesen');
  for (const t of teams) {
    t.f = b.folder(t, false);
    t.change = b.dl(t.folder, 'aendern', [t.g]);
    t.read = b.dl(t.folder, 'lesen');
    b.allow(t.f, t.change, 'aendern');
    b.allow(t.f, t.read, 'lesen');
  }
  return { teams, all };
}

const right = (at, who, level, kind = 'allow') => ({ type: 'right', at, who, kind, level });
const member = (g, m, on = true) => ({ type: 'member', g, m, on });
const off = (f) => ({ type: 'inherit', f, on: false, copy: false });

/** Each scene fills the builder and returns { vars, solution }. */
const SCENES = {
  start(b, r) {
    const t = b.team(pick(r, TEAMS));
    const azubi = b.person('Ausbildung');
    const g = b.group('G', 'Azubis', [azubi]);
    b.folder(t);
    const change = b.dl(t.folder, 'aendern', [t.g]);
    const read = b.dl(t.folder, 'lesen', [g]);
    b.allow('f0', change, 'aendern');
    b.want('azubi', [azubi], 'f0', 'lesen');
    b.want('team', t.people, 'f0', 'aendern');
    return { vars: { azubi: b.name(azubi), ordner: t.folder, dl: b.name(read), team: t.team }, solution: [right('f0', read, 'lesen')] };
  },

  agdlp(b, r) {
    const [x, y] = shuffle(r, TEAMS).map((t, i) => (i < 2 ? b.team(t) : t));
    b.folder(x);
    const change = b.dl(x.folder, 'aendern');
    const read = b.dl(x.folder, 'lesen');
    b.want('a', x.people, 'f0', 'aendern');
    b.want('b', y.people, 'f0', 'lesen');
    b.want('neu', [`${NEW}${x.g}`, `${NEW}${y.g}`], 'f0', 'lesen', { text: `Wer neu in „${b.name(x.g)}“ oder „${b.name(y.g)}“ kommt, hat sofort dieselben Rechte wie das Team.` });
    for (const w of b.st.wants) if (w.who === `${NEW}${x.g}`) w.level = 'aendern';
    b.st.agdlp = true;
    return {
      vars: { ordner: x.folder, teamA: x.team, teamB: y.team, gA: b.name(x.g), gB: b.name(y.g), dlA: b.name(change), dlB: b.name(read) },
      solution: [member(change, x.g), member(read, y.g), right('f0', change, 'aendern'), right('f0', read, 'lesen')],
    };
  },

  falle(b, r) {
    const t = b.team(pick(r, TEAMS));
    const p = b.person('Praktikum');
    b.st.members[t.g] = [...t.people, p];
    const g = b.group('G', 'Praktikum');
    b.folder(t);
    b.allow('f0', b.dl(t.folder, 'aendern', [t.g]), 'aendern');
    const read = b.dl(t.folder, 'lesen', [g]);
    b.allow('f0', read, 'lesen');
    b.want('p', [p], 'f0', 'lesen');
    b.want('team', t.people, 'f0', 'aendern');
    return { vars: { p: b.name(p), ordner: t.folder, gA: b.name(t.g), gP: b.name(g), dl: b.name(read) }, solution: [member(t.g, p, false), member(g, p)] };
  },

  getrennt(b, r) {
    const { teams: [x, y], all } = office(b, r, 2);
    for (const t of [x, y]) { b.st.inherit[t.f] = true; b.st.acl[t.f] = []; }
    b.want('a', x.people, x.f, 'aendern');
    b.want('b', y.people, y.f, 'aendern');
    b.want('fremd', x.people, y.f, null, { text: 'Niemand kommt in den Ordner des anderen Teams hinein.' });
    b.want('fremd', y.people, x.f, null);
    b.want('alle', [...x.people, ...y.people], 'f0', 'lesen', { text: 'Alle vier können in „Daten“ weiter nur lesen.' });
    return {
      vars: { ordnerA: x.folder, ordnerB: y.folder, teamA: x.team, teamB: y.team, dlA: b.name(x.change), dlB: b.name(y.change), alle: b.name(all) },
      solution: [off(x.f), right(x.f, x.change, 'aendern'), off(y.f), right(y.f, y.change, 'aendern')],
    };
  },

  matrix(b, r) {
    const [x, y] = shuffle(r, TEAMS).slice(0, 2).map((t) => b.team(t));
    const chef = b.team({ team: 'Leitung' }, 1);
    const teams = [x, y, chef];
    const everyone = teams.flatMap((t) => t.people);
    b.folder(ALL_DATA);
    b.allow('f0', b.dl('Daten', 'lesen', teams.map((t) => t.g)), 'lesen');
    for (const t of [x, y]) { t.f = b.folder(t); t.change = b.dl(t.folder, 'aendern'); t.read = b.dl(t.folder, 'lesen'); }
    const forms = b.folder({ folder: 'Vorlagen', file: 'Briefkopf.docx' });
    const change = b.dl('Vorlagen', 'aendern');
    b.st.acl.share = [{ who: EVERYONE, allow: 'lesen', deny: null }];
    for (const [t, other] of [[x, y], [y, x]]) {
      const id = t === x ? 'a' : 'b';
      b.want(id, t.people, t.f, 'aendern', { text: `In „${t.folder}“ können ${join(t.people.map(b.name))} lesen, schreiben und löschen, die Leitung nur lesen, alle anderen kommen nicht hinein.` });
      b.want(id, chef.people, t.f, 'lesen');
      b.want(id, other.people, t.f, null);
    }
    b.want('v', chef.people, forms, 'aendern', { text: `In „Vorlagen“ kann ${b.name(chef.people[0])} lesen, schreiben und löschen, alle anderen nur lesen.` });
    b.want('v', [...x.people, ...y.people], forms, 'lesen');
    b.want('d', everyone, 'f0', 'lesen', { text: 'In „Daten“ selbst können alle nur lesen.' });
    b.st.agdlp = true;
    return {
      vars: { ordnerA: x.folder, ordnerB: y.folder, teamA: x.team, teamB: y.team, chef: b.name(chef.people[0]), gA: b.name(x.g), gB: b.name(y.g), dlA: b.name(x.change), dlB: b.name(y.change), leseA: b.name(x.read), leseB: b.name(y.read), dlV: b.name(change) },
      solution: [
        { type: 'right', at: 'share', who: EVERYONE, kind: 'allow', level: 'aendern' },
        ...[x, y].flatMap((t) => [off(t.f), member(t.change, t.g), member(t.read, chef.g), right(t.f, t.change, 'aendern'), right(t.f, t.read, 'lesen')]),
        member(change, chef.g), right(forms, change, 'aendern')],
    };
  },

  // ---- faults ----

  neu(b, r) {
    const { teams: [x] } = office(b, r, 2);
    const p = b.person(x.team);
    b.st.members[x.g] = [...x.people, p];
    b.want('p', [p], x.f, 'aendern');
    b.want('start', [p], 'f0', 'lesen');
    b.keep();
    b.st.members[x.g] = x.people;
    return { vars: { p: b.name(p), ordner: x.folder, team: x.team, g: b.name(x.g), kollege: b.name(x.people[0]) }, solution: [member(x.g, p)] };
  },

  wechsel(b, r) {
    const { teams: [x, y] } = office(b, r, 2);
    const p = b.person(y.team);
    b.st.members[y.g] = [...y.people, p];
    b.want('p', [p], x.f, null);
    b.want('neu', [p], y.f, 'aendern');
    b.keep();
    b.st.members[x.g] = [...x.people, p];
    return { vars: { p: b.name(p), alt: x.folder, teamAlt: x.team, teamNeu: y.team, g: b.name(x.g), gNeu: b.name(y.g) }, solution: [member(x.g, p, false)] };
  },

  freigabe(b, r) {
    const { teams: [x, y] } = office(b, r, 2);
    b.want('a', x.people, x.f, 'aendern');
    b.want('b', y.people, y.f, 'aendern');
    b.keep();
    b.st.acl.share = [{ who: EVERYONE, allow: 'lesen', deny: null }];
    return { vars: { ordnerA: x.folder, ordnerB: y.folder, dl: b.name(x.change), kollege: b.name(x.people[0]) }, solution: [right('share', EVERYONE, 'aendern')] };
  },

  geerbt(b, r) {
    const { teams, all } = office(b, r, 3);
    const x = pick(r, teams);
    const others = teams.filter((t) => t !== x);
    b.want('zu', others.flatMap((t) => t.people), x.f, null, { text: `Außer dem Team ${x.team} kommt niemand in „${x.folder}“ hinein.` });
    b.want('team', x.people, x.f, 'aendern');
    b.keep();
    b.st.inherit[x.f] = true;
    return { vars: { ordner: x.folder, team: x.team, alle: b.name(all), gut: others[1].folder, neugier: b.name(others[0].people[0]) }, solution: [off(x.f)] };
  },

  verweigert(b, r) {
    const { teams: [x], all } = office(b, r, 2);
    const p = b.person(x.team);
    const azubi = b.person('Ausbildung');
    const g = b.group('G', 'Azubis', [azubi]);
    const locked = b.group('DL', `${x.folder}-Gesperrt`, [g]);
    b.st.members[all] = [...b.st.members[all], g];
    b.st.members[x.g] = [...x.people, p];
    b.deny(x.f, locked, 'aendern');
    b.want('p', [p], x.f, 'aendern');
    b.want('azubi', [azubi], x.f, null);
    b.keep();
    b.st.members[g] = [p, azubi];
    return { vars: { p: b.name(p), azubi: b.name(azubi), ordner: x.folder, team: x.team, gA: b.name(x.g), g: b.name(g), dl: b.name(locked) }, solution: [member(g, p, false)] };
  },

  archiv(b, r) {
    const [x, y] = shuffle(r, TEAMS).slice(0, 2).map((t) => b.team(t));
    b.folder(x);
    const entries = [[b.dl(x.folder, 'aendern', [x.g]), 'aendern'], [b.dl(x.folder, 'lesen', [y.g]), 'lesen']];
    for (const [id, level] of entries) b.allow('f0', id, level);
    const subs = shuffle(r, ['Archiv', 'Entwürfe', 'Muster', 'Abgelehnt']).slice(0, 2).map((folder) => b.folder({ folder, file: x.file }));
    const f = pick(r, subs);
    const out = pick(r, [[x, y], [x], [y]]); // who has lost the entry
    const people = out.flatMap((t) => t.people);
    b.want('x', x.people, f, 'aendern');
    b.want('y', y.people, f, 'lesen');
    b.keep();
    b.st.inherit[f] = false;
    for (const [i, t] of [x, y].entries()) if (!out.includes(t)) b.allow(f, entries[i][0], entries[i][1]);
    const { name } = folderOf(b.st, f);
    return {
      vars: {
        ordner: name, haupt: x.folder, leute: join(people.map(b.name)),
        lage: out.length === 2 ? `Die Rechteliste von „${name}“ war leer` : `In der Rechteliste von „${name}“ stand nur noch „${b.name(entries[out[0] === x ? 1 : 0][0])}“`,
      },
      solution: [{ type: 'inherit', f, on: true }],
    };
  },

  lokal(b, r) {
    const [x, y] = shuffle(r, TEAMS).slice(0, 2).map((t) => b.team(t));
    b.folder(x);
    const change = b.dl(x.folder, 'aendern', [x.g]);
    const read = b.dl(x.folder, 'lesen', [y.g]);
    b.st.acl.share = [{ who: change, allow: 'aendern', deny: null }, { who: read, allow: 'lesen', deny: null }];
    const level = pick(r, ['aendern', 'voll']);
    b.allow('f0', EVERYONE, level);
    b.want('a', x.people, 'f0', 'aendern', { text: `${join(x.people.map(b.name))} können in „${x.folder}“ lesen, schreiben und löschen, aber keine Rechte ändern, im Netzwerk und direkt am Server.` });
    b.want('b', y.people, 'f0', 'lesen', { text: `${join(y.people.map(b.name))} können in „${x.folder}“ nur lesen, im Netzwerk und direkt am Server.` });
    return {
      vars: { ordner: x.folder, teamA: x.team, teamB: y.team, dlA: b.name(change), dlB: b.name(read), stufe: LEVEL_NAMES[level], p: b.name(y.people[0]) },
      solution: [right('f0', EVERYONE, null), right('f0', change, 'aendern'), right('f0', read, 'lesen')],
    };
  },

  verschachtelt(b, r) {
    const { teams: [x, y] } = office(b, r, 3);
    b.st.members[x.read] = [y.g];
    b.want('y', y.people, x.f, 'lesen');
    b.want('x', x.people, x.f, 'aendern');
    b.keep();
    const both = pick(r, [true, false]);
    b.st.members[x.change] = [x.g, y.g];
    if (!both) b.st.members[x.read] = [];
    return {
      vars: {
        ordner: x.folder, teamA: x.team, teamB: y.team, g: b.name(y.g), dlA: b.name(x.change), dlB: b.name(x.read),
        schritt: both ? `In „${b.name(x.read)}“ steckt sie schon, das passt.` : `Nimm sie dafür in „${b.name(x.read)}“ auf.`,
        lage: both ? `steckte in „${b.name(x.read)}“ und zusätzlich in „${b.name(x.change)}“` : `steckte in „${b.name(x.change)}“ statt in „${b.name(x.read)}“`,
      },
      solution: [member(x.change, y.g, false), ...(both ? [] : [member(x.read, y.g)])],
    };
  },

  // ---- free scenes ----

  frei1(b, r) {
    const t = b.team(pick(r, TEAMS));
    const azubi = b.person('Ausbildung');
    const g = b.group('G', 'Azubis', [azubi]);
    b.folder(t);
    b.allow('f0', b.dl(t.folder, 'aendern', [t.g]), 'aendern');
    b.allow('f0', b.dl(t.folder, 'lesen', [g]), 'lesen');
    return { vars: { ordner: t.folder, azubi: b.name(azubi), p: b.name(t.people[0]) }, solution: [] };
  },

  frei2(b, r) {
    const { teams } = office(b, r, 3);
    return { vars: { ordnerA: teams[0].folder, ordnerB: teams[1].folder }, solution: [] };
  },
};

function create(task, seed) {
  const r = createSeededRandom(seed);
  const b = builder(r);
  const { vars, solution } = SCENES[task.scene](b, r);
  return { state: b.st, vars: { firma: b.firma, ...vars }, solution };
}

export const lab = { create, apply, status, goals };
