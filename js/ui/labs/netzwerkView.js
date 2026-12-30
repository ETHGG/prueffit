// View of the network lab (since 2.24): table with devices and cables (SVG, everything by tapping), settings of the
// selected device, console, ping test with a moving packet. All results come from js/labs/netzwerk.js.

import { h } from '../dom.js';
import { s, svgButton, redraw, intoSight, watchPress, choiceField, selectField } from './kit.js';
import {
  KINDS, COLS, WAN, PUBLIC_NAME, nodeById, cablesOf, cableBetween, cableProblem, portName, maskText, parseMask, checkHost, checkPool, hostError,
  isName, toNum, addressOf, pingNodes, consoleTargets, runCommand, problems, ownProblems, healed, MAX_IFS, MAX_RECORDS,
} from '../../labs/netzwerk.js';

const CELL_W = 120;
const CELL_H = 112;
const ICON_Y = 32;
const VLANS = [1, 10, 20, 30, 40, 50];
const MODES = [{ value: 'look', label: 'Einstellen' }, { value: 'cable', label: 'Kabel' }, { value: 'ping', label: 'Ping' }, { value: 'add', label: '+ Gerät' }];

const box = (x, y, w, height, cls, rx = 3) => s('rect', { x, y, width: w, height, rx, class: cls });
const line = (d, cls = 'netzwerk-line') => s('path', { d, class: cls });

/** Device drawings, about 52 × 42 around 0/0. */
const ICONS = {
  pc: () => [box(-25, -20, 50, 32, 'netzwerk-body', 4), box(-20, -15, 40, 22, 'netzwerk-screen', 2), line('M-6 12 L-8 20 M6 12 L8 20 M-14 20 H14')],
  printer: () => [box(-14, -21, 28, 14, 'netzwerk-paper', 1), box(-25, -9, 50, 22, 'netzwerk-body', 4), box(-15, 6, 30, 14, 'netzwerk-paper', 1), line('M-10 11 H10 M-10 15 H6'), s('circle', { cx: 18, cy: -3, r: 2.4, class: 'netzwerk-dot' })],
  server: () => [box(-20, -22, 40, 44, 'netzwerk-body', 4), ...[-17, -4, 9].flatMap((y) => [box(-15, y, 30, 9, 'netzwerk-screen', 2), s('circle', { cx: 10, cy: y + 4.5, r: 2, class: 'netzwerk-dot' }), line(`M-11 ${y + 4.5} H2`)])],
  switch: () => [box(-29, -13, 58, 26, 'netzwerk-body', 4), ...[0, 1, 2, 3, 4, 5].map((i) => box(-25 + i * 8.6, 0, 6.6, 7, 'netzwerk-port', 1)), line('M-24 -6 H-8 M-12 -9 L-8 -6 L-12 -3 M24 -6 H8 M12 -9 L8 -6 L12 -3')],
  router: () => [line('M-16 -4 L-20 -22 M16 -4 L20 -22'), box(-27, -6, 54, 22, 'netzwerk-body', 8), ...[-14, -5, 4].map((x) => s('circle', { cx: x, cy: 5, r: 2.4, class: 'netzwerk-dot' })), line('M12 5 H20')],
  internet: () => [s('path', { d: 'M-17 15 A10 10 0 0 1 -19 -4 A13 13 0 0 1 4 -14 A11 11 0 0 1 21 -3 A9 9 0 0 1 18 15 Z', class: 'netzwerk-body' }), line('M-9 3 H9 M5 -1 L9 3 L5 7')],
};

const center = (n) => [n.x * CELL_W + CELL_W / 2, n.y * CELL_H + ICON_Y];

export function mount(el, api) {
  let mode = 'look';
  let picked = null; // first device of a cable or ping
  let selected = null;
  let moving = false;
  let addKind = 'pc';
  let note = ''; // result of the last step, shown above the table
  const tab = {}; // open tab per device
  let saved = { id: null, text: '', warn: [] }; // confirmation and new problems below the button of a form
  let result = null; // last ping: { a, b, res }
  let animation = 0; // token: a newer drawing stops the running packet
  const drafts = new Map();
  const consoles = new Map(); // device id → { out: [{ cmd, lines, where, note }], cmd, state: the one after the last command }
  const inspected = new Set(); // repair: addresses and VLANs appear on the table after a look at the device

  const repair = api.mode === 'reparieren';
  const known = (id) => !repair || api.isDone || inspected.has(id);
  const showWhy = () => !repair || api.isDone;
  const node = (id) => nodeById(api.state, id);
  /** Problems the learner may see: in a repair task not the ones built in at the start. */
  const visible = () => (showWhy() ? problems : ownProblems)(api.state);
  /** A refused step (no effect, too many steps) draws nothing: then the controls go back to the state themselves. */
  const act = (action) => { const done = api.act(action); if (!done) draw(); return done; };
  const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------------------------------------------------------------- forms

  /** Unsaved input of a form; dropped as soon as the stored values change (apply, undo, restart). */
  function draft(id, values) {
    const base = JSON.stringify(values);
    if (drafts.get(id)?.base !== base) drafts.set(id, { base, values: { ...values }, errors: [], open: false });
    return drafts.get(id);
  }
  const isPending = (id) => JSON.stringify(drafts.get(id).values) !== drafts.get(id).base;
  const pendingText = (id) => (isPending(id) ? '! Noch nicht übernommen.' : '');

  /** After typing (without a redraw): says that the input does not count yet; the last answer is over. */
  function typed(id) {
    const d = drafts.get(id);
    if (d.errors.length) {
      for (const { field } of d.errors) {
        const input = el.querySelector(`#netzwerk-${id}-${field}`);
        const text = el.querySelector(`#netzwerk-${id}-${field}-text`);
        if (!text) continue; // a field that is not shown
        const { hint } = text.dataset;
        input.setAttribute('aria-invalid', 'false');
        if (!hint) input.removeAttribute('aria-describedby');
        text.classList.remove('is-error');
        if (hint) text.textContent = hint;
        else text.style.visibility = 'hidden'; // keeps its room: nothing moves away under the finger
      }
      d.errors = [];
    }
    el.querySelector(`#netzwerk-${id}-pending`).textContent = pendingText(id);
    if (!isPending(id)) return;
    saved.id = null;
    el.querySelectorAll('.netzwerk-saved').forEach((x) => x.remove());
  }

  /** Enter in a field of a form works like its button. */
  const enter = (id) => ({ enterkeyhint: 'done', onKeydown: (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); el.querySelector(`#netzwerk-${id}-apply`).click(); } } });

  function textField(d, id, name, label, { mask = false, hint = '' } = {}) {
    const fieldId = `netzwerk-${id}-${name}`;
    const error = d.errors.find((e) => e.field === name);
    const prefix = mask ? h('span', { class: 'lab-unit netzwerk-prefix' }) : null;
    const showPrefix = () => { if (prefix) { const m = parseMask(d.values[name]); prefix.textContent = m.prefix ? `/${m.prefix}` : '/?'; } };
    const input = h('input', {
      id: fieldId, type: 'text', inputmode: 'decimal', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', maxlength: 40, value: d.values[name], ...enter(id),
      'aria-invalid': error?.hard ? 'true' : 'false', 'aria-describedby': error || hint ? `${fieldId}-text` : null,
      onInput: () => {
        // The number pad of a German iPhone has a comma instead of a dot.
        const at = input.selectionStart;
        const clean = input.value.replaceAll(',', '.');
        if (clean !== input.value) { input.value = clean; input.setSelectionRange(at, at); }
        d.values[name] = clean.trim();
        showPrefix();
        typed(id);
      },
    });
    showPrefix();
    const step = (by, text) => h('button', {
      type: 'button', class: 'lab-step', 'aria-label': text,
      onClick: () => {
        const now = parseMask(d.values[name]).prefix ?? Number(/^\/?(\d{1,2})$/.exec(d.values[name])?.[1] ?? 24); // from /31 on to /30
        const p = Math.min(30, Math.max(8, now + by));
        d.values[name] = maskText(p);
        input.value = d.values[name];
        showPrefix();
        typed(id);
        api.say(`/${p}, ${maskText(p)}`);
      },
    }, by < 0 ? '−' : '+');
    return h('div', { class: 'lab-field' }, h('label', { for: fieldId }, label),
      mask ? h('div', { class: 'lab-field-row netzwerk-mask' }, input, h('div', { class: 'lab-field-row' }, step(-1, 'Ein Netzbit weniger'), prefix, step(1, 'Ein Netzbit mehr'))) : input,
      error || hint ? h('p', { id: `${fieldId}-text`, 'data-hint': hint, class: `small netzwerk-field-note${error ? ' is-error' : ''}`, text: error ? `${error.hard ? '✗' : '!'} ${error.text}` : hint }) : null);
  }

  const applyButton = (id, onClick, label = 'Übernehmen') => [
    h('button', { type: 'button', class: 'button block', id: `netzwerk-${id}-apply`, 'aria-describedby': `netzwerk-${id}-pending`, onClick }, label),
    h('p', { class: 'small netzwerk-pending', id: `netzwerk-${id}-pending`, text: pendingText(id) }),
    saved.id === id ? h('p', { class: 'small netzwerk-saved', text: saved.text }) : null,
    saved.id === id ? saved.warn.map((text) => h('p', { class: 'small netzwerk-saved is-warn', text: `! ${text}` })) : null,
  ];

  /** Shows errors or runs the action; warnings stay visible after a successful change. */
  function submit(id, d, errors, action, done) {
    const mask = 'mask' in d.values ? parseMask(d.values.mask) : {};
    const all = mask.error ? [{ field: 'mask', hard: true, text: mask.error }] : errors(mask.prefix);
    const hard = all.filter((e) => e.hard);
    if (hard.length) {
      d.errors = showWhy() ? all : hard; // a soft hint could name the fault that is searched
      saved.id = null;
      draw();
      const field = el.querySelector(`#netzwerk-${id}-${hard[0].field}`);
      field?.focus({ preventScroll: true });
      intoSight(field?.closest('.lab-field')); // with its message
      api.say(hard[0].text);
      return;
    }
    d.errors = [];
    note = '';
    const before = new Set(visible().map((p) => p.id));
    const changed = act(action(mask.prefix));
    if (changed === null) return; // no room for another step: the input stays
    drafts.delete(id); // done; also for the same values, perhaps written differently
    // A field warning about the gateway already says what the problem would say.
    const fresh = visible().filter((p) => !before.has(p.id) && !(all.length && p.id.startsWith('gw-')));
    // A gateway outside the network can be the mask the learner is looking for: only warn about an own mistake.
    const soft = showWhy() || problems(healed(api.state)).some((p) => p.id === `gw-${selected}`) ? all : [];
    // A second Enter changes nothing: the confirmation of the first one stays.
    if (changed || saved.id !== id) saved = { id, text: changed ? `✓ ${done}` : 'Das war schon so eingestellt.', warn: changed ? [...soft, ...fresh].map((x) => x.text) : [] };
    draw();
    intoSight([...el.querySelectorAll('.netzwerk-saved')].at(-1));
    if (changed) api.say([saved.text, ...soft.map((x) => x.text)].join(' '), true); // the new problems come with the news
    else api.say([saved.text, ...saved.warn].join(' '));
  }

  const list = (rows) => h('dl', { class: 'netzwerk-list' }, rows.filter(Boolean).map(([k, v]) => h('div', {}, h('dt', { text: k }), h('dd', { text: v || 'nicht gesetzt' }))));

  function addressForm(n) {
    const c = n.cfg;
    const d = draft(`${n.id}-ip`, { ip: c.ip, mask: maskText(c.prefix), gw: c.gw, dns: c.dns, dhcp: c.dhcp });
    const auto = c.dhcp && !d.open;
    const now = addressOf(api.state, n.id);
    const id = `${n.id}-ip`;
    return [
      choiceField({
        name: 'netzwerk-dhcp', label: 'IP-Adresse beziehen', value: auto ? 'auto' : 'fest', options: [{ value: 'auto', label: 'Automatisch (DHCP)' }, { value: 'fest', label: 'Feste Adresse' }],
        onChange: (v) => {
          d.open = v === 'fest';
          if (v === 'auto' && !c.dhcp) act({ type: 'ip', node: n.id, dhcp: true });
          else draw();
        },
      }),
      auto ? [
        h('p', { class: 'small', text: !now.up ? 'Ohne Verbindung kommt keine Adresse.' : now.via === 'dhcp' ? 'Vom DHCP-Server bekommen:' : 'Kein DHCP-Server hat eine Adresse vergeben. Das Gerät hat sich selbst eine gegeben:' }),
        now.ip ? list([['IP-Adresse', now.ip], ['Maske', `${maskText(now.prefix)} (/${now.prefix})`], ['Gateway', now.gw], ['DNS-Server', now.dns]]) : null,
      ] : [
        c.dhcp ? h('p', { class: 'small netzwerk-open', text: 'Noch steht das Gerät auf DHCP. Trage die Werte ein und tippe auf Übernehmen.' }) : null,
        textField(d, id, 'ip', 'IP-Adresse'),
        textField(d, id, 'mask', 'Subnetzmaske', { mask: true }),
        textField(d, id, 'gw', 'Standardgateway', { hint: 'Darf leer bleiben.' }),
        textField(d, id, 'dns', 'DNS-Server', { hint: 'Darf leer bleiben.' }),
        applyButton(id, () => {
          const { ip, gw, dns } = d.values;
          submit(id, d, (prefix) => checkHost({ ip, prefix, gw, dns }), (prefix) => ({ type: 'ip', node: n.id, dhcp: false, ip, prefix, gw, dns }), `${n.name}: Adresse übernommen.`);
        }),
      ],
    ];
  }

  function poolFields(d, id, gateway) {
    return [
      textField(d, id, 'from', 'Erste Adresse'), textField(d, id, 'to', 'Letzte Adresse'),
      gateway ? textField(d, id, 'gw', 'Standardgateway für die Clients') : null,
      textField(d, id, 'dns', 'DNS-Server für die Clients', { hint: 'Zum Beispiel 9.9.9.9 im Internet.' }),
    ];
  }

  const check = (id, label, checked, onChange) => h('label', { class: 'check' }, h('input', { type: 'checkbox', id, checked, onChange: (e) => onChange(e.target.checked) }), h('span', { class: 'grow', text: label }));

  function dhcpForm(n) {
    const id = `${n.id}-pool`;
    const d = draft(id, { ...n.pool });
    const { ip, prefix, dhcp } = n.cfg;
    return [
      check(`netzwerk-${id}-on`, 'DHCP-Dienst eingeschaltet', d.values.on, (v) => { d.values.on = v; d.errors = []; saved.id = null; draw(); }),
      poolFields(d, id, true),
      applyButton(id, () => submit(id, d, () => (d.values.on ? checkPool(d.values, dhcp ? '' : ip, prefix)
        : ['from', 'to', 'gw', 'dns'].filter((f) => d.values[f] !== '' && toNum(d.values[f]) === null).map((field) => ({ field, hard: true, text: 'Das ist keine gültige IPv4-Adresse.' }))), () => ({ type: 'pool', node: n.id, pool: { ...d.values } }), `${n.name}: DHCP übernommen.`)),
    ];
  }

  function dnsForm(n) {
    const id = `${n.id}-dns`;
    const d = draft(id, { name: '', ip: '' });
    const nameId = `netzwerk-${id}-name`;
    const save = () => {
      if (saved.id === id && !d.values.name && !d.values.ip) return; // second tap: the first one has saved and emptied the form
      const name = d.values.name.trim().toLowerCase();
      const errors = [
        isName(name) ? null : { field: 'name', hard: true, text: 'Ein Name besteht aus Buchstaben, Ziffern, Bindestrichen und Punkten und endet nicht auf eine reine Zahl, zum Beispiel drucker.firma.internal.' },
        toNum(d.values.ip) === null ? { field: 'ip', hard: true, text: 'Zu einem Namen gehört eine gültige IPv4-Adresse.' } : null,
        n.dns.records.length >= MAX_RECORDS && !n.dns.records.some((r) => r.name === name) ? { field: 'name', hard: true, text: `Mehr als ${MAX_RECORDS} Einträge gehen hier nicht. Lösche zuerst einen.` } : null,
      ].filter(Boolean);
      submit(id, d, () => errors, () => ({ type: 'record', node: n.id, name, ip: d.values.ip }), `Eintrag für ${name} gespeichert.`);
    };
    const nameError = d.errors.find((e) => e.field === 'name');
    return [
      check(`netzwerk-${id}-on`, 'DNS-Dienst eingeschaltet', n.dns.on, (v) => act({ type: 'dns', node: n.id, on: v })),
      h('h3', { text: 'Einträge (A)' }),
      n.dns.records.length ? h('ul', { class: 'netzwerk-ports is-dns' }, n.dns.records.map((r) => h('li', {},
        h('span', { class: 'netzwerk-host', text: r.name }), h('span', { class: 'netzwerk-ip', text: r.ip }),
        h('span', { class: 'netzwerk-acts' }, h('button', { type: 'button', class: 'link-button', 'aria-label': `${r.name} ändern`, onClick: () => { Object.assign(d.values, { name: r.name, ip: r.ip }); d.errors = []; saved.id = null; draw(); el.querySelector(`#netzwerk-${id}-ip`)?.focus(); } }, 'Ändern'),
        h('button', { type: 'button', class: 'link-button', 'aria-label': `${r.name} löschen`, onClick: () => { d.errors = []; if (act({ type: 'record', node: n.id, name: r.name, ip: '' })) api.say(`Eintrag für ${r.name} gelöscht.`, true); } }, 'Löschen'))))) : h('p', { class: 'small muted', text: 'Noch keine Einträge.' }),
      h('div', { class: 'lab-field' }, h('label', { for: nameId }, 'Name'),
        h('input', { id: nameId, type: 'text', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', maxlength: 60, value: d.values.name, ...enter(id), 'aria-invalid': nameError ? 'true' : 'false', 'aria-describedby': nameError ? `${nameId}-text` : null, onInput: (e) => { d.values.name = e.target.value; typed(id); } }),
        nameError ? h('p', { id: `${nameId}-text`, class: 'small netzwerk-field-note is-error', text: `✗ ${nameError.text}` }) : null),
      textField(d, id, 'ip', 'IP-Adresse'),
      applyButton(id, save, 'Eintrag speichern'),
      h('p', { class: 'small muted', text: 'Unbekannte Namen fragt der Server im Internet nach.' }),
    ];
  }

  function cableText(n, port) {
    const c = cablesOf(api.state, n.id).find((x) => (x.a.n === n.id ? x.a.p : x.b.p) === port);
    if (!c) return 'kein Kabel';
    const peer = c.a.n === n.id ? c.b : c.a;
    const other = node(peer.n);
    return `Kabel zu ${other.name}${other.kind === 'switch' ? `, Port ${peer.p + 1}` : ''}, Lampe ${c.broken ? 'aus' : 'an'}`;
  }

  function portsForm(n) {
    const used = n.ports.map((p, i) => ({ p, i, text: cableText(n, i) })).filter((x) => x.text !== 'kein Kabel');
    const vlans = [...new Set([...VLANS, ...n.ports.map((p) => p.vlan)])].sort((a, b) => a - b);
    return [
      used.length ? h('ul', { class: 'netzwerk-ports' }, used.map(({ p, i, text }) => h('li', {},
        h('label', { class: 'grow', for: `netzwerk-port-${i}` }, h('strong', { text: `Port ${i + 1}` }), h('span', { class: 'small', text })),
        h('select', {
          id: `netzwerk-port-${i}`,
          onChange: (e) => {
            const v = e.target.value;
            act(v === 'trunk' ? { type: 'port', node: n.id, port: i, trunk: true } : { type: 'port', node: n.id, port: i, vlan: Number(v) });
          },
        }, vlans.map((v) => h('option', { value: v, selected: !p.trunk && p.vlan === v }, `VLAN ${v}`)), h('option', { value: 'trunk', selected: p.trunk }, 'Trunk')))))
        : h('p', { class: 'small', text: 'Hier steckt noch kein Kabel. Tippe oben auf „Kabel“ und verbinde Geräte mit dem Switch.' }),
      h('p', { class: 'small muted', text: `${n.ports.length - used.length} von ${n.ports.length} Ports sind frei. Ein VLAN-Port (Access) gehört zu einem VLAN. Ein Trunk überträgt alle VLANs: VLAN 1 ohne Tag (Native VLAN), die anderen mit Tag.` }),
    ];
  }

  const ifName = (f) => (f.vlan === null ? portName({ kind: 'router' }, f.port) : `${f.port ? 'LAN 2, ' : ''}VLAN ${f.vlan}`);

  function ifaceForm(n, i) {
    const f = n.ifs[i];
    const id = `${n.id}-if${i}`;
    // With port and VLAN: the next interface at this place must not take over the input of a removed one.
    const d = draft(id, { ip: f.ip, mask: maskText(f.prefix), ...f.pool, port: f.port, vlan: f.vlan });
    return [
      h('p', { class: 'small', text: f.vlan === null ? `${portName(n, f.port)}: ${cableText(n, f.port)}` : `Logische Schnittstelle an ${portName(n, f.port)}. Sie bekommt nur Frames mit dem Tag von VLAN ${f.vlan}, dafür braucht der Switch dort einen Trunk.` }),
      textField(d, id, 'ip', 'IP-Adresse', { hint: 'Das ist das Gateway für die Geräte in diesem Netz.' }),
      textField(d, id, 'mask', 'Subnetzmaske', { mask: true }),
      check(`netzwerk-${id}-on`, 'DHCP: hier Adressen verteilen', d.values.on, (v) => { d.values.on = v; d.errors = []; saved.id = null; draw(); }),
      d.values.on ? poolFields(d, id, false) : null,
      applyButton(id, () => {
        const { ip, on, from, to, gw, dns } = d.values;
        submit(id, d, (prefix) => {
          const bad = ip === '' && !on ? null : hostError(ip, prefix);
          return bad ? [{ field: 'ip', hard: true, text: bad }] : on ? checkPool(d.values, ip, prefix) : [];
        }, (prefix) => ({ type: 'iface', node: n.id, i, ip, prefix, pool: on ? { on, from, to, gw, dns } : { ...f.pool, on: false } }), `Router ${ifName(f)}: übernommen.`);
      }),
      f.vlan === null ? null : h('button', { type: 'button', class: 'button secondary block spaced', onClick: () => { tab[n.id] = 'if0'; if (act({ type: 'subdel', node: n.id, i }) && !api.isDone) api.toast(`${ifName(f)} am Router gelöscht.`); } }, 'Schnittstelle löschen'),
    ];
  }

  function subifForm(n) {
    const d = draft(`${n.id}-sub`, { vlan: 10, port: 0, count: n.ifs.length });
    return [
      h('p', { class: 'small', text: 'Mit einer Schnittstelle je VLAN kann der Router über ein einziges Kabel mehrere VLANs verbinden.' }),
      selectField({ id: 'netzwerk-sub-vlan', label: 'VLAN', value: d.values.vlan, options: VLANS.slice(1).map((v) => ({ value: v, label: `VLAN ${v}` })), onChange: (v) => { d.values.vlan = Number(v); } }),
      choiceField({ name: 'netzwerk-sub-port', label: 'Anschluss', value: d.values.port, options: [0, 1].map((p) => ({ value: p, label: portName(n, p) })), onChange: (v) => { d.values.port = v; } }),
      h('button', {
        type: 'button', class: 'button block', id: 'netzwerk-sub-apply',
        onClick: () => {
          const before = tab[n.id];
          tab[n.id] = `if${n.ifs.length}`;
          const done = act({ type: 'subif', node: n.id, port: d.values.port, vlan: d.values.vlan });
          if (done) return;
          tab[n.id] = before;
          draw();
          if (done === false) api.toast(n.ifs.length >= MAX_IFS ? `Mehr als ${MAX_IFS} Schnittstellen gehen hier nicht. Lösche zuerst eine.` : 'Diese Schnittstelle gibt es schon.');
        },
      }, 'Schnittstelle anlegen'),
    ];
  }

  // ---------------------------------------------------------------- console

  function consolePane(n) {
    if (!consoles.has(n.id)) consoles.set(n.id, { out: [], cmd: 'ping' });
    const c = consoles.get(n.id);
    const run = (text) => {
      const cmd = text.trim();
      if (!cmd) return;
      const r = runCommand(api.state, n.id, cmd);
      c.out = r.clear ? [] : [...c.out.slice(-11), { cmd, ...r }];
      const news = Boolean(r.answered && act({ type: 'ping', a: n.id, b: r.answered }));
      c.state = api.state;
      draw();
      const pane = el.querySelector('#netzwerk-out');
      const last = pane?.querySelector('.netzwerk-cmd:last-of-type');
      if (last) pane.scrollTop = last.offsetTop - pane.offsetTop - 4;
      if (pane) intoView(pane);
      api.say(r.lines.join(' '), news);
    };
    const last = c.state === api.state ? c.out.at(-1) : null; // the explanation speaks of now, the output is history
    const why = last?.note && showWhy() ? last.note : null;
    const chip = (label, onClick, attrs = {}) => h('button', { type: 'button', class: 'netzwerk-chip', onClick, ...attrs }, label);
    const input = h('input', { id: 'netzwerk-line', type: 'text', autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'go', 'aria-label': 'Befehl eintippen', placeholder: 'ping 9.9.9.9' });
    const targets = consoleTargets(api.state, n.id).filter((t) => c.cmd !== 'nslookup' || t.name);
    return [
      h('pre', { class: 'netzwerk-out', id: 'netzwerk-out', tabindex: '0', 'aria-label': `Konsole von ${n.name}` },
        c.out.length ? c.out.flatMap((o) => [h('span', { class: 'netzwerk-cmd', text: `C:\\>${o.cmd}\n` }), `${o.lines.join('\n')}\n\n`]) : `Konsole von ${n.name}\nWähle unten einen Befehl.\n`),
      h('form', { class: 'netzwerk-prompt', onSubmit: (e) => { e.preventDefault(); const { isDone } = api; run(input.value); if (api.isDone === isDone) el.querySelector('#netzwerk-line')?.focus({ preventScroll: true }); } },
        input, h('button', { type: 'submit', class: 'button' }, 'Los')),
      last?.where || why ? h('p', { class: 'small netzwerk-explain', id: 'netzwerk-explain' }, last.where ? h('strong', { text: last.where }) : null, why ? ` ${why}` : null) : null,
      h('div', { class: 'netzwerk-chips', role: 'group', 'aria-label': 'Befehl' },
        ['ipconfig', 'ipconfig /all', 'arp -a'].map((cmd) => chip(cmd, () => run(cmd), { 'data-key': `run-${cmd}` })),
        ['ping', 'tracert', 'nslookup'].map((cmd) => chip(`${cmd} …`, () => { c.cmd = cmd; draw(); }, { 'aria-pressed': String(c.cmd === cmd), 'data-key': `cmd-${cmd}` }))),
      h('p', { class: 'small netzwerk-to', text: c.cmd === 'nslookup' ? 'Welchen Namen soll nslookup nachschlagen?' : `${c.cmd} wohin?` }),
      h('div', { class: 'netzwerk-chips', role: 'group', 'aria-label': `Ziel für ${c.cmd}` },
        targets.map((t) => chip([h('span', { text: t.label }), t.name ? null : h('small', { text: t.value })], () => run(`${c.cmd} ${t.value}`), { 'data-key': `to-${t.value}`, 'aria-label': `${c.cmd} ${t.value}${t.name ? '' : ` (${t.label})`}` }))),
    ];
  }

  // ---------------------------------------------------------------- panel of the selected device

  function devicePanel(n) {
    const tabs = {
      pc: [['ip', 'Adresse'], ['con', 'Konsole']], printer: [], switch: [], internet: [],
      server: [['ip', 'Adresse'], ['pool', 'DHCP'], ['dns', 'DNS'], ['con', 'Konsole']],
      router: [...(n.ifs ?? []).map((f, i) => [`if${i}`, ifName(f)]), ['sub', '+ VLAN']],
    }[n.kind];
    const open = tabs.some(([t]) => t === tab[n.id]) ? tab[n.id] : tabs[0]?.[0];
    const pane = n.kind === 'switch' ? portsForm(n)
      : n.kind === 'internet' ? [h('p', { text: 'Hier beginnt das Netz des Providers. An diesen Anschluss gehört der WAN-Port des Routers.' }), h('p', { class: 'small muted', text: `Im Internet erreichst du 9.9.9.9 (DNS) und ${PUBLIC_NAME}.` })]
        : open === 'con' ? consolePane(n) : open === 'pool' ? dhcpForm(n) : open === 'dns' ? dnsForm(n) : open === 'sub' ? subifForm(n)
          : n.kind === 'router' ? ifaceForm(n, Number(open.slice(2))) : addressForm(n);
    return h('section', { class: 'card netzwerk-panel', id: 'netzwerk-panel', tabindex: '-1', role: 'group', 'aria-label': `Einstellungen: ${n.name}` },
      h('div', { class: 'netzwerk-head' },
        s('svg', { viewBox: '-32 -26 64 52', 'aria-hidden': 'true', class: 'netzwerk-icon' }, ICONS[n.kind]()),
        h('div', {}, h('h2', { text: n.name }), n.cfg ? h('p', { class: 'small muted', text: cableText(n, 0) }) : n.kind === 'router' ? h('p', { class: 'small muted', text: `WAN: ${cableText(n, WAN)}` }) : null)),
      tabs.length ? choiceField({ name: 'netzwerk-tab', label: 'Bereich', value: open, options: tabs.map(([value, label]) => ({ value, label })), onChange: (v) => { tab[n.id] = v; draw(); } }) : null,
      pane,
      h('div', { class: 'netzwerk-foot' },
        h('button', { type: 'button', class: 'link-button', id: 'netzwerk-move', onClick: () => { moving = !moving; note = ''; draw(); if (moving) intoView(el.querySelector('.netzwerk-board')); api.say(hint()); } }, moving ? 'Doch nicht verschieben' : 'Verschieben'),
        n.fixed ? null : h('button', { type: 'button', class: 'link-button', id: 'netzwerk-remove', onClick: () => { if (!act({ type: 'remove', node: n.id })) return; note = `${n.name} entfernt.`; draw(); intoView(el.querySelector('.netzwerk-board')); api.say(note, true); } }, 'Entfernen')));
  }

  function resultPanel() {
    const { a, b, res } = result;
    const [x, y] = [node(a), node(b)];
    return h('section', { class: 'card netzwerk-panel', id: 'netzwerk-result', 'aria-label': 'Ergebnis' },
      h('h2', { class: res.ok ? 'netzwerk-good' : 'netzwerk-fail' }, `${res.ok ? '✓' : '✗'} ${verdict(res)}`),
      h('p', { class: 'small muted', text: `Ping von ${x.name} an ${y.name}${res.ip ? ` (${res.ip})` : ''}` }),
      h('p', {}, h('strong', { text: res.where })),
      res.why && showWhy() ? h('p', { text: res.why }) : null,
      x.kind === 'pc' || x.kind === 'server' ? h('button', { type: 'button', class: 'button secondary block', onClick: () => { tab[a] = 'con'; setMode('look'); select(a); const panel = el.querySelector('#netzwerk-panel'); panel.focus({ preventScroll: true }); intoView(panel); } }, `Konsole von ${x.name} öffnen`) : null);
  }

  function addPanel() {
    return h('section', { class: 'netzwerk-panel netzwerk-add', 'aria-label': 'Neues Gerät' },
      choiceField({ name: 'netzwerk-kind', label: 'Welches Gerät?', value: addKind, options: Object.entries(KINDS).map(([value, label]) => ({ value, label: value === 'internet' ? 'Internet' : label })), onChange: (v) => { addKind = v; note = ''; draw(); } }));
  }

  // ---------------------------------------------------------------- table

  function hint() {
    const { rows, nodes } = api.state;
    if ((mode === 'add' || moving) && nodes.length >= rows * COLS) return 'Der Tisch ist voll. Entferne zuerst ein Gerät.';
    if (mode === 'add') return `${KINDS[addKind]}: Tippe auf einen freien Platz.`;
    if (moving) return `${node(selected).name}: Tippe auf den neuen Platz.`;
    if (!nodes.length) return 'Der Tisch ist leer. Stell zuerst mit „+ Gerät“ etwas darauf.';
    if (mode === 'look') return selected ? `${node(selected).name} gewählt. Unten einstellen.` : 'Tippe auf ein Gerät, um es einzustellen.';
    if (nodes.length < 2) return 'Dafür braucht es zwei Geräte. Stell sie zuerst mit „+ Gerät“ auf den Tisch.';
    if (picked) return `${node(picked).name} gewählt. Tippe jetzt auf das zweite Gerät.`;
    return mode === 'cable' ? 'Tippe auf zwei Geräte. Steckt dort schon ein Kabel, wird es gezogen.' : 'Von wo nach wo? Tippe auf zwei Geräte.';
  }

  function setMode(next) {
    mode = next;
    picked = null;
    moving = false;
    note = '';
    result = null;
    selected = null;
    draw();
    if (next === 'add') for (const x of ['.netzwerk-add', '#netzwerk-note']) intoSight(el.querySelector(x));
    api.say(hint());
  }

  /** Scrolls to the top of `target` if that lies behind the header or above it. */
  function intoView(target) {
    if (target.getBoundingClientRect().top < parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop)) target.scrollIntoView({ block: 'start' });
  }

  /** Keeps the table in sight and still shows where the panel below it begins. */
  function reveal(panel) {
    const missing = panel.getBoundingClientRect().top - (window.innerHeight - 260);
    if (missing > 0) window.scrollBy({ top: missing }); // not smooth, see intoSight()
  }

  function select(id) {
    selected = id;
    moving = false;
    note = '';
    saved.id = null;
    inspected.add(id);
    draw();
    reveal(el.querySelector('#netzwerk-panel'));
    api.say(`${node(id).name} ausgewählt.`);
  }

  /** Nothing changes on the table, so the reason above it has to be in sight. */
  function refuse(why) {
    note = why;
    draw();
    intoSight(el.querySelector('#netzwerk-note'));
    api.say(why);
  }

  function tap(id) {
    const full = api.state.nodes.length >= api.state.rows * COLS;
    if (moving || mode === 'add') { refuse(full ? hint() : `Hier steht schon ${node(id).name}. Tippe auf einen freien Platz.`); return; }
    if (mode === 'look') { select(id); return; }
    note = '';
    if (!picked || picked === id) {
      picked = picked === id ? null : id;
      result = null;
      draw();
      api.say(hint());
      return;
    }
    const [a, b] = [picked, id];
    picked = null;
    if (mode === 'ping') { startPing(a, b); return; }
    const old = cableBetween(api.state, a, b);
    const names = `${node(a).name} und ${node(b).name}`;
    const problem = old ? null : cableProblem(api.state, a, b);
    if (problem) { refuse(problem); return; }
    if (!act(old ? { type: 'disconnect', cable: old.id } : { type: 'connect', a, b })) { draw(); return; }
    note = old ? `Kabel zwischen ${names} gezogen.` : `${names} sind verbunden.`;
    draw();
    api.say(note, true);
  }

  function tapCell(x, y) {
    if (moving) {
      const id = selected;
      moving = false;
      act({ type: 'move', node: id, x, y });
      el.querySelector(`[data-key="node-${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
      return;
    }
    if (!act({ type: 'add', kind: addKind, x, y })) return;
    const n = api.state.nodes.at(-1);
    note = `${n.name} steht. ${n.kind === 'internet' ? 'Verbinde es mit einem Router.' : 'Als Nächstes braucht das Gerät ein Kabel.'}`;
    draw();
    el.querySelector(`[data-key="node-${CSS.escape(n.id)}"]`)?.focus({ preventScroll: true });
    api.say(note, true);
  }

  /** Addresses of a device the learner may see; empty for a switch and the internet. */
  const addresses = (n) => (n.kind === 'switch' || n.kind === 'internet' || !known(n.id) ? []
    : n.kind === 'router' && n.ifs.some((f) => f.ip) ? n.ifs.map((f) => f.ip).filter(Boolean) : [addressOf(api.state, n.id).ip ?? 'keine IP']);
  /** Address line under the name of a device, '' if there is none. */
  const addrText = (n) => { const [first = '', ...more] = addresses(n); return more.length ? `${first} +${more.length}` : first; };

  // A cable straight down starts below the text of the upper device, not behind it.
  const below = (n) => (addrText(n) ? 57 : 42);

  function drawCable(c) {
    const [a, b] = [node(c.a.n), node(c.b.n)];
    const [[x1, y1], [x2, y2]] = [center(a), center(b)];
    const start = (n, other, y) => (n.x === other.x && n.y < other.y ? y + below(n) : y);
    return s('line', { x1, y1: start(a, b, y1), x2, y2: start(b, a, y2), class: 'netzwerk-cable' });
  }

  /** Lamps and VLAN labels of all cables, clear of icons, names, addresses, warning signs and each other. */
  function drawSigns(bad) {
    const { nodes, cables, rows } = api.state;
    const taken = nodes.flatMap((n) => {
      const [x, y] = center(n);
      const text = (string, top) => [x - string.length * 4.1, y + top, string.length * 8.2, 15];
      return [[x - 30, y - 24, 60, 46], text(n.name, 26), text(addrText(n), 42), ...(bad.has(n.id) ? [[x + 18, y - 31, 22, 22]] : [])];
    });
    const overlap = ([x, y, w, height]) => taken.reduce((sum, [tx, ty, tw, th]) => sum + Math.max(0, Math.min(x + w, tx + tw) - Math.max(x, tx)) * Math.max(0, Math.min(y + height, ty + th) - Math.max(y, ty)), 0)
      + (x < 0 || y < 0 || x + w > COLS * CELL_W || y + height > rows * CELL_H ? 1e6 : 0);
    /** First free place of a list of centres, or the one that covers least. */
    const place = (centers, w, height) => {
      const all = centers.map(([x, y]) => ({ x, y, box: [x - w / 2, y - height / 2, w, height] })).map((p) => ({ ...p, cost: overlap(p.box) }));
      const best = all.reduce((m, p) => (p.cost < m.cost ? p : m));
      taken.push(best.box);
      return [best.x, best.y];
    };
    const ends = cables.flatMap((c) => [[c, node(c.a.n), node(c.b.n)], [c, node(c.b.n), node(c.a.n)]]);
    const lamps = ends.map(([c, n, other]) => {
      const [[x, y], [ox, oy]] = [center(n), center(other)];
      const len = Math.hypot(ox - x, oy - y);
      const from = oy === y ? 35 : ox !== x ? 38 : oy > y ? below(n) + 5 : 30;
      const steps = Array.from({ length: Math.max(1, Math.ceil((len * 0.55 - from) / 2)) }, (_, i) => (from + i * 2) / len);
      const [cx, cy] = place(steps.map((t) => [x + (ox - x) * t, y + (oy - y) * t]), 12, 12);
      return s('circle', { cx, cy, r: 5, class: `netzwerk-lamp ${c.broken ? 'is-off' : 'is-on'}` });
    });
    if (!nodes.some((n) => n.kind === 'switch' && n.ports.some((p) => p.trunk || p.vlan !== 1))) return lamps;
    const labels = cables.map((c) => {
      const [up, low] = [node(c.a.n), node(c.b.n)].sort((p, q) => p.y - q.y);
      // VLAN of the switch end, or both ends if they differ
      const label = [...new Set([c.a, c.b].filter(({ n }) => node(n).kind === 'switch' && known(n)).map(({ n, p }) => (node(n).ports[p].trunk ? 'Trunk' : `V${node(n).ports[p].vlan}`)))].join('/');
      if (!label) return null;
      const [[x1, y1], [x2, y2]] = [center(up), center(low)];
      const w = 11 + label.length * 8.7;
      const first = up.y === low.y || low.y - up.y > 1 ? 0.5 : 0.66;
      // Next to a vertical cable; on a slanted or level one, or as close to it as there is room
      const beside = w / 2 + 8;
      const level = y1 === y2;
      const sides = x1 === x2 ? [beside, -beside] : level ? [0, -17, 17] : [0, 8, -8, 16, -16, beside, -beside];
      if (x1 === x2 && x1 > (COLS - 1) * CELL_W) sides.reverse();
      const along = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 7, -7, 8].map((k) => first + k * 0.03);
      const [x, y] = place(sides.flatMap((side) => along.map((k) => [x1 + (x2 - x1) * k + (level ? 0 : side), y1 + (y2 - y1) * k + (level ? side : 0)])), w, 18);
      return s('g', { transform: `translate(${x} ${y})`, class: 'netzwerk-vlan' }, box(-w / 2, -9, w, 18, 'netzwerk-vlan-box', 5), s('text', { y: 5, 'text-anchor': 'middle', text: label }));
    });
    return [lamps, labels];
  }

  function drawNode(n, badge) {
    const [cx, cy] = center(n);
    const ip = addrText(n);
    const active = n.id === selected || n.id === picked;
    const seen = known(n.id) || n.kind === 'switch' ? '' : ', noch nicht untersucht';
    return svgButton({
      class: `netzwerk-node${active ? ' is-active' : ''}`, 'data-key': `node-${n.id}`, 'data-node': n.id, 'aria-pressed': String(active),
      'aria-label': `${[n.name, ...addresses(n)].join(', ')}${seen}${badge ? ', hat ein Problem' : ''}`, transform: `translate(${cx} ${cy})`,
    }, () => tap(n.id),
    box(-CELL_W / 2 + 3, -ICON_Y + 3, CELL_W - 6, CELL_H - 6, 'netzwerk-hit', 12),
    s('g', { class: `netzwerk-dev is-${n.kind}` }, ICONS[n.kind]()),
    // The longest addresses would be as wide as the cell and run into the one next to them.
    ip ? s('text', { y: 53, class: 'netzwerk-addr', 'text-anchor': 'middle', ...(ip.length > 14 ? { textLength: 110, lengthAdjust: 'spacingAndGlyphs' } : {}), text: ip }) : null,
    // After the address: its border would cover the tail of a „g“ in the name.
    s('text', { y: 38, class: 'netzwerk-name', 'text-anchor': 'middle', text: n.name }),
    badge ? s('g', { transform: 'translate(29 -20)', class: 'netzwerk-badge' }, s('circle', { r: 9 }), s('text', { y: 5, 'text-anchor': 'middle', text: '!' })) : null);
  }

  function table() {
    const { state } = api;
    const { rows } = state;
    const placing = mode === 'add' || moving;
    const bad = new Set(visible().flatMap((p) => p.nodes));
    const cells = [];
    if (placing) {
      for (let y = 0; y < rows; y += 1) {
        for (let x = 0; x < COLS; x += 1) {
          if (state.nodes.some((n) => n.x === x && n.y === y)) continue;
          cells.push(svgButton({ class: 'netzwerk-cell', 'data-cell': `${x}-${y}`, 'aria-label': `Freier Platz: Reihe ${y + 1}, Spalte ${x + 1}`, transform: `translate(${x * CELL_W} ${y * CELL_H})` }, () => tapCell(x, y),
            box(8, 6, CELL_W - 16, CELL_H - 12, 'netzwerk-free', 12), s('text', { x: CELL_W / 2, y: CELL_H / 2 + 9, 'text-anchor': 'middle', text: '+' })));
        }
      }
    }
    return s('svg', { viewBox: `0 0 ${COLS * CELL_W} ${rows * CELL_H}`, class: `netzwerk-table is-${mode}`, role: 'group', 'aria-label': 'Tisch mit Geräten' },
      cells, s('g', { 'aria-hidden': 'true' }, state.cables.map(drawCable)),
      state.nodes.map((n) => drawNode(n, bad.has(n.id))), s('g', { 'aria-hidden': 'true', class: 'netzwerk-signs' }, drawSigns(bad)), s('g', { class: 'netzwerk-packets', 'aria-hidden': 'true' }));
  }

  // ---------------------------------------------------------------- packet

  const points = (ids) => ids.map((id) => center(node(id)));

  const press = watchPress(el);

  /** Moves `shape` along each list of points at the same time; resolves false when something newer was drawn. */
  function travel(layer, lines, shape, token) {
    const runs = lines.filter((l) => l.length > 1).map((l) => ({ l, g: shape() }));
    if (!runs.length || calm()) return Promise.resolve().then(() => token === animation); // asked late: a step in between may have removed a device
    layer.append(...runs.map((r) => r.g));
    const ms = 380 * Math.max(...runs.map((r) => r.l.length - 1));
    const begin = performance.now();
    return new Promise((resolve) => {
      const frame = (now) => {
        if (token !== animation || !layer.isConnected) { resolve(false); return; }
        const t = Math.min(1, Math.max(0, now - begin) / ms);
        for (const { l, g } of runs) {
          const at = t * (l.length - 1);
          const i = Math.min(l.length - 2, Math.floor(at));
          const f = at - i;
          g.setAttribute('transform', `translate(${l[i][0] + (l[i + 1][0] - l[i][0]) * f} ${l[i][1] + (l[i + 1][1] - l[i][1]) * f})`);
        }
        if (t < 1 || press.down) { requestAnimationFrame(frame); return; } // the next step moves the page
        runs.forEach((r) => r.g.remove());
        resolve(true);
      };
      requestAnimationFrame(frame);
    });
  }

  const letter = (cls) => () => s('g', { class: `netzwerk-packet ${cls}` }, box(-13, -9, 26, 18, '', 3), s('path', { d: 'M-12 -8 L0 2 L12 -8' }));
  const question = () => s('g', { class: 'netzwerk-ask' }, s('circle', { r: 9 }), s('text', { y: 5, 'text-anchor': 'middle', text: '?' }));

  function markEnd(layer, res) {
    const way = res.back.length ? res.back : res.there;
    const [x, y] = center(node(way.at(-1)));
    const sign = res.ok ? ['is-good', 'M-6 0 L-2 5 L6 -5'] : ['is-fail', 'M-5 -5 L5 5 M5 -5 L-5 5'];
    for (const l of [res.there, res.back].filter((p) => p.length > 1)) layer.append(s('polyline', { points: points(l).map((p) => p.join(',')).join(' '), class: `netzwerk-way ${l === res.back ? 'is-back' : ''}` }));
    layer.append(s('g', { transform: `translate(${x - 30} ${y - 20})`, class: `netzwerk-end ${sign[0]}` }, s('circle', { r: 11 }), s('path', { d: sign[1] })));
  }

  const verdict = (res) => (res.ok ? 'Antwort' : res.wrong ? 'Antwort vom falschen Gerät' : res.kind === 'flaky' ? 'Nur manchmal Antwort' : 'Keine Antwort');

  async function startPing(a, b) {
    const res = pingNodes(api.state, a, b);
    note = `Ping von ${node(a).name} an ${node(b).name} läuft …`;
    draw();
    const token = animation;
    const layer = el.querySelector('.netzwerk-packets');
    if (!await travel(layer, [points(res.there)], letter('is-go'), token)) return;
    const asking = res.flood.map(points);
    if (!res.back.length && !await travel(layer, asking, question, token)) return;
    if (!await travel(layer, [points(res.back)], letter('is-back'), token)) return;
    if (res.back.length && !res.ok && !await travel(layer, asking, question, token)) return;
    note = '';
    const news = act({ type: 'ping', a, b }); // may solve the order and draws; the result comes on top of that
    result = { a, b, res };
    draw();
    reveal(el.querySelector('#netzwerk-result'));
    api.say(`${verdict(res)}. ${res.where} ${showWhy() ? res.why ?? '' : ''}`, Boolean(news));
  }

  // ---------------------------------------------------------------- drawing

  function draw() {
    animation += 1;
    const n = selected && node(selected);
    const text = note || hint();
    const focused = el.contains(document.activeElement);
    redraw(el,
      h('div', { class: 'netzwerk-bar' }, choiceField({ name: 'netzwerk-mode', label: 'Werkzeug', value: mode, options: MODES, onChange: setMode })),
      mode === 'add' ? addPanel() : null,
      h('div', { class: 'netzwerk-board', id: 'netzwerk-board', tabindex: '-1', role: 'group', 'aria-label': 'Tisch' },
        h('p', { class: 'small netzwerk-note', id: 'netzwerk-note', text }), table()),
      n ? devicePanel(n) : result ? resultPanel() : null);
    // The button that was pressed is gone (device, entry or interface deleted): stay close to it.
    if (focused && !el.contains(document.activeElement)) (el.querySelector('#netzwerk-panel') ?? el.querySelector('#netzwerk-board')).focus({ preventScroll: true });
    if (result) markEnd(el.querySelector('.netzwerk-packets'), result.res);
  }

  function update() {
    // Undo and restart can take away what is selected.
    if (!selected || !node(selected)) { selected = null; moving = false; }
    if (picked && !node(picked)) picked = null;
    // A new device may get the id of a removed one, but nothing of its past.
    for (const map of [consoles, drafts, inspected]) for (const key of map.keys()) if (!node(key.split('-')[0])) map.delete(key);
    for (const key of Object.keys(tab)) if (!node(key)) delete tab[key];
    // Another state (also undo, restart, saved run): what was reported about the last one no longer holds.
    note = '';
    result = null;
    saved.id = null;
    drafts.forEach((d) => { d.errors = []; });
    draw();
  }

  draw();
  return { update, destroy() { animation += 1; press.stop(); } };
}
