// View of the permissions lab (since 2.25): folder tree, permission list of the chosen folder or of the share, people with
// their effective rights and a trial, groups with their members. All reasons come from js/labs/rechte.js.

import { h } from '../dom.js';
import { s, redraw, intoSight, openedIntoSight, inPlace, choiceField } from './kit.js';
import {
  RIGHTS, RIGHT_NAMES, LEVELS, LEVEL_NAMES, rootOf, folderOf, groupOf, inherits, nameOf, principals, access, rightsOf, attempt, wantedLevel, changes, pathsOf,
} from '../../labs/rechte.js';

const LEVEL_OPTIONS = [{ value: 'nichts', label: 'Nichts' }, { value: 'lesen', label: 'Lesen' }, { value: 'aendern', label: 'Ändern' }, { value: 'voll', label: 'Voll' }];
const TRIES = { r: 'Öffnen', w: 'Speichern', d: 'Löschen', p: 'Rechte ändern' };
const sameRights = (have, level) => have === (LEVELS[level] ?? '');

// ---- drawings ----

const icon = (cls, ...children) => s('svg', { viewBox: '0 0 32 28', class: `rechte-icon ${cls}`, 'aria-hidden': 'true', focusable: 'false' }, ...children);
const person = (x, y) => [s('circle', { cx: x, cy: y, r: 4 }), s('path', { d: `M${x - 7} ${y + 13}a7 7 0 0 1 14 0z` })];
const PICTURES = {
  folder: () => icon('is-folder', s('path', { d: 'M3 7a2 2 0 0 1 2-2h7l3 3h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' })),
  share: () => icon('is-share', s('rect', { x: 6, y: 3, width: 20, height: 7, rx: 1.5 }), s('rect', { x: 6, y: 12, width: 20, height: 7, rx: 1.5 }), s('path', { d: 'M10 6.5h6m-6 9h6M16 19v5M4 24h24' })),
  person: () => icon('is-person', person(16, 9)),
  G: () => icon('is-g', person(10, 9), person(22, 9)),
  DL: () => icon('is-dl', s('rect', { x: 1.5, y: 1.5, width: 29, height: 25, rx: 4, class: 'frame' }), person(10, 9), person(22, 9)),
  file: () => icon('is-file', s('path', { d: 'M8 3h11l6 6v16H8z' }), s('path', { d: 'M19 3v6h6M12 14h9m-9 5h9' })),
};
const pictureOf = (st, who) => PICTURES[who === 'jeder' ? 'G' : groupOf(st, who)?.kind ?? 'person']();

export function mount(el, api) {
  const ui = { at: rootOf(api.state).id, f: rootOf(api.state).id, edit: null, place: 0, adding: false, breaking: false, person: null, right: null, local: false, group: null, effect: null };
  let own = false; // the redraw belongs to a step of this view
  const brief = () => api.mode === 'reparieren' && !api.isDone;
  const find = (key) => el.querySelector(`[data-key="${key}"]`);
  /** What was just opened, and above all its name: a panel closed further up may have pulled it behind the header. */
  const unfolded = (key) => { intoSight(find(key).nextElementSibling); intoSight(find(key)); };
  const drawAround = (key) => inPlace(() => find(key), draw); // the tapped line stays under the finger
  const focus = (key) => find(key)?.focus({ preventScroll: true });

  const button = (key, text, onClick, cls = 'button secondary', attrs = {}) => h('button', { type: 'button', class: cls, 'data-key': key, onClick, ...attrs }, text);

  /** A step; `where` names the card that shows what it changed for the people. */
  const act = (action, where) => {
    const before = api.state;
    own = true;
    ui.effect = null;
    const done = api.act(action);
    own = false;
    if (done) {
      ui.effect = { where, lines: changes(before, api.state) };
      api.say(ui.effect.lines.join(' '), true);
    }
    draw(); // a refused step sets the fields back, too
    if (done) intoSight(el.querySelector('.rechte-effect'));
    return done;
  };
  const effect = (where) => (ui.effect?.where === where
    ? h('div', { class: 'rechte-effect' }, h('strong', { text: 'Folge:' }), ui.effect.lines.map((t) => h('p', { text: t }))) : null);

  // ================================================================ folders

  /** People (also „a new person“) whose rights in this folder differ from what the task wants, over the network or at the server itself. */
  const wrong = (st, f) => new Set(st.wants.filter((w) => w.f === f && !sameRights(rightsOf(st, w.who, f, w.local), w.level)).map((w) => w.who)).size;

  const choosePlace = (at) => {
    Object.assign(ui, { at, f: at === 'share' ? rootOf(api.state).id : at, edit: null, adding: false, breaking: false, effect: null });
    draw();
    intoSight(el.querySelector('.rechte-list'));
  };

  function treeCard(st) {
    const root = rootOf(st);
    const row = (at, picture, name, info, badge, cls = '') => h('li', { class: cls }, h('button', {
      type: 'button', class: 'rechte-node', 'data-key': `at-${at}`, 'aria-pressed': ui.at === at ? 'true' : 'false', onClick: () => choosePlace(at),
    }, picture, h('span', { class: 'rechte-node-text' }, h('strong', { text: name }), h('span', { class: 'rechte-sub', text: info })), badge));
    const badge = (f) => {
      if (!st.wants.length) return null;
      const n = wrong(st, f);
      return h('span', { class: `rechte-badge ${n ? 'is-bad' : 'is-ok'}` }, n ? `✗ ${n} falsch` : '✓ passt');
    };
    return h('section', { class: 'card rechte-card', 'aria-labelledby': 'rechte-tree' },
      h('h2', { class: 'small-heading', id: 'rechte-tree', text: 'Dateiserver' }),
      h('ul', { class: 'rechte-tree' },
        row('share', PICTURES.share(), 'Freigabe', `\\\\SERVER\\${root.name}`, null),
        st.folders.map((f) => row(f.id, PICTURES.folder(), f.name, f === root ? 'freigegebener Ordner' : inherits(st, f.id) ? `↧ erbt von „${root.name}“` : '✂ erbt nicht', badge(f.id),
          f === root ? '' : inherits(st, f.id) ? 'is-sub' : 'is-sub is-cut'))));
  }

  // ================================================================ permission list

  const levels = (entry) => [
    entry?.deny ? h('span', { class: 'rechte-perm is-deny', text: `✗ Verweigern: ${LEVEL_NAMES[entry.deny]}` }) : null,
    entry?.allow ? h('span', { class: 'rechte-perm is-allow', text: `✓ Zulassen: ${LEVEL_NAMES[entry.allow]}` }) : null,
    entry ? null : h('span', { class: 'rechte-sub', text: 'noch kein Recht eingestellt' }),
  ];

  function editor(entry) {
    const { at, edit } = ui;
    const field = (kind, label) => choiceField({
      name: `rechte-${kind}`, label, value: entry?.[kind] ?? 'nichts', options: LEVEL_OPTIONS,
      onChange: (v) => act({ type: 'right', at, who: edit, kind, level: v === 'nichts' ? null : v }, 'list'),
    });
    return h('div', { class: 'rechte-panel' }, field('allow', 'Zulassen'), field('deny', 'Verweigern'));
  }

  function listCard(st) {
    const { at } = ui;
    const share = at === 'share';
    const name = folderOf(st, ui.f).name;
    const list = st.acl[at];
    // The open entry keeps its place while it is changed, also without any right: nothing moves under the finger.
    const others = list.filter((e) => e.who !== ui.edit);
    const rows = ui.edit ? [...others.slice(0, ui.place), list.find((e) => e.who === ui.edit) ?? { who: ui.edit }, ...others.slice(ui.place)] : list;
    const inherited = !share && inherits(st, at) ? st.acl[rootOf(st).id] : [];
    const free = principals(st).filter((who) => !list.some((e) => e.who === who));
    const line = (e, entry) => [pictureOf(st, e.who), h('span', { class: 'rechte-node-text' }, h('strong', { text: nameOf(st, e.who) }), levels(entry))];
    const setInherit = (on, copy) => {
      ui.breaking = false;
      if (act({ type: 'inherit', f: at, on, ...(on ? {} : { copy }) }, 'list')) focus(on ? 'break' : find('add') ? 'add' : `at-${at}`); // not on „wieder einschalten“: a second Enter would take the step back
    };
    return h('section', { class: 'card rechte-card rechte-list', 'aria-labelledby': 'rechte-list' },
      h('h2', { class: 'small-heading', id: 'rechte-list', text: share ? `Freigaberechte an „${name}“` : `NTFS-Rechte an „${name}“` }),
      h('p', { class: 'rechte-sub', text: share ? 'Gelten nur beim Zugriff über das Netzwerk, dann für alle Ordner darin.' : 'Gelten immer, im Netzwerk und direkt am Server.' }),
      h('ul', { class: 'rechte-entries' },
        rows.map((e) => {
          const open = ui.edit === e.who;
          const entry = list.includes(e) ? e : null;
          return h('li', {}, h('button', {
            type: 'button', class: 'rechte-node', 'data-key': `entry-${e.who}`, 'aria-expanded': open ? 'true' : 'false',
            onClick: () => { ui.edit = open ? null : e.who; ui.place = list.indexOf(e); ui.adding = false; ui.effect = null; drawAround(`entry-${e.who}`); if (!open) unfolded(`entry-${e.who}`); else focus(entry ? `entry-${e.who}` : 'add'); },
          }, line(e, entry), h('span', { class: 'rechte-arrow', 'aria-hidden': 'true', text: open ? '▴' : '▾' })), open ? editor(entry) : null);
        }),
        inherited.map((e) => h('li', { class: 'rechte-inherited' }, h('div', { class: 'rechte-node' }, line(e, e), h('span', { class: 'rechte-badge', text: '↧ geerbt' }))))),
      rows.length || inherited.length ? null : h('p', { class: 'rechte-empty', text: `Die Liste ist leer. Ohne Eintrag kommt ${share ? 'über das Netzwerk ' : ''}niemand hinein.` }),
      effect('list'),
      h('div', { class: 'button-row' },
        free.length ? button('add', ui.adding ? 'Abbrechen' : '+ Eintrag hinzufügen', () => { ui.adding = !ui.adding; ui.edit = null; ui.breaking = false; ui.effect = null; draw(); openedIntoSight(el.querySelector('.rechte-picker')); }, 'button', { 'aria-expanded': ui.adding ? 'true' : 'false' }) : null,
        share || at === rootOf(st).id ? null : inherits(st, at)
          ? button('break', ui.breaking ? 'Doch nicht unterbrechen' : '✂ Vererbung unterbrechen', () => { ui.breaking = !ui.breaking; ui.adding = false; ui.effect = null; draw(); openedIntoSight(el.querySelector('.rechte-picker')); }, 'button secondary', { 'aria-expanded': ui.breaking ? 'true' : 'false' })
          : button('heal', '↧ Vererbung wieder einschalten', () => setInherit(true))),
      ui.adding && free.length ? h('div', { class: 'rechte-picker' }, h('p', { class: 'rechte-sub', text: 'Für wen ist der neue Eintrag?' }), h('div', { class: 'rechte-chips' }, free.map((who) => button(`pick-${who}`, [pictureOf(st, who), nameOf(st, who)], () => {
        Object.assign(ui, { adding: false, edit: who, place: list.length });
        draw();
        focus(`entry-${who}`);
        api.say(`Neuer Eintrag für ${nameOf(st, who)}. Wähle darunter das Recht.`);
        unfolded(`entry-${who}`);
      }, 'rechte-chip')))) : null,
      ui.breaking && inherits(st, at) ? h('div', { class: 'rechte-picker' }, h('p', { class: 'rechte-sub', text: 'Was soll mit den geerbten Einträgen passieren?' }), h('div', { class: 'button-row' },
        button('cut-copy', 'Geerbte Einträge übernehmen', () => setInherit(false, true)),
        button('cut-drop', 'Geerbte Einträge entfernen', () => setInherit(false, false)))) : null);
  }

  // ================================================================ people and trial

  const sayTrial = () => {
    const { text, why } = attempt(api.state, ui.person, ui.f, ui.right, ui.local, brief());
    api.say(`${text} ${why}`);
  };
  function trial(st, p) {
    const { f, right, local } = ui;
    const paths = pathsOf(st, p.id);
    const result = right && attempt(st, p.id, f, right, local, brief());
    return h('div', { class: 'rechte-panel' },
      h('p', { class: 'rechte-path' }, h('strong', { text: 'Gruppen: ' }), paths.length ? paths.map(({ g, outer }) => h('span', { text: `${nameOf(st, g)}${outer.length ? ` → ${outer.map((x) => nameOf(st, x)).join(', ')}` : ''}` })) : 'keine'),
      h('p', { class: 'rechte-sub', text: `Ausprobieren in „${folderOf(st, f).name}“, ${local ? 'direkt am Server' : 'über das Netzwerk'}:` }),
      h('div', { class: 'rechte-tries' }, RIGHTS.map((x) => button(`try-${x}`, TRIES[x], () => {
        ui.right = x;
        draw();
        sayTrial();
        intoSight(el.querySelector('.rechte-result'));
      }, 'rechte-chip', { 'aria-pressed': right === x ? 'true' : 'false' }))),
      result ? h('div', { class: `rechte-result ${result.ok ? 'is-ok' : 'is-bad'}`, 'data-ok': result.ok ? 'ja' : 'nein' },
        right === 'r' || right === 'p' ? PICTURES.folder() : PICTURES.file(),
        h('div', {}, h('p', {}, h('strong', { text: `${result.ok ? '✓' : '✗'} ${result.text}` })), h('p', { class: 'small', text: `Warum? ${result.why}` }))) : null);
  }

  function peopleCard(st) {
    const { f, local } = ui;
    return h('section', { class: 'card rechte-card', 'aria-labelledby': 'rechte-people' },
      h('h2', { class: 'small-heading', id: 'rechte-people', text: `Wer darf was in „${folderOf(st, f).name}“?` }),
      choiceField({ name: 'rechte-way', label: 'Zugriff', value: local ? 'server' : 'netz', options: [{ value: 'netz', label: 'Übers Netzwerk' }, { value: 'server', label: 'Direkt am Server' }], onChange: (v) => { ui.local = v === 'server'; draw(); if (ui.person && ui.right) sayTrial(); } }),
      h('ul', { class: 'rechte-entries' }, st.people.map((p) => {
        const open = ui.person === p.id;
        const have = rightsOf(st, p.id, f, local);
        const want = wantedLevel(st, p.id, f);
        const fits = want === undefined || sameRights(have, want);
        return h('li', {}, h('button', {
          type: 'button', class: 'rechte-node rechte-person', 'data-key': `person-${p.id}`, 'aria-expanded': open ? 'true' : 'false',
          onClick: () => { ui.person = open ? null : p.id; ui.right = null; drawAround(`person-${p.id}`); if (!open) unfolded(`person-${p.id}`); },
        },
        PICTURES.person(),
        h('span', { class: 'rechte-node-text' }, h('strong', { text: p.name }), h('span', { class: 'rechte-sub', text: p.team })),
        want === undefined ? null : h('span', { class: `rechte-badge ${fits ? 'is-ok' : 'is-bad'}`, text: `${fits ? '✓' : '✗'} Soll: ${want ? LEVEL_NAMES[want] : 'nichts'}` }),
        h('span', { class: 'rechte-marks' }, RIGHTS.map((x) => { const { ok } = access(st, p.id, f, x, local); return h('span', { class: ok ? 'is-yes' : 'is-no' }, h('span', { 'aria-hidden': 'true', text: ok ? '✓ ' : '✗ ' }), h('span', { class: 'visually-hidden', text: ok ? 'darf ' : 'darf nicht ' }), x === 'p' ? 'Rechte' : RIGHT_NAMES[x], h('span', { class: 'visually-hidden', text: x === 'p' ? ' ändern, ' : ', ' })); }))),
        open ? trial(st, p) : null);
      })),
      ui.person ? null : h('p', { class: 'rechte-sub', text: 'Tippe eine Person an, um etwas mit ihrem Konto auszuprobieren.' }));
  }

  // ================================================================ groups

  function groupCard(st) {
    const section = (kind, title, info) => {
      const list = st.groups.filter((g) => g.kind === kind);
      return [h('h3', { class: 'rechte-kind', text: title }), h('p', { class: 'rechte-sub', text: info }), h('ul', { class: 'rechte-entries' }, list.map((g) => {
        const open = ui.group === g.id;
        const members = st.members[g.id];
        const chips = (ids) => h('div', { class: 'rechte-chips' }, ids.map((m) => {
          const on = members.includes(m);
          return button(`member-${g.id}-${m}`, [h('span', { 'aria-hidden': 'true', text: on ? '✓' : '+' }), nameOf(st, m)], () => act({ type: 'member', g: g.id, m, on: !on }, 'groups'), 'rechte-chip', { 'aria-pressed': on ? 'true' : 'false' });
        }));
        return h('li', {}, h('button', {
          type: 'button', class: 'rechte-node', 'data-key': `group-${g.id}`, 'aria-expanded': open ? 'true' : 'false',
          onClick: () => { ui.group = open ? null : g.id; ui.effect = null; drawAround(`group-${g.id}`); if (!open) unfolded(`group-${g.id}`); },
        }, PICTURES[kind](), h('span', { class: 'rechte-node-text' }, h('strong', { text: g.name }), h('span', { class: 'rechte-sub', text: members.length ? members.map((m) => nameOf(st, m)).join(', ') : 'noch keine Mitglieder' })), h('span', { class: 'rechte-arrow', 'aria-hidden': 'true', text: open ? '▴' : '▾' })),
        open ? h('div', { class: 'rechte-panel rechte-members' },
          h('p', { class: 'rechte-sub', text: 'Tippe an, wer Mitglied sein soll:' }),
          kind === 'DL' ? [chips(st.groups.filter((x) => x.kind === 'G').map((x) => x.id)), h('p', { class: 'rechte-sub', text: 'Personen direkt (geht, ist aber nicht AGDLP):' })] : null,
          chips(st.people.map((p) => p.id)),
          effect('groups')) : null);
      }))];
    };
    return h('section', { class: 'card rechte-card', 'aria-labelledby': 'rechte-groups' },
      h('h2', { class: 'small-heading', id: 'rechte-groups', text: 'Gruppen' }),
      section('G', 'Globale Gruppen (G)', 'Sammeln Personen, zum Beispiel ein Team.'),
      section('DL', 'Domänenlokale Gruppen (DL)', 'Stehen für ein Recht an einem Ordner.'));
  }

  function draw() {
    const st = api.state;
    redraw(el, treeCard(st), listCard(st), peopleCard(st), groupCard(st));
  }

  draw();
  return {
    update() {
      if (own) return; // act() draws, with the consequence of the step
      ui.effect = null;
      ui.breaking = false;
      draw();
    },
  };
}
