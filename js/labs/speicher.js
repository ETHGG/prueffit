// Storage and backup lab (since 2.24). Two benches, chosen by the task's `scene`:
//   kind 'raid':   a server with drive bays – create a RAID, pull and replace disks, watch the rebuild
//   kind 'backup': a weekly backup plan, an incident and the restore, set by set
// Pure functions, no DOM access. Times are hours since Sunday 0:00 of the first week, sizes are TB
// (disks) and GB (backups), decimal like the note `note-raid`.

import { createSeededRandom } from '../questions.js';
import { int, pick, shuffle, de, RAID_NET } from '../generator.js';

const num = (v) => de(v, Number.isInteger(v) ? 0 : 1);
/** Copy of `list` with one entry replaced (Array.prototype.with needs iOS 16). */
const withAt = (list, index, value) => list.map((x, i) => (i === index ? value : x));
const has = (o, k) => typeof k === 'string' && Object.hasOwn(o, k);

// ================================================================ RAID

/** min: fewest disks, net: usable disks, safe: failures that are survived whatever disks they hit. */
export const RAID_RULES = Object.freeze({
  0: { min: 2, net: RAID_NET[0], safe: () => 0 },
  1: { min: 2, net: RAID_NET[1], safe: (n) => n - 1 },
  5: { min: 3, net: RAID_NET[5], safe: () => 1 },
  6: { min: 4, net: RAID_NET[6], safe: () => 2 },
  10: { min: 4, net: RAID_NET[10], safe: () => 1 },
});
export const LEVELS = [0, 1, 5, 6, 10];
/** Rows of blocks shown on every disk; one step of the rebuild restores one row. */
export const ROWS = 4;
export const REBUILD_MB_S = 100;

export const rebuildHours = (tb) => (tb * 1e6) / REBUILD_MB_S / 3600;

export const diskOf = (st, id) => st.disks.find((d) => d.id === id) ?? null;
export const shelfOf = (st) => st.disks.filter((d) => !st.bays.includes(d.id));
const memberOf = (st, id) => st.array?.members.find((m) => m.disk === id) ?? null;
const isRunning = (st) => Boolean(st.array) && !st.array.lost;
const isSynced = (m) => m.disk !== null && m.rows === ROWS;
export const isComplete = (st) => isRunning(st) && st.array.members.every(isSynced);

/** Block labels of one disk, laid out like the picture in the note (parity moves from disk to disk). */
export function blocksOf(level, n, index) {
  return Array.from({ length: ROWS }, (_, r) => {
    const row = 'ABCD'[r];
    if (level === 0) return `${row}${index + 1}`;
    if (level === 1) return `${row}1`;
    if (level === 10) return `${row}${Math.floor(index / 2) + 1}`;
    const last = (((n - 1 - r) % n) + n) % n;
    if (level === 5) return index === last ? `${row}p` : `${row}${index + 1 - (last < index ? 1 : 0)}`;
    const first = (last - 1 + n) % n;
    if (index === first) return `${row}p`;
    if (index === last) return `${row}q`;
    return `${row}${index + 1 - (first < index ? 1 : 0) - (last < index ? 1 : 0)}`;
  });
}

const MIN_WHY = {
  0: 'Striping verteilt die Blöcke auf mehrere Platten, dafür braucht es mindestens zwei.',
  1: 'Gespiegelt wird immer auf mindestens zwei Platten.',
  5: 'Eine Parität braucht mindestens zwei Datenplatten dazu.',
  6: 'Zwei Paritäten brauchen mindestens zwei Datenplatten dazu.',
  10: 'RAID 10 verteilt die Daten auf mindestens zwei Spiegel mit je zwei Platten.',
};

/** What the installed disks give with the chosen level; `error` says why it does not work, `why` explains it. */
export function raidPreview(st) {
  const disks = st.bays.filter((id) => id && !st.spares.includes(id)).map((id) => diskOf(st, id));
  const n = disks.length;
  const built = st.bays.filter(Boolean).length;
  const reserved = built > n ? `, davon ${built - n === 1 ? 'eine' : built - n} als Hot-Spare` : '';
  const k = n ? Math.min(...disks.map((d) => d.size)) : 0;
  const raw = disks.reduce((sum, d) => sum + d.size, 0);
  const rule = RAID_RULES[st.level];
  let error = null;
  let why = null;
  if (!rule) {
    error = 'Wähle ein RAID-Level.';
    why = 'Das Level legt fest, wie viel Platz übrig bleibt und wie viele Platten ausfallen dürfen.';
  } else if (n < rule.min) {
    error = `RAID ${st.level} braucht mindestens ${rule.min} Platten. Eingebaut ${built === 1 ? 'ist' : 'sind'} ${built}${reserved}.`;
    why = MIN_WHY[st.level];
  } else if (st.level === 10 && n % 2) {
    error = `RAID 10 braucht eine gerade Anzahl Platten. Eingebaut sind ${built}${reserved}.`;
    why = 'Jede Platte braucht einen Spiegelpartner.';
  } else if (disks.some((d) => d.health === 'defekt')) {
    error = 'Eine eingebaute Platte ist defekt. Zieh sie zuerst heraus.';
    why = 'Ein neues RAID lässt sich nur aus heilen Platten anlegen.';
  }
  return { n, k, raw, net: error ? 0 : rule.net(n) * k, safe: error ? 0 : rule.safe(n), error, why };
}

/** Figures of the running array, or of the preview: { n, k, raw, net, extra (parity or mirror), unused }. */
export function raidFigures(st) {
  let f;
  if (st.array) {
    const { level, k, members } = st.array;
    const n = members.length;
    const raw = members.reduce((sum, m) => sum + (diskOf(st, m.disk)?.size ?? k), 0);
    f = { n, k, raw, net: RAID_RULES[level].net(n) * k, safe: RAID_RULES[level].safe(n), error: null };
  } else f = raidPreview(st);
  return { ...f, extra: f.error ? 0 : f.n * f.k - f.net, unused: f.error ? 0 : f.raw - f.n * f.k };
}

/** Further failures the array survives for sure right now. */
export function remainingSafe(st) {
  if (!isRunning(st)) return 0;
  const { level, members } = st.array;
  const missing = members.filter((m) => !isSynced(m)).length;
  if (level === 10) return missing ? 0 : 1;
  return RAID_RULES[level].safe(members.length) - missing;
}

const isLost = ({ level, members }) => {
  const missing = members.map((m) => !isSynced(m));
  if (level === 10) return members.some((_, i) => i % 2 === 0 && missing[i] && missing[i + 1]);
  return missing.filter(Boolean).length > RAID_RULES[level].safe(members.length);
};

const LOST_WHY = {
  0: 'RAID 0 verteilt jede Datei auf alle Platten und speichert nichts doppelt. Fehlt eine einzige Platte, fehlt von fast jeder Datei ein Stück.',
  1: 'Bei RAID 1 trägt jede Platte dieselben Daten. Jetzt ist aber keine vollständige Kopie mehr übrig.',
  5: 'RAID 5 hat nur eine Parität und kann damit genau eine fehlende Platte ausrechnen. Jetzt fehlt mehr als eine. Eine Platte, deren Rebuild noch läuft, zählt auch als fehlend.',
  6: 'RAID 6 hat zwei Paritäten und kann damit zwei fehlende Platten ausrechnen. Jetzt fehlen mehr als zwei. Eine Platte, deren Rebuild noch läuft, zählt auch als fehlend.',
  10: 'Bei RAID 10 hat jede Platte genau einen Spiegelpartner. Jetzt fehlen beide Platten desselben Spiegels, und damit alle Blöcke dieses Spiegels. Zwei Ausfälle in verschiedenen Spiegeln hätte das RAID überstanden. Eine Platte, deren Rebuild noch läuft, zählt auch als fehlend.',
};

/** Benches where a new array is only planned hold no data that could get lost. */
const holdsData = (st) => st.free || Boolean(st.want.data);
/** Lost data that nothing on this bench can bring back: only undo helps. */
const isDeadEnd = (st) => Boolean(st.want.data) && !st.copy;
const RAID_UNDO = ' Eine Sicherung gibt es hier nicht. Geh mit „Rückgängig“ zurück.';

const usable = (st, d) => d.health !== 'defekt' && d.size >= st.array.k;

/** Gives missing members the candidates (disk ids) that are big enough; the rebuild starts at once. */
function assign(st, candidates) {
  if (!isRunning(st)) return st;
  const members = st.array.members.map((m) => ({ ...m }));
  let { spares } = st;
  for (const id of candidates) {
    const slot = members.find((m) => m.disk === null);
    if (!slot) break;
    if (members.some((m) => m.disk === id) || !usable(st, diskOf(st, id))) continue;
    slot.disk = id;
    slot.rows = 0;
    spares = spares.filter((x) => x !== id);
  }
  return { ...st, spares, array: { ...st.array, members } };
}

/** A disk is gone (pulled or broken): the array loses a member, a hot spare steps in. */
function dropDisk(st, id) {
  const next = { ...st, spares: st.spares.filter((x) => x !== id || st.bays.includes(id)) }; // a broken spare still sits there as the reserve
  if (!memberOf(st, id)) return next;
  next.array = { ...st.array, members: st.array.members.map((m) => (m.disk === id ? { disk: null, rows: 0 } : m)) };
  if (next.array.lost) return next;
  if (isLost(next.array)) return { ...next, array: { ...next.array, lost: true }, data: 'lost' };
  return assign(next, next.spares);
}

const raidActions = {
  insert(st, { disk, bay }) {
    const d = typeof disk === 'string' ? diskOf(st, disk) : null;
    if (!d || st.bays.includes(disk) || !Number.isInteger(bay) || st.bays[bay] !== null) return st;
    return assign({ ...st, bays: withAt(st.bays, bay, disk) }, [disk]);
  },
  pull(st, { bay }) {
    const id = Number.isInteger(bay) ? st.bays[bay] : null;
    return id ? dropDisk({ ...st, bays: withAt(st.bays, bay, null) }, id) : st;
  },
  fail(st, { bay }) {
    const id = Number.isInteger(bay) ? st.bays[bay] : null;
    if (!id || diskOf(st, id).health === 'defekt') return st;
    return dropDisk({ ...st, disks: st.disks.map((d) => (d.id === id ? { ...d, health: 'defekt' } : d)) }, id);
  },
  spare(st, { bay, on }) {
    const id = Number.isInteger(bay) ? st.bays[bay] : null;
    if (!id || typeof on !== 'boolean' || memberOf(st, id) || diskOf(st, id).health === 'defekt' || st.spares.includes(id) === on) return st;
    return on ? assign({ ...st, spares: [...st.spares, id] }, [id]) : { ...st, spares: st.spares.filter((x) => x !== id) };
  },
  level(st, { level }) {
    return st.array || !LEVELS.includes(level) || st.level === level ? st : { ...st, level };
  },
  create(st) {
    const p = raidPreview(st);
    if (st.array || p.error) return st;
    const members = st.bays.filter((id) => id && !st.spares.includes(id)).map((id) => ({ disk: id, rows: ROWS }));
    return { ...st, array: { level: st.level, k: p.k, members, lost: false }, data: st.data === 'none' ? 'ok' : 'empty' };
  },
  destroy(st) {
    return st.array ? { ...st, array: null, data: holdsData(st) ? 'lost' : 'none' } : st;
  },
  tick(st) {
    if (!isRunning(st) || !st.array.members.some((m) => m.disk !== null && m.rows < ROWS)) return st;
    const members = st.array.members.map((m) => (m.disk !== null && m.rows < ROWS ? { ...m, rows: m.rows + 1 } : m));
    return { ...st, array: { ...st.array, members } };
  },
  delete(st) {
    return st.free && isRunning(st) && st.data === 'ok' ? { ...st, data: 'deleted' } : st;
  },
  ransom(st) {
    return st.free && isRunning(st) && ['ok', 'deleted'].includes(st.data) ? { ...st, data: 'encrypted' } : st;
  },
  backup(st) {
    return st.free && isRunning(st) && ['ok', 'deleted', 'encrypted'].includes(st.data) && st.copy !== st.data ? { ...st, copy: st.data } : st;
  },
  restore(st) {
    if (!isRunning(st) || !st.copy || st.copy === st.data) return st;
    return raidFigures(st).net < st.need ? { ...st, msg: 'platz' } : st.copy === 'old' ? { ...st, data: 'ok', copy: 'ok' } : { ...st, data: st.copy };
  },
  fill(st) {
    return st.free && isRunning(st) && st.data === 'empty' ? { ...st, data: 'ok', copy: st.copy === 'ok' ? 'old' : st.copy } : st; // the new data is in no backup yet
  },
};

const levelReason = (level) => ({
  0: 'Es gibt keine Kopie und keine Parität.',
  1: 'Jede heile Platte trägt alle Daten noch einmal.',
  5: 'Die fehlenden Blöcke werden aus den übrigen Platten und der Parität berechnet.',
  6: 'Die fehlenden Blöcke werden aus den übrigen Platten und den beiden Paritäten berechnet.',
  10: 'Jeder fehlende Block liegt noch auf dem Spiegelpartner.',
}[level]);

const rebuildReason = (level) => {
  if (level === 10) return 'Beim Rebuild wird jede neue Platte von ihrem Spiegelpartner kopiert. Erst danach zählt sie als Schutz. So lange läuft der Partner unter Volllast.';
  if (level === 1) return 'Beim Rebuild wird die neue Platte von einer heilen kopiert. Erst danach zählt sie als Schutz. So lange steht die heile unter Volllast.';
  return 'Beim Rebuild wird die neue Platte aus den übrigen berechnet und vollgeschrieben. Erst danach zählt sie als Schutz. So lange laufen die alten Platten unter Volllast.';
};

const bayNo = (st, id) => st.bays.indexOf(id) + 1;

/** What the task asks for and this array does not deliver. The data is no question of the array. */
const shortfall = (st) => raidGoals(st).filter((g) => !g.ok && g.id !== 'data').map((g) => `„${g.text}“`);
const shortWhy = (open) => (open.length ? `Hier noch nicht erfüllt: ${open.join(', ')}. ` : '');

function raidStatus(st) {
  const out = [];
  const add = (id, kind, text, why = null) => out.push({ id, kind, text, why });
  const { array } = st;
  if (!array) {
    if (st.data === 'lost') add('lost', 'bad', 'Die Daten sind weg.', `Mit dem alten RAID ist auch die Verteilung der Blöcke weg.${isDeadEnd(st) ? RAID_UNDO : ' Zurück kommen die Daten nur aus einer Sicherung.'}`);
    const p = raidPreview(st);
    if (!st.bays.some(Boolean) && st.level === null) return out;
    if (p.error) add('plan', 'warn', p.error, p.why);
    else {
      const open = shortfall(raidActions.create(st));
      add('plan', open.length ? 'warn' : 'ok', `${open.length ? 'Das reicht noch nicht' : 'Bereit'}: RAID ${st.level} aus ${p.n} Platten mit ${num(p.net)} TB nutzbar.`, shortWhy(open) + RAID_SUM[st.level](p));
    }
  } else if (array.lost) {
    add('lost', 'bad', `Das Laufwerk ist weg.${holdsData(st) ? ' Niemand kommt mehr an die Daten.' : ''}`, `${LOST_WHY[array.level]}${isDeadEnd(st) ? RAID_UNDO : ''}`);
  } else {
    const f = raidFigures(st);
    const open = shortfall(st);
    const missing = array.members.filter((m) => m.disk === null).length;
    const building = array.members.filter((m) => m.disk !== null && m.rows < ROWS);
    if (missing || building.length) {
      const rest = remainingSafe(st);
      add('degraded', 'warn', `Der Server piept und arbeitet langsamer. ${holdsData(st) && st.data === 'ok' ? 'Alle kommen noch an ihre Daten.' : 'Das Laufwerk läuft weiter.'}`,
        `${missing + building.length === 1 ? 'Eine Platte fehlt' : `${missing + building.length} Platten fehlen`} im RAID ${array.level}. ${levelReason(array.level)} ${
          array.level === 10 ? 'Fällt jetzt der Partner einer fehlenden Platte aus, sind alle Daten weg.'
            : rest ? `Noch ${rest === 1 ? 'eine weitere Platte darf' : `${rest} weitere Platten dürfen`} ausfallen.` : array.members.length - missing - building.length === 1 ? `Fällt jetzt auch die ${building.length ? 'alte' : 'letzte'} Platte aus, sind alle Daten weg.`
              : `Fällt jetzt noch eine ${building.length ? 'der alten Platten' : 'Platte'} aus, sind alle Daten weg.`}`);
    }
    if (building.length) {
      const least = Math.min(...building.map((m) => m.rows));
      add('rebuild', 'warn', `Rebuild läuft: ${least * 25} %, noch mindestens ${de(rebuildHours(array.k) * (1 - least / ROWS), 1)} Stunden.`,
        rebuildReason(array.level));
    }
    const dead = !usableSpare(st) && st.spares.find((id) => diskOf(st, id).health === 'defekt');
    if (missing) { // both branches: a reserve that cannot step in is one and the same fault
      const idle = st.bays.filter((id) => id && !memberOf(st, id) && diskOf(st, id).health !== 'defekt').map((id) => diskOf(st, id));
      if (idle.length) {
        const small = idle.every((d) => d.size < array.k) && idle[0];
        add('no-rebuild', 'warn', 'Der Rebuild startet nicht, obwohl noch eine Platte im Server steckt.', small
          ? `Die Platte in Schacht ${bayNo(st, small.id)} hat nur ${num(small.size)} TB. Eine Ersatzplatte muss mindestens ${num(array.k)} TB haben, so viel nutzt das RAID auf jeder Platte.`
          : 'Die freie Platte ist nicht als Hot-Spare eingerichtet. Der Controller fasst sie deshalb nicht an.');
      } else if (dead) add('no-rebuild', 'warn', 'Der Rebuild startet nicht.', `Die Reserveplatte in Schacht ${bayNo(st, dead)} ist selbst defekt.`);
    } else {
      const small = st.spares.map((id) => diskOf(st, id)).find((d) => d.size < array.k);
      if (small && !usableSpare(st)) add('no-rebuild', 'warn', `Die Reserveplatte in Schacht ${bayNo(st, small.id)} kann nicht einspringen.`, `Sie hat nur ${num(small.size)} TB. Das RAID nutzt auf jeder Platte ${num(array.k)} TB, so groß muss auch die Reserve sein.`);
      else if (dead) add('no-rebuild', 'warn', `Die Reserveplatte in Schacht ${bayNo(st, dead)} ist defekt.`, 'Fällt jetzt eine Platte im RAID aus, kann sie nicht einspringen. Tausche sie, solange noch alles läuft.');
    }
    const weak = array.members.map((m) => diskOf(st, m.disk)).find((d) => d?.health === 'warn');
    if (weak) add('smart', 'warn', 'Im Protokoll steht eine Vorwarnung zu einer Platte.', `Die Platte in Schacht ${bayNo(st, weak.id)} meldet über SMART immer mehr defekte Sektoren. Sie läuft noch, sollte aber bald getauscht werden.`);
    if (st.data === 'deleted') add('deleted', 'bad', 'Der Ordner „Angebote“ ist leer.', 'RAID führt jede Änderung sofort auf allen Platten aus, auch das Löschen. Es schützt nur vor dem Ausfall einer Platte. RAID ersetzt kein Backup.');
    if (st.data === 'encrypted') add('encrypted', 'bad', 'Alle Dateien enden auf „.locked“ und lassen sich nicht öffnen.', 'Für das RAID ist Verschlüsseln ein normales Schreiben. Kopien und Parität enthalten jetzt den verschlüsselten Stand. RAID ersetzt kein Backup.');
    if (st.data === 'empty') {
      add('empty', 'warn', 'Das RAID läuft, ist aber leer.', `Beim Anlegen werden die Platten neu eingeteilt.${
        ['ok', 'old'].includes(st.copy) ? ' Die Daten kommen erst mit der Sicherung zurück.' : st.copy ? ' Auch in deiner Sicherung steckt nur der kaputte Stand.'
          : isDeadEnd(st) ? RAID_UNDO : ' Ohne Sicherung kommen die alten Daten nicht zurück.'}`);
    }
    if (isComplete(st) && st.data === 'ok') {
      add('fine', open.length ? 'warn' : 'ok', `${open.length ? 'Das reicht noch nicht: ' : ''}RAID ${array.level} läuft${open.length ? ', ' : ': '}${num(f.net)} TB nutzbar, ${f.safe === 0 ? 'keine Platte darf' : f.safe === 1 ? 'eine beliebige Platte darf' : `${f.safe} beliebige Platten dürfen`} ausfallen.`, shortWhy(open) + RAID_SUM[array.level](f));
    }
    if (f.unused > 0) add('unused', open.length ? 'warn' : 'ok', `${num(f.unused)} TB bleiben ungenutzt.`, `Das RAID nutzt auf jeder Platte ${num(array.k)} TB. So groß war beim Anlegen die kleinste Platte.`);
  }
  if (st.copy && ['deleted', 'encrypted'].includes(st.copy)) add('copy-bad', 'warn', 'Deine Sicherung enthält nur den kaputten Stand.', 'Sie entstand erst nach dem Schaden, und hier gibt es immer nur die letzte. Sichere deshalb regelmäßig und hebe mehrere ältere Stände auf.');
  if (st.msg === 'platz') add('platz', 'warn', `Die Sicherung passt nicht: ${num(st.need)} TB Daten, aber nur ${num(raidFigures(st).net)} TB nutzbar.`, 'Es zählt die nutzbare Kapazität, nicht die Summe aller Platten.');
  return out;
}

const RAID_SUM = {
  0: (f) => `${f.n} × ${num(f.k)} TB = ${num(f.net)} TB. Alles ist nutzbar, aber nichts ist geschützt.`,
  1: (f) => `Alle Platten tragen dieselben Daten, nutzbar ist eine: ${num(f.net)} TB.`,
  5: (f) => `(${f.n} − 1) × ${num(f.k)} TB = ${num(f.net)} TB. Eine Platte geht für die Parität ab.`,
  6: (f) => `(${f.n} − 2) × ${num(f.k)} TB = ${num(f.net)} TB. Zwei Platten gehen für die doppelte Parität ab.`,
  10: (f) => `${f.n} / 2 × ${num(f.k)} TB = ${num(f.net)} TB. Jeder Block liegt auf zwei Platten. Sicher ist nur ein Ausfall, mehr nur in verschiedenen Spiegeln.`,
};

export const usableSpare = (st) => isRunning(st) && st.spares.some((id) => usable(st, diskOf(st, id)));

function raidGoals(st) {
  const w = st.want;
  const f = raidFigures(st);
  const g = [];
  const add = (id, text, ok) => g.push({ id, text, ok: Boolean(ok) });
  if (w.net) add('net', `Mindestens ${num(w.net)} TB sind nutzbar`, isRunning(st) && f.net >= w.net);
  if (w.safe) add('safe', w.safe === 1 ? 'Eine beliebige Platte darf ausfallen' : 'Zwei beliebige Platten dürfen gleichzeitig ausfallen', isComplete(st) && f.safe >= w.safe);
  if (w.spare) add('spare', 'Eine Reserveplatte springt bei einem Ausfall von selbst ein', isComplete(st) && usableSpare(st));
  if (w.complete) add('complete', 'Das RAID ist wieder vollständig', isComplete(st));
  if (w.healthy) add('healthy', 'Keine Platte mit Vorwarnung steckt mehr im RAID', isRunning(st) && st.array.members.every((m) => diskOf(st, m.disk)?.health !== 'warn'));
  if (w.data) add('data', 'Alle Daten sind da und lesbar', isRunning(st) && st.data === 'ok');
  return g;
}

// ================================================================ backup

export const DAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const DAY_NAMES = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
export const KINDS = { voll: 'Voll', diff: 'Differenziell', inkr: 'Inkrementell' };
export const SLOT_HOURS = [10, 22];
/** safe: ransomware on the server cannot change this copy (offline or immutable). */
export const TARGETS = Object.freeze({
  nas: { name: 'NAS', place: 'im Server\u00adraum, immer verbunden', medium: 'Festplatte', offsite: false, safe: false },
  usb: { name: 'USB-Platte', place: 'im Büro\u00adschrank, abgezogen', medium: 'Festplatte', offsite: false, safe: true },
  band: { name: 'Band', place: 'im Bank\u00adschließ\u00adfach', medium: 'Band', offsite: true, safe: true },
  cloud: { name: 'Cloud', place: 'im Rechen\u00adzentrum, unveränderbar', medium: 'Cloud', offsite: true, safe: true },
});
export const EVENTS = { disk: 'Platten defekt', file: 'Datei gelöscht', ransom: 'Ransomware', fire: 'Brand im Serverraum' };
/** What the people notice; used in repairs, where the cause has to be found. */
export const SYMPTOMS = { disk: 'Server ausgefallen', file: 'Verlust bemerkt', ransom: 'Lösegeldforderung' };
/** Repairs start in the middle of the incident, so there is no event to trigger. */
export const isRepair = (st) => !st.events.length;
const CELLS = 14; // seven days with two times each
const MAX_POS = 28; // two weeks

const timeOf = (i) => Math.floor(i / 2) * 24 + SLOT_HOURS[i % 2];
export function timeText(t) {
  const h = ((t % 24) + 24) % 24;
  return `${DAYS[Math.floor(t / 24) % 7]} ${h}:00${t >= 168 ? ` (Woche ${Math.floor(t / 168) + 1})` : ''}`;
}
export function lossText(h) {
  const days = Math.floor(h / 24);
  const hours = h === 1 ? '1 Stunde' : `${h} Stunden`;
  return days ? `${hours} (${days === 1 ? '1 Tag' : `${days} Tage`}${h % 24 ? ` und ${h % 24} h` : ''})` : hours;
}

/** One backup after the list `before`; without a full backup the first run is always a full one. */
function makeBackup(st, before, i) {
  const t = timeOf(i);
  const full = before.findLast((b) => b.type === 'voll');
  const type = full ? st.cells[i % CELLS] : 'voll';
  const id = `b${before.length + 1}`;
  const since = type === 'inkr' ? before.at(-1).t : full?.t;
  return {
    id, t, type, auto: type !== st.cells[i % CELLS], size: type === 'voll' ? st.full : (st.change * (t - since)) / 24,
    full: type === 'voll' ? id : full.id, prev: type === 'voll' ? null : since,
    on: Object.fromEntries(st.targets.map((x) => [x, 'ok'])),
  };
}

/** Backups needed to get the state of `b`, in order. */
export function chainOf(backups, b) {
  if (b.type === 'voll') return [b];
  if (b.type === 'diff') return [backups.find((x) => x.id === b.full), b];
  return [...chainOf(backups, backups[backups.indexOf(b) - 1]), b];
}

/** The plan repeated week after week: longest gap between backups that succeed (h), most sets for a restore, GB per week and target. */
export function planInfo(st) {
  const planned = st.cells.map((kind, i) => ({ kind, i })).filter((c) => c.kind);
  const noFull = !planned.some((c) => c.kind === 'voll');
  const media = new Set(['Festplatte', ...st.targets.map((x) => TARGETS[x].medium)]);
  const info = {
    count: planned.length, noFull, copies: 1 + st.targets.length, media: media.size,
    offsite: st.targets.some((x) => TARGETS[x].offsite), safe: st.targets.some((x) => TARGETS[x].safe),
    gap: null, sets: null, store: null, sizes: {}, failsAt: null,
  };
  if (!planned.length || noFull) return info;
  const list = [];
  for (let i = 0; i < 3 * CELLS; i += 1) if (st.cells[i % CELLS]) list.push({ ...makeBackup(st, list, i), i });
  const week = list.filter((b) => b.i >= 2 * CELLS);
  info.sets = Math.max(...week.map((b) => chainOf(list, b).length));
  info.store = 0;
  for (const b of week) {
    info.store += b.size;
    info.sizes[b.i % CELLS] = b.size;
    if (st.limit && info.store > st.limit && info.failsAt === null) info.failsAt = b.i % CELLS;
  }
  // From the first failure on, nothing is saved until the next week starts.
  const done = planned.filter((c) => info.failsAt === null || c.i < info.failsAt);
  if (done.some((c) => c.kind === 'voll')) info.gap = Math.max(...done.map((c, x) => (x + 1 < done.length ? timeOf(done[x + 1].i) : timeOf(done[0].i) + 168) - timeOf(c.i)));
  return info;
}

const isClean = (st, b) => st.incident?.type !== 'ransom' || b.t < st.incident.infected;

/** Newest state that can still be restored completely (time), or null. */
export function bestStand(st) {
  const readable = (b) => Object.values(b.on).includes('ok') && isClean(st, b);
  const ok = st.backups.filter((b) => chainOf(st.backups, b).every(readable));
  return ok.length ? Math.max(...ok.map((b) => b.t)) : null;
}

/** The version before the last change. Real times are never -1: free play goes back to -23 and -11. */
export const OLD_VERSION = -1;
/** Version of the lost file in a backup set: time of its last change (below 0: last week), OLD_VERSION, null = not in it. */
export function fileIn(st, b) {
  const f = st.file;
  if (!f || b.t >= f.deleted) return null;
  if (b.type === 'voll') return f.changed <= b.t ? f.changed : OLD_VERSION;
  return f.changed > b.prev && f.changed <= b.t ? f.changed : null;
}

function trigger(st, type, { t, infected = null, changed = null, deleted = null }) {
  const hit = type === 'ransom' ? 'crypt' : type === 'fire' ? 'weg' : null;
  const isHit = (x) => (type === 'ransom' ? !TARGETS[x].safe : !TARGETS[x].offsite);
  return {
    ...st, phase: 'crisis', steps: [],
    backups: hit ? st.backups.map((b) => ({ ...b, on: Object.fromEntries(Object.entries(b.on).map(([x, v]) => [x, isHit(x) ? hit : v])) })) : st.backups,
    incident: { type, t, infected },
    file: type === 'file' ? { changed, deleted, have: null } : null,
    server: { data: { disk: 'down', fire: 'down', ransom: 'crypt', file: 'live' }[type], full: null, stand: null },
  };
}

const slotAllowed = (st, i) => st.slots.includes(SLOT_HOURS[i % 2]);
const isKind = (k) => k === null || has(KINDS, k);
const canEdit = (st) => st.phase === 'plan' && !st.lockPlan;

const backupActions = {
  cell(st, { i, kind }) {
    if (!canEdit(st) || !Number.isInteger(i) || i < 0 || i >= CELLS || !slotAllowed(st, i) || !isKind(kind) || st.cells[i] === kind) return st;
    return { ...st, cells: withAt(st.cells, i, kind) };
  },
  fill(st, { slot, kind }) {
    if (!canEdit(st) || (slot !== 0 && slot !== 1) || !slotAllowed(st, slot) || !isKind(kind)) return st;
    const cells = st.cells.map((c, i) => (i % 2 === slot ? kind : c));
    return cells.every((c, i) => c === st.cells[i]) ? st : { ...st, cells };
  },
  target(st, { id, on }) {
    if (st.phase !== 'plan' || st.lockTargets || !has(TARGETS, id) || typeof on !== 'boolean' || st.targets.includes(id) === on) return st;
    return { ...st, targets: Object.keys(TARGETS).filter((x) => (x === id ? on : st.targets.includes(x))) };
  },
  start(st) {
    if (st.phase !== 'plan' || !st.events.length || !st.targets.length || !st.cells.some(Boolean)) return st;
    return { ...st, phase: 'run', pos: 0, now: 0, backups: [] };
  },
  tick(st) {
    if (st.phase !== 'run') return st;
    let { pos } = st;
    while (pos < MAX_POS && !slotAllowed(st, pos)) pos += 1;
    if (pos >= MAX_POS) return st;
    const backups = st.cells[pos % CELLS] ? [...st.backups, makeBackup(st, st.backups, pos)] : st.backups;
    return { ...st, pos: pos + 1, now: timeOf(pos), backups };
  },
  event(st, { event }) {
    if (st.phase !== 'run' || !st.backups.length || !st.events.includes(event)) return st;
    const t = st.now + 11; // 9:00 or 21:00, always before the next backup
    return trigger(st, event, { t, infected: event === 'ransom' ? t - st.dormant : null, changed: t - 44, deleted: t - 2 });
  },
  stop(st) {
    return st.phase === 'plan' || !st.events.length ? st
      : { ...st, phase: 'plan', pos: 0, now: 0, backups: [], incident: null, file: null, steps: [], server: null };
  },
  step(st, { step }) {
    if (st.phase !== 'crisis' || st.steps.includes(step)) return st;
    const { type } = st.incident;
    const done = { ...st, steps: [...st.steps, step] };
    if (step === 'hw' && (type === 'disk' || type === 'fire')) return { ...done, server: { ...st.server, data: 'empty' } };
    if (type !== 'ransom') return st;
    if (step === 'isolate') return done;
    if (step === 'clean') return st.steps.includes('isolate') ? { ...done, server: { data: 'empty', full: null, stand: null } } : { ...st, msg: 'spread' };
    return st;
  },
  restore(st, { id, from }) {
    const b = st.phase === 'crisis' ? st.backups.find((x) => x.id === id) : null;
    if (!b || !has(b.on, from)) return st;
    const say = (msg) => ({ ...st, msg, msgAt: id });
    if (b.on[from] !== 'ok') return say(b.on[from]);
    if (st.server.data === 'down') return say('no-server');
    const crypt = { data: 'crypt', full: null, stand: null };
    if (st.incident.type === 'ransom') {
      if (!st.steps.includes('clean')) return { ...say('active'), server: crypt };
      if (!isClean(st, b)) return { ...say('dormant'), server: crypt, steps: ['isolate'] };
    }
    const put = (stand, full) => {
      const used = b.type === 'voll' ? 1 : st.server.used + 1; // sets since the last full one
      const next = { ...st, server: { data: 'ok', full, stand, used } };
      if (st.file) next.file = { ...st.file, have: stand >= st.file.deleted ? null : stand >= st.file.changed ? st.file.changed : OLD_VERSION };
      return next;
    };
    const { data, full, stand } = st.server;
    if (b.type === 'voll') return data === 'ok' && stand === b.t ? say('same') : put(b.t, b.id);
    if (data === 'empty' || data === 'mixed') return say('no-base');
    const mixed = (msg) => ({
      ...say(msg), server: { data: 'mixed', full: null, stand: null },
      file: st.file && { ...st.file, have: fileIn(st, b) ?? st.file.have },
    });
    if (data === 'live') return mixed('older');
    if (stand === b.t) return say('same');
    if (stand > b.t) return mixed('older');
    if (full !== b.full || (b.type === 'inkr' && stand < b.prev)) return mixed('hole');
    return put(b.t, full);
  },
  restoreFile(st, { id, from }) {
    const b = st.phase === 'crisis' && st.file ? st.backups.find((x) => x.id === id) : null;
    if (!b || !has(b.on, from)) return st;
    if (st.server.data === 'mixed') return { ...st, msgAt: id, msg: 'too-late' };
    if (b.on[from] !== 'ok') return { ...st, msgAt: id, msg: b.on[from] };
    const have = fileIn(st, b);
    if (have === null) return { ...st, msgAt: id, msg: 'not-in' };
    return have === st.file.have ? { ...st, msgAt: id, msg: 'same-file' } : { ...st, file: { ...st.file, have } };
  },
};

const INCIDENT = {
  disk: ['Der Server startet nicht mehr. Niemand kommt an die Dateien.', 'Mehrere Platten im Server sind defekt. Auf dem Server selbst ist nichts mehr zu retten, die Daten stecken nur noch in den Sicherungen.'],
  fire: ['Im Serverraum hat es gebrannt. Der Server ist zerstört.', 'Alles, was im selben Haus stand, ist mitverbrannt. Nur Kopien außer Haus sind übrig.'],
  ransom: ['Auf jedem Bildschirm steht: „Deine Dateien sind verschlüsselt.“', 'Schadsoftware hat alles verschlüsselt, was der Server erreichen kann, auch dauerhaft verbundene Sicherungen.'],
  file: ['Die Datei „Angebot.xlsx“ ist weg.', 'Jemand hat sie versehentlich gelöscht. In den Sicherungen davor ist sie noch enthalten.'],
};
const MESSAGES = {
  crypt: ['Diese Kopie lässt sich nicht öffnen, sie ist verschlüsselt.', 'Das Ziel war dauerhaft verbunden. Die Schadsoftware konnte es erreichen und hat es mitverschlüsselt.'],
  bad: ['Diese Sicherung lässt sich nicht lesen, die Prüfsumme ist falsch.', 'Das Medium ist beschädigt. So etwas fällt nur auf, wenn man die Wiederherstellung regelmäßig testet.'],
  weg: ['Diese Kopie gibt es nicht mehr.', 'Sie lag im selben Haus und ist mitverbrannt. Darum gehört eine Kopie außer Haus.'],
  'no-server': ['Es gibt kein Ziel zum Zurückspielen.', 'Der Server läuft noch nicht. Erst muss die Hardware ersetzt sein.'],
  spread: ['Kaum ist der Server neu aufgesetzt, ist die Schadsoftware wieder da.', 'Der Server hing noch am Netz und wurde von einem anderen Gerät sofort wieder angesteckt. Trenne zuerst das Netz.'],
  active: ['Die zurückgespielten Daten sind sofort wieder verschlüsselt.', 'Die Schadsoftware läuft noch auf dem Server. Erst muss sie weg sein, dann kommen die Daten.'],
  dormant: ['Kurz nach dem Zurückspielen ist wieder alles verschlüsselt.', 'In dieser Sicherung steckte die Schadsoftware schon. Sie war vor der Verschlüsselung eine Zeit lang unbemerkt auf dem Server. Setze den Server neu auf und nimm einen älteren Stand.'],
  'no-base': ['Diese Sicherung lässt sich allein nicht zurückspielen.', 'Sie enthält nur Änderungen. Zuerst brauchst du die Vollsicherung als Grundlage.'],
  hole: ['Die Dateien passen nicht mehr zusammen, Teile fehlen.', 'Zwischen dem eingespielten Stand und dieser Sicherung fehlt mindestens eine andere. Fang noch einmal mit der passenden Vollsicherung an.'],
  older: ['Neuere Dateien wurden mit älteren überschrieben.', 'Du hast eine ältere Sicherung über einen neueren Stand gespielt. Fang mit der Vollsicherung an und geh der Zeit nach vorwärts.'],
  same: ['Es ändert sich nichts, dieser Stand ist schon da.', 'Alles aus dieser Sicherung ist bereits eingespielt. Schau nach einer neueren.'],
  'not-in': ['In dieser Sicherung ist die Datei nicht.', 'Eine inkrementelle Sicherung enthält nur Änderungen seit der Sicherung davor, eine differenzielle alle seit der Vollsicherung. Und seit die Datei weg ist, wird sie nicht mehr gesichert.'],
  'same-file': ['Es ändert sich nichts, diese Fassung der Datei ist schon zurück.', 'Auf dem Server liegt bereits genau die Fassung aus dieser Sicherung.'],
  'too-late': ['Eine einzelne Datei hilft jetzt nicht mehr.', 'Auf dem ganzen Server sind die Dateien durcheinander.'],
};
// If only one file is missing, the full backup is no way out: it overwrites the new work of everybody else.
const FILE_UNDO = 'Geh mit „Rückgängig“ zurück, bis der Server wieder normal läuft, und hole nur die Datei.';
const FILE_WHY = {
  older: `Damit ist die neue Arbeit der anderen überschrieben. ${FILE_UNDO}`,
  hole: `Zwischen dem eingespielten Stand und dieser Sicherung fehlt mindestens eine andere. ${FILE_UNDO}`,
  'no-base': `Sie enthält nur Änderungen. ${FILE_UNDO}`,
  same: `Alles aus dieser Sicherung ist bereits eingespielt. ${FILE_UNDO}`,
  'too-late': `${MESSAGES['too-late'][1]} ${FILE_UNDO}`,
};

// Causes that were there from the start of a repair stay open: these answers only say where to look.
const REPAIR_WHY = {
  crypt: 'Mit dieser Kopie kommst du nicht weiter. Sieh nach, ob es noch eine lesbare gibt.',
  dormant: 'Mit dieser Sicherung kam das Problem zurück. Vergleiche ihre Zeit mit dem Protokoll und setze den Server noch einmal neu auf.',
  'no-server': 'Der Server läuft noch nicht. Bring ihn erst wieder zum Laufen.',
};

/** Why the last tap did not work; the advice fits what is still possible. */
function messageWhy(st, searching = false) {
  if (st.file && FILE_WHY[st.msg]) return FILE_WHY[st.msg];
  if (st.msg === 'crypt' && st.server.data === 'ok' && st.server.stand === bestStand(st)) return 'Diese Kopie wurde mit verschlüsselt. Der Server steht schon auf dem besten Stand, neuer geht es mit den vorhandenen Sicherungen nicht.';
  if (searching && REPAIR_WHY[st.msg]) return REPAIR_WHY[st.msg];
  if (st.msg === 'same' && st.server.stand === bestStand(st)) return 'Alles aus dieser Sicherung ist bereits eingespielt. Neuer geht es mit den vorhandenen Sicherungen nicht.';
  if (st.msg === 'dormant' && bestStand(st) === null) return 'In dieser Sicherung steckte die Schadsoftware schon. Sie war vor der Verschlüsselung eine Zeit lang unbemerkt auf dem Server. Einen älteren Stand gibt es nicht.';
  return MESSAGES[st.msg][1];
}

/** More sets restored than the state on the server needs (only judged if the task asks for it). */
function tooMany(st) {
  if (!st.want.few || st.server.data !== 'ok') return false;
  return st.server.used > chainOf(st.backups, st.backups.find((b) => b.t === st.server.stand)).length;
}

/** Explains the number for the kinds that are in the plan; naming the others would give the answer away. */
function setsWhy(st) {
  const [diff, inkr] = ['diff', 'inkr'].map((kind) => st.cells.includes(kind));
  if (diff && inkr) return 'Du brauchst die Vollsicherung, die letzte differenzielle (falls es schon eine gibt) und alle inkrementellen danach.';
  if (diff) return 'Eine differenzielle Sicherung enthält alles seit der Vollsicherung. Du brauchst also Voll und nur die letzte.';
  if (inkr) return 'Eine inkrementelle Sicherung enthält nur die Änderungen seit der Sicherung davor. Du brauchst also Voll und alle danach.';
  return 'Jede Vollsicherung enthält alles.';
}

/** What makes up the weekly size; changes only count if the plan has backups of them. */
function storeWhy(st) {
  const fulls = st.cells.filter((c) => c === 'voll').length;
  const full = fulls > 1 ? `${fulls} Vollsicherungen mit je ${num(st.full)} GB.` : `Voll: ${num(st.full)} GB.`;
  const [diff, inkr] = ['diff', 'inkr'].map((kind) => st.cells.includes(kind));
  return `${full}${diff || inkr ? ` Dazu kommen die Änderungen, etwa ${num(st.change)} GB am Tag.` : ''}${diff ? ' Differenzielle Sicherungen wachsen von Tag zu Tag.' : ''}`;
}

const DRILL_OPEN = ['Der Probealarm steht noch aus.', 'Ob sich die Daten wirklich retten lassen, zeigt erst der Ernstfall.'];

function backupStatus(st) {
  const out = [];
  const add = (id, kind, text, why = null) => out.push({ id, kind, text, why });
  if (st.phase === 'plan') {
    const p = planInfo(st);
    if (!p.count) {
      if (st.targets.length) add('no-sets', 'warn', 'Im Plan steht noch keine Sicherung.', 'Ein Ziel allein reicht nicht. Leg fest, an welchen Tagen was gesichert wird.');
      return out;
    }
    if (p.noFull) add('no-full', 'bad', 'Im Plan fehlt eine Vollsicherung.', 'Differenzielle und inkrementelle Sicherungen enthalten nur Änderungen. Ohne Vollsicherung fehlt die Grundlage zum Zurückspielen.');
    else {
      if (p.failsAt !== null) {
        add('overflow', 'bad', `Ab ${DAY_NAMES[Math.floor(p.failsAt / 2)]} schlägt die Sicherung jede Woche fehl.`,
          `Eine Woche braucht ${num(p.store)} GB, auf jedes Ziel passen aber nur ${num(st.limit)} GB. Ist das Ziel voll, wird nichts mehr gesichert.`);
      }
      if (p.gap !== null && (st.targets.length || p.gap > (st.want.gap ?? 24))) add('gap', p.gap <= (st.want.gap ?? 24) ? 'ok' : 'warn', `Längste Zeit ohne Sicherung: ${lossText(p.gap)}.`, 'Fällt der Server kurz vor der nächsten Sicherung aus, ist diese Arbeit weg. Das ist der größte mögliche Datenverlust, und er darf nicht über dem RPO liegen.');
      if (p.failsAt === null) add('sets', st.want.sets && p.sets > st.want.sets ? 'warn' : 'ok', p.sets === 1 ? 'Zum Wiederherstellen genügt immer eine Sicherung.' : `Zum Wiederherstellen brauchst du im ungünstigsten Fall ${p.sets} Sicherungen.`, setsWhy(st));
      if (p.failsAt === null) add('store', st.want.store && p.store > st.want.store ? 'warn' : 'ok', `Eine Woche braucht ${num(p.store)} GB je Ziel.`, storeWhy(st));
    }
    if (st.lockTargets) return out;
    if (!st.targets.length) add('no-target', 'bad', 'Die Sicherungen haben noch kein Ziel.', 'Solange kein Ziel gewählt ist, gibt es nur das Original auf dem Server.');
    else {
      if (st.want.copies && p.copies < 3) add('copies', 'warn', 'Es gibt nur zwei Kopien: das Original und eine Sicherung.', 'Geht das Original verloren und lässt sich die eine Sicherung nicht lesen, ist alles weg.');
      if (st.want.media && p.media < 2) {
        const both = st.targets.length > 1;
        add('media', 'warn', 'Alle Kopien liegen auf Festplatten.', `${both ? 'NAS und USB-Platte speichern beide' : st.targets[0] === 'nas' ? 'Das NAS speichert' : 'Die USB-Platte speichert'} auf Festplatten, genau wie der Server. Das ist ein einziges Medium, auch wenn die Geräte verschieden sind.`);
      }
      if (!p.safe) add('online', 'warn', 'Alle Sicherungen hängen dauerhaft am Netz.', 'Ransomware verschlüsselt alles, was sie erreicht, auch dauerhaft verbundene Sicherungen.');
      if (!p.offsite) add('onsite', 'warn', 'Alle Kopien liegen im selben Haus.', 'Brand, Wasser oder Einbruch treffen dann Original und Sicherung zusammen.');
    }
    if (st.want.alarm) add('alarm', 'warn', ...DRILL_OPEN);
    return out;
  }
  if (st.phase === 'run') {
    const last = st.backups.at(-1);
    if (!st.pos) add('run', 'ok', 'Der Plan ist gestartet. Lass die Zeit weiterlaufen.');
    else if (!last) add('run', 'warn', `${timeText(st.now)}: noch keine Sicherung.`, 'Bis zur ersten Sicherung gibt es nur das Original auf dem Server.');
    else {
      add('run', 'ok', `${timeText(st.now)}: ${st.backups.length === 1 ? 'eine Sicherung' : `${st.backups.length} Sicherungen`} vorhanden, die letzte von ${timeText(last.t)}.`);
      if (last.auto) add('auto', 'ok', 'Die erste Sicherung war automatisch eine Vollsicherung.', 'Ohne Grundlage kann die Software keine Änderungen sichern.');
    }
    if (st.want.alarm) add('alarm', 'warn', ...DRILL_OPEN);
    return out;
  }
  const { type, t } = st.incident;
  const { data, stand } = st.server;
  if (type === 'file') {
    if (st.file.have === null) add('incident', 'bad', ...INCIDENT.file);
    else if (st.file.have !== st.file.changed) add('file-old', 'warn', 'Die Datei ist wieder da, aber in einer alten Fassung.', `Sie wurde am ${DAY_NAMES[Math.floor(st.file.changed / 24) % 7]} noch einmal geändert. ${
      st.backups.some((b) => fileIn(st, b) === st.file.changed && Object.values(b.on).includes('ok')) ? 'Diese Fassung steckt in einer späteren Sicherung.' : 'Diese Fassung wurde nie gesichert, sie ist verloren.'}`);
    else add('file-ok', 'ok', 'Die Datei ist in der letzten Fassung zurück.');
    if (data === 'ok') add('others', 'bad', `Der ganze Server steht wieder auf ${timeText(stand)}. Alle anderen haben ihre neue Arbeit verloren.`, `Du hast den kompletten Server zurückgesetzt. Für eine einzelne Datei genügt es, nur diese Datei zurückzuholen. ${FILE_UNDO}`);
  } else if (data === 'empty') add('empty', 'warn', 'Der Server läuft wieder, ist aber noch leer.', bestStand(st) === null ? 'Zurückspielen lässt sich nichts, keine Sicherung ist brauchbar.' : 'Jetzt kannst du die Sicherungen zurückspielen.');
  else if (data === 'down' || data === 'crypt') add('incident', 'bad', ...INCIDENT[type]);
  if (type === 'ransom' && st.targets.some((x) => !TARGETS[x].safe) && data !== 'ok') add('net-copy', 'warn', 'Die Sicherungen auf dem NAS lassen sich auch nicht öffnen.', 'Das NAS war dauerhaft verbunden. Für die Schadsoftware war es nur ein weiteres Laufwerk.');
  if (data === 'mixed') add('mixed', 'bad', 'Der Server startet, aber viele Dateien sind durcheinander.', `Die Sicherungen wurden in falscher Auswahl oder Reihenfolge eingespielt. ${type === 'file' ? FILE_UNDO : 'Eine Vollsicherung bringt wieder eine saubere Grundlage.'}`);
  if (data === 'ok' && type !== 'file') {
    const best = stand === bestStand(st);
    const late = st.want.loss && t - stand > st.want.loss;
    add('stand', best && !late ? 'ok' : 'warn', `Der Server hat Daten vom Stand ${timeText(stand)}. Verloren: ${lossText(t - stand)} Arbeit.`,
      best && late ? `Neuer geht es mit den vorhandenen Sicherungen nicht. Erlaubt sind hier aber höchstens ${st.want.loss} Stunden. Geh zurück zum Plan und sichere öfter.` : best ? 'Neuer geht es mit den vorhandenen Sicherungen nicht. Was nach der letzten brauchbaren Sicherung entstand, ist weg.' : 'Es gibt noch neuere brauchbare Sicherungen.');
  }
  if (type !== 'file' && bestStand(st) === null) add('hopeless', 'bad', 'Keine einzige Sicherung ist noch brauchbar.', st.backups.some((b) => isClean(st, b))
    ? `Alle Kopien waren erreichbar oder zerstört. Mit einer ${type === 'fire' ? 'Kopie außer Haus' : 'getrennten Kopie'} wäre das nicht passiert. Geh zurück zum Plan und versuch es noch einmal.`
    : `Alle Sicherungen entstanden erst nach dem Befall, es fehlt ein älterer Stand. Geh zurück zum Plan${st.targets.some((x) => TARGETS[x].safe) ? '' : ', nimm ein Ziel dazu, das nicht dauerhaft verbunden ist,'} und lass vor dem Ernstfall mehr Zeit vergehen.`);
  if (tooMany(st)) add('too-many', 'warn', `Du hast ${st.server.used} Sicherungen eingespielt. Es wäre mit weniger gegangen.`, 'Jede überflüssige Sicherung verlängert den Ausfall. Schau dir an, was jede enthält. Mit der Vollsicherung kannst du neu anfangen.');
  // With the backup that was tried: several ones look alike.
  const tried = st.backups.find((b) => b.id === st.msgAt);
  if (st.msg) add(`msg-${st.msg}`, 'warn', `${tried ? `Sicherung ${timeText(tried.t)}: ` : ''}${MESSAGES[st.msg][0]}`, messageWhy(st));
  if (st.msg && isRepair(st)) out.at(-1).veiled = messageWhy(st, true);
  return out;
}

function backupGoals(st) {
  const w = st.want;
  const p = planInfo(st);
  const g = [];
  const add = (id, text, ok) => g.push({ id, text, ok: Boolean(ok) });
  const planOk = p.count > 0 && !p.noFull;
  if (w.gap) add('gap', `Höchstens ${w.gap} Stunden Arbeit gehen verloren (RPO)`, planOk && p.failsAt === null && p.gap <= w.gap);
  if (w.store) add('store', `Eine Woche braucht je Ziel höchstens ${num(w.store)} GB`, planOk && p.store <= w.store);
  if (w.runs) add('runs', 'Jede geplante Sicherung läuft durch', planOk && p.failsAt === null);
  if (w.sets) add('sets', `Zum Wiederherstellen genügen höchstens ${w.sets} Sicherungen`, planOk && p.failsAt === null && p.sets <= w.sets);
  if (w.copies) add('copies', 'Drei Kopien: das Original und zwei Sicherungen', planOk && p.copies >= 3);
  if (w.media) add('media', 'Zwei verschiedene Speichermedien', planOk && p.media >= 2);
  if (w.offsite) add('offsite', 'Eine Kopie außer Haus', planOk && p.offsite);
  if (w.safe) add('ransom', 'Eine Kopie, die Ransomware nicht verändern kann', planOk && p.safe);
  const data = st.server?.data;
  if (w.alarm) add('alarm', 'Der Probealarm „Ransomware“ ist ausgelöst', st.incident?.type === 'ransom');
  if (w.clean) add('clean', 'Die Schadsoftware ist beseitigt', st.steps.includes('clean'));
  if (w.data) add('data', 'Der Server läuft wieder mit lesbaren Daten', data === 'ok');
  if (w.best) add('best', 'Es fehlt so wenig Arbeit wie möglich', data === 'ok' && st.server.stand === bestStand(st));
  if (w.few) add('few', 'Eingespielt sind nur die nötigen Sicherungen', data === 'ok' && st.server.stand === bestStand(st) && !tooMany(st));
  if (w.loss) add('loss', `Höchstens ${w.loss} Stunden Arbeit sind verloren`, data === 'ok' && st.incident.t - st.server.stand <= w.loss);
  if (w.file) {
    add('file', 'Die Datei ist in der letzten Fassung zurück', st.file?.have !== null && st.file?.have === st.file?.changed);
    add('others', 'Die neue Arbeit der anderen ist noch da', data === 'live');
  }
  return g;
}

// ================================================================ scenes

const FIRMS = ['Tierarztpraxis Wiesengrund', 'Tischlerei Holzapfel', 'Steuerbüro Lindner & Partner', 'Fahrschule Grünlicht', 'Fotostudio Blende 8',
  'Buchhandlung Leselust', 'Architekturbüro Winkel', 'Logopädie am Markt', 'Radladen Speiche', 'Musikschule Taktvoll', 'Gärtnerei Sonnenhang', 'Reisebüro Fernblick'];

function raidState(sizes, bays, extra = {}) {
  return {
    kind: 'raid', disks: sizes.map((size, i) => ({ id: `p${i + 1}`, size, health: 'ok' })), bays: Array(bays).fill(null), spares: [], level: null,
    array: null, data: 'none', copy: null, need: 0, free: false, msg: null, want: {}, ...extra,
  };
}

/** Running array: the first `n` disks sit in the first bays. */
function runningRaid(level, n, sizes, bays, extra = {}) {
  const st = raidState(sizes, bays, extra);
  st.bays = st.bays.map((_, i) => (i < n ? `p${i + 1}` : null));
  st.level = level;
  return { ...raidActions.create(st), ...extra };
}

function backupState(extra) {
  return {
    kind: 'backup', phase: 'plan', slots: [22], cells: Array(CELLS).fill(null), targets: [], full: 0, change: 0, limit: 0, lockPlan: false, lockTargets: false,
    events: [], dormant: 0, pos: 0, now: 0, backups: [], incident: null, file: null, steps: [], server: null, msg: null, want: {}, ...extra,
  };
}

const weekly = (kind) => Array.from({ length: CELLS }, (_, i) => (i === 1 ? 'voll' : i % 2 ? kind : null));
const put = (disk, bay) => ({ type: 'insert', disk, bay });
const ticks = (n) => Array(n).fill({ type: 'tick' });
const back = (id, from) => ({ type: 'restore', id, from });
const target = (id) => ({ type: 'target', id, on: true });

/** Full backup on Sunday, then `kind` every night; the incident happens on day `day` in the morning. */
function crisis(rnd, kind, targets, day, type, times = {}) {
  let st = backupState({ cells: weekly(kind), targets, full: int(rnd, 3, 12) * 100, change: int(rnd, 1, 4) * 10, events: ['disk'] });
  st = backupActions.start(st);
  for (let i = 0; i < day; i += 1) st = backupActions.tick(st);
  return { ...trigger(st, type, { t: day * 24 + int(rnd, 8, 9), ...times }), events: [], lockPlan: true, lockTargets: true };
}

const kindText = (kind) => ({ kind, art: kind === 'inkr' ? 'inkrementell' : 'differenziell', artige: kind === 'inkr' ? 'inkrementelle' : 'differenzielle' });
const pathText = (st, ids) => ids.map((id) => {
  const b = st.backups.find((x) => x.id === id);
  return `${KINDS[b.type]} ${DAY_NAMES[Math.floor(b.t / 24) % 7]}`;
}).join(', dann ');

const SCENES = {
  // ---- RAID, build
  mirror(rnd) {
    const k = pick(rnd, [1, 2, 4, 6, 8]);
    return {
      state: raidState([k, k], 4, { want: { net: k, safe: 1 } }), vars: { k },
      solution: [put('p1', 0), put('p2', 1), { type: 'level', level: 1 }, { type: 'create' }],
    };
  },
  capacity(rnd) {
    const n = int(rnd, 4, 5);
    const k = pick(rnd, [4, 6, 8, 12, 16, 20]);
    const small = k / 2;
    const sizes = shuffle(rnd, [...Array(n).fill(k), small]);
    const st = raidState(sizes, 6, { want: { net: (n - 1) * k, safe: 1 } });
    const good = st.disks.filter((d) => d.size === k).map((d) => d.id);
    return {
      state: st, vars: { n, k, small, net: (n - 1) * k, all: n + 1, bad: num(n * small) },
      solution: [...good.map(put), { type: 'level', level: 5 }, { type: 'create' }],
    };
  },
  twoFail(rnd) {
    const n = pick(rnd, [4, 6]);
    const k = pick(rnd, [1, 2, 3, 4, 6, 8, 10, 12, 14, 16, 18, 20]);
    return {
      state: raidState(Array(n).fill(k), 6, { want: { net: (n / 2) * k, safe: 2 } }), vars: { n, k, net: (n / 2) * k, net6: (n - 2) * k },
      solution: [...Array.from({ length: n }, (_, i) => put(`p${i + 1}`, i)), { type: 'level', level: 6 }, { type: 'create' }],
    };
  },
  spare(rnd) {
    const n = int(rnd, 3, 4); // members of the RAID 5
    const k = pick(rnd, [4, 6, 8, 12, 16, 20]);
    const sizes = shuffle(rnd, [...Array(n + 1).fill(k), k / 2]);
    const st = raidState(sizes, 6, { want: { net: (n - 1) * k, safe: 1, spare: true } });
    const good = st.disks.filter((d) => d.size === k).map((d) => d.id);
    return {
      state: st, vars: { n, k, small: k / 2, net: (n - 1) * k, all: n + 2, good: n + 1 },
      solution: [...good.map(put), { type: 'spare', bay: n, on: true }, { type: 'level', level: 5 }, { type: 'create' }],
    };
  },
  // ---- RAID, repair
  failed(rnd) {
    const level = pick(rnd, [1, 5]);
    const n = level === 1 ? 2 : int(rnd, 3, 5);
    const k = pick(rnd, [2, 4, 6, 8, 12]);
    const bad = int(rnd, 0, n - 1);
    const st = raidActions.fail(runningRaid(level, n, Array(n + 1).fill(k), 6, { want: { complete: true, data: true } }), { bay: bad });
    return {
      state: st, vars: { level, n, k, bay: bad + 1, trick: level === 1 ? 'kopiert der Controller alle Daten von der anderen Platte' : 'berechnet der Controller die fehlenden Blöcke aus den übrigen Platten und der Parität', hours: de(rebuildHours(k), 1), mb: de(k * 1e6), sec: de((k * 1e6) / REBUILD_MB_S) },
      solution: [{ type: 'pull', bay: bad }, put(`p${n + 1}`, bad), ...ticks(ROWS)],
    };
  },
  smallSpare(rnd) {
    const n = int(rnd, 3, 5);
    const k = pick(rnd, [4, 6, 8, 12, 16]);
    const small = k / 2;
    let st = runningRaid(5, n, [...Array(n).fill(k), small, ...shuffle(rnd, [k, k, small])], 6, { want: { complete: true, data: true, spare: true } });
    const bad = int(rnd, 0, n - 1);
    st = raidActions.spare(raidActions.insert(st, put(`p${n + 1}`, n)), { bay: n, on: true });
    st = raidActions.fail(st, { bay: bad });
    const good = shelfOf(st).filter((d) => d.size === k).map((d) => d.id);
    return {
      state: st, vars: { n, k, small, bay: bad + 1, spareBay: n + 1 },
      solution: [{ type: 'pull', bay: bad }, put(good[0], bad), ...ticks(ROWS), { type: 'pull', bay: n }, put(good[1], n), { type: 'spare', bay: n, on: true }],
    };
  },
  mirrors(rnd) {
    const k = pick(rnd, [2, 4, 6, 8, 10, 12]);
    const pairs = shuffle(rnd, [0, 1, 2]).slice(0, 2).sort();
    const bad = pairs.map((p) => 2 * p + int(rnd, 0, 1));
    let st = runningRaid(10, 6, Array(8).fill(k), 6, { want: { complete: true, data: true } });
    for (const bay of bad) st = raidActions.fail(st, { bay });
    return {
      state: st, vars: { k, a: bad[0] + 1, b: bad[1] + 1, net: 3 * k, hours: de(rebuildHours(k), 1) },
      solution: [{ type: 'pull', bay: bad[0] }, put('p7', bad[0]), { type: 'pull', bay: bad[1] }, put('p8', bad[1]), ...ticks(ROWS)],
    };
  },
  deleted(rnd) {
    const level = pick(rnd, [1, 5, 6]);
    const n = level === 1 ? 2 : int(rnd, level - 1, 5);
    const k = pick(rnd, [2, 4, 6, 8, 12]);
    const st = runningRaid(level, n, Array(n + 1).fill(k), 6, { data: 'deleted', copy: 'ok', need: 1, want: { data: true, complete: true, safe: level === 6 ? 2 : 1 } });
    const bad = int(rnd, 0, n - 1);
    return {
      state: raidActions.fail(st, { bay: bad }), vars: { level, n, k, bay: bad + 1 },
      solution: [{ type: 'restore' }, { type: 'pull', bay: bad }, put(`p${n + 1}`, bad), ...ticks(ROWS)],
    };
  },
  weak(rnd) {
    const n = int(rnd, 4, 5);
    const k = pick(rnd, [2, 4, 6, 8, 12, 16]);
    const [bad, weakBay] = shuffle(rnd, Array.from({ length: n }, (_, i) => i));
    let st = runningRaid(5, n, Array(n + 2).fill(k), 6, { want: { complete: true, healthy: true, data: true } });
    st = { ...st, disks: st.disks.map((d, i) => (i === weakBay ? { ...d, health: 'warn' } : d)) };
    return {
      state: raidActions.fail(st, { bay: bad }), vars: { n, k, bay: bad + 1, weak: weakBay + 1, hours: de(rebuildHours(k), 1) },
      solution: [{ type: 'pull', bay: bad }, put(`p${n + 1}`, bad), ...ticks(ROWS), { type: 'pull', bay: weakBay }, put(`p${n + 2}`, weakBay), ...ticks(ROWS)],
    };
  },
  lost(rnd) {
    const n = int(rnd, 4, 5);
    const k = pick(rnd, [2, 4, 6, 8, 12]);
    const [a, b] = shuffle(rnd, Array.from({ length: n }, (_, i) => i)).slice(0, 2).sort((x, y) => x - y);
    const need = (n - 1) * k - 1;
    let st = runningRaid(5, n, [...Array(n).fill(k), ...shuffle(rnd, [k, k, k / 2])], 6, { copy: 'ok', need, want: { net: need, safe: 1, data: true } });
    st = raidActions.fail(raidActions.fail(st, { bay: a }), { bay: b });
    const fresh = shelfOf(st).filter((d) => d.size === k).map((d) => d.id);
    return {
      state: st, vars: { n, k, small: num(k / 2), need, a: a + 1, b: b + 1, net: (n - 1) * k },
      solution: [{ type: 'destroy' }, { type: 'pull', bay: a }, { type: 'pull', bay: b }, put(fresh[0], a), put(fresh[1], b), { type: 'create' }, { type: 'restore' }],
    };
  },
  raidFree() {
    return { state: raidState([4, 4, 4, 4, 8, 8, 2, 2], 6, { free: true }), vars: {}, solution: [] };
  },

  // ---- backup, build
  firstPlan(rnd) {
    const full = int(rnd, 5, 9) * 100; // from 500 GB on, a differential plan always fits as well
    const change = pick(rnd, [10, 15, 20]);
    const limit = 2 * full;
    return {
      state: backupState({ full, change, limit, targets: ['nas'], lockTargets: true, want: { gap: 24, store: limit } }),
      vars: { full, change, limit: num(limit), all: num(7 * full), inkr: num(full + 6 * change), diff: num(full + 21 * change) },
      solution: [{ type: 'fill', slot: 1, kind: 'inkr' }, { type: 'cell', i: 1, kind: 'voll' }],
    };
  },
  rule321(rnd) {
    const kind = pick(rnd, ['inkr', 'diff']);
    const full = int(rnd, 3, 12) * 100;
    return {
      state: backupState({ cells: weekly(kind), full, change: pick(rnd, [10, 20, 30]), targets: ['nas'], lockPlan: true, want: { copies: true, media: true, offsite: true } }),
      vars: { full: num(full), ...kindText(kind) }, solution: [target('band')],
    };
  },
  fastRestore(rnd) {
    const full = int(rnd, 5, 9) * 100;
    const change = pick(rnd, [10, 15, 20]);
    const limit = 3 * full;
    return {
      state: backupState({ full, change, limit, targets: ['nas'], lockTargets: true, want: { gap: 24, sets: 2, store: limit } }),
      vars: { full, change, limit: num(limit), all: num(7 * full), diff: num(full + 21 * change), last: 6 * change },
      solution: [{ type: 'fill', slot: 1, kind: 'diff' }, { type: 'cell', i: 1, kind: 'voll' }],
    };
  },
  halfDay(rnd) {
    const full = int(rnd, 5, 9) * 100;
    const change = pick(rnd, [10, 12, 14, 16, 18]);
    const limit = full + 30 * change;
    return {
      state: backupState({ slots: [10, 22], full, change, limit, want: { gap: 12, sets: 3, store: limit, copies: true, media: true, offsite: true, safe: true } }),
      vars: { full, change, limit: num(limit), used: num(full + 24.5 * change), alldiff: num(full + 45.5 * change) },
      solution: [{ type: 'fill', slot: 1, kind: 'diff' }, { type: 'fill', slot: 0, kind: 'inkr' }, { type: 'cell', i: 1, kind: 'voll' }, target('nas'), target('band')],
    };
  },
  drill(rnd) {
    const full = int(rnd, 3, 12) * 100;
    const change = pick(rnd, [10, 20, 30]);
    return {
      state: backupState({ full, change, events: ['ransom'], dormant: 24, want: { alarm: true, clean: true, data: true, loss: 48 } }),
      vars: { full: num(full), change },
      solution: [{ type: 'fill', slot: 1, kind: 'inkr' }, { type: 'cell', i: 1, kind: 'voll' }, target('nas'), target('band'), { type: 'start' }, ...ticks(4),
        { type: 'event', event: 'ransom' }, { type: 'step', step: 'isolate' }, { type: 'step', step: 'clean' }, back('b1', 'band'), back('b2', 'band'), back('b3', 'band')],
    };
  },
  // ---- backup, repair
  chain(rnd) {
    const day = int(rnd, 3, 6);
    const st = { ...crisis(rnd, 'inkr', ['nas'], day, 'disk'), want: { data: true, best: true } };
    const ids = st.backups.map((b) => b.id);
    return {
      state: st, vars: { tag: DAY_NAMES[day], count: day, inkr: day - 1, path: pathText(st, ids), loss: lossText(st.incident.t - st.backups.at(-1).t) },
      solution: [{ type: 'step', step: 'hw' }, ...ids.map((id) => back(id, 'nas'))],
    };
  },
  lastDiff(rnd) {
    const day = int(rnd, 3, 6);
    const from = pick(rnd, ['nas', 'usb']);
    const st = { ...crisis(rnd, 'diff', [from], day, 'disk'), want: { data: true, best: true, few: true } };
    const ids = ['b1', `b${day}`];
    return {
      state: st, vars: { tag: DAY_NAMES[day], ziel: TARGETS[from].name, path: pathText(st, ids), last: DAY_NAMES[day - 1], loss: lossText(st.incident.t - st.backups.at(-1).t), days: day - 1, size: st.backups.at(-1).size, change: st.change },
      solution: [{ type: 'step', step: 'hw' }, ...ids.map((id) => back(id, from))],
    };
  },
  oneFile(rnd) {
    const kind = pick(rnd, ['inkr', 'diff']);
    const changedDay = int(rnd, 1, 3);
    const deletedDay = int(rnd, changedDay + 1, 5);
    const day = int(rnd, deletedDay + 1, 6);
    const st = { ...crisis(rnd, kind, ['nas'], day, 'file', { changed: changedDay * 24 + 15, deleted: deletedDay * 24 + 11 }), want: { file: true } };
    const last = DAY_NAMES[deletedDay - 1];
    const only = DAY_NAMES[changedDay];
    return {
      state: st,
      vars: {
        ...kindText(kind), heute: DAY_NAMES[day], changed: only, deleted: DAY_NAMES[deletedDay],
        sets: kind === 'inkr' || only === last ? `Die Datei steckt in der Sicherung vom ${only}abend. Tippe sie an` : `Die letzte Fassung steckt in jeder Sicherung von ${only}abend bis ${last}abend. Tippe eine davon an`,
        rule: kind === 'inkr' ? 'Eine inkrementelle Sicherung enthält nur, was sich seit der Sicherung davor geändert hat. Die Datei ist deshalb nur in der Sicherung vom Abend der letzten Änderung' : 'Eine differenzielle Sicherung enthält alles, was sich seit der Vollsicherung geändert hat. Die Datei ist deshalb ab der letzten Änderung in jeder Sicherung, bis sie gelöscht wurde',
      },
      solution: [{ type: 'restoreFile', id: `b${changedDay + 1}`, from: 'nas' }],
    };
  },
  brokenLink(rnd) {
    const day = int(rnd, 4, 6);
    const broken = int(rnd, 1, day - 2);
    const from = pick(rnd, ['band', 'usb']);
    const base = crisis(rnd, 'inkr', [from], day, 'disk');
    const st = { ...base, want: { data: true, best: true }, backups: base.backups.map((b, i) => (i === broken ? { ...b, on: { [from]: 'bad' } } : b)) };
    const ids = st.backups.slice(0, broken).map((b) => b.id);
    return {
      state: st,
      vars: { tag: DAY_NAMES[day], ziel: TARGETS[from].name, broken: DAY_NAMES[broken], last: DAY_NAMES[broken - 1], path: pathText(st, ids), loss: lossText(st.incident.t - st.backups[broken - 1].t) },
      solution: [{ type: 'step', step: 'hw' }, ...ids.map((id) => back(id, from))],
    };
  },
  overflow(rnd) {
    const full = int(rnd, 4, 9) * 100;
    const change = pick(rnd, [10, 15, 20]);
    const limit = full * pick(rnd, [2.5, 3, 3.5]);
    const cells = weekly('voll');
    const st = backupState({ cells, full, change, limit, targets: ['nas'], lockTargets: true, want: { gap: 24, runs: true } });
    return {
      state: st, vars: { full, change, limit: num(limit), all: num(7 * full), fit: Math.floor(limit / full), inkr: num(full + 6 * change), diff: num(full + 21 * change), day: DAY_NAMES[Math.floor(planInfo(st).failsAt / 2)] },
      solution: [2, 3, 4, 5, 6, 7].map((d) => ({ type: 'cell', i: 2 * d - 1, kind: 'inkr' })),
    };
  },
  encrypted(rnd) {
    const kind = pick(rnd, ['inkr', 'diff']);
    const from = pick(rnd, ['usb', 'band']);
    const x = int(rnd, 2, 4);
    const day = int(rnd, x + 1, 6);
    const st = { ...crisis(rnd, kind, ['nas', from], day, 'ransom', { infected: x * 24 + 14 }), want: { clean: true, data: true, best: true } };
    const ids = kind === 'inkr' ? st.backups.slice(0, x).map((b) => b.id) : ['b1', `b${x}`];
    return {
      state: st,
      vars: { ...kindText(kind), tag: DAY_NAMES[day], infected: DAY_NAMES[x], ziel: TARGETS[from].name, last: DAY_NAMES[x - 1], path: pathText(st, ids), loss: lossText(st.incident.t - st.backups[x - 1].t) },
      solution: [{ type: 'step', step: 'isolate' }, { type: 'step', step: 'clean' }, ...ids.map((id) => back(id, from))],
    };
  },
  backupFree() {
    return { state: backupState({ slots: [10, 22], cells: weekly('inkr'), full: 500, change: 20, targets: ['nas'], events: Object.keys(EVENTS), dormant: 36 }), vars: {}, solution: [] };
  },
};

// ================================================================ lab

export const lab = {
  create(task, seed) {
    const rnd = createSeededRandom(seed);
    const firma = pick(rnd, FIRMS);
    const { state, vars, solution } = SCENES[task.scene](rnd);
    return { state, vars: { firma, ...vars }, solution };
  },
  apply(state, action) {
    const actions = state?.kind === 'raid' ? raidActions : backupActions;
    if (action === null || typeof action !== 'object' || !has(actions, action.type)) return state;
    // A message belongs to the last action only.
    const base = state.msg ? { ...state, msg: null, msgAt: undefined } : state;
    const next = actions[action.type](base, action);
    return next === base || JSON.stringify(next) === JSON.stringify(state) ? state : next;
  },
  status: (state) => (state.kind === 'raid' ? raidStatus(state) : backupStatus(state)),
  goals: (state, task) => (task.mode === 'frei' ? [] : state.kind === 'raid' ? raidGoals(state) : backupGoals(state)),
};
