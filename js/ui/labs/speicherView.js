// View of the storage and backup lab (since 2.24): server with drive bays, backup plan, incident and restore.
// Everything that passes time is a normal action ("tick"), so undo and reload work; "Laufen lassen" only
// repeats that action until something else happens.

import { h } from '../dom.js';
import { s, redraw, intoSight, watchPress, choiceField } from './kit.js';
import { de } from '../../generator.js';
import {
  lab, LEVELS, ROWS, blocksOf, diskOf, shelfOf, raidFigures, remainingSafe, rebuildHours,
  DAYS, KINDS, SLOT_HOURS, TARGETS, EVENTS, SYMPTOMS, isRepair, planInfo, bestStand, fileIn, OLD_VERSION, timeText, lossText,
} from '../../labs/speicher.js';

const num = (v) => de(v, Number.isInteger(v) ? 0 : 1);
const PLAY_MS = 900;
const LETTER = { voll: 'V', diff: 'D', inkr: 'I' };
/** How a level works; what that means for space and failures is the task. */
const LEVEL_TEXT = {
  0: 'verteilt jede Datei in Stücken auf alle Platten. Nichts ist doppelt.',
  1: 'speichert auf jeder Platte dasselbe, wie ein Spiegel.',
  5: 'verteilt die Daten und dazu eine Parität auf alle Platten. Aus ihr lassen sich fehlende Stücke berechnen.',
  6: 'arbeitet wie RAID 5, aber mit zwei Paritäten.',
  10: 'spiegelt je zwei Platten und verteilt die Daten auf diese Paare.',
};
const LONG_DAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];

// ---- drawings ----

const pic = (...children) => s('svg', { viewBox: '0 0 48 36', class: 'speicher-pic', 'aria-hidden': 'true', focusable: 'false' }, ...children);
const PICTURES = {
  nas: () => pic(s('rect', { x: 9, y: 3, width: 30, height: 30, rx: 3 }), [13, 21, 29].map((x) => s('rect', { x, y: 8, width: 6, height: 17, rx: 1, class: 'fill' })), s('circle', { cx: 34, cy: 29, r: 1.5, class: 'dot' })),
  usb: () => pic(s('rect', { x: 5, y: 9, width: 26, height: 18, rx: 4 }), s('path', { d: 'M31 18h5m2-4v8m4-8v8' }), s('path', { d: 'M10 21h10', class: 'thin' }), s('circle', { cx: 25, cy: 14, r: 1.5, class: 'dot' })),
  band: () => pic(s('rect', { x: 5, y: 6, width: 38, height: 24, rx: 3 }), s('circle', { cx: 16, cy: 18, r: 5, class: 'fill' }), s('circle', { cx: 32, cy: 18, r: 5, class: 'fill' }), s('path', { d: 'M16 23h16', class: 'thin' })),
  cloud: () => pic(s('path', { d: 'M14 29a8 8 0 0 1-1-16 11 11 0 0 1 21-1 8.5 8.5 0 0 1 1 17z' }), s('rect', { x: 19, y: 18, width: 10, height: 7, rx: 1, class: 'fill' }), s('path', { d: 'M21 18v-2a3 3 0 0 1 6 0v2', class: 'thin' })),
};

function serverPicture(state) {
  const badge = {
    ok: s('path', { d: 'M52 34l5 5 9-10', class: 'sign' }),
    bad: s('path', { d: 'M53 29l10 10m0-10l-10 10', class: 'sign' }),
    lock: [s('rect', { x: 52, y: 33, width: 13, height: 10, rx: 2, class: 'sign-fill' }), s('path', { d: 'M54.5 33v-3a4 4 0 0 1 8 0v3', class: 'sign' })],
    empty: s('path', { d: 'M52 35h13', class: 'sign' }),
    warn: s('path', { d: 'M58 28v8m0 5v.5', class: 'sign' }),
  }[state];
  return s('svg', { viewBox: '0 0 72 52', class: `speicher-server is-${state}`, 'aria-hidden': 'true', focusable: 'false' },
    [4, 19, 34].map((y) => [
      s('rect', { x: 3, y, width: 52, height: 12, rx: 2 }),
      s('path', { d: `M9 ${y + 4}h20m-20 4h20`, class: 'thin' }),
      s('circle', { cx: 47, cy: y + 6, r: 2, class: 'dot' }),
    ]),
    s('circle', { cx: 58, cy: 35, r: 12, class: 'badge' }), badge);
}

export function mount(el, api) {
  const ui = { bay: null, disk: null, brush: 'voll', set: null, timer: null, own: false, back: null };

  const button = (key, text, onClick, cls = 'button secondary', attrs = {}) => h('button', { type: 'button', class: cls, 'data-key': key, onClick, ...attrs }, text);
  /**
   * A refused step draws nothing: then the bench goes back to the state itself. A message that answers the tap comes
   * into view, wherever it stands; the running clock does not move the page.
   */
  const act = (action) => {
    const notes = () => [...el.querySelectorAll('.speicher-note')];
    const old = new Set(notes().map((x) => x.textContent));
    const done = api.act(action);
    if (!done) draw();
    if (!ui.own) notes().filter((x) => api.state.msg || !old.has(x.textContent)).forEach(intoSight);
    return done;
  };
  /** Another bench appears (plan, week, incident): show its beginning. */
  const switchTo = (action, back) => {
    ui.set = null;
    ui.back = back;
    if (act(action)) el.scrollIntoView({ block: 'start' });
  };
  /** The buttons of what was just opened must not hide behind the tab bar. */
  const reveal = () => {
    const panel = el.querySelector('.speicher-panel, .speicher-setpanel, .speicher-bayhint');
    intoSight(panel?.closest('.speicher-set')); // the row names the backup and says „Stand“
    intoSight(panel);
  };
  /** A step on the disks: the server shows what came of it, first of all its message. */
  const onServer = (action) => {
    if (!act(action)) return false;
    for (const x of ['.speicher-tiles', '.speicher-chassis']) intoSight(el.querySelector(x));
    intoSight(['.speicher-note:not(.speicher-copynote)', '.speicher-time', '.speicher-panel, .speicher-bayhint'].map((x) => el.querySelector(x)).find(Boolean));
    return true;
  };
  /** The rebuild may take the new spare at once: then the news of the step says it. */
  const onSpare = (bay, on) => {
    if (!onServer({ type: 'spare', bay, on })) return;
    if (!on) api.say('Die Platte ist kein Hot-Spare mehr.', true);
    else if (api.state.spares.includes(api.state.bays[bay])) api.say('Die Platte ist jetzt Hot-Spare.', true);
  };
  /** A step in the card „Daten und Sicherung“: it says itself what came of it. */
  const onCopy = (type) => {
    act({ type });
    for (const x of ['.speicher-copy', '.speicher-copynote']) intoSight(el.querySelector(x));
  };
  /** The answer to a restore: its reason in the panel, the row that is the state now, or the server. For a lost file only the server says what everybody lost. */
  const restore = (action) => {
    if (act(action)) intoSight(['.speicher-setpanel .speicher-note', !api.state.file && '.speicher-set.is-stand > button', '.speicher-serverrow'].map((x) => x && el.querySelector(x)).find(Boolean));
  };
  const select = (key, value, text) => {
    ui[key] = ui[key] === value ? null : value;
    draw();
    if (ui[key] !== null && text) api.say(text);
    reveal();
  };

  // ---- time ----
  const canTick = () => {
    const st = api.state;
    if (st.kind === 'raid') return Boolean(st.array) && !st.array.lost && st.array.members.some((m) => m.disk !== null && m.rows < ROWS);
    return st.phase === 'run' && st.pos < 28;
  };
  const pause = () => { clearInterval(ui.timer); ui.timer = null; };
  const press = watchPress(el);
  const step = () => {
    ui.own = true;
    const moved = act({ type: 'tick' });
    ui.own = false;
    if (!moved && ui.timer) { pause(); draw(); }
  };
  const timeRow = (label, play = 'Laufen lassen') => h('div', { class: 'speicher-time' },
    button('tick', label, () => { pause(); step(); }, 'button', { disabled: !canTick() }),
    button('play', ui.timer ? '❚❚ Anhalten' : `▶ ${play}`, () => {
      if (ui.timer) pause();
      else { ui.timer = setInterval(() => { if (!press.down) step(); }, PLAY_MS); step(); }
      draw();
    }, 'button secondary', { disabled: !canTick() }));

  // ================================================================ RAID

  function diskFace(st, disk, bay) {
    const index = st.array ? st.array.members.findIndex((m) => m.disk === disk.id) : -1;
    const member = index >= 0 ? st.array.members[index] : null;
    const spare = st.spares.includes(disk.id);
    let led = ['leer', '○', 'nicht im RAID'];
    if (disk.health === 'defekt') led = ['bad', '✗', 'defekt'];
    else if (st.array?.lost && member) led = ['bad', '?', 'nicht lesbar'];
    else if (member && member.rows < ROWS) led = ['warn', '↻', `Rebuild ${member.rows * 25} Prozent`];
    else if (member) led = ['ok', '✓', 'arbeitet'];
    else if (spare) led = ['spare', 'R', 'Hot-Spare, wartet'];
    const mirror = member && st.array.level === 10 ? Math.floor(index / 2) + 1 : null;
    const blocks = member ? blocksOf(st.array.level, st.array.members.length, index) : Array(ROWS).fill('');
    return {
      member, spare, led, mirror,
      el: [
        h('span', { class: 'speicher-size' }, num(disk.size), h('small', { text: ' TB' })),
        h('span', { class: 'speicher-blocks' }, blocks.map((b, r) => {
          const on = member && r < member.rows && !st.array.lost;
          return h('span', { class: `speicher-block${on ? /[pq]$/.test(b) ? ' is-parity' : ' is-data' : ''}${member && r === member.rows - 1 && member.rows < ROWS ? ' is-new' : ''}` }, on ? b : member ? '·' : '');
        })),
        h('span', { class: `speicher-led is-${led[0]}` }, led[1]),
        mirror ? h('span', { class: `speicher-mirror is-m${mirror % 2}`, text: `S${mirror}` }) : null, // disks of the same mirror
        h('span', { class: 'speicher-bayno', text: bay + 1 }),
      ],
    };
  }

  function bayButton(st, bay) {
    const id = st.bays[bay];
    if (!id) {
      return h('button', {
        type: 'button', class: `speicher-bay is-empty${ui.disk ? ' is-target' : ''}`, 'data-key': `bay-${bay}`, 'aria-pressed': ui.bay === bay ? 'true' : 'false',
        'aria-label': `Schacht ${bay + 1}, leer${ui.disk ? ', hier einsetzen' : ''}`,
        onClick: () => {
          if (ui.disk) { const disk = ui.disk; ui.disk = null; ui.bay = null; onServer({ type: 'insert', disk, bay }); } else select('bay', bay, `Leerer Schacht gewählt. ${pickDisk(st)}`);
        },
      }, h('span', { class: 'speicher-plus', text: ui.disk ? '↓' : '+' }), h('span', { class: 'speicher-bayno', text: bay + 1 }));
    }
    const disk = diskOf(st, id);
    const face = diskFace(st, disk, bay);
    return h('button', {
      type: 'button', class: `speicher-bay is-${face.led[0]}`, 'data-key': `bay-${bay}`, 'aria-pressed': ui.bay === bay ? 'true' : 'false',
      'aria-label': `Schacht ${bay + 1}: Platte mit ${num(disk.size)} TB, ${face.mirror ? `Spiegel ${face.mirror}, ` : ''}${face.led[2]}`,
      onClick: () => { ui.disk = null; select('bay', bay); },
    }, face.el);
  }

  /** What to do next with an empty bay or a disk of the store: always something that is possible now. */
  const pickDisk = (st) => (shelfOf(st).length ? 'Tippe unten eine Platte an.' : 'Im Lager liegt keine Platte mehr.');
  const pickBay = (st) => (st.bays.some((id) => !id) ? 'Tippe jetzt einen leeren Schacht an.' : 'Alle Schächte sind belegt. Zieh zuerst eine Platte heraus.');

  function bayPanel(st) {
    const { bay } = ui;
    const id = bay === null ? null : st.bays[bay];
    if (bay !== null && !id) return h('p', { class: 'speicher-hint speicher-bayhint' }, `Schacht ${bay + 1} ist leer. ${pickDisk(st)}`);
    if (!id) return h('p', { class: 'speicher-hint speicher-bayhint' }, ui.disk ? `Platte mit ${num(diskOf(st, ui.disk).size)} TB gewählt. ${pickBay(st)}` : st.bays.some(Boolean) ? 'Tippe eine Platte an, um sie zu prüfen.' : 'Der Server ist noch leer. Tippe unten im Lager eine Platte an.');
    const disk = diskOf(st, id);
    const { member, spare, mirror } = diskFace(st, disk, bay);
    const pair = mirror ? ` Gehört zu Spiegel ${mirror}.` : '';
    const smart = { ok: 'SMART: alles in Ordnung.', warn: '⚠ SMART: Vorwarnung, immer mehr defekte Sektoren.', defekt: '✗ SMART: Platte defekt, sie antwortet nicht mehr.' }[disk.health];
    return h('div', { class: 'speicher-panel' },
      h('p', {}, h('strong', { text: `Schacht ${bay + 1}, ${num(disk.size)} TB. ` }), smart, pair, spare ? ' Eingerichtet als Hot-Spare.' : ''),
      h('div', { class: 'button-row' },
        button('pull', st.array ? 'Herausziehen' : 'Herausnehmen', () => { ui.back = `bay-${bay}`; ui.bay = null; onServer({ type: 'pull', bay }); }),
        !member && disk.health !== 'defekt' ? button('spare', spare ? 'Kein Hot-Spare mehr' : 'Als Hot-Spare', () => { ui.back = `bay-${bay}`; onSpare(bay, !spare); }) : null,
        st.array && disk.health !== 'defekt' ? button('fail', 'Defekt auslösen', () => { ui.back = `bay-${bay}`; onServer({ type: 'fail', bay }); }) : null));
  }

  function capacity(f) {
    if (f.error || !f.raw) return null;
    const parts = [['net', f.net, 'nutzbar'], ['extra', f.extra, 'für die Sicherheit'], ['unused', f.unused, 'ungenutzt']].filter(([, v]) => v > 0);
    return h('div', { class: 'speicher-capacity' },
      h('div', { class: 'speicher-bar', 'aria-hidden': 'true' }, parts.map(([k, v]) => h('span', { class: `is-${k}`, style: `flex-grow:${v}` }))),
      h('p', { class: 'speicher-legend' }, parts.map(([k, v, text]) => h('span', {}, h('i', { class: `is-${k}`, 'aria-hidden': 'true' }), `${num(v)} TB ${text}`))));
  }

  function drawRaid(st) {
    const f = raidFigures(st);
    const { array } = st;
    if (ui.disk && st.bays.includes(ui.disk)) ui.disk = null;
    const shelf = shelfOf(st);
    const building = canTick();
    const rest = remainingSafe(st);
    const tile = (label, value, cls = '') => h('div', { class: `speicher-tile ${cls}` }, h('span', { class: 'speicher-tile-label', text: label }), h('strong', { text: value }));
    const disks = (n) => (n === 0 ? 'keine' : n === 1 ? '1 Platte' : `${n} Platten`);
    const lost = array?.lost;
    // What the frame lists further down is repeated here if it is the direct result of a tap on a bay.
    const note = lab.status(st).find((x) => ['lost', 'no-rebuild'].includes(x.id));
    const server = h('section', { class: 'card speicher-card', 'aria-label': 'Server' },
      h('div', { class: 'speicher-tiles' },
        tile('RAID', array ? `RAID ${array.level}` : st.level === null ? 'noch keins' : `RAID ${st.level} geplant`),
        tile('Nutzbar', lost ? '0 TB' : f.error ? '–' : `${num(f.net)} TB`, lost ? 'is-bad' : ''),
        tile('Darf ausfallen', lost ? 'zu spät' : f.error ? '–' : disks(array ? rest : f.safe), lost || (array && rest === 0) ? 'is-bad' : '')),
      h('div', { class: `speicher-chassis${lost ? ' is-lost' : ''}`, style: `--bays:${st.bays.length}`, role: 'group', 'aria-label': 'Schächte' },
        st.bays.map((_, bay) => bayButton(st, bay))),
      building ? timeRow(`Rebuild: ${de(rebuildHours(array.k) / ROWS, 1)}\u00a0h weiter`, 'Rebuild laufen lassen') : null,
      note && array ? h('p', { class: `speicher-note is-${note.kind}`, text: `${note.kind === 'bad' ? '✗' : '!'} ${note.text}` }) : null,
      bayPanel(st),
      lost ? null : capacity(f));

    const store = h('section', { class: 'card speicher-card', 'aria-labelledby': 'speicher-shelf' },
      h('h2', { class: 'small-heading', id: 'speicher-shelf', text: 'Lager' }),
      shelf.length ? h('div', { class: 'speicher-shelf' }, shelf.map((d) => h('button', {
        type: 'button', class: `speicher-chip${d.health === 'defekt' ? ' is-bad' : ''}`, 'data-key': `disk-${d.id}`, 'aria-pressed': ui.disk === d.id ? 'true' : 'false',
        'aria-label': `Platte mit ${num(d.size)} TB${d.health === 'defekt' ? ', defekt' : d.health === 'warn' ? ', Vorwarnung' : ''}`,
        onClick: () => {
          if (ui.bay !== null && !st.bays[ui.bay]) { const { bay } = ui; ui.back = `bay-${bay}`; ui.bay = null; ui.disk = null; onServer({ type: 'insert', disk: d.id, bay }); } else { ui.bay = null; select('disk', d.id, `Platte gewählt. ${pickBay(st)}`); }
        },
      }, h('span', { class: 'speicher-chip-disk', 'aria-hidden': 'true' }), `${num(d.size)} TB`, d.health === 'defekt' ? ' ✗' : d.health === 'warn' ? ' ⚠' : ''))) : h('p', { class: 'speicher-hint', text: 'Alle Platten stecken im Server.' }),
      array
        ? button('destroy', 'RAID auflösen', () => onServer({ type: 'destroy' }), 'button secondary block spaced')
        : h('div', { class: 'speicher-level' },
          choiceField({ name: 'speicher-level', label: 'RAID-Level', value: st.level, options: LEVELS.map((v) => ({ value: v, label: String(v) })), onChange: (v) => { if (!act({ type: 'level', level: v })) { draw(); return; } api.say(`RAID ${v} ${LEVEL_TEXT[v]} ${lab.status(api.state).find((x) => x.id === 'plan')?.text ?? ''}`); el.querySelectorAll('.speicher-level .speicher-hint').forEach(intoSight); } }),
          h('p', { class: 'speicher-hint speicher-leveltext' }, st.level === null ? 'Tippe ein Level an, dann steht hier, wie es arbeitet.' : `RAID ${st.level} ${LEVEL_TEXT[st.level]}`),
          h('button', { type: 'button', class: 'button block', 'data-key': 'create', disabled: Boolean(f.error), onClick: () => { ui.bay = null; ui.back = 'bay-0'; onServer({ type: 'create' }); } }, 'RAID anlegen'),
          f.error ? h('p', { class: 'speicher-hint', text: f.error }) : null));

    return [server, store, copyCard(st)];
  }

  function copyCard(st) {
    if (!st.free && !st.copy) return null;
    const running = Boolean(st.array) && !st.array.lost;
    const content = { ok: 'alle Daten', old: 'nur die alten Daten', deleted: 'Ordner „Angebote“ fehlt', encrypted: 'nur verschlüsselte Dateien' };
    const data = { none: 'noch keine', ok: 'alle Daten da', deleted: 'Ordner „Angebote“ ist leer', encrypted: 'alles verschlüsselt', lost: 'verloren', empty: 'leer' }[st.data];
    const blocked = !running ? st.copy ? 'Zurückspielen geht erst, wenn wieder ein RAID läuft.' : 'Sichern geht erst, wenn ein RAID läuft.'
      : st.copy === st.data ? 'Auf dem RAID und in der Sicherung steckt derselbe Stand.' : null;
    const full = lab.status(st).find((x) => x.id === 'platz');
    return h('section', { class: 'card speicher-card', 'aria-labelledby': 'speicher-copy' },
      h('h2', { class: 'small-heading', id: 'speicher-copy', text: 'Daten und Sicherung' }),
      h('div', { class: 'speicher-copy' }, PICTURES.usb(), h('p', {},
        h('span', {}, 'Auf dem RAID: ', h('strong', { text: data })), h('br'),
        h('span', {}, 'Sicherung im Schrank: ', h('strong', { text: st.copy ? content[st.copy] : 'keine' })))),
      h('div', { class: 'button-row' },
        st.copy ? button('restore', 'Sicherung zurückspielen', () => onCopy('restore'), 'button', { disabled: !running || st.copy === st.data }) : null,
        st.free ? button('backup', 'Jetzt sichern', () => onCopy('backup'), 'button secondary', { disabled: !running || !['ok', 'deleted', 'encrypted'].includes(st.data) || st.copy === st.data }) : null,
        st.free && st.data === 'empty' ? button('fill', 'Neue Daten aufspielen', () => onCopy('fill')) : null,
        st.free ? button('delete', 'Ordner löschen', () => onCopy('delete'), 'button secondary', { disabled: !running || st.data !== 'ok' }) : null,
        st.free ? button('ransom', 'Ransomware loslassen', () => onCopy('ransom'), 'button secondary', { disabled: !running || !['ok', 'deleted'].includes(st.data) }) : null),
      full ? h('p', { class: 'speicher-note speicher-copynote', text: `! ${full.text}` }) : null,
      blocked ? h('p', { class: 'speicher-hint', text: blocked }) : null);
  }

  // ================================================================ backup

  const kindChip = (kind) => h('span', { class: `speicher-kind is-${kind}`, 'aria-hidden': 'true', text: LETTER[kind] });
  const sizeBar = (size, full, kind) => h('span', { class: 'speicher-sizebar', 'aria-hidden': 'true' }, h('span', { class: `is-${kind}`, style: `width:${Math.max(4, Math.min(100, (size / full) * 100))}%` }));

  function planCard(st) {
    const info = planInfo(st);
    const slots = [0, 1].filter((x) => st.slots.includes(SLOT_HOURS[x]));
    const locked = st.lockPlan;
    const fails = (i) => info.failsAt !== null && i >= info.failsAt;
    const cell = (day, slot) => {
      const i = 2 * day + slot;
      const kind = st.cells[i];
      const size = info.sizes[i];
      const label = `${LONG_DAYS[day]} ${SLOT_HOURS[slot]} Uhr: ${kind ? `${KINDS[kind]}${size ? `, ${num(size)} GB` : ''}${fails(i) ? ', schlägt fehl' : ''}` : 'keine Sicherung'}`;
      const body = [
        kind ? kindChip(kind) : h('span', { class: 'speicher-none', 'aria-hidden': 'true', text: '–' }),
        kind && size ? h('span', { class: 'speicher-cellsize', 'aria-hidden': 'true' }, sizeBar(size, st.full, kind), h('span', { text: `${fails(i) ? '✗ ' : ''}${num(size)} GB` })) : null];
      return locked ? h('span', { class: 'speicher-cell', role: 'img', 'aria-label': label }, body)
        : h('button', {
          type: 'button', class: `speicher-cell${fails(i) && kind ? ' is-bad' : ''}`, 'data-key': `cell-${i}`, 'aria-label': label,
          onClick: () => {
            const next = ui.brush === 'leer' ? null : ui.brush;
            if (act({ type: 'cell', i, kind: st.cells[i] === next ? null : next }) === false) api.toast('Hier ist schon keine Sicherung geplant.');
          },
        }, body);
    };
    return h('section', { class: 'card speicher-card', 'aria-labelledby': 'speicher-plan' },
      h('h2', { class: 'small-heading', id: 'speicher-plan', text: 'Wochenplan' }),
      locked ? null : h('div', { class: 'speicher-brush' }, choiceField({
        name: 'speicher-brush', label: 'Erst die Art antippen, dann die Tage:', value: ui.brush,
        options: [...Object.entries(KINDS).map(([value, label]) => ({ value, label: `${label} (${LETTER[value]})` })), { value: 'leer', label: 'Radieren' }], onChange: (v) => { ui.brush = v; draw(); },
      })),
      h('div', { class: `speicher-week has-${slots.length}` },
        h('span', { class: 'speicher-weekhead' }),
        slots.map((slot) => (locked ? h('span', { class: 'speicher-weekhead', text: `${SLOT_HOURS[slot]} Uhr` })
          : h('button', {
            type: 'button', class: 'speicher-all', 'data-key': `all-${slot}`, 'aria-label': `${SLOT_HOURS[slot]} Uhr an allen Tagen: ${KINDS[ui.brush] ?? 'keine Sicherung'}`,
            onClick: () => { if (act({ type: 'fill', slot, kind: ui.brush === 'leer' ? null : ui.brush }) === false) api.toast('Das steht schon an allen Tagen so.'); },
          }, slots.length > 1 ? `${SLOT_HOURS[slot]} Uhr: alle` : `${SLOT_HOURS[slot]} Uhr: alle Tage`))),
        DAYS.map((name, day) => [h('span', { class: 'speicher-day', 'aria-hidden': 'true', text: name }), slots.map((slot) => cell(day, slot))])));
  }

  function targetCard(st) {
    if (st.lockTargets) return null;
    return h('section', { class: 'card speicher-card', 'aria-labelledby': 'speicher-targets' },
      h('h2', { class: 'small-heading', id: 'speicher-targets', text: 'Wohin wird gesichert?' }),
      h('div', { class: 'speicher-targets' }, Object.entries(TARGETS).map(([id, t]) => {
        const on = st.targets.includes(id);
        return h('button', {
          type: 'button', class: 'speicher-target', 'data-key': `target-${id}`, 'aria-pressed': on ? 'true' : 'false',
          onClick: () => act({ type: 'target', id, on: !on }),
        }, PICTURES[id](), h('span', { class: 'speicher-target-text' }, h('strong', {}, h('span', { 'aria-hidden': 'true', text: on ? '✓ ' : '' }), t.name), h('span', { class: 'speicher-place', text: t.place })));
      })));
  }

  function protocol(st) {
    const { type, t, infected } = st.incident;
    const lines = {
      disk: [[t, 'Zwei Platten antworten nicht. Laufwerk offline.']],
      fire: [[t, 'Rauchmelder im Serverraum. Danach kein Kontakt mehr.']],
      ransom: [[infected, 'Mail-Anhang „Rechnung.docm“ geöffnet, unbekanntes Programm gestartet.'], [t, 'Tausende Dateien in „.locked“ umbenannt.']],
      file: [[st.file?.changed, '„Angebot.xlsx“ gespeichert.'], [st.file?.deleted, '„Angebot.xlsx“ gelöscht.']],
    }[type];
    return h('div', { class: 'speicher-log' }, h('h3', { text: 'Protokoll' }),
      h('ul', {}, lines.map(([at, text]) => h('li', {}, h('strong', { text: at < 0 ? 'Letzte Woche' : timeText(at) }), ` ${text}`))));
  }

  /** Green only if neither a message nor an open goal says otherwise. Answers to a single tap (msg-…) do not count. */
  function serverLook(st) {
    const kinds = lab.status(st).filter((x) => !x.id.startsWith('msg-')).map((x) => x.kind);
    if (kinds.includes('bad')) return 'bad';
    return kinds.includes('warn') || (st.phase === 'crisis' && lab.goals(st, api.task).some((g) => !g.ok)) ? 'warn' : 'ok';
  }

  function serverCard(st) {
    const { type, t } = st.incident;
    const { data, stand } = st.server;
    const done = (x) => st.steps.includes(x);
    const stepButton = (id, text, doneText) => button(`step-${id}`, done(id) ? `✓ ${doneText}` : text, () => { if (act({ type: 'step', step: id })) api.say(`${doneText}.`, true); }, done(id) ? 'button secondary' : 'button', { disabled: done(id) });
    const [look, title, text] = {
      down: ['bad', 'Server ausgefallen', 'Keine Daten'], crypt: ['lock', 'Server verschlüsselt', 'Nichts lässt sich öffnen'], empty: ['empty', 'Server läuft, ist leer', bestStand(st) === null ? 'Keine Sicherung ist brauchbar' : 'Bereit zum Zurückspielen'],
      mixed: ['bad', 'Dateien durcheinander', st.file ? 'Geh mit „Rückgängig“ zurück' : 'Fang mit der Vollsicherung neu an'],
      ok: [serverLook(st), `Stand ${stand === null ? '' : timeText(stand)}`, `${type === 'file' ? 'Datenverlust für alle:' : 'Datenverlust'} ${stand === null ? '' : lossText(t - stand)}`],
      live: [serverLook(st) === 'ok' ? 'ok' : 'warn', 'Server läuft normal', st.file?.have === null ? 'Nur eine Datei fehlt' : st.file?.have === OLD_VERSION ? 'Die Datei ist zurück, aber alt' : 'Die Datei ist zurück'],
    }[data];
    return h('section', { class: 'card speicher-card', 'aria-label': 'Server' },
      h('div', { class: 'speicher-serverrow' }, serverPicture(look), h('div', {}, h('p', { class: 'speicher-servertitle', text: title }), h('p', { class: 'speicher-serversub', text }))),
      type === 'disk' ? h('div', { class: 'button-row' }, isRepair(st) ? stepButton('hw', 'Server reparieren', 'Server repariert') : stepButton('hw', 'Neue Platten einbauen', 'Neue Platten eingebaut')) : null,
      type === 'fire' ? h('div', { class: 'button-row' }, stepButton('hw', 'Ersatzserver aufstellen', 'Ersatzserver steht')) : null,
      st.msg === 'spread' ? h('p', { class: 'speicher-note', text: `! ${lab.status(st).find((x) => x.id === 'msg-spread').text}` }) : null,
      type === 'ransom' ? h('div', { class: 'button-row' }, stepButton('isolate', 'Vom Netz trennen', 'Vom Netz getrennt'), stepButton('clean', 'Server neu aufsetzen', 'Neu aufgesetzt')) : null,
      protocol(st));
  }

  const ON = { ok: ['✓', 'lesbar'], crypt: ['🔒', 'verschlüsselt'], bad: ['✗', 'Prüfsumme falsch, nicht lesbar'], weg: ['✗', 'verbrannt'] };

  function setPanel(st, b) {
    const from = Object.keys(b.on);
    const msg = st.msgAt === b.id && lab.status(st).find((x) => x.id.startsWith('msg-'));
    const what = b.type === 'voll' ? 'Enthält alle Dateien.' : b.type === 'diff' ? `Enthält alle Änderungen seit der Vollsicherung (${timeText(b.prev)}).` : `Enthält nur die Änderungen seit ${timeText(b.prev)}.`;
    const version = st.file ? fileIn(st, b) : null;
    const file = st.file ? version === null ? ' „Angebot.xlsx“ ist nicht dabei.' : version === OLD_VERSION ? ' „Angebot.xlsx“ ist in einer alten Fassung dabei.' : version < 0 ? ' „Angebot.xlsx“ ist dabei, Fassung von letzter Woche.' : ` „Angebot.xlsx“ ist dabei, Fassung von ${timeText(version)}.` : '';
    return h('div', { class: 'speicher-setpanel' },
      h('p', {}, what, file),
      h('ul', { class: 'plain-list' }, from.map((x) => h('li', {}, `${TARGETS[x].name}: ${ON[b.on[x]][0]} ${ON[b.on[x]][1]}`))),
      msg ? h('p', { class: 'speicher-note', text: `! ${msg.text}` }) : null,
      st.phase === 'crisis' ? h('div', { class: 'button-row' }, from.map((x) => [
        st.file ? button(`file-${x}`, `Nur die Datei zurückholen (${TARGETS[x].name})`, () => restore({ type: 'restoreFile', id: b.id, from: x }), 'button') : null,
        button(`restore-${x}`, st.file ? `Ganzen Server zurücksetzen (${TARGETS[x].name})` : `Von ${TARGETS[x].name} zurückspielen`, () => restore({ type: 'restore', id: b.id, from: x }), st.file ? 'button secondary' : 'button')])) : null);
  }

  function timeline(st) {
    const crisis = st.phase === 'crisis';
    const stand = st.server?.data === 'ok' ? st.server.stand : null;
    return h('section', { class: 'card speicher-card', 'aria-labelledby': 'speicher-sets' },
      h('h2', { class: 'small-heading', id: 'speicher-sets', text: 'Sicherungen' }),
      st.backups.length ? null : h('p', { class: 'speicher-hint', text: 'Noch keine. Lass die Zeit weiterlaufen.' }),
      h('ul', { class: 'speicher-sets' }, st.backups.map((b) => {
        const open = ui.set === b.id;
        const mark = stand === null ? '' : b.t === stand ? ' is-stand' : b.t < stand ? ' is-in' : ' is-missing';
        return h('li', { class: `speicher-set${mark}` },
          h('button', {
            type: 'button', 'data-key': `set-${b.id}`, 'aria-expanded': open ? 'true' : 'false', 'aria-label': `${timeText(b.t)}, ${KINDS[b.type]}, ${num(b.size)} GB${mark === ' is-stand' ? ', aktueller Stand des Servers' : ''}`,
            onClick: () => { ui.set = open ? null : b.id; draw(); reveal(); },
          }, h('span', { class: 'speicher-when', text: timeText(b.t) }), kindChip(b.type), h('span', { class: 'speicher-cellsize' }, sizeBar(b.size, st.full, b.type), h('span', { text: `${num(b.size)} GB` })),
          h('span', { class: 'speicher-flag', text: mark === ' is-stand' ? '◀ Stand' : open ? '▴' : '▾' })),
          open ? setPanel(st, b) : null);
      }), crisis ? h('li', { class: 'speicher-incident' }, h('span', { class: 'speicher-when', text: timeText(st.incident.t) }), h('strong', { text: `⚡ ${(isRepair(st) || st.file ? SYMPTOMS : EVENTS)[st.incident.type]}` })) : null));
  }

  function drawBackup(st) {
    if (st.phase === 'plan') {
      const cards = [planCard(st), targetCard(st)];
      if (st.lockPlan) cards.reverse();
      const ready = st.targets.length > 0 && st.cells.some(Boolean);
      return [...cards, st.events.length ? h('section', { class: 'card speicher-card', 'aria-label': 'Woche starten' },
        button('start', 'Woche starten', () => switchTo({ type: 'start' }, 'tick'), 'button block', { disabled: !ready }),
        ready ? null : h('p', { class: 'speicher-hint', text: 'Dafür brauchst du mindestens eine Sicherung im Plan und ein Ziel.' })) : null];
    }
    const change = st.events.length ? button('stop', 'Plan ändern', () => switchTo({ type: 'stop' }, 'start')) : null;
    if (st.phase === 'run') {
      return [h('section', { class: 'card speicher-card', 'aria-label': 'Zeit und Ernstfall' },
        h('div', { class: 'speicher-serverrow' }, serverPicture(serverLook(st)), h('div', {}, h('p', { class: 'speicher-servertitle', text: st.pos ? timeText(st.now) : 'Sonntagmorgen' }), h('p', { class: 'speicher-serversub', text: st.backups.length ? `Letzte Sicherung: ${timeText(st.backups.at(-1).t)}` : 'Noch keine Sicherung' }))),
        timeRow(st.slots.length > 1 ? 'Halben Tag weiter' : 'Einen Tag weiter'),
        st.pos < 28 ? null : h('p', { class: 'speicher-hint', text: 'Die zwei Wochen sind um. Löse jetzt einen Ernstfall aus.' }),
        h('h3', { class: 'speicher-eventhead', text: 'Ernstfall auslösen' }),
        h('div', { class: 'button-row' }, st.events.map((event) => button(`event-${event}`, `⚡ ${EVENTS[event]}`, () => switchTo({ type: 'event', event }, `set-${st.backups[0].id}`), 'button secondary', { disabled: !st.backups.length }))),
        h('div', { class: 'button-row spaced' }, change)), timeline(st)];
    }
    return [serverCard(st), timeline(st), change ? h('div', { class: 'button-row' }, change) : null];
  }

  // ================================================================

  function draw() {
    const st = api.state;
    const hadFocus = el.contains(document.activeElement) && document.activeElement !== el;
    redraw(el, ...(st.kind === 'raid' ? drawRaid(st) : drawBackup(st)));
    if (hadFocus && !el.contains(document.activeElement)) (el.querySelector(`[data-key="${ui.back}"]:not(:disabled)`) ?? el).focus({ preventScroll: true });
    ui.back = null; // only for the step just made
  }

  draw();
  return {
    update() {
      if (ui.timer && (!ui.own || !canTick())) pause();
      const st = api.state;
      if (st.kind === 'raid' && ui.bay !== null && ui.bay >= st.bays.length) ui.bay = null;
      if (ui.set && !st.backups?.some((b) => b.id === ui.set)) ui.set = null;
      draw();
    },
    destroy() {
      pause();
      press.stop();
    },
  };
}
