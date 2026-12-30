// Network lab: every rule of the simulation with values worked out by hand.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  lab, toNum, toIp, maskText, netOf, broadcastOf, parseMask, hostError, checkHost, checkPool, isName, pingNodes, addressOf, runCommand, problems, cableProblem, cablesOf, cableBetween, nodeById, consoleTargets, ownProblems, healed,
} from '../js/labs/netzwerk.js';
import { fillText, visibleStatus } from '../js/labs/engine.js';

const { tasks } = JSON.parse(readFileSync(new URL('../data/labs/netzwerk.json', import.meta.url), 'utf8'));
const task = (scene) => tasks.find((t) => t.scene === scene);
const run = (state, ...actions) => actions.reduce((s, a) => {
  const next = lab.apply(s, a);
  expect(next === s, `no effect: ${JSON.stringify(a)}`).toBe(false);
  return next;
}, state);
const solvedIn = (state, t, vars) => lab.goals(state, t, vars).every((g) => g.ok);
const lines = (state, id, cmd) => runCommand(state, id, cmd).lines.join('\n');

// Test bench: internet – router (LAN 1 192.168.1.1/24, DHCP .100 to .150) – empty table with 5 rows.
const bench = () => lab.create(task('leer'), 1).state;
const add = (kind, x, y) => ({ type: 'add', kind, x, y });
const plug = (a, b) => ({ type: 'connect', a, b });
const ip = (node, address, prefix = 24, gw = '', dns = '') => ({ type: 'ip', node, dhcp: false, ip: address, prefix, gw, dns });
const pool = (from = '', to = '', extra = {}) => ({ on: from !== '', from, to, gw: '', dns: '', ...extra });
const iface = (i, address, prefix = 24, p = pool()) => ({ type: 'iface', node: 'router', i, ip: address, prefix, pool: p });
const vlan = (node, port, v) => ({ type: 'port', node, port, vlan: v });
const trunk = (node, port) => ({ type: 'port', node, port, trunk: true });

/** Switch at the router and `kinds` plugged in; ids in order. Port 0 = router, then the devices. */
function office(...kinds) {
  let state = run(bench(), add('switch', 1, 1));
  const sw = state.nodes.at(-1).id;
  state = run(state, plug('router', sw));
  const ids = kinds.map((kind, i) => {
    state = run(state, add(kind, i % 3, 2 + Math.floor(i / 3)));
    const { id } = state.nodes.at(-1);
    state = run(state, plug(id, sw));
    return id;
  });
  return { state, sw, ids };
}

describe('addresses', () => {
  it('converts and refuses broken text', () => {
    expect(toNum('192.168.1.10')).toBe(3232235786);
    expect(toIp(3232235786)).toBe('192.168.1.10');
    expect(toNum('255.255.255.255')).toBe(4294967295);
    for (const bad of ['', '1.2.3', '1.2.3.256', '1.2.3.4.5', 'a.b.c.d', null, 5, {}, '1.2.3.-4', '1,2,3,4']) expect(toNum(bad)).toBeNull();
  });

  it('calculates network, broadcast and mask', () => {
    const n = toNum('192.168.16.130');
    expect([toIp(netOf(n, 26)), toIp(broadcastOf(n, 26)), maskText(26)]).toEqual(['192.168.16.128', '192.168.16.191', '255.255.255.192']);
    expect([toIp(netOf(n, 20)), toIp(broadcastOf(n, 20)), maskText(20)]).toEqual(['192.168.16.0', '192.168.31.255', '255.255.240.0']);
    expect(toIp(netOf(toNum('10.200.4.7'), 8))).toBe('10.0.0.0');
  });

  it('reads masks and explains gaps', () => {
    expect(parseMask('255.255.255.192')).toEqual({ prefix: 26 });
    expect(parseMask('/27')).toEqual({ prefix: 27 });
    expect(parseMask('8')).toEqual({ prefix: 8 });
    expect(parseMask('255.255.0.255').error).toMatch(/Lücken/);
    expect(parseMask('0.0.0.255').error).toMatch(/Lücken/);
    for (const bad of ['', 'x', '/31', '/33', '255.255.255.255', '0.0.0.0', '255.255.255.254', null]) expect(parseMask(bad).error, String(bad)).toBeTruthy();
  });

  it('refuses network, broadcast and special addresses', () => {
    expect(hostError('192.168.1.64', 26)).toMatch(/Netzadresse/);
    expect(hostError('192.168.1.127', 26)).toMatch(/Broadcast/);
    expect(hostError('192.168.1.64', 24)).toBeNull();
    expect(hostError('127.0.0.1', 8)).toMatch(/Loopback/);
    expect(hostError('224.0.0.5', 24)).toBeTruthy();
    expect(hostError('0.1.2.3', 24)).toBeTruthy();
    expect(hostError('192.168.1', 24)).toBeTruthy();
  });

  it('only warns about a gateway outside the network', () => {
    const [e] = checkHost({ ip: '192.168.1.10', prefix: 25, gw: '192.168.1.254' });
    expect(e).toMatchObject({ field: 'gw', hard: false });
    expect(checkHost({ ip: '192.168.1.10', prefix: 24, gw: '192.168.1.254' })).toEqual([]);
    expect(checkHost({ ip: '192.168.1.10', prefix: 24, gw: '192.168.1.300' })[0].hard).toBe(true);
  });

  it('checks DHCP ranges', () => {
    const p = (from, to) => checkPool({ from, to, gw: '', dns: '' }, '192.168.1.1', 24);
    expect(p('192.168.1.2', '192.168.1.254')).toEqual([]);
    expect(p('192.168.1.2', '192.168.1.255')[0].text).toMatch(/Broadcast/);
    expect(p('192.168.1.0', '192.168.1.9')[0].text).toMatch(/Netzadresse/);
    expect(p('192.168.1.20', '192.168.1.10')).toHaveLength(1);
    expect(p('192.168.2.10', '192.168.2.20')).toHaveLength(1);
    expect(checkPool({ from: '1.1.1.1', to: '1.1.1.2', gw: '', dns: '' }, '', 24)[0].text).toMatch(/feste IP/);
  });

  it('accepts only DNS names', () => {
    expect(isName('drucker.firma.internal')).toBe(true);
    for (const bad of ['', '-a', 'a..b', 'ä.de', '192.168.1.1', '192.168.1.256', '123', '__proto__', 'a b', null]) expect(isName(bad), String(bad)).toBe(false);
  });
});

describe('cables', () => {
  it('allows one cable per PC and refuses nonsense', () => {
    const { state, sw, ids: [pc] } = office('pc');
    expect(lab.apply(state, plug(pc, 'router'))).toBe(state);
    expect(cableProblem(state, pc, 'router')).toMatch(/nur eine Netzwerkbuchse/);
    expect(cableProblem(state, pc, pc)).toBeTruthy();
    expect(cableProblem(state, pc, sw)).toMatch(/schon ein Kabel/);
    expect(cableProblem(state, sw, 'net')).toMatch(/Router/);
    expect(cableProblem(state, sw, 'router')).toBeTruthy();
  });

  it('a switch has eight ports', () => {
    const { state: full, sw } = office('pc', 'pc', 'pc', 'pc', 'pc', 'pc', 'pc');
    const state = run(full, add('pc', 0, 1));
    expect(lab.apply(state, plug(state.nodes.at(-1).id, sw))).toBe(state);
  });

  it('without a cable Windows reports a missing medium', () => {
    const { state, ids: [pc] } = office('pc');
    const off = run(state, { type: 'disconnect', cable: cablesOf(state, pc)[0].id });
    expect(lines(off, pc, 'ipconfig')).toMatch(/Medium getrennt/);
    expect(lines(off, pc, 'ipconfig')).not.toMatch(/169\.254/);
    expect(lines(off, pc, 'ping 192.168.1.1')).toMatch(/Allgemeiner Fehler/);
  });

  it('two PCs work directly connected', () => {
    let state = run(bench(), add('pc', 0, 1), add('pc', 1, 1));
    const [a, b] = state.nodes.slice(-2).map((n) => n.id);
    state = run(state, plug(a, b), ip(a, '10.0.0.1'), ip(b, '10.0.0.2'));
    expect(pingNodes(state, a, b).ok).toBe(true);
  });
});

describe('own mask, gateway and way back', () => {
  const pair = (one, two) => { const o = office('pc', 'pc'); return { ...o, state: run(o.state, ip(o.ids[0], ...one), ip(o.ids[1], ...two)) }; };

  it('same network: direct, without the router', () => {
    const { state, sw, ids: [a, b] } = pair(['192.168.1.10'], ['192.168.1.20']);
    expect(pingNodes(state, a, b)).toMatchObject({ ok: true, there: [a, sw, b], back: [b, sw, a] });
    expect(lines(state, a, 'ping 192.168.1.20')).toMatch(/Antwort von 192\.168\.1\.20: Bytes=32 Zeit<1ms TTL=128/);
  });

  it('the sender decides with its own mask', () => {
    // /27: .10 is in .0 to .31, .40 is outside and there is no gateway
    const { state, ids: [a, b] } = pair(['192.168.1.10', 27], ['192.168.1.40', 24]);
    expect(pingNodes(state, a, b).kind).toBe('general');
    // the other way the packet arrives, only the answer is missing
    const back = pingNodes(state, b, a);
    expect(back.kind).toBe('timeout');
    expect(back.where).toMatch(/kommt bei PC 1 an, aber die Antwort findet nicht zurück/);
    expect(lines(state, b, 'ping 192.168.1.10')).toMatch(/Zeitüberschreitung der Anforderung[\s\S]*Empfangen = 0, Verloren = 4\n {4}\(100% Verlust\)/);
  });

  it('with a gateway a too small mask still works through the router', () => {
    const { state, ids: [a, b] } = pair(['192.168.1.10', 27, '192.168.1.1'], ['192.168.1.40', 24]);
    expect(pingNodes(state, a, b)).toMatchObject({ ok: true });
    expect(pingNodes(state, a, b).there).toContain('router');
  });

  it('nobody has the address: unreachable, reported by the sender itself', () => {
    const { state, ids: [a] } = pair(['192.168.1.10'], ['192.168.1.20']);
    const text = lines(state, a, 'ping 192.168.1.99');
    expect(text).toMatch(/Antwort von 192\.168\.1\.10: Zielhost nicht erreichbar\./);
    expect(text).toMatch(/Empfangen = 4, Verloren = 0/); // as Windows counts it
  });

  it('gateway outside the network, missing, unused or a PC', () => {
    const { state, ids: [a, b] } = pair(['192.168.1.10', 24, '192.168.1.1'], ['192.168.1.20']);
    const kind = (gw) => pingNodes(run(state, ip(a, '192.168.1.10', 24, gw)), a, 'net').kind;
    expect(pingNodes(state, a, 'net').ok).toBe(true);
    expect(kind('')).toBe('general');
    expect(kind('192.168.2.1')).toBe('unreach');
    expect(kind('192.168.1.77')).toBe('unreach');
    expect(kind('192.168.1.20')).toBe('timeout');
    expect(problems(run(state, ip(a, '192.168.1.10', 24, '192.168.1.20'))).map((p) => p.id)).toEqual([`gw-${a}`]);
    expect(pingNodes(state, b, 'net').kind).toBe('general');
  });

  it('a double address answers only sometimes', () => {
    const { state, ids: [a, b] } = pair(['192.168.1.20', 24, '192.168.1.1'], ['192.168.1.20', 24, '192.168.1.1']);
    expect(problems(state).map((p) => p.id)).toEqual(['dup-192.168.1.20']);
    expect(pingNodes(state, 'router', a).kind).toBe('flaky');
    expect(pingNodes(state, a, b)).toMatchObject({ ok: false, kind: 'flaky' });
    expect(lines(state, a, 'ping 9.9.9.9')).toMatch(/Empfangen = 2, Verloren = 2\n {4}\(50% Verlust\)/);
  });

  it('ping to the own address and to localhost', () => {
    const { state, ids: [a] } = pair(['192.168.1.10'], ['192.168.1.20']);
    for (const t of ['192.168.1.10', '127.0.0.1', 'localhost']) expect(lines(state, a, `ping ${t}`)).toMatch(/Empfangen = 4/);
  });
});

describe('router', () => {
  /** LAN 1 192.168.1.0/24 with a PC, LAN 2 172.16.5.0/24 with a server. */
  function two(srvGw = '172.16.5.1', prefix = 24) {
    let state = run(bench(), add('pc', 0, 1), add('server', 2, 1));
    const [pc, srv] = state.nodes.slice(-2).map((n) => n.id);
    state = run(state, plug('router', pc), plug('router', srv), iface(1, '172.16.5.1'), ip(pc, '192.168.1.10', 24, '192.168.1.1'), ip(srv, '172.16.5.10', prefix, srvGw));
    return { state, pc, srv };
  }

  it('routes between its networks, TTL minus one', () => {
    const { state, pc, srv } = two();
    expect(pingNodes(state, pc, srv)).toMatchObject({ ok: true, there: [pc, 'router', srv], back: [srv, 'router', pc] });
    expect(lines(state, pc, 'ping 172.16.5.10')).toMatch(/TTL=127/);
    expect(lines(state, pc, 'tracert 172.16.5.10')).toMatch(/1 .*192\.168\.1\.1\n.*2 .*172\.16\.5\.10\n\nAblaufverfolgung beendet/);
  });

  it('the server without a gateway cannot answer into the other network', () => {
    const { state, pc, srv } = two('');
    expect(pingNodes(state, pc, srv)).toMatchObject({ kind: 'timeout', there: [pc, 'router', srv], back: [srv] });
    expect(lines(state, pc, 'tracert 172.16.5.10')).toMatch(/1 .*192\.168\.1\.1\n.*2 .*Zeitüberschreitung/);
  });

  it('a too short mask on the server (/8 swallows nothing here, 172.16.5.10/8 is another network)', () => {
    const { state, pc, srv } = two('172.16.5.1', 8);
    expect(pingNodes(state, pc, srv).ok).toBe(true);
  });

  it('the router reports a missing host and an unknown network', () => {
    const { state, pc } = two();
    expect(lines(state, pc, 'ping 172.16.5.99')).toMatch(/Antwort von 192\.168\.1\.1: Zielhost nicht erreichbar/);
    const offline = run(state, { type: 'disconnect', cable: cablesOf(state, 'net')[0].id });
    expect(lines(offline, pc, 'ping 9.9.9.9')).toMatch(/Antwort von 192\.168\.1\.1: Zielnetz nicht erreichbar/);
  });

  it('a double address of server or gateway: names are found at times, the reason is the conflict', () => {
    const { state, solution, vars } = lab.create(tasks.find((t) => t.id === 'netz-r1'), 5);
    const done = run(state, ...solution);
    const t = tasks.find((x) => x.id === 'netz-r1');
    expect(solvedIn(done, t, vars)).toBe(true);
    const own = addressOf(done, 'pc2');
    const server = addressOf(done, 'server');
    for (const [who, taken] of [['server', server.ip], ['router', server.gw]]) {
      const s = run(done, { ...ip('pc2', taken, own.prefix, server.gw, server.ip) });
      expect(pingNodes(s, 'server', 'net').kind, who).toBe('flaky');
      const { lines: out, note } = runCommand(s, 'pc1', 'nslookup www.beispiel.de');
      expect(`${out.join(' ')} ${note}`, who).not.toMatch(/failed|erreicht keinen DNS-Server/);
      expect(problems(s).map((p) => `${p.text} ${p.why}`).join(' '), who).not.toMatch(/erreicht keinen DNS-Server/);
      expect(solvedIn(s, t, vars), who).toBe(false);
    }
  });

  it('a pulled cable is named as the reason, not a missing interface or another VLAN', () => {
    const { state, solution } = lab.create(tasks.find((t) => t.id === 'netz-r9'), 5);
    const done = run(state, ...solution);
    const server = addressOf(done, 'server').ip;
    const cable = (a, b) => ({ type: 'disconnect', cable: cableBetween(done, a, b).id });
    const why = (s) => runCommand(s, 'pc1', `ping ${server}`).note;
    const noLan = run(done, cable('router', 'sw2'));
    expect(why(noLan)).toMatch(/Router hat zwar LAN 2 in diesem Netz, dort leuchtet aber keine Link-Lampe.*Standardroute/);
    expect(why(run(noLan, cable('router', 'net')))).toMatch(/Router hat zwar LAN 2 .*Verbindung zum Internet gibt es auch nicht/);
    expect(why(run(done, cable('server', 'sw2')))).toMatch(/Server hat diese Adresse, liegt aber nicht in derselben Broadcast-Domäne \(Kabel/);
  });

  it('private and unknown public addresses get lost behind the provider', () => {
    const { state, pc } = two();
    expect(runCommand(state, pc, 'ping 10.1.1.1').note).toMatch(/keine öffentliche Adresse/);
    expect(lines(state, pc, 'ping 172.32.0.9')).toMatch(/Zeitüberschreitung/);
    expect(runCommand(state, pc, 'ping 172.32.0.9').note).toMatch(/gibt es kein Gerät/);
    expect(lines(state, pc, 'tracert 9.9.9.9')).toMatch(/192\.168\.1\.1\n.*198\.51\.100\.1\n.*9\.9\.9\.9/);
  });

  it('no ping from the internet or to a switch', () => {
    const { state, pc } = two();
    expect(pingNodes(state, 'net', pc).kind).toBe('none');
    const { state: s2, sw, ids: [a] } = office('pc');
    expect(pingNodes(s2, a, sw)).toMatchObject({ ok: false, kind: 'none' });
  });
});

describe('VLAN', () => {
  function split() {
    const o = office('pc', 'pc', 'pc');
    const [a, b, c] = o.ids;
    return { ...o, a, b, c, state: run(o.state, ip(a, '192.168.1.10'), ip(b, '192.168.1.20'), ip(c, '192.168.1.30'), vlan(o.sw, 1, 10), vlan(o.sw, 2, 10), vlan(o.sw, 3, 20)) };
  }

  it('separates ports of different VLANs', () => {
    const { state, a, b, c } = split();
    expect(pingNodes(state, a, b).ok).toBe(true);
    expect(pingNodes(state, a, c)).toMatchObject({ kind: 'unreach', ok: false });
    expect(pingNodes(state, a, c).why).toMatch(/Broadcast-Domäne/);
  });

  it('router on a stick: one tagged interface per VLAN', () => {
    const { state, sw, a, c } = split();
    let s = run(state, trunk(sw, 0), { type: 'subif', node: 'router', port: 0, vlan: 10 }, { type: 'subif', node: 'router', port: 0, vlan: 20 }, iface(0, ''), iface(2, '10.0.10.1'), iface(3, '10.0.20.1'),
      ip(a, '10.0.10.5', 24, '10.0.10.1'), ip(c, '10.0.20.5', 24, '10.0.20.1'));
    expect(pingNodes(s, a, c)).toMatchObject({ ok: true, there: [a, sw, 'router', sw, c] });
    s = run(s, vlan(sw, 0, 10)); // access port: untagged frames find no interface
    expect(pingNodes(s, a, c).ok).toBe(false);
  });

  it('trunk between switches carries all VLANs, one-sided trunk drops tagged frames', () => {
    const { state: one, sw, a, c } = split();
    let state = run(one, add('switch', 0, 1), add('pc', 0, 3), add('pc', 1, 3));
    const [s2, d, e] = state.nodes.slice(-3).map((n) => n.id);
    state = run(state, plug(sw, s2), plug(d, s2), plug(e, s2), ip(d, '192.168.1.40'), ip(e, '192.168.1.50'), vlan(s2, 1, 10), vlan(s2, 2, 20), trunk(sw, 4));
    expect(problems(state).some((p) => p.id.startsWith('trunk-'))).toBe(true);
    expect(pingNodes(state, a, d).ok).toBe(false);
    state = run(state, trunk(s2, 0));
    expect(pingNodes(state, a, d).ok).toBe(true);
    expect(pingNodes(state, c, e).ok).toBe(true);
    expect(pingNodes(state, a, e).ok).toBe(false);
  });

  it('a PC on a trunk only sees VLAN 1', () => {
    const { state, sw, a, b } = split();
    const s = run(state, trunk(sw, 1));
    expect(pingNodes(s, a, b).ok).toBe(false);
    expect(problems(s).map((p) => p.id)).toContain(`access-${a}`);
  });

  it('switches in a circle do not hang the simulation', () => {
    let state = run(bench(), add('switch', 0, 1), add('switch', 1, 1), add('switch', 2, 1));
    const [x, y, z] = state.nodes.slice(-3).map((n) => n.id);
    state = run(state, plug(x, y), plug(y, z), plug(z, x));
    expect(problems(state).filter((p) => p.id.startsWith('loop-'))).toHaveLength(1);
  });
});

describe('DHCP', () => {
  it('gives free addresses with mask, gateway and DNS', () => {
    const { state, ids: [a, b] } = office('pc', 'pc');
    expect(addressOf(state, a)).toMatchObject({ ip: '192.168.1.100', prefix: 24, gw: '192.168.1.1', dns: '9.9.9.9', via: 'dhcp' });
    expect(addressOf(state, b).ip).toBe('192.168.1.101');
    expect(addressOf(run(state, ip(b, '192.168.1.100')), a).ip).toBe('192.168.1.101'); // taken address is skipped
  });

  it('a gateway handed out by DHCP that is the own address: not the PC is to blame', () => {
    const { state, ids: [a, b] } = office('pc', 'pc');
    const bad = run(state, iface(0, '192.168.1.1', 24, { ...pool('192.168.1.100', '192.168.1.150'), gw: '192.168.1.100' }));
    expect(addressOf(bad, a)).toMatchObject({ ip: '192.168.1.100', gw: '192.168.1.100', via: 'dhcp' });
    for (const why of [pingNodes(bad, a, 'net').why, problems(bad).find((p) => p.id === `gw-${a}`).why]) {
      expect(why).toMatch(/kommen vom DHCP-Server, dort musst du sie ändern/);
      expect(why).not.toMatch(/sich selbst/);
    }
    expect(pingNodes(bad, a, b).ok).toBe(true); // in the own network nobody needs the gateway
  });

  it('exhausted range, service off and other VLAN: 169.254.x.x', () => {
    const { state, sw, ids: [a, b] } = office('pc', 'pc');
    const small = run(state, iface(0, '192.168.1.1', 24, pool('192.168.1.100', '192.168.1.100')));
    expect(addressOf(small, a).ip).toBe('192.168.1.100');
    expect(addressOf(small, b).via).toBe('apipa');
    expect(problems(small).find((p) => p.id === `apipa-${b}`).why).toMatch(/keine Adresse mehr frei/);
    expect(runCommand(small, b, 'nslookup www.beispiel.de').note).toMatch(/keine Adresse mehr frei/);
    const off = run(state, iface(0, '192.168.1.1'));
    const n = toNum(addressOf(off, a).ip);
    expect(n >= toNum('169.254.1.0') && n <= toNum('169.254.254.255')).toBe(true);
    expect(lines(off, a, 'ipconfig')).toMatch(/ {3}IPv4-Adresse \(Auto\. Konfiguration\): 169\.254\..*\n.*255\.255\.0\.0/);
    expect(lines(off, a, 'ipconfig /renew')).toMatch(/keine Verbindung mit dem DHCP-Server/);
    expect(pingNodes(off, a, b).ok).toBe(true); // link-local neighbours reach each other
    expect(pingNodes(off, a, 'net').kind).toBe('general');
    expect(addressOf(run(state, vlan(sw, 1, 20)), a).via).toBe('apipa');
  });

  it('a range that no longer fits the server address gives nothing', () => {
    const { state, ids: [srv, pc] } = office('server', 'pc');
    const s = run(state, iface(0, '192.168.1.1'), ip(srv, '192.168.1.5'), { type: 'pool', node: srv, pool: pool('192.168.1.50', '192.168.1.60', { gw: '192.168.1.1' }) });
    expect(addressOf(s, pc)).toMatchObject({ ip: '192.168.1.50', gw: '192.168.1.1' });
    const moved = run(s, ip(srv, '192.168.7.5'));
    expect(addressOf(moved, pc).via).toBe('apipa');
    expect(problems(moved).some((p) => p.id.startsWith('pool-'))).toBe(true);
  });
});

describe('DNS and console', () => {
  function named() {
    const { state, ids: [srv, pc, printer] } = office('server', 'pc', 'printer');
    return { srv, pc, printer, state: run(state, ip(srv, '192.168.1.5', 24, '192.168.1.1'), { type: 'dns', node: srv, on: true }, { type: 'record', node: srv, name: 'drucker.test', ip: '192.168.1.9' }, ip(printer, '192.168.1.9'), ip(pc, '192.168.1.20', 24, '192.168.1.1', '192.168.1.5')) };
  }

  it('answers own names and asks the internet for others', () => {
    const { state, pc } = named();
    expect(lines(state, pc, 'nslookup drucker.test')).toBe('Server:  UnKnown\nAddress:  192.168.1.5\n\nName:    drucker.test\nAddress:  192.168.1.9');
    expect(lines(state, pc, 'nslookup www.beispiel.de')).toMatch(/Nicht autorisierende Antwort:\nName: {4}www\.beispiel\.de\nAddress: {2}203\.0\.113\.10/);
    expect(lines(state, pc, 'ping DRUCKER.test')).toMatch(/\[192\.168\.1\.9\][\s\S]*TTL=64/);
    expect(lines(state, pc, 'nslookup gibtsnicht.test')).toMatch(/Non-existent domain/);
    expect(lines(state, pc, 'nslookup drucker.test 9.9.9.9')).toMatch(/Non-existent domain/);
  });

  it('IP works, name does not: wrong DNS server', () => {
    const { state, pc } = named();
    const wrong = run(state, ip(pc, '192.168.1.20', 24, '192.168.1.1', '192.168.1.9'));
    expect(lines(wrong, pc, 'ping 9.9.9.9')).toMatch(/Empfangen = 4/);
    expect(lines(wrong, pc, 'ping www.beispiel.de')).toBe('Ping-Anforderung konnte Host "www.beispiel.de" nicht finden. Überprüfen Sie den Namen, und versuchen Sie es erneut.');
    expect(lines(wrong, pc, 'nslookup www.beispiel.de')).toMatch(/DNS request timed out/);
    expect(lines(wrong, pc, 'tracert www.beispiel.de')).toMatch(/konnte nicht aufgelöst werden/);
    const dead = run(state, ip(pc, '192.168.1.20', 24, '192.168.1.1', '192.168.1.222'));
    expect(runCommand(dead, pc, 'nslookup www.beispiel.de').note).toMatch(/^Der eingetragene DNS-Server 192\.168\.1\.222 /);
    expect(runCommand(state, pc, 'nslookup www.beispiel.de 192.168.1.222').note).toMatch(/^Der gefragte DNS-Server 192\.168\.1\.222 /);
  });

  it('server without a gateway only knows its own names', () => {
    const { state, srv, pc } = named();
    const s = run(state, ip(srv, '192.168.1.5'));
    expect(lines(s, pc, 'nslookup drucker.test')).toMatch(/192\.168\.1\.9/);
    expect(lines(s, pc, 'nslookup www.beispiel.de')).toMatch(/Server failed/);
    // It answers for its own domain itself, so it knows that the name does not exist.
    expect(lines(s, pc, 'nslookup gibtesnicht.firma.internal')).toMatch(/Non-existent domain/);
    expect(runCommand(s, pc, 'nslookup gibtesnicht.firma.internal').note).toBe('Der DNS-Server 192.168.1.5 hat keinen Eintrag für gibtesnicht.firma.internal.');
    expect(lines(s, pc, 'nslookup firma.internal')).toMatch(/Non-existent domain/); // its own zone, also without internet
  });

  it('nslookup finds the name for 9.9.9.9 and none for other addresses', () => {
    const { state, pc } = named();
    expect(lines(state, pc, 'nslookup 9.9.9.9')).toBe('Server:  UnKnown\nAddress:  192.168.1.5\n\nName:    dns9.quad9.net\nAddress:  9.9.9.9');
    const other = runCommand(state, pc, 'nslookup 192.168.1.9');
    expect(other.lines.join('\n')).toMatch(/192\.168\.1\.9 wurde von UnKnown nicht gefunden: Non-existent domain/);
    expect(other.where).toMatch(/zu dieser IP-Adresse aber keinen Namen/);
    expect(runCommand(run(state, ip(pc, '192.168.1.20')), pc, 'nslookup 9.9.9.9').note).toMatch(/Niemand sucht den Namen zu 9\.9\.9\.9\.$/);
  });

  it('survives any input', () => {
    const { state, pc, printer } = named();
    for (const c of ['', '   ', 'cls', 'help', 'ping', 'ping a b', 'nslookup', 'nslookup a b c', 'nslookup a b', 'ipconfig /x', 'format c:', '__proto__', 'ping __proto__', 'ping 300.1.1.1', 'x'.repeat(5000), null, undefined, 5]) {
      expect(Array.isArray(runCommand(state, pc, c).lines), String(c)).toBe(true);
    }
    expect(lines(state, pc, 'format c:')).toMatch(/entweder falsch geschrieben/);
    expect(runCommand(state, printer, 'ping 9.9.9.9').lines).toEqual([]);
    expect(runCommand(state, 'nix', 'ping 9.9.9.9').lines).toEqual([]);
  });

  it('offers the gateway, devices and names as targets', () => {
    const { state, pc } = named();
    expect(consoleTargets(state, pc).map((t) => t.value)).toEqual(['192.168.1.1', '192.168.1.5', '192.168.1.9', '9.9.9.9', 'drucker.test', 'www.beispiel.de']);
  });
});

describe('impossible actions', () => {
  it('returns the same state and never throws', () => {
    const { state, sw, ids: [srv, pc] } = office('server', 'pc');
    const junk = [null, undefined, NaN, '', '__proto__', 'x', -1, 1.5, 99, Infinity, {}, [], true];
    const list = [null, undefined, 5, 'x', [], {}];
    for (const v of junk) {
      list.push(
        { type: v }, { type: 'add', kind: v, x: 0, y: 1 }, { type: 'add', kind: 'pc', x: v, y: 1 }, { type: 'remove', node: v }, { type: 'move', node: v, x: 0, y: 1 }, { type: 'move', node: pc, x: v, y: v },
        { type: 'connect', a: v, b: sw }, { type: 'disconnect', cable: v }, ip(v, '1.2.3.4'), ip(pc, v), { ...ip(pc, '192.168.1.9'), prefix: v }, { ...ip(pc, '192.168.1.9'), gw: v === '' ? 'x' : v }, vlan(sw, v, 10), vlan(sw, 1, v === 99 ? 4095 : v),
        { type: 'iface', node: 'router', i: v, ip: '10.0.0.1', prefix: 24, pool: pool() }, { type: 'iface', node: 'router', i: 0, ip: '10.0.0.1', prefix: 24, pool: v }, { type: 'subif', node: 'router', port: v, vlan: 10 }, { type: 'subif', node: 'router', port: 0, vlan: v === 99 ? 1 : v },
        { type: 'subdel', node: 'router', i: v }, { type: 'pool', node: srv, pool: v }, { type: 'dns', node: srv, on: v === true ? null : v }, { type: 'record', node: srv, name: v === 'x' ? null : v, ip: '1.2.3.4' }, { type: 'record', node: srv, name: 'a', ip: v === '' ? 'x' : v },
      );
    }
    for (const a of list) expect(lab.apply(state, a) === state, JSON.stringify(a)).toBe(true);
    // Refused like in Windows: network and broadcast address, range outside the network
    for (const a of [ip(pc, '192.168.1.0'), ip(pc, '192.168.1.255'), iface(0, '192.168.1.0'), iface(0, '192.168.1.1', 24, pool('10.0.0.1', '10.0.0.9')), { type: 'subdel', node: 'router', i: 0 }, vlan(sw, 1, 1), add('pc', 1, 1), add('pc', 3, 0), add('pc', 0, 5)]) {
      expect(lab.apply(state, a) === state, JSON.stringify(a)).toBe(true);
    }
  });

  it('one interface for each VLAN and port of the router', () => {
    const { state, solution } = lab.create(task('stick'), 3);
    const sub = solution.find((a) => a.type === 'subif');
    const one = run(state, sub);
    expect(lab.apply(one, sub)).toBe(one);
    expect(nodeById(run(one, { ...sub, port: 1 }), 'router').ifs).toHaveLength(nodeById(one, 'router').ifs.length + 1);
  });

  it('devices of an order stay on the table, own ones can go', () => {
    const { state } = lab.create(task('start'), 3);
    expect(lab.apply(state, { type: 'remove', node: 'pc1' })).toBe(state);
    const { state: mine, ids: [pc] } = office('pc');
    const gone = run(mine, { type: 'remove', node: pc });
    expect(cablesOf(gone, pc)).toEqual([]);
    expect(nodeById(gone, pc)).toBeNull();
  });
});

describe('orders: other solutions count, lookalikes do not', () => {
  it('two subnets: with the PCs in place but the router untouched the message does not name the prefix', () => {
    const t = task('teilnetze');
    for (let seed = 1; seed <= 60; seed += 1) {
      const m = lab.create(t, seed);
      const at = (n) => m.vars.net.replace(/\d+$/, String(n));
      const s = run(m.state, ip('pc1', at(10)), ip('pc2', at(200)));
      const all = visibleStatus(lab, t, { ...m, start: m.state, state: s }, false).map((x) => `${x.text} ${x.why}`).join('\n');
      expect(all).toMatch(/PC .+ liegt noch nicht im ersten Teilnetz mit der passenden Maske\./);
      expect(all).not.toContain(`/${m.vars.prefix}`);
    }
  });

  const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);
  const each = (scene, fn) => { const t = tasks.find((x) => x.scene === scene && x.mode === 'reparieren') ?? task(scene); for (const seed of SEEDS) fn(lab.create(t, seed), t, seed); };
  const cfg = (state, id, change) => ({ type: 'ip', node: id, ...nodeById(state, id).cfg, dhcp: false, ...change });

  it('every finished order is free of other problems, faults show only complaints', () => {
    for (const t of tasks.filter((x) => x.mode !== 'frei')) {
      for (const seed of SEEDS) {
        const m = lab.create(t, seed);
        const end = m.solution.reduce(lab.apply, m.state);
        expect(problems(end), `${t.id} ${seed}`).toEqual([]);
        if (t.mode === 'reparieren') expect(lab.status(m.state, t, m.vars).every((s) => s.id.startsWith('goal-')), `${t.id} ${seed}`).toBe(true);
      }
    }
    for (const t of tasks.filter((x) => x.mode === 'frei')) expect(problems(lab.create(t, 4).state)).toEqual([]);
  });

  it('first order: any address of the network works, one of another network does not', () => {
    each('start', ({ state, vars }, t) => {
      const wired = run(state, plug('sw', 'pc2'));
      const base = vars.ip1.replace(/\d+$/, '');
      const ping = { type: 'ping', a: 'pc1', b: 'pc2' };
      expect(solvedIn(run(wired, ip('pc2', `${base}200`), ping), t, vars)).toBe(true);
      expect(solvedIn(lab.apply(run(wired, ip('pc2', vars.ip1)), ping), t, vars)).toBe(false);
      expect(solvedIn(lab.apply(run(wired, ip('pc2', '172.20.0.5')), ping), t, vars)).toBe(false);
    });
  });

  it('first order: solved by a ping that was sent and answered, not by the settings alone', () => {
    each('start', ({ state, vars, solution }, t) => {
      const ping = { type: 'ping', a: 'pc1', b: 'pc2' };
      expect(lab.apply(state, ping)).toBe(state); // no answer yet
      const ready = run(state, ...solution.slice(0, -1));
      expect(lab.goals(ready, t, vars).filter((g) => !g.ok).map((g) => g.id)).toEqual(['ping']);
      expect(lab.apply(ready, { type: 'ping', a: 'pc1', b: 'sw' })).toBe(ready);
      const done = run(ready, ping);
      expect(solvedIn(done, t, vars)).toBe(true);
      expect(lab.apply(done, ping)).toBe(done);
      expect(solvedIn(run(done, { type: 'disconnect', cable: cablesOf(done, 'pc2')[0].id }), t, vars)).toBe(false);
      expect(runCommand(ready, 'pc2', `ping ${vars.ip1}`).answered).toBe('pc1');
      expect(runCommand(ready, 'pc2', 'ping 172.20.0.5').answered).toBeNull();
    });
    // Orders without that goal do not collect pings.
    const other = lab.create(task('neu'), 3);
    const end = run(other.state, ...other.solution);
    expect(lab.apply(end, { type: 'ping', a: 'pc2', b: 'printer' })).toBe(end);
  });

  it('new PC: an address from DHCP is not the fixed one of the order', () => {
    each('neu', ({ state, vars }, t) => {
      const at = (n) => vars.gw.replace(/\d+$/, String(n));
      const s = run(state, { type: 'pool', node: 'server', pool: pool(at(200), at(210), { gw: vars.gw, dns: vars.dns }) }, { type: 'ip', node: 'pc2', dhcp: true });
      expect(addressOf(s, 'pc2').via).toBe('dhcp');
      expect(lab.goals(s, t, vars).filter((g) => !g.ok).map((g) => g.id)).toEqual(['local']);
    });
  });

  it('wrong DNS server: 9.9.9.9 is not enough, internal names are missing', () => {
    each('dns', ({ state, solution: [fix], vars }, t) => {
      expect(solvedIn(run(state, { ...fix, dns: '9.9.9.9' }), t, vars)).toBe(false);
    });
  });

  it('wrong mask: /24 seems to work but does not follow the network plan', () => {
    each('maske', ({ state, solution: [fix], vars }, t) => {
      const s = run(state, { ...fix, prefix: 24 });
      expect(pingNodes(s, fix.node, 'server').ok).toBe(true);
      expect(solvedIn(s, t, vars)).toBe(false);
    });
  });

  it('double address: any free address, not the one of the server', () => {
    each('doppelt', ({ state, solution: [fix], vars }, t) => {
      expect(solvedIn(run(state, { ...fix, ip: fix.ip.replace(/\d+$/, '199') }), t, vars)).toBe(true);
      expect(solvedIn(run(state, { ...fix, ip: nodeById(state, 'server').cfg.ip }), t, vars)).toBe(false);
    });
  });

  it('wrong VLAN: moving the whole company into the other VLAN works too', () => {
    each('vlan', ({ state, vars }, t) => {
      const all = nodeById(state, 'sw').ports.reduce((s, p, i) => (p.vlan === vars.wrong ? s : run(s, vlan('sw', i, vars.wrong))), state);
      expect(solvedIn(all, t, vars)).toBe(true);
    });
  });

  it('DHCP down: fixed addresses are no solution, a range on the router is', () => {
    each('dhcp', ({ state, vars }, t) => {
      const srv = nodeById(state, 'server').cfg;
      const at = (n) => srv.ip.replace(/\d+$/, String(n));
      const fixed = ['pc1', 'pc2', 'pc3'].reduce((s, id, i) => run(s, ip(id, at(231 + i), 24, srv.gw, srv.ip)), state);
      expect(solvedIn(fixed, t, vars)).toBe(false);
      const { pool: old } = nodeById(state, 'server');
      const byRouter = run(state, ...(old.on ? [{ type: 'pool', node: 'server', pool: { ...old, on: false } }] : []), iface(0, srv.gw, 24, pool(at(231), at(240), { dns: srv.ip })));
      expect(solvedIn(byRouter, t, vars)).toBe(true);
    });
  });

  it('old DNS entry: the printer may also move back to the old address', () => {
    each('eintrag', ({ state, vars }, t) => {
      expect(solvedIn(run(state, cfg(state, 'printer', { ip: vars.old })), t, vars)).toBe(true);
    });
  });

  it('guests: other IP addresses without a VLAN do not count as separated', () => {
    each('gaeste', ({ state, vars }, t) => {
      const s = run(state, ip('g1', '172.20.0.1'), ip('g2', '172.20.0.2'));
      expect(lab.goals(s, t, vars).find((g) => g.id === 'apart').ok).toBe(false);
    });
  });

  it('subnets: a size larger than needed does not count', () => {
    each('teilnetze', ({ state, solution, vars }, t) => {
      expect(2 ** (32 - vars.prefix) - 2).toBeGreaterThanOrEqual(vars.hosts);
      expect(2 ** (31 - vars.prefix) - 2).toBeLessThan(vars.hosts);
      const wide = solution.reduce((s, a) => lab.apply(s, { ...a, prefix: vars.prefix - 1 }), state);
      expect(solvedIn(wide, t, vars)).toBe(false);
    });
  });

  it('DHCP order: a range with the printer or one address too few is refused', () => {
    const t = tasks.find((x) => x.id === 'netz-b3');
    for (const seed of SEEDS) {
      const { state, solution, vars } = lab.create(t, seed);
      const wired = run(state, ...solution.slice(0, -1));
      const last = solution.at(-1);
      const at = (n) => vars.gw.replace(/\d+$/, String(n));
      const goal = (from, to) => lab.goals(run(wired, { ...last, pool: { ...last.pool, from: at(from), to: at(to) } }), t, vars).find((g) => g.id === 'pool').ok;
      expect(goal(100, 100 + vars.min - 1)).toBe(true);
      expect(goal(100, 100 + vars.min - 2)).toBe(false);
      expect(goal(2, 200)).toBe(false);
    }
  });

  it('two floors: the link in the guest VLAN only turns the problem around', () => {
    each('trunk', ({ state, vars }, t) => {
      expect(solvedIn(run(state, vlan('sw1', 0, vars.vb), vlan('sw2', 0, vars.vb)), t, vars)).toBe(false);
      expect(solvedIn(run(state, trunk('sw1', 0)), t, vars)).toBe(false);
      const other = run(state, trunk('sw1', 0), trunk('sw2', 0), vlan('sw1', 2, 99), vlan('sw2', 2, 99));
      expect(pingNodes(other, 'tel1', 'tel2').ok).toBe(true);
      expect(lab.goals(other, t, vars).filter((g) => !g.ok).map((g) => g.id)).toEqual(['guest']); // not the VLAN of the order
      expect(lab.status(other, t, vars).some((x) => x.kind === 'bad')).toBe(true);
      const flat = ['sw1', 'sw2'].reduce((s, id) => [0, 1, 2].reduce((x, i) => lab.apply(x, vlan(id, i, 1)), s), state);
      expect(solvedIn(flat, t, vars)).toBe(false); // everything in one VLAN: not separated
    });
  });

  it('breaking something new in a repair order is explained', () => {
    const t = task('kabel');
    const { state, vars } = lab.create(t, 2);
    const cable = cablesOf(state, 'server')[0].id;
    const list = lab.status(run(state, { type: 'disconnect', cable }), t, vars);
    expect(list.find((s) => s.id === 'link-server').why).toMatch(/kein Kabel/);
  });
});

describe('expert review: special cases of the simulation', () => {
  it('loopback answers without a cable and an address, the own address does not', () => {
    const state = run(bench(), add('pc', 0, 1), add('pc', 1, 1));
    const [a, b] = state.nodes.slice(-2).map((n) => n.id);
    for (const t of ['127.0.0.1', 'localhost', '127.5.5.5']) expect(lines(state, a, `ping ${t}`), t).toMatch(/TTL=128[\s\S]*Empfangen = 4/);
    expect(lines(state, a, 'tracert 127.0.0.1')).toMatch(/beendet/);
    expect(lines(run(state, ip(b, '192.168.1.20')), b, 'ping 192.168.1.20')).toMatch(/Allgemeiner Fehler/);
  });

  it('overlapping router interfaces are reported and explained', () => {
    let state = run(bench(), add('pc', 0, 1), add('pc', 2, 1));
    const [a, b] = state.nodes.slice(-2).map((n) => n.id);
    state = run(state, plug('router', a), plug('router', b), ip(a, '192.168.1.10', 24, '192.168.1.1'), ip(b, '192.168.1.20', 24, '192.168.1.2'), iface(1, '192.168.1.2'));
    expect(problems(state).find((p) => p.id.startsWith('lan-')).text).toBe('LAN 1 und LAN 2 am Router überschneiden sich.');
    expect(pingNodes(state, 'router', b).why).toMatch(/LAN 1 und LAN 2 am Router liegen im selben Netz/);
    // /16 on LAN 2 contains LAN 1 as well, a different network does not
    expect(problems(run(state, iface(1, '192.168.7.1', 16))).some((p) => p.id.startsWith('lan-'))).toBe(true);
    expect(problems(run(state, iface(1, '192.168.7.1'))).some((p) => p.id.startsWith('lan-'))).toBe(false);
    // Same address on both sides: the answer from outside goes to LAN 1, the PC at LAN 2 gets nothing.
    const twins = run(state, ip(b, '192.168.1.10', 24, '192.168.1.2'));
    expect(pingNodes(twins, a, 'net').ok).toBe(true);
    expect(pingNodes(twins, b, 'net')).toMatchObject({ ok: false, kind: 'timeout' });
    expect(pingNodes(twins, b, 'net').where).toMatch(/die Antwort landet bei PC 1/);
  });

  it('router with the address of the DNS server: names are found at times, the reason is the conflict', () => {
    const t = tasks.find((x) => x.id === 'netz-r1');
    const { state, solution } = lab.create(t, 5);
    const done = run(state, ...solution);
    const server = addressOf(done, 'server');
    const s = run(done, iface(0, server.ip, server.prefix));
    expect(pingNodes(s, 'pc1', 'server').kind).toBe('flaky');
    const { note } = runCommand(s, 'pc1', 'nslookup www.beispiel.de');
    expect(note).toMatch(/antwortet nicht zuverlässig.*gibt es doppelt/);
    // Two PCs with one address: the server is reached at times, the name is still looked up.
    const twin = run(done, ip('pc2', addressOf(done, 'pc1').ip, server.prefix, server.gw, server.ip));
    expect(pingNodes(twin, 'pc1', 'server').kind).toBe('flaky');
    expect(runCommand(twin, 'pc1', 'nslookup www.beispiel.de').lines.join(' ')).not.toMatch(/timed out/);
  });

  it('a double address answers at times only if one of the two can answer', () => {
    // Router LAN 2 172.16.5.1, two servers with the same address there, asked from LAN 1
    const { state: base, ids: [pc] } = office('pc');
    let state = run(base, add('switch', 2, 1), add('server', 1, 3), add('server', 2, 3));
    const [sw2, s1, s2] = state.nodes.slice(-3).map((n) => n.id);
    state = run(state, plug('router', sw2), plug(s1, sw2), plug(s2, sw2), iface(1, '172.16.5.1'), ip(s1, '172.16.5.9'), ip(s2, '172.16.5.9'));
    expect(pingNodes(state, pc, s1).kind).toBe('timeout'); // neither has a gateway
    for (const s of [s1, s2]) expect(pingNodes(run(state, ip(s, '172.16.5.9', 24, '172.16.5.1')), pc, s1).kind).toBe('flaky');
  });

  it('DHCP: a second server helps out when the first one is full', () => {
    const { state, ids: [srv, a, b] } = office('server', 'pc', 'pc');
    const s = run(state, iface(0, '192.168.1.1', 24, pool('192.168.1.100', '192.168.1.100')), ip(srv, '192.168.1.5'), { type: 'pool', node: srv, pool: pool('192.168.1.50', '192.168.1.60') });
    // Whichever server answers first: both PCs get an address of a range, none twice.
    const got = [a, b].map((id) => addressOf(s, id));
    expect(got.every((x) => x.via === 'dhcp')).toBe(true);
    expect(got.map((x) => x.ip)).toEqual(['192.168.1.100', '192.168.1.50']);
  });

  it('DHCP: a server that is itself on DHCP hands out nothing and says why', () => {
    const { state, ids: [srv, pc] } = office('server', 'pc');
    const s = run(state, iface(0, '192.168.1.1'), ip(srv, '192.168.1.5'), { type: 'pool', node: srv, pool: pool('192.168.1.50', '192.168.1.60') }, { type: 'ip', node: srv, dhcp: true });
    expect(addressOf(s, pc).via).toBe('apipa');
    expect(problems(s).find((p) => p.id.startsWith('pool-')).why).toMatch(/selbst eine feste IP-Adresse/);
  });

  it('switches in a circle: a loop only if one VLAN goes all the way round', () => {
    let state = run(bench(), add('switch', 0, 1), add('switch', 1, 1), add('switch', 2, 1), add('pc', 0, 2), add('pc', 2, 2));
    const [x, y, z, a, b] = state.nodes.slice(-5).map((n) => n.id);
    state = run(state, plug(x, y), plug(y, z), plug(z, x), plug(a, x), plug(b, z), ip(a, '10.0.0.1'), ip(b, '10.0.0.2'));
    const loops = (s) => problems(s).filter((p) => p.id.startsWith('loop-')).length;
    expect([loops(state), pingNodes(state, a, b).ok]).toEqual([1, true]);
    const cut = run(state, { type: 'disconnect', cable: state.cables.find((c) => c.a.n === z && c.b.n === x).id });
    expect([loops(cut), pingNodes(cut, a, b).ok]).toEqual([0, true]); // the other way takes over
    // z–x (port 2 of z, port 2 of x) in VLAN 20: no VLAN has a circle any more
    const link = state.cables.find((c) => c.a.n === z && c.b.n === x);
    expect(loops(run(state, vlan(z, link.a.p, 20), vlan(x, link.b.p, 20)))).toBe(0);
    const trunks = state.cables.filter((c) => [x, y, z].includes(c.a.n) && [x, y, z].includes(c.b.n)).reduce((s, c) => run(s, trunk(c.a.n, c.a.p), trunk(c.b.n, c.b.p)), state);
    expect(loops(trunks)).toBe(1);
  });

  it('broadcast, network and reserved addresses are named as such', () => {
    const { state, ids: [pc] } = office('pc');
    expect(runCommand(state, pc, 'ping 192.168.1.255').note).toMatch(/Broadcastadresse/);
    expect(runCommand(state, pc, 'ping 192.168.1.0').note).toMatch(/Netzadresse/);
    for (const t of ['0.0.0.0', '224.0.0.1', '255.255.255.255']) expect(runCommand(state, pc, `ping ${t}`).note, t).toMatch(/reserviert/);
  });

  it('tracert shows the provider also when a second device has the same address', () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      const { state } = lab.create(tasks.find((x) => x.id === 'netz-r4'), seed);
      for (const n of state.nodes.filter((x) => x.kind === 'pc')) expect(lines(state, n.id, 'tracert 9.9.9.9'), `${seed} ${n.id}`).toContain('198.51.100.1');
    }
  });

  it('a PC without DNS server on the internet is no "all fine"', () => {
    const { state, solution } = lab.create(tasks.find((x) => x.id === 'netz-b2'), 5);
    const done = solution.reduce(lab.apply, state);
    const cfg = solution.find((a) => a.type === 'ip');
    const s = lab.apply(done, { ...cfg, dns: '' });
    const found = problems(s).filter((x) => x.id === `dns-${cfg.node}`);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: 'warn', text: expect.stringContaining('keine Namen') });
    expect(problems(lab.apply(done, { ...cfg, dns: '', gw: '' })).some((x) => x.id === `dns-${cfg.node}`)).toBe(false); // only a LAN: nothing is missing
  });

  it('the hop tracert shows at the provider answers a ping', () => {
    const { state, ids: [pc] } = office('pc');
    expect(lines(state, pc, 'ping 198.51.100.1')).toMatch(/Empfangen = 4/);
    expect(lines(state, pc, 'tracert 198.51.100.1').match(/198\.51\.100\.1/g)).toHaveLength(2); // heading and one hop
    expect(runCommand(state, pc, 'nslookup a.test 198.51.100.1').note).toBe('Unter 198.51.100.1 läuft kein DNS-Dienst.');
    expect(runCommand(state, pc, 'nslookup a.test 192.168.1.1').note).toMatch(/gehört zum Router/);
  });

  it('ping -n and -t, ipconfig /release', () => {
    const { state, ids: [pc, off] } = office('pc', 'pc');
    expect(lines(state, pc, 'ping -n 2 9.9.9.9')).toMatch(/Gesendet = 2, Empfangen = 2, Verloren = 0\n {4}\(0% Verlust\),/);
    expect(lines(state, pc, 'ping 192.168.7.7 -n 1')).toMatch(/Gesendet = 1, Empfangen = 0, Verloren = 1\n {4}\(100% Verlust\),/);
    for (const n of ['0', '21', 'x', '-1', '']) expect(lines(state, pc, `ping 9.9.9.9 -n ${n}`), n).toMatch(/Ungültiger Wert/);
    const endless = runCommand(state, pc, 'ping -t 9.9.9.9');
    expect(endless.lines.filter((l) => l.startsWith('Antwort'))).toHaveLength(8);
    expect(endless.where).toMatch(/Strg\+C/);
    expect(lines(state, pc, 'ping -t')).toMatch(/Syntax/);
    const twin = run(state, ip(pc, '192.168.1.30'), ip(off, '192.168.1.30'));
    expect(lines(twin, pc, 'ping -n 3 192.168.1.1')).toMatch(/Empfangen = 2, Verloren = 1\n {4}\(33% Verlust\)/);
    expect(lines(state, pc, 'ipconfig /release')).not.toMatch(/IPv4/);
    expect(runCommand(state, pc, 'ipconfig /release').note).toMatch(/renew/);
    expect(lines(twin, pc, 'ipconfig /release')).toMatch(/fehlgeschlagen/);
  });
});

describe('expert review: orders', () => {
  const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);
  const byId = (id) => tasks.find((t) => t.id === id);
  const done = (m) => m.solution.reduce(lab.apply, m.state);
  const reports = (state, t, vars) => lab.status(state, t, vars).filter((x) => x.kind === 'bad').map((x) => x.text);

  it('a wrong mask anywhere keeps an order open, and something says so', () => {
    for (const t of tasks.filter((x) => x.mode !== 'frei')) {
      for (const seed of SEEDS.slice(0, 12)) {
        const m = lab.create(t, seed);
        const end = done(m);
        for (const n of end.nodes.filter((x) => x.cfg && !x.cfg.dhcp && x.cfg.ip)) {
          for (const prefix of [8, 16, n.cfg.prefix - 1, n.cfg.prefix + 1]) {
            const s = lab.apply(end, ip(n.id, n.cfg.ip, prefix, n.cfg.gw, n.cfg.dns));
            if (s === end) continue; // refused: network or broadcast address
            const at = `${t.id} ${seed} ${n.name} /${prefix}`;
            const red = problems(s).some((p) => p.id.startsWith('mask-'));
            if (red) expect(solvedIn(s, t, m.vars), at).toBe(false);
            if (!solvedIn(s, t, m.vars)) expect(lab.status(s, t, m.vars).some((x) => x.kind !== 'ok') || t.mode === 'bauen', at).toBe(true);
          }
        }
      }
    }
  });

  it('first ping: the address of the other PC is no own one, also before the cable is in', () => {
    const t = byId('netz-b1');
    const m = lab.create(t, 77);
    const { vars } = m;
    const typed = (address) => lab.goals(run(m.state, ip('pc2', address)), t, vars).find((g) => g.id === 'addr').ok;
    expect(typed(vars.ip1)).toBe(false);
    expect(typed(vars.ip2)).toBe(true);
  });

  it('new PC and first ping: only the mask of the plan counts', () => {
    for (const id of ['netz-b1', 'netz-b2']) {
      for (const seed of SEEDS) {
        const m = lab.create(byId(id), seed);
        const at = m.solution.findLastIndex((a) => a.type === 'ip');
        const end = (prefix) => m.solution.map((a, i) => (i === at ? { ...a, prefix } : a)).reduce(lab.apply, m.state);
        expect(solvedIn(end(24), byId(id), m.vars)).toBe(true);
        for (const prefix of [8, 16, 23, 25, 26]) expect(solvedIn(end(prefix), byId(id), m.vars), `${id} ${seed} /${prefix}`).toBe(false);
      }
    }
  });

  it('two VLANs, one router cable: a second cable without a trunk does not count', () => {
    const t = byId('netz-b6');
    for (const seed of SEEDS) {
      const { state, vars, solution } = lab.create(t, seed);
      const { ip: g1 } = solution.find((a) => a.type === 'iface');
      const { ip: g2 } = solution.findLast((a) => a.type === 'iface');
      let s = run(state, add('switch', 0, 1));
      const extra = s.nodes.at(-1).id;
      s = run(s, { type: 'disconnect', cable: cablesOf(s, 'pc2')[0].id }, plug('pc2', extra), plug('router', extra), iface(0, g1), iface(1, g2), vlan('sw', 0, vars.va), vlan('sw', 1, vars.va), vlan(extra, 0, vars.vb), vlan(extra, 1, vars.vb));
      expect(pingNodes(s, 'pc1', 'pc2').ok).toBe(true);
      expect(lab.goals(s, t, vars).filter((g) => !g.ok).map((g) => g.id)).toEqual(['uplink']);
    }
  });

  it('goals of a repair order name neither the device nor the cause', () => {
    for (const id of ['netz-r1', 'netz-r2', 'netz-r3', 'netz-r4', 'netz-r5', 'netz-r8']) {
      const t = byId(id);
      for (const seed of SEEDS) {
        const { state, vars } = lab.create(t, seed);
        const text = lab.goals(state, t, vars).map((g) => g.text).join(' ');
        expect(text.includes(vars.pc), `${id} ${seed}`).toBe(false);
        expect(text).not.toMatch(/Maske|VLAN|Gateway|DNS|Kabel|doppelt/);
      }
    }
    expect(byId('netz-r5').brief).not.toMatch(/VLAN/);
  });

  it('reports follow what works by now', () => {
    for (const seed of SEEDS) {
      const r2 = byId('netz-r2');
      const m = lab.create(r2, seed);
      expect(reports(m.state, r2, m.vars)[0]).toMatch(/keine Internetseite/);
      const half = lab.apply(m.state, { ...m.solution[0], dns: '9.9.9.9' });
      expect(reports(half, r2, m.vars)).toEqual([expect.stringMatching(/„Server und Drucker gehen bei mir gerade nicht richtig\.“/)]);
      expect(lab.goals(half, r2, m.vars).map((g) => g.ok)).toEqual([true, false]);

      const r6 = byId('netz-r6');
      const d = lab.create(r6, seed);
      if (d.vars.off !== 'aus') continue;
      const { pool: good } = d.solution[0];
      const small = lab.apply(d.state, { type: 'pool', node: 'server', pool: { ...good, to: good.from } });
      const pcs = ['pc2', 'pc3'].map((id) => nodeById(small, id).name);
      expect(reports(small, r6, d.vars)[0]).toContain(`${pcs.join(' und ')} bekommen keine Adresse vom Server.`);
    }
  });
});

describe('rules that only show with unusual settings', () => {
  it('an access port drops tagged frames: a trunk at one end only carries nothing', () => {
    const t = tasks.find((x) => x.id === 'netz-r10');
    for (let seed = 1; seed <= 20; seed += 1) {
      const m = lab.create(t, seed);
      const half = lab.apply(m.state, m.solution[0]);
      for (const a of ['pc1', 'tel1']) for (const b of ['pc2', 'tel2']) expect(pingNodes(half, a, b), `${seed} ${a} ${b}`).toMatchObject({ ok: false, there: [a], back: [] }); // the question does not even arrive
      expect(lab.status(half, t, m.vars).map((x) => x.text).join(' ')).not.toMatch(/im selben Netz wie das Büro/);
    }
  });

  it('a router takes the most exact network when two of its networks contain the target', () => {
    let s = run(bench(), add('pc', 0, 2), add('pc', 2, 2));
    const [a, b] = s.nodes.slice(-2).map((n) => n.id);
    s = run(s, plug('router', a), plug('router', b), iface(0, '10.5.0.1', 8), iface(1, '10.1.1.1', 24), ip(a, '10.5.0.2', 24, '10.5.0.1'), ip(b, '10.1.1.10', 24, '10.1.1.1'));
    expect(pingNodes(s, a, b)).toMatchObject({ ok: true, there: [a, 'router', b] });
  });

  it('double gateway address: the way through the router works at times, whoever is found first', () => {
    const { state, ids: [a, twin], sw } = office('pc', 'pc');
    let s = run(state, ip(a, '192.168.1.10', 24, '192.168.1.1'), ip(twin, '192.168.1.1'));
    s = run(s, { type: 'disconnect', cable: cablesOf(s, 'router').find((c) => [c.a.n, c.b.n].includes(sw)).id });
    s = run(s, { type: 'disconnect', cable: cablesOf(s, twin)[0].id }, plug(twin, sw), plug('router', sw)); // twin on the first port
    expect(pingNodes(s, a, 'net').kind).toBe('flaky');
  });
});

describe('no message contradicts the network', () => {
  const WWW = 'www.beispiel.de';
  const NAMES = { Internet: ['net', WWW], Server: ['server', 'server.firma.internal'], Drucker: ['printer', 'drucker.firma.internal'] };

  /** What a user sees: 'ok', 'flaky' or 'dead', measured with the ping tool or, for a name, in the console. */
  const byIp = (s, from, to) => {
    const r = pingNodes(s, from, to);
    if (r.kind === 'flaky' && runCommand(s, from, `ping ${r.ip}`).answered) return 'dead'; // always another device answers
    return r.ok ? 'ok' : r.kind === 'flaky' ? 'flaky' : 'dead';
  };
  const byName = (s, from, [to, name]) => {
    const r = runCommand(s, from, `ping ${name}`);
    if (r.answered === to && /nicht zuverlässig|nur manchmal aufgelöst/.test(r.note)) return 'flaky'; // the ping itself is fine, the DNS server is not
    return r.answered === to ? 'ok' : r.lines.some((l) => l.includes('Empfangen = 2')) ? 'flaky' : 'dead';
  };
  const gone = (s, from, what) => what.every((k) => byIp(s, from, NAMES[k][0]) === 'dead' && byName(s, from, NAMES[k]) === 'dead');
  const bad = (s, from, k) => byName(s, from, NAMES[k]) !== 'ok';
  const flaky = (s, from) => s.nodes.some((n) => n.id !== from && n.kind !== 'switch' && byIp(s, from, n.id) === 'flaky');
  const list = (x) => x.split(/, | und /);
  const ALL = Object.keys(NAMES);

  /** Every sentence of a complaint with the test of its claim; `c` = { s, hurt, pcs, id(name), base }. */
  const CLAIMS = [
    [/Bei mir geht gar nichts\. Kein Drucker, kein Server, kein Internet\./, (c) => gone(c.s, c.hurt, ALL)],
    [/Bei mir öffnet sich keine Internetseite und der Drucker wird nicht gefunden\./, (c) => byName(c.s, c.hurt, NAMES.Internet) === 'dead' && !/Name:/.test(lines(c.s, c.hurt, 'nslookup drucker.firma.internal'))],
    [/Drucken geht, der Server auch\. Nur ins Internet komme ich nicht\./, (c) => !bad(c.s, c.hurt, 'Drucker') && !bad(c.s, c.hurt, 'Server') && gone(c.s, c.hurt, ['Internet'])],
    [/Mal geht das Netz, mal nicht\. Seit gestern Abend steht hier mein neuer PC\./, (c) => flaky(c.s, c.hurt)],
    [/Bei uns im Netz hakt es auch ständig\./, (c) => c.pcs.some((p) => p !== c.hurt && flaky(c.s, p))],
    [/Bei uns geht gerade auch nicht alles richtig\./, (c) => c.pcs.some((p) => p !== c.hurt && ALL.some((k) => bad(c.s, p, k)))],
    [/Seit dem Umzug an die neue Dose geht nichts mehr\. Das Kabel steckt und die Lampe leuchtet\./, (c) => gone(c.s, c.hurt, ALL) && addressOf(c.s, c.hurt).up],
    [/Den Drucker kann ich anpingen, aber Server und Internet sind weg\./, (c) => byIp(c.s, c.hurt, 'printer') === 'ok' && gone(c.s, c.hurt, ['Server', 'Internet'])],
    [/\(PC .*Der Server ist für mich tot\. Internet geht\./, (c) => byIp(c.s, 'pc1', 'server') === 'dead' && !bad(c.s, 'pc1', 'Internet')],
    [/Jetzt ist der Server bei mir auch weg!/, (c) => ['pc1', 'pc2'].every((p) => byIp(c.s, p, 'server') === 'dead')],
    [/Den Server erreiche ich gerade nicht richtig\./, (c) => byIp(c.s, 'pc2', 'server') !== 'ok'],
    [/„(.+) (?:geht|gehen) bei mir gerade nicht richtig\./, (c, m) => list(m[1]).every((k) => (c.base.server2 && k === 'Server' ? byIp(c.s, c.hurt, 'server') !== 'ok' : bad(c.s, c.hurt, k)))],
    [/Seit dem Neustart des Servers kommt keiner mehr ins Netz\./, (c) => c.pcs.every((p) => gone(c.s, p, ALL))],
    [/Zwei PCs laufen, nur (.+) bekommt keine Verbindung\./, (c, m) => c.pcs.every((p) => (p === c.id(m[1]) ? gone(c.s, p, ALL) : ALL.every((k) => !bad(c.s, p, k))))],
    [/„(.+) (?:bekommt|bekommen) keine Adresse vom Server\./, (c, m) => list(m[1]).every((x) => addressOf(c.s, c.id(x)).via !== 'dhcp')],
    [/Internet und Drucker gehen bei uns allen nicht\./, (c) => c.pcs.every((p) => gone(c.s, p, ['Internet', 'Drucker']))],
    [/Internet und Drucker gehen an (.+) nicht\./, (c, m) => gone(c.s, c.id(m[1]), ['Internet', 'Drucker'])],
    [/An (.+) geht gerade nicht alles richtig\./, (c, m) => list(m[1]).every((x) => ALL.some((k) => bad(c.s, c.id(x), k)))],
    [/Seit der Drucker umgezogen ist, klappt das Drucken nicht mehr\. Er ist aber an\./, (c) => c.pcs.every((p) => byName(c.s, p, NAMES.Drucker) === 'dead')],
    [/An (.+) klappt das Drucken gerade nicht richtig\./, (c, m) => list(m[1]).every((x) => bad(c.s, c.id(x), 'Drucker'))],
    [/Die Gäste-PCs im Erdgeschoss und im Obergeschoss finden sich nicht\./, (c) => byIp(c.s, 'tel1', 'tel2') === 'dead'],
    [/Jetzt sehen sich die Büro-PCs nicht mehr!/, (c) => byIp(c.s, 'pc1', 'pc2') === 'dead'],
    [/Verbindung zwischen den Gäste-PCs hakt ständig/, (c) => byIp(c.s, 'tel1', 'tel2') === 'flaky'],
    [/Verbindung zwischen den Büro-PCs hakt ständig/, (c) => byIp(c.s, 'pc1', 'pc2') === 'flaky'],
    [/Gäste hängen im selben Netz wie das Büro!/, (c) => ['pc1', 'pc2'].some((p) => ['tel1', 'tel2'].some((g) => sameLan(c.s, p, g)))],
    // Said about the start, where it was true (checked below): something of it is broken now.
    [/Bei mir ging es vorhin noch!/, (c) => c.pcs.some((p) => p !== c.hurt && ALL.some((k) => bad(c.s, p, k)))],
    [/Internet und Server gingen vorhin noch!/, (c) => c.pcs.some((p) => bad(c.s, p, 'Internet') || bad(c.s, p, 'Server'))],
    [/Internet und die Verbindung zwischen den PCs gingen vorhin noch!/, (c) => bad(c.s, 'pc2', 'Internet') || byIp(c.s, 'pc1', 'pc2') !== 'ok'],
    [/Bitte alles genau nach dem Netzplan einstellen\./, (c) => c.pcs.some((p) => { const a = addressOf(c.s, p); return a.prefix !== c.vars.prefix || a.ip === null || toIp(netOf(toNum(a.ip), a.prefix)) !== c.vars.net; })],
    [/Es passen noch nicht alle Einstellungen zusammen\./, (c) => !solvedIn(c.s, c.t, c.vars)],
    // Messages of the simulation itself
    [/^(.+) hat keine Netzwerkverbindung\. Die Link-Lampe ist aus\.$/, (c, m) => !addressOf(c.s, c.id(m[1])).up],
    [/^(.+) hat nur die Notadresse (169\.254\.\S+)\.$/, (c, m) => addressOf(c.s, c.id(m[1])).ip === m[2]],
    [/^(.+) erreicht keine anderen Netze\.$/, (c, m) => !c.s.nodes.some((n) => n.kind === 'internet') || byIp(c.s, c.id(m[1]), 'net') === 'dead'],
    [/^(.+) kann keine Namen auflösen\.$/, (c, m) => c.id(m[1]) === 'printer' || byName(c.s, c.id(m[1]), NAMES.Internet) === 'dead'],
    [/^Ins Internet kommen: (.+)\.$/, (c, m) => m[1].split(', ').every((x) => c.id(x) === 'printer' || !bad(c.s, c.id(x), 'Internet'))],
  ];

  /** Same broadcast domain, tested with two addresses of their own: they answer each other only without a router. */
  function sameLan(s, a, b) {
    const t = [[a, '172.31.255.1'], [b, '172.31.255.2']].reduce((x, [n, address]) => lab.apply(x, ip(n, address, 30)), s);
    return pingNodes(t, a, b).ok;
  }

  const random = (seed) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };

  /** A mistake or half a repair that a learner could make here. */
  function step(s, rnd, solution) {
    const any = (l) => l[Math.floor(rnd() * l.length)];
    const hosts = s.nodes.filter((n) => n.cfg);
    const n = any(hosts);
    const used = [...hosts.map((h) => h.cfg.ip), ...(nodeById(s, 'router')?.ifs ?? []).map((f) => f.ip)].filter(Boolean);
    const near = any(used)?.replace(/\d+$/, String(2 + Math.floor(rnd() * 250))) ?? '';
    const server = nodeById(s, 'server');
    const sw = any(s.nodes.filter((x) => x.kind === 'switch')) ?? { id: 'none' };
    const set = (change) => ({ type: 'ip', node: n.id, ...n.cfg, dhcp: false, ...change });
    return any([
      () => any(solution), () => any(solution),
      () => ({ type: 'disconnect', cable: any(s.cables)?.id }),
      () => plug(n.id, sw.id), () => plug(n.id, sw.id), () => plug('router', sw.id),
      () => set({ ip: any([...used, near]) }), () => set({ gw: any([...used, near, '']) }), () => set({ dns: any([...used, near, '', '9.9.9.9']) }),
      () => set({ prefix: any([16, 23, 24, 25, 26, 27, 28]) }), () => ({ type: 'ip', node: n.id, dhcp: true }),
      () => (used.length ? set({ ip: near, prefix: 24, gw: nodeById(s, 'router')?.ifs[0].ip ?? '', dns: server?.cfg.ip ?? '' }) : null),
      () => vlan(sw.id, Math.floor(rnd() * 5), any([1, 10, 20, 30, 40, 50, 99])), () => trunk(sw.id, Math.floor(rnd() * 5)),
      () => (server ? { type: 'pool', node: 'server', pool: { ...server.pool, on: rnd() < 0.5, to: any([server.pool.from, server.pool.to, near]) } } : null),
      () => (server?.dns.records.length ? { type: 'record', node: 'server', name: any(server.dns.records).name, ip: any([...used, near, '']) } : null),
      () => (server ? { type: 'dns', node: 'server', on: rnd() < 0.5 } : null),
    ])();
  }

  const walk = (t, seeds, visit) => {
    for (let seed = 1; seed <= seeds; seed += 1) {
      const m = lab.create(t, seed);
      const rnd = random(seed * 7919);
      visit(m.state, m, `${t.id} ${seed} start`);
      for (const from of [m.state, m.solution.reduce(lab.apply, m.state)]) {
        let s = from;
        const log = [from === m.state ? 'start' : 'solved'];
        for (let i = 0; i < 12; i += 1) {
          if (i % 4 === 0) s = from; // short ways keep near the order
          const a = step(s, rnd, m.solution);
          const next = lab.apply(s, a);
          if (next === s) continue;
          s = next;
          log.push(JSON.stringify(a));
          visit(s, m, `${t.id} ${seed} ${log.slice(-4).join(' ')}`);
        }
      }
    }
  };

  /** What works only once the built-in fault is gone: the fault is still there and still does harm. */
  function stillBroken(s) {
    const good = healed(s);
    const works = (x, from, to, name) => (name ? byName(x, from, [to, name]) : byIp(x, from, to)) === 'ok';
    const targets = [...s.nodes.filter((n) => n.kind !== 'switch').map((n) => [n.id]), ...Object.values(NAMES).filter(([id]) => nodeById(s, id))];
    return s.nodes.filter((n) => n.cfg).flatMap((n) => targets
      .filter(([to, name]) => to !== n.id && !(name && n.kind === 'printer') && !works(s, n.id, to, name) && works(good, n.id, to, name))
      .map(([to, name]) => `${n.id} → ${name ?? to}`));
  }

  /** Ways around a fault: a device gets another place, port or the settings of a neighbour. */
  function detour(s, rnd) {
    const any = (l) => l[Math.floor(rnd() * l.length)];
    const hosts = s.nodes.filter((n) => n.cfg);
    const [n, other] = [any(hosts), any(hosts)];
    const free = (address) => address.replace(/\d+$/, String(2 + Math.floor(rnd() * 250)));
    const c = any(hosts.filter((h) => h.cfg.ip))?.cfg;
    const sw = any(s.nodes.filter((x) => x.kind === 'switch'));
    const router = nodeById(s, 'router');
    const cable = cablesOf(s, n.id)[0];
    const move = [cable && { type: 'disconnect', cable: cable.id }, plug(n.id, sw.id)].filter(Boolean);
    const like = c && { type: 'ip', node: n.id, ...c, dhcp: false, ip: free(c.ip), gw: any([c.gw, other.cfg.gw, router?.ifs[0].ip ?? '']) };
    return any([
      () => [...move, like], () => [...move, like], () => [like], () => move,
      () => [{ type: 'ip', node: n.id, ...n.cfg, dhcp: false, gw: any([...(router?.ifs ?? []).map((f) => f.ip), '']) }],
      () => (c ? [{ type: 'ip', node: n.id, ...n.cfg, ip: c.ip }, { type: 'ip', node: other.id, ...other.cfg, ip: free(c.ip) }] : []),
      () => [vlan(sw.id, Math.floor(rnd() * 6), any(sw.ports).vlan)], () => sw.ports.map((_, i) => vlan(sw.id, i, any(sw.ports).vlan)),
      () => [trunk(sw.id, Math.floor(rnd() * 6))], () => sw.ports.slice(0, 6).map((_, i) => trunk(sw.id, i)),
      () => (router ? [iface(0, router.ifs[0].ip, router.ifs[0].prefix, pool(free(router.ifs[0].ip), router.ifs[0].ip.replace(/\d+$/, '250'), { dns: any(['9.9.9.9', nodeById(s, 'server')?.cfg.ip ?? '']) }))] : []),
      () => hosts.filter((h) => h.kind === 'pc').map((h) => ({ type: 'ip', node: h.id, ...h.cfg, dhcp: false, ...(c ? { dns: any([c.dns, '9.9.9.9']) } : {}) })),
    ])().filter(Boolean);
  }

  // What the learner has to work out in the building orders: { value: is it already in the state? }
  const inState = (value) => (s) => JSON.stringify(s).includes(`"${value}"`);
  const configs = (s) => s.nodes.flatMap((n) => [n.cfg, ...(n.ifs ?? [])]).filter(Boolean);
  const SOUGHT = {
    start: () => ({}),
    neu: (v) => ({ [v.free]: inState(v.free) }),
    dhcp: (v) => ({ [v.from]: inState(v.from), [v.to]: inState(v.to) }),
    gaeste: () => ({}),
    teilnetze(v) {
      const prefix = (s) => configs(s).some((c) => c.prefix === v.prefix);
      // Messages may name the network or broadcast address that follows from an address and mask the learner entered.
      const follows = (x) => (s) => inState(x)(s) || configs(s).some((c) => c.ip && [netOf, broadcastOf].some((f) => f(toNum(c.ip), c.prefix) === toNum(x)));
      return {
        [`/${v.prefix}`]: prefix, [v.mask]: prefix, [v.end1]: follows(v.end1), [v.net2]: follows(v.net2), [v.end2]: follows(v.end2),
        ...Object.fromEntries([v.gw1, v.gw2, v.host1, v.host2].map((x) => [x, inState(x)])),
      };
    },
    stick: () => ({}),
  };
  const names = (text, value) => new RegExp(`${value[0] === '/' ? '' : '(?<![\\d.])'}${value.replaceAll('.', '\\.')}(?!\\d|\\.\\d)`).test(text);

  it('building: every value of the solution stands in the brief or is on the list of what the learner works out', () => {
    for (const t of tasks.filter((x) => x.mode === 'bauen')) {
      for (let seed = 1; seed <= 40; seed += 1) {
        const m = lab.create(t, seed);
        const sought = Object.keys(SOUGHT[t.scene](m.vars));
        const known = [t.brief, ...m.vars.goals.map((g) => g.text)].map((x) => fillText(x, m.vars)).join('\n');
        const values = m.solution.flatMap((a) => [a.ip, a.gw, a.dns, a.pool?.from, a.pool?.to, a.pool?.dns, a.prefix && maskText(a.prefix), a.vlan && `VLAN ${a.vlan}`]).filter(Boolean);
        const free = values.filter((v) => !sought.includes(v) && !names(known, v) && !(v === maskText(24) && /\/24/.test(known)));
        expect(free, `${t.id} ${seed}`).toEqual([]);
        for (const v of sought) for (const text of [known, fillText(t.hints[0], m.vars)]) expect(names(text, v), `${t.id} ${seed}: ${v} in „${text}“`).toBe(false);
      }
    }
  });

  it('building: no status, console, form or goal names a value the learner works out before it is entered', () => {
    const leaks = new Set();
    let checked = 0;
    for (const t of tasks.filter((x) => x.mode === 'bauen' && Object.keys(SOUGHT[x.scene](lab.create(x, 1).vars)).length)) {
      for (let seed = 1; seed <= 20; seed += 1) {
        const m = lab.create(t, seed);
        const sought = Object.entries(SOUGHT[t.scene](m.vars));
        const rnd = random(seed * 6421);
        const any = (l) => l[Math.floor(rnd() * l.length)];
        const base = m.vars.net ?? m.vars.gw;
        const near = () => base.replace(/\d+$/, String(1 + Math.floor(rnd() * 254)));
        const prefix = () => any([24, 24, 24, 16, 25, 26, 27, 28].filter((p) => p !== m.vars.prefix));
        // Like the solution, but with other values, or the first part of it alone.
        const wrong = () => {
          const a = any(m.solution);
          const own = { ...(a.prefix ? { prefix: prefix() } : {}), ...(a.ip ? { ip: near() } : {}), ...(a.gw ? { gw: any(['', '', near()]) } : {}), ...(a.dns ? { dns: any(['', '', a.dns, near()]) } : {}) };
          return rnd() < 0.15 ? a : { ...a, ...own, ...(a.pool?.on ? { pool: { ...a.pool, from: near(), to: near() } } : {}) };
        };
        const look = (s, at) => {
          const stillOpen = (x) => sought.filter(([, entered]) => !entered(x)).map(([v]) => v);
          const open = stillOpen(s);
          const texts = [...visibleStatus(lab, t, { ...m, start: m.state, state: s }, false), ...problems(s), ...lab.goals(s, t, m.vars)].flatMap((x) => [x.text, x.why]);
          const ids = s.nodes.map((n) => n.id);
          for (const n of s.nodes.filter((x) => x.cfg)) {
            for (const to of ids) if (to !== n.id) texts.push(...Object.values(pingNodes(s, n.id, to)));
            for (const c of consoleTargets(s, n.id)) texts.push(...Object.values(c));
            for (const cmd of ['ipconfig /all', 'arp -a', 'ping 9.9.9.9', 'ping www.beispiel.de', 'tracert 9.9.9.9', 'nslookup www.beispiel.de', `ping ${base}`]) {
              const r = runCommand(s, n.id, cmd);
              texts.push(...r.lines, r.where, r.note);
            }
          }
          for (const a of ids) for (const b of ids) if (a !== b) texts.push(cableProblem(s, a, b));
          // Forms: complaints about wrong input, for the current values and for a new draft.
          for (const c of [...configs(s), { ip: near(), prefix: prefix(), gw: near() }]) {
            const typed = { from: near(), to: near(), gw: '', dns: '' };
            const hidden = stillOpen({ nodes: [...s.nodes, { cfg: c }, { cfg: typed }] });
            for (const { text } of [...checkHost({ ip: c.ip, prefix: c.prefix, gw: c.gw || typed.from }), ...checkPool(typed, c.ip, c.prefix)]) {
              for (const v of hidden) if (names(text, v)) leaks.add(`${t.id} ${seed} form ${v}: ${text}`);
            }
          }
          for (const text of texts) {
            if (typeof text !== 'string') continue;
            checked += 1;
            for (const v of open) if (names(text, v)) leaks.add(`${t.id} ${seed} ${v}: ${text} – ${at}`);
          }
        };
        look(m.state, 'start');
        for (let way = 0; way < 8; way += 1) {
          let s = m.state;
          const log = [];
          for (let i = 0; i < 4; i += 1) {
            const a = rnd() < 0.6 ? wrong() : step(s, rnd, m.solution);
            const next = lab.apply(s, a);
            if (next === s) continue;
            s = next;
            log.push(JSON.stringify(a));
            look(s, log.slice(-3).join(' '));
          }
        }
      }
    }
    expect([...leaks].slice(0, 12), `${leaks.size}`).toEqual([]);
    expect(checked).toBeGreaterThan(50000);
  }, 180000);

  it('repairs: no order is solved while the built-in fault is still there and still does harm', () => {
    const wrong = [];
    let solved = 0;
    for (const t of tasks.filter((x) => x.mode === 'reparieren')) {
      const check = (s, m, at) => {
        if (!solvedIn(s, t, m.vars)) return;
        solved += 1;
        const hurt = stillBroken(s);
        if (hurt.length) wrong.push(`${hurt.join(', ')} – ${at}`);
      };
      walk(t, 15, check);
      for (let seed = 1; seed <= 40; seed += 1) { // enough to meet every variant of every fault
        const m = lab.create(t, seed);
        const rnd = random(seed * 104729);
        for (let way = 0; way < 15; way += 1) {
          let s = m.state;
          const log = [];
          for (let i = 0; i < 3; i += 1) {
            const actions = detour(s, rnd);
            s = actions.reduce(lab.apply, s);
            log.push(JSON.stringify(actions));
            check(s, m, `${t.id} ${seed} ${log.join(' ')}`);
          }
        }
      }
    }
    expect(wrong.length, wrong.slice(0, 12).join('\n')).toBe(0);
    expect(solved).toBeGreaterThan(300);
  }, 180000);

  it('repairs: every sentence of every complaint is true in thousands of states', () => {
    const wrong = [];
    const seen = new Set();
    let states = 0;
    for (const t of tasks.filter((x) => x.mode === 'reparieren')) {
      const check = (s, m, at) => {
        states += 1;
        const id = (name) => s.nodes.find((n) => n.name === name.replace(/^(Der|Das|der|das) /, ''))?.id;
        const pcs = s.nodes.filter((n) => n.kind === 'pc').map((n) => n.id);
        const c = { s, t, vars: m.vars, id, pcs, hurt: t.scene === 'rueckweg' ? 'pc1' : id(m.vars.pc ?? '') ?? 'pc3', base: { server2: t.scene === 'rueckweg' } };
        for (const { text, kind } of lab.status(s, t, m.vars)) {
          const claim = CLAIMS.findIndex(([re]) => re.test(text));
          if (claim < 0) { if (/„|meldet/.test(text)) wrong.push(`no test for: ${text}`); continue; }
          seen.add(claim);
          const [re, holds] = CLAIMS[claim];
          if (!holds(c, text.match(re))) wrong.push(`${text} (${kind}) – ${at}`);
        }
      };
      walk(t, 60, check);
      if (t.scene === 'trunk') { // too rare by chance: a double address inside one VLAN
        for (const [from, to] of [['pc1', 'tel1'], ['tel1', 'pc1']]) {
          const m = lab.create(t, 1);
          const s = m.solution.reduce(lab.apply, m.state);
          const [cable] = cablesOf(s, from);
          const end = cable.a.n === from ? cable.b : cable.a;
          check(run(s, vlan(end.n, end.p, m.vars[to === 'tel1' ? 'vb' : 'va']), ip(from, addressOf(s, to).ip)), m, 'double');
        }
      }
    }
    expect(wrong.slice(0, 12)).toEqual([]);
    expect(states).toBeGreaterThan(5000);
    expect(CLAIMS.filter((_, i) => !seen.has(i)).map(([re]) => String(re))).toEqual([]); // every sentence really came up
  }, 180000);

  it('repairs: at the start the complaint has its own words, and what worked then did work', () => {
    for (const t of tasks.filter((x) => x.mode === 'reparieren')) {
      for (let seed = 1; seed <= 60; seed += 1) {
        const m = lab.create(t, seed);
        const list = lab.status(m.state, t, m.vars).map((x) => x.text);
        expect(list.filter((x) => /gerade|vorhin|hakt ständig|keine Adresse vom Server|Jetzt/.test(x)), `${t.id} ${seed}`).toEqual([]);
      }
    }
  });

  it('no order promises „kein Fehler zurück“ as done before the work starts, but exactly one goal says it', () => {
    for (const t of tasks.filter((x) => x.mode !== 'frei')) {
      for (let seed = 1; seed <= 40; seed += 1) {
        const m = lab.create(t, seed);
        const clean = lab.goals(m.state, t, m.vars).filter((g) => g.text.includes('kein Fehler zurück'));
        expect(clean.map((g) => g.ok), `${t.id} ${seed}`).toEqual([false]);
      }
    }
  });

  it('building: the status says that the order is open, and a double address is not an own one', () => {
    const b4 = tasks.find((x) => x.scene === 'gaeste');
    const m = lab.create(b4, 5);
    const half = lab.apply(m.state, m.solution[0]);
    expect(lab.status(half, b4, m.vars)).toEqual([expect.objectContaining({ kind: 'warn', text: expect.stringContaining('noch nicht fertig'), why: expect.stringMatching(/VLAN|erreich/) })]);
    const done = m.solution.reduce(lab.apply, m.state);
    expect(lab.status(done, b4, m.vars)).toEqual([expect.objectContaining({ id: 'fine', kind: 'ok' })]);

    const b1 = tasks.find((x) => x.scene === 'start');
    const n = lab.create(b1, 5);
    const twin = run(n.state, plug('pc2', 'sw'), ip('pc2', n.vars.ip1));
    expect(lab.goals(twin, b1, n.vars).find((g) => g.id === 'addr')).toMatchObject({ ok: false, text: expect.stringContaining('eigene Adresse') });
  });

  it('way back: a broken DHCP service or trunk of your own keeps the order open', () => {
    const t = tasks.find((x) => x.id === 'netz-r9');
    const m = lab.create(t, 3710);
    const link = run(m.state, plug('sw1', 'sw2'));
    const cable = link.cables.at(-1);
    const port = cable.a.n === 'sw1' ? cable.a : cable.b;
    for (const s of [run(m.state, { type: 'pool', node: 'server', pool: pool('192.168.1.10', '192.168.1.20') }), run(link, trunk('sw1', port.p))]) {
      const end = m.solution.reduce(lab.apply, s);
      expect(lab.status(end, t, m.vars).some((x) => x.kind === 'bad')).toBe(true);
      expect(solvedIn(end, t, m.vars)).toBe(false);
    }
  });

  it('no order counts as solved while a red message stands', () => {
    const wrong = [];
    let solved = 0;
    for (const t of tasks.filter((x) => x.mode !== 'frei')) {
      walk(t, 60, (s, m, at) => {
        if (!solvedIn(s, t, m.vars)) return;
        solved += 1;
        for (const x of lab.status(s, t, m.vars)) if (x.kind === 'bad') wrong.push(`${x.text} – ${at}`);
      });
    }
    expect(wrong.slice(0, 12)).toEqual([]);
    expect(solved).toBeGreaterThan(300);
  }, 180000);
});

describe('expert review: every detail of an order counts, no cause leaks', () => {
  const byId = (id) => tasks.find((t) => t.id === id);
  const SEEDS = Array.from({ length: 30 }, (_, i) => i + 1);
  const open = (s, t, vars) => lab.goals(s, t, vars).filter((g) => !g.ok).map((g) => g.id);
  const end = (m) => m.solution.reduce(lab.apply, m.state);
  /** A new device on the first free place. */
  const place = (s, kind) => {
    for (let y = 0; y < s.rows; y += 1) for (let x = 0; x < 3; x += 1) if (!s.nodes.some((n) => n.x === x && n.y === y)) return run(s, add(kind, x, y));
    throw new Error('no free place');
  };

  it('two subnets: LAN 1 and LAN 2 swapped does not count, neither does DHCP or another DNS server', () => {
    const t = byId('netz-b5');
    for (const seed of SEEDS) {
      const m = lab.create(t, seed);
      const done = end(m);
      const [a, b] = nodeById(done, 'router').ifs;
      const free = [0, 1].reduce((s, port) => lab.apply(s, { type: 'disconnect', cable: s.cables.find((c) => [c.a, c.b].some((x) => x.n === 'router' && x.p === port)).id }), done);
      const far = (id) => { const [c] = cablesOf(done, id); return c.a.n === id ? c.b.n : c.a.n; };
      let s = run(free, plug('router', far('pc2')), plug('router', far('pc1')));
      s = run(s, iface(0, '172.31.0.1', 30), iface(1, a.ip, a.prefix), iface(0, b.ip, b.prefix));
      expect(pingNodes(s, 'pc1', 'pc2').ok, `seed ${seed}`).toBe(true);
      expect(open(s, t, m.vars).length, `seed ${seed}`).toBeGreaterThan(0);
      const { cfg } = nodeById(done, 'pc1');
      expect(solvedIn(lab.apply(done, ip('pc1', cfg.ip, cfg.prefix, cfg.gw, '')), t, m.vars)).toBe(false);
    }
  });

  it('DHCP order: the router serves, the printer keeps its address, the PCs get 9.9.9.9', () => {
    const t = byId('netz-b3');
    for (const seed of SEEDS) {
      const m = lab.create(t, seed);
      const done = end(m);
      const [lan] = nodeById(done, 'router').ifs;
      expect(solvedIn(done, t, m.vars)).toBe(true);
      const other = lan.ip.replace(/\d+$/, '99');
      expect(solvedIn(lab.apply(done, { ...iface(0, lan.ip, lan.prefix, { ...lan.pool, dns: '' }) }), t, m.vars)).toBe(false);
      expect(solvedIn(lab.apply(done, iface(0, other, lan.prefix, lan.pool)), t, m.vars)).toBe(false);
      expect(solvedIn(lab.apply(done, ip('printer', lan.ip.replace(/\d+$/, '98'), 24, lan.ip)), t, m.vars)).toBe(false);
    }
  });

  it('guests and office: moving a group to a second switch does not count', () => {
    const t = byId('netz-b4');
    const m = lab.create(t, 5);
    let s = place(end(m), 'switch');
    const extra = s.nodes.at(-1).id;
    for (const id of ['g1', 'g2']) s = run(s, { type: 'disconnect', cable: cablesOf(s, id)[0].id }, plug(id, extra));
    s = [0, 1].reduce((x, i) => run(x, vlan(extra, i, m.vars.vb)), s);
    expect(pingNodes(s, 'g1', 'g2').ok).toBe(true);
    expect(solvedIn(s, t, m.vars)).toBe(false);
  });

  it('DHCP range with fixed addresses in it: yellow hint, still solved', () => {
    const t = byId('netz-r6');
    let hits = 0;
    for (const seed of SEEDS) {
      const m = lab.create(t, seed);
      const srv = nodeById(m.state, 'server');
      const at = (n) => srv.cfg.ip.replace(/\d+$/, String(n));
      const s = lab.apply(m.state, { type: 'pool', node: 'server', pool: { ...srv.pool, on: true, from: at(1), to: at(254) } });
      expect(solvedIn(s, t, m.vars)).toBe(true);
      const hint = lab.status(s, t, m.vars).find((x) => x.id.startsWith('fixed-'));
      expect(hint).toMatchObject({ kind: 'warn', why: expect.stringContaining(srv.cfg.ip) });
      hits += 1;
    }
    expect(hits).toBe(SEEDS.length);
    // Worked out by hand: router .1 and printer .120 are fixed, only .120 lies in .100 to .150.
    const { state, ids: [printer] } = office('printer', 'pc');
    expect(problems(state).filter((p) => p.id.startsWith('fixed-'))).toEqual([]);
    const s = run(state, ip(printer, '192.168.1.120', 24, '192.168.1.1'));
    expect(problems(s).find((p) => p.id.startsWith('fixed-')).why).toContain('darin: 192.168.1.120.');
  });

  it('way back: moving the PC next to the server does not repair the server', () => {
    const t = byId('netz-r9');
    for (const seed of SEEDS) {
      const m = lab.create(t, seed);
      const { ip: near, gw } = nodeById(m.state, 'pc2').cfg;
      const detour = run(m.state, { type: 'disconnect', cable: cablesOf(m.state, 'pc1')[0].id }, plug('pc1', 'sw2'), ip('pc1', near.replace(/\d+$/, '177'), 24, gw, '9.9.9.9'));
      expect(pingNodes(detour, 'pc1', 'server').ok).toBe(true);
      expect(solvedIn(detour, t, m.vars), `seed ${seed}`).toBe(false);
      expect(lab.status(detour, t, m.vars).some((x) => x.kind === 'bad')).toBe(true); // never open without a message
      expect(solvedIn(m.solution.reduce(lab.apply, detour), t, m.vars)).toBe(true);
    }
  });

  it('a device at a trunk port or a second DHCP server is a fault that stays', () => {
    const [r5, r6] = ['netz-r5', 'netz-r6'].map(byId);
    for (const seed of SEEDS) {
      const m = lab.create(r5, seed);
      const all = nodeById(m.state, 'sw').ports.reduce((s, _, i) => lab.apply(s, trunk('sw', i)), m.state);
      expect(pingNodes(all, 'pc1', 'pc2').ok && pingNodes(all, 'pc1', 'server').ok).toBe(true);
      expect(solvedIn(all, r5, m.vars)).toBe(false);
      expect(lab.status(all, r5, m.vars).some((x) => x.text.includes('Trunk-Port') && x.why)).toBe(true);

      const n = lab.create(r6, seed);
      const done = end(n);
      const [lan] = nodeById(done, 'router').ifs;
      const at = (k) => lan.ip.replace(/\d+$/, String(k));
      const two = run(done, iface(0, lan.ip, 24, pool(at(231), at(240), { dns: nodeById(done, 'server').cfg.ip })));
      expect(solvedIn(done, r6, n.vars)).toBe(true);
      expect(solvedIn(two, r6, n.vars)).toBe(false);
      expect(lab.status(two, r6, n.vars).some((x) => x.id.startsWith('dhcp2-') && x.why)).toBe(true);
    }
  });

  it('arp -a lists the neighbours with their hardware address, a double address twice', () => {
    const { state, ids: [pc, twin] } = office('pc', 'pc');
    const s = run(state, ip(pc, '192.168.1.10'), ip(twin, '192.168.1.11'));
    const rows = (x) => [...lines(x, pc, 'arp -a').matchAll(/^ {2}(\d\S+) +((?:[0-9A-F]{2}-){5}[0-9A-F]{2})$/gm)].map((r) => [r[1], r[2]]);
    expect(rows(s).map(([a]) => a)).toEqual(['192.168.1.1', '192.168.1.11']);
    expect(lines(s, twin, 'ipconfig /all')).toContain(rows(s)[1][1]);
    const third = run(s, add('pc', 2, 3));
    const { id } = third.nodes.at(-1);
    const sw = s.nodes.find((n) => n.kind === 'switch').id;
    const dup = rows(run(third, plug(id, sw), ip(id, '192.168.1.11'))).filter(([a]) => a === '192.168.1.11');
    expect(dup).toHaveLength(2);
    expect(dup[0][1]).not.toBe(dup[1][1]);
    expect(lines(run(s, { type: 'disconnect', cable: cablesOf(s, pc)[0].id }), pc, 'arp -a')).toMatch(/keine ARP-Einträge/);
    expect(lines(s, pc, 'arp')).toMatch(/arp -a/);
  });

  it('repairs: neither pings, console nor new messages name a fault that was there at the start', () => {
    const CAUSE = /Gateway|Maske|DNS(?!-Antwort)|VLAN|Trunk|Access|doppelt|gibt es zwei|defekt|Bereich/;
    const leaks = new Set();
    for (const t of tasks.filter((x) => x.mode === 'reparieren')) {
      for (const seed of SEEDS) {
        const m = lab.create(t, seed);
        const start = m.state;
        const secret = new Set([...problems(start), ...lab.status(start, t, m.vars)].map((x) => x.why).filter(Boolean));
        const hosts = start.nodes.filter((n) => n.cfg).map((n) => n.id);
        // Harmless or careless own changes that leave the fault alone.
        const touched = [start, place(start, 'pc'), ...hosts.flatMap((id) => {
          const { cfg } = nodeById(start, id);
          return cfg.dhcp ? [] : [lab.apply(start, { type: 'ip', node: id, ...cfg, dns: '9.9.9.8' })];
        })];
        for (const s of touched) {
          for (const x of visibleStatus(lab, t, { ...m, start, state: s }, false)) if (x.why && secret.has(x.why)) leaks.add(`${t.id} status: ${x.why}`);
          for (const p of ownProblems(s)) if (secret.has(p.why)) leaks.add(`${t.id} problem: ${p.why}`);
          for (const a of hosts) {
            for (const b of s.nodes.map((n) => n.id)) { const { where } = pingNodes(s, a, b); if (CAUSE.test(where)) leaks.add(`${t.id} ping: ${where}`); }
            for (const cmd of ['ping 9.9.9.9', 'ping www.beispiel.de', 'ping drucker.firma.internal', 'nslookup www.beispiel.de', 'tracert 9.9.9.9']) {
              const { where } = runCommand(s, a, cmd);
              if (where && CAUSE.test(where)) leaks.add(`${t.id} ${cmd}: ${where}`);
            }
          }
        }
      }
    }
    expect([...leaks].slice(0, 12)).toEqual([]);
  }, 180000);

  it('healed: only the built-in faults disappear, own mistakes stay', () => {
    for (const t of tasks.filter((x) => x.mode === 'reparieren')) {
      const m = lab.create(t, 5);
      expect(problems(healed(m.state)).filter((p) => p.kind === 'bad').map((p) => p.id), t.id).toEqual([]);
      const pc = m.state.nodes.find((n) => n.kind === 'pc').id;
      const s = lab.apply(m.state, { type: 'disconnect', cable: cablesOf(m.state, pc)[0].id });
      expect(problems(healed(s)).some((p) => p.id === `link-${pc}`), t.id).toBe(true);
    }
  });
});

it('after the first step and all along the solution there is a message that says something', () => {
  for (const t of tasks) {
    for (let seed = 1; seed <= 10; seed += 1) {
      const m = lab.create(t, seed);
      const cell = Array.from({ length: m.state.rows * 3 }, (_, i) => [i % 3, Math.floor(i / 3)]).find(([x, y]) => !m.state.nodes.some((n) => n.x === x && n.y === y)) ?? [0, 0];
      const hosts = m.state.nodes.filter((n) => n.cfg);
      const first = [
        ...m.solution, ...m.state.cables.map((c) => ({ type: 'disconnect', cable: c.id })),
        ...['pc', 'switch', 'server', 'printer', 'router', 'internet'].map((kind) => add(kind, ...cell)),
        ...m.state.nodes.flatMap((n) => [{ type: 'remove', node: n.id }, ...m.state.nodes.map((o) => plug(n.id, o.id)), ...(n.ports ?? []).flatMap((_, i) => [trunk(n.id, i), vlan(n.id, i, 50)])]),
        ...hosts.flatMap((n) => [{ type: 'ip', node: n.id, dhcp: true }, ip(n.id, '172.31.5.5'), { type: 'ip', node: n.id, ...n.cfg, dhcp: false, gw: '', dns: '' }]),
      ];
      const along = m.solution.map((_, i) => m.solution.slice(0, i + 1));
      for (const a of [...first.map((x) => [x]), ...along]) {
        const s = a.reduce(lab.apply, m.state);
        if (s === m.state) continue;
        const list = visibleStatus(lab, t, { ...m, start: m.state, state: s }, false);
        expect(list.length > 0 && list.every((x) => x.text.trim().length > 10), `${t.id} ${seed} ${JSON.stringify(a)}`).toBe(true);
      }
    }
  }
}, 180000);

describe('review round 17', () => {
  const create = (id) => { const t = tasks.find((x) => x.id === id); const { state, vars } = lab.create(t, 5); return { t, state, vars }; };
  const goal = ({ t, vars }, state, id) => lab.goals(state, t, vars).find((g) => g.id === id).ok;

  it('an address on the wrong interface (without or with VLAN) does not count for the goal', () => {
    const b6 = create('netz-b6');
    const { va, vb, gw1, gw2 } = b6.vars;
    const half = run(b6.state, trunk('sw', 0), vlan('sw', 1, Number(va)), { type: 'subif', node: 'router', port: 0, vlan: Number(va) }, iface(2, gw1), iface(0, gw2));
    expect(goal(b6, half, 'gw')).toBe(false);
    const right = run(b6.state, trunk('sw', 0), vlan('sw', 1, Number(va)), vlan('sw', 2, Number(vb)), { type: 'subif', node: 'router', port: 0, vlan: Number(va) }, iface(2, gw1), { type: 'subif', node: 'router', port: 0, vlan: Number(vb) }, iface(3, gw2));
    expect(goal(b6, right, 'gw')).toBe(true);

    const t5 = tasks.find((x) => x.id === 'netz-b5');
    const b5 = { t: t5, ...lab.create(t5, 5) };
    const done = run(b5.state, ...b5.solution);
    expect(goal(b5, done, 'net1')).toBe(true);
    const { ip: address, prefix } = done.nodes.find((n) => n.id === 'router').ifs[0];
    const moved = run(done, { type: 'iface', node: 'router', i: 0, ip: '', prefix, pool: pool() }, { type: 'subif', node: 'router', port: 0, vlan: 10 });
    const i = moved.nodes.find((n) => n.id === 'router').ifs.length - 1;
    expect(goal(b5, run(moved, iface(i, address, prefix)), 'net1')).toBe(false);
  });

  it('an address a device really has is never called nobody\'s', () => {
    const { state, sw, ids: [a, b] } = office('pc', 'pc');
    const cut = run(state, ip(a, '192.168.1.10', 25), ip(b, '192.168.1.127'), { type: 'disconnect', cable: cableBetween(state, b, sw).id });
    const { note } = runCommand(cut, a, 'ping 192.168.1.127');
    expect(note).toContain('PC 2 hat diese Adresse');
    expect(note).not.toMatch(/Broadcastadresse/);
  });

  it('TTL on the internet fits the hops of tracert', () => {
    const { state, ids: [a] } = office('pc');
    const st = run(state, ip(a, '192.168.1.10', 24, '192.168.1.1'));
    expect(lines(st, a, 'ping 9.9.9.9')).toMatch(/TTL=62/); // the router at home and the one of the provider
    expect(lines(st, a, 'ping 198.51.100.1')).toMatch(/TTL=63/);
  });
});

describe('review round 18', () => {
  it('two devices with the address of the DNS server: names are found at times, whatever port the server is on', () => {
    const t = tasks.find((x) => x.id === 'netz-b2');
    const { state, solution, vars } = lab.create(t, 1);
    const done = run(state, ...solution);
    const server = done.nodes.find((n) => n.kind === 'server');
    const [pc, twin] = done.nodes.filter((n) => n.kind === 'pc');
    const texts = (st) => lab.status(st, t, vars).map((x) => x.text).join(' ');
    expect(texts(done)).toMatch(new RegExp(`Ins Internet kommen:.*${pc.name}`));
    const taken = run(done, ip(twin.id, server.cfg.ip, server.cfg.prefix, server.cfg.gw, server.cfg.ip));
    const swapped = { ...taken, cables: taken.cables.map((c) => {
      const to = { [server.id]: twin.id, [twin.id]: server.id };
      const end = (e) => (to[e.n] ? { ...e, n: to[e.n] } : e);
      return { ...c, a: end(c.a), b: end(c.b) };
    }) };
    for (const st of [taken, swapped]) {
      expect(texts(st)).not.toContain('Ins Internet kommen');
      for (const cmd of ['nslookup www.beispiel.de', 'ping www.beispiel.de']) {
        const res = runCommand(st, pc.id, cmd);
        expect(res.lines.join(' '), cmd).not.toContain('timed out');
        expect(res.note, cmd).toMatch(/antwortet nicht zuverlässig.*gibt es doppelt/);
      }
    }
  });

  it('too wide mask: the address of the other router interface is not called another broadcast domain', () => {
    const t = tasks.find((x) => x.id === 'netz-b5');
    const { state, solution } = lab.create(t, 1);
    const done = run(state, ...solution);
    const [one, two] = done.nodes.find((n) => n.id === 'router').ifs;
    const pc = done.nodes.find((n) => n.kind === 'pc' && n.cfg.ip.startsWith(one.ip.split('.').slice(0, 3).join('.')));
    const wide = run(done, ip(pc.id, pc.cfg.ip, 16, pc.cfg.gw));
    const { note } = runCommand(wide, pc.id, `ping ${two.ip}`);
    expect(note).toContain('zu einer anderen Schnittstelle (LAN 2)');
    expect(note).not.toContain('Kabel, VLAN');
  });
});

describe('review round 19', () => {
  const free = (seed = 5) => {
    const t = tasks.find((x) => x.id === 'netz-f2');
    const { state, vars } = lab.create(t, seed);
    return { t, state, texts: (s) => lab.status(s, t, vars).map((x) => `${x.text} ${x.why ?? ''}`).join(' ') };
  };
  const named = (s, name) => s.nodes.find((n) => n.name === name).id;

  it('free building: without the way to the internet the PCs are named, not „Keine Störung“', () => {
    const { t, state, texts } = free();
    const wan = state.cables.find((c) => [c.a.n, c.b.n].includes(state.nodes.find((n) => n.kind === 'internet').id));
    const s = run(state, ...['Gast 1', 'Gast 2'].map((x) => ({ type: 'remove', node: named(state, x) })));
    expect(texts(s)).toMatch(/Ins Internet kommen: .*PC Beratung/);
    expect(texts(s)).not.toContain('Nicht ins Internet');
    const cut = run(s, { type: 'disconnect', cable: wan.id });
    expect(texts(cut)).toMatch(/Nicht ins Internet kommen: .*PC Beratung.*keine Verbindung zum Internet/);
    expect(texts(cut)).not.toContain('Keine Störung');
    const without = run(cut, ...cut.nodes.filter((n) => n.kind === 'internet').map((n) => ({ type: 'remove', node: n.id })));
    if (!without.nodes.some((n) => n.kind === 'internet')) expect(texts(without)).toContain('Ins Internet kommt hier niemand');
    expect(t.mode).toBe('frei');
  });

  it('a name asked by a device on DHCP: the missing cable or answer is the reason, not a missing entry', () => {
    const { state } = free();
    const pc = named(state, 'PC Beratung');
    const [cable] = cablesOf(state, pc);
    for (const cmd of ['ping', 'tracert', 'nslookup']) {
      const res = runCommand(run(state, { type: 'disconnect', cable: cable.id }), pc, `${cmd} www.beispiel.de`);
      expect(res.note, cmd).toMatch(/per DHCP.*Link-Lampe aus/);
      expect(res.note, cmd).not.toContain('eingetragen');
    }
    const server = state.nodes.find((n) => n.kind === 'server');
    const off = run(state, { type: 'pool', node: server.id, pool: { ...server.pool, on: false } });
    expect(runCommand(off, pc, 'nslookup www.beispiel.de').note).toMatch(/kein DHCP-Server geantwortet/);
  });

  it('a mistyped address that looks public: the device that has it is named', () => {
    const t = tasks.find((x) => x.id === 'netz-r7');
    const { state } = lab.create(t, 5);
    const pc = nodeById(state, 'pc2');
    const s = run(state, ip('pc2', pc.cfg.ip.replace(/^\d+/, '193'), pc.cfg.prefix, pc.cfg.gw, pc.cfg.dns));
    const res = pingNodes(s, 'pc1', 'pc2');
    expect(res.why).toContain('hat zwar diese Adresse');
    expect(res.why).toContain('Prüfe Adresse und Maske');
    expect(res.why).not.toContain('gibt es kein Gerät');
  });

  it('an answer of another device is no answer „at times“', () => {
    const t = tasks.find((x) => x.id === 'netz-r4');
    const { state } = lab.create(t, 5);
    const server = state.nodes.find((n) => n.kind === 'server').id;
    const kinds = state.nodes.filter((n) => n.kind === 'pc').map((n) => pingNodes(run(state, { type: 'disconnect', cable: cablesOf(state, n.id)[0].id }), server, n.id)).filter((r) => /kam nicht von/.test(r.where));
    expect(kinds.length).toBeGreaterThan(0);
    expect(kinds.every((r) => r.wrong && !r.ok)).toBe(true);
  });
});

describe('review round 20', () => {
  it('two routers with one address: at times, whichever cable was plugged first', () => {
    const f1 = tasks.find((x) => x.id === 'netz-f1');
    for (const first of ['router', 'second']) {
      let { state } = lab.create(f1, 1);
      state = run(state, { type: 'add', kind: 'switch', x: 1, y: 1 }, { type: 'add', kind: 'router', x: 0, y: 1 }, { type: 'add', kind: 'pc', x: 1, y: 2 });
      const [sw, second, pc] = state.nodes.slice(-3).map((n) => n.id);
      const order = first === 'router' ? ['router', second] : [second, 'router'];
      state = run(state, { type: 'iface', node: second, i: 0, ip: '192.168.1.1', prefix: 24, pool: { on: false, from: '', to: '', gw: '', dns: '' } },
        ...order.map((a) => ({ type: 'connect', a, b: sw })), { type: 'connect', a: pc, b: sw });
      expect(pingNodes(state, pc, 'net').kind, first).toBe('flaky');
      expect(runCommand(state, pc, 'nslookup www.beispiel.de').lines.join(' '), first).toContain('203.0.113.10');
    }
  });

  const free = () => {
    const { state } = lab.create(tasks.find((x) => x.id === 'netz-f2'), 1);
    const cfg = (id) => state.nodes.find((n) => n.id === id).cfg;
    const twin = (ip) => ({ type: 'ip', node: 'pc1', dhcp: false, ip, prefix: 24, gw: cfg('server').gw, dns: cfg('server').dns });
    return { state, cfg, twin };
  };

  it('double address of a server without DNS: no service at all, not „nicht zuverlässig“', () => {
    const { state, cfg, twin } = free();
    const { note } = runCommand(run(state, twin(cfg('server').ip), { type: 'dns', node: 'server', on: false }), 'pc2', 'nslookup drucker.firma.internal');
    expect(note).toMatch(/antwortet kein DNS-Dienst\. Außerdem: .*gibt es doppelt/);
    expect(note).not.toContain('zuverlässig');
  });

  it('DHCP off: a ping from or to the emergency address names the missing DHCP server, not the gateway field', () => {
    const { state } = free();
    const { pool } = state.nodes.find((n) => n.id === 'server');
    const off = run(state, { type: 'pool', node: 'server', pool: { ...pool, on: false } });
    for (const [a, b] of [['pc1', 'server'], ['pc1', 'net'], ['server', 'pc1'], ['g1', 'pc1']]) {
      expect(pingNodes(off, a, b).why, `${a} ${b}`).toMatch(/hat nur die Notadresse 169\.254\.\S+, weil kein DHCP-Server antwortet\./);
      expect(pingNodes(off, a, b).why, `${a} ${b}`).not.toContain('eingetragen');
    }
    expect(runCommand(off, 'pc1', 'tracert 9.9.9.9').note).toContain('kein DHCP-Server');
    const full = run(state, { type: 'pool', node: 'server', pool: { ...pool, to: pool.from } });
    const without = ['pc1', 'pc2'].find((id) => addressOf(full, id).via === 'apipa');
    expect(pingNodes(full, without, 'server').why).toContain('weil im Bereich des DHCP-Servers keine Adresse mehr frei ist');
  });

  it('a second internet symbol is the same internet: no double address, only a missing cable', () => {
    const { state } = free();
    let more = state;
    for (let i = 0; more === state; i += 1) more = lab.apply(state, { type: 'add', kind: 'internet', x: i % 3, y: Math.floor(i / 3) });
    const { id } = more.nodes.at(-1);
    const ping = pingNodes(more, 'pc1', id);
    expect(ping.ok).toBe(false);
    expect(ping.where).toContain('hängt an keinem Router');
    expect(pingNodes(more, 'pc1', 'net').ok).toBe(true);
  });

  it('two internet symbols: whoever reaches one of them is online, and the reason for being offline is the real one', () => {
    const task = tasks.find((x) => x.id === 'netz-f1');
    let s = lab.create(task, 1).state;
    const add = (kind, x, y) => { s = run(s, { type: 'add', kind, x, y }); return s.nodes.at(-1).id; };
    const [router, cloud, sw, pc, server] = [add('router', 0, 1), add('internet', 0, 0), add('switch', 1, 1), add('pc', 0, 2), add('server', 1, 2)];
    for (const [a, b] of [[router, cloud], [router, sw], [pc, sw], [server, sw]]) s = run(s, { type: 'connect', a, b });
    s = run(s, { type: 'iface', node: router, i: 0, ip: '192.168.2.1', prefix: 24, pool: { on: false, from: '', to: '', gw: '', dns: '' } });
    s = run(s, { type: 'ip', node: pc, dhcp: false, ip: '192.168.2.10', prefix: 24, gw: '192.168.2.1', dns: '192.168.2.5' });
    s = run(s, { type: 'ip', node: server, dhcp: false, ip: '192.168.2.5', prefix: 24, gw: '', dns: '' });
    s = run(s, { type: 'dns', node: server, on: true });
    const offline = lab.status(s, task, {}).find((m) => m.id === 'offline');
    expect(offline.why).toContain('erreicht keinen DNS-Server im Internet');
    expect(offline.why).not.toContain('und nicht das Internet');
    s = run(s, { type: 'ip', node: server, dhcp: false, ip: '192.168.2.5', prefix: 24, gw: '192.168.2.1', dns: '' });
    expect(lab.status(s, task, {}).find((m) => m.id === 'internet').text).toContain('PC');
    // An entry of the own DNS server that leads to another device is named as the reason.
    s = run(s, { type: 'record', node: server, name: 'www.beispiel.de', ip: '192.168.2.1' });
    expect(lab.status(s, task, {}).find((m) => m.id === 'offline').why).toMatch(/^Der Name www\.beispiel\.de zeigt auf 192\.168\.2\.1\. Dort antwortet .* und nicht das Internet\.$/);
  });

  it('a device of the own network with the address 9.9.9.9 is not the internet: not for a ping, a message or a DNS server', () => {
    const { state } = free();
    const task = tasks.find((x) => x.id === 'netz-f2');
    const at9 = (dns) => run(state, { type: 'ip', node: 'server', dhcp: false, ip: '9.9.9.9', prefix: 24, gw: '', dns: '' },
      { type: 'ip', node: 'pc1', dhcp: false, ip: '9.9.9.8', prefix: 24, gw: '', dns });
    expect(pingNodes(at9(''), 'pc1', 'net')).toMatchObject({ ok: false, wrong: true });
    expect(lab.status(at9(''), task, {}).filter((m) => /PC Beratung kommt ins Internet/.test(m.text))).toEqual([]);
    const own = runCommand(at9('9.9.9.9'), 'pc1', 'nslookup www.beispiel.de');
    expect(own.lines.join('\n')).toContain('Server failed');
    expect(own.lines.join('\n')).not.toContain('quad9');
    expect(own.note).toMatch(/erreicht keinen DNS-Server im Internet\. Unter 9\.9\.9\.9 antwortet der Server und nicht das Internet\.$/);
    expect(runCommand(state, 'g1', 'nslookup www.beispiel.de').lines.join('\n')).toContain('dns9.quad9.net');
  });

  it('netz-b3: a small DHCP range in another network does not reopen the goal, one in the same network does', () => {
    const task = tasks.find((x) => x.id === 'netz-b3');
    for (let seed = 1; seed <= 40; seed += 1) {
      const m = lab.create(task, seed);
      const done = run(m.state, ...m.solution);
      const pool = (s) => lab.goals(s, task, m.vars).find((g) => g.id === 'pool').ok;
      const spot = Array.from({ length: 3 * done.rows }, (_, i) => ({ x: i % 3, y: Math.floor(i / 3) })).find(({ x, y }) => !done.nodes.some((n) => n.x === x && n.y === y));
      const small = { on: true, gw: '', dns: '9.9.9.9' };
      let s = run(done, { type: 'add', kind: 'pc', ...spot });
      s = run(s, { type: 'connect', a: 'router', b: s.nodes.at(-1).id }, { type: 'iface', node: 'router', i: 1, ip: '172.20.0.1', prefix: 24, pool: { ...small, from: '172.20.0.10', to: '172.20.0.14' } });
      expect(lab.goals(s, task, m.vars).every((g) => g.ok), `seed ${seed}`).toBe(true);

      const lan = done.nodes.find((n) => n.id === 'router').ifs[0].ip.replace(/\d+$/, '');
      let twice = run(done, { type: 'add', kind: 'server', ...spot });
      const server = twice.nodes.at(-1).id;
      twice = run(twice, { type: 'connect', a: server, b: done.nodes.find((n) => n.kind === 'switch').id }, { type: 'ip', node: server, dhcp: false, ip: `${lan}250`, prefix: 24, gw: `${lan}1`, dns: '' },
        { type: 'pool', node: server, pool: { ...small, from: `${lan}240`, to: `${lan}244` } });
      expect(pool(twice), `seed ${seed}`).toBe(false);
    }
  });

  it('repaired, then the cable to the internet pulled: every report says that the router has no internet', () => {
    for (const task of tasks.filter((x) => x.mode === 'reparieren')) {
      const { state, solution, vars } = lab.create(task, 1);
      const done = run(state, ...solution);
      const wan = done.cables.find((c) => [c.a.n, c.b.n].includes('net'));
      if (!wan) continue;
      const reports = lab.status(run(done, { type: 'disconnect', cable: wan.id }), task, vars).filter((x) => x.kind !== 'ok');
      expect(reports.length, task.id).toBeGreaterThan(0);
      for (const { why } of reports) expect(why, task.id).toMatch(/Der Router .*keine Verbindung zum Internet/);
    }
  });

  it('no internet and a double address: the missing internet comes first', () => {
    const { state, cfg, twin } = free();
    const wan = state.cables.find((c) => [c.a.n, c.b.n].includes('net')).id;
    const { note } = runCommand(run(state, twin(cfg('printer').ip), { type: 'disconnect', cable: wan }), 'pc1', 'nslookup www.beispiel.de');
    expect(note).toMatch(/erreicht keinen DNS-Server im Internet\. Der Router .*keine Verbindung zum Internet\. Außerdem: .*gibt es doppelt/);
    expect(note).not.toContain('nur manchmal');
  });

  it('own address as gateway: nothing leaves the device, even if the router has the same address', () => {
    let state = run(bench(), add('pc', 0, 1));
    const pc = state.nodes.at(-1).id;
    state = run(state, plug('router', pc), ip(pc, addressOf(state, 'router').ip, 24, addressOf(state, 'router').ip));
    expect(pingNodes(state, pc, 'net')).toMatchObject({ ok: false, kind: 'unreach' });
    expect(pingNodes(state, pc, 'net').why).toContain('sich selbst als Gateway');
  });

  it('tracert with a double address shows one lost answer per hop', () => {
    const { state, cfg, twin } = free();
    const { lines: out } = runCommand(run(state, twin(cfg('server').gw)), 'server', 'tracert 9.9.9.9');
    const hops = out.filter((l) => /^ +\d+ /.test(l));
    expect(hops.length).toBeGreaterThan(1);
    for (const l of hops) expect(l).toMatch(/ms +\* +.*ms/);
  });

  it('a complaint about a new mistake: veiled while searching, the real cause once it is solved', () => {
    const t = tasks.find((x) => x.id === 'netz-r10');
    const m = lab.create(t, 12);
    const state = run(run(m.state, ...m.solution), { type: 'port', node: 'sw1', port: 0, vlan: 1, trunk: false });
    const whys = (revealed) => visibleStatus(lab, t, { ...m, start: m.state, state }, revealed).map((x) => x.why ?? '').join(' ');
    expect(whys(false)).toContain('die du gerade suchst');
    expect(whys(true)).not.toContain('die du gerade suchst');
    expect(whys(true)).toContain('VLAN');
  });
});

it('a wrong gateway handed out by DHCP: the message sends the learner to the DHCP server', () => {
  const t = tasks.find((x) => x.id === 'netz-f2');
  const m = lab.create(t, 5);
  const host = m.state.nodes.find((n) => n.kind === 'server' && n.pool.on);
  const state = lab.apply(m.state, { type: 'pool', node: host.id, pool: { ...host.pool, gw: '10.9.9.1' } });
  const whys = lab.status(state, t, m.vars).filter((x) => x.id.startsWith('gw-')).map((x) => x.why);
  expect(whys.length).toBeGreaterThan(0);
  for (const why of whys) expect(why).toContain('kommen vom DHCP-Server');
});

describe('nothing breaks without a word', () => {
  const b2 = tasks.find((t) => t.id === 'netz-b2');

  it('a building task tells what is missing although others get into the internet', () => {
    const m = lab.create(b2, 4);
    const end = run(m.state, ...m.solution);
    expect(lab.status(end, b2, m.vars).map((x) => x.id)).toEqual(['internet']);
    const host = end.nodes.find((n) => n.name === 'PC Empfang');
    const broken = run(end, { type: 'ip', node: host.id, ...host.cfg, gw: '' });
    expect(solvedIn(broken, b2, m.vars)).toBe(false);
    const said = lab.status(broken, b2, m.vars);
    expect(said.map((x) => x.id)).toEqual(['todo', 'internet']);
    expect(said[0].why).toContain('PC Empfang');
  });

  it('a building task never claims „Keine Störung“ while a goal is open', () => {
    const pull = (state, kind) => {
      const at = state.nodes.find((n) => n.kind === kind).id;
      return run(state, { type: 'disconnect', cable: state.cables.find((c) => JSON.stringify(c).includes(`"${at}"`)).id });
    };
    for (const seed of [1, 4, 17]) {
      const m = lab.create(b2, seed);
      const end = run(m.state, ...m.solution);
      const server = end.nodes.find((n) => n.cfg && n.name.includes('Server'));
      for (const broken of [pull(end, 'internet'), run(end, { type: 'ip', node: server.id, ...server.cfg, gw: '' })]) {
        expect(solvedIn(broken, b2, m.vars)).toBe(false);
        const said = lab.status(broken, b2, m.vars);
        expect(said.map((x) => x.text).join(' ')).not.toContain('Keine Störung');
        expect(said[0].text).toBe('Der Auftrag ist noch nicht fertig.');
        expect(said[0].why).toBeTruthy();
      }
    }
  });

  it('tracert with a double address of the sender: every hop answers now and then, not only the far ones', () => {
    const r4 = tasks.find((x) => x.id === 'netz-r4');
    let seen = 0;
    for (let seed = 1; seed <= 40; seed += 1) {
      const { state } = lab.create(r4, seed);
      for (const n of state.nodes.filter((x) => x.cfg)) {
        const out = lines(state, n.id, 'tracert 9.9.9.9');
        if (!out.includes('12 ms    *    12 ms')) continue;
        seen += 1;
        expect(out, `${seed} ${n.name}`).not.toContain('Zeitüberschreitung');
        expect(out).toMatch(/ 1 .*<1 ms +\* +<1 ms/);
      }
    }
    expect(seen).toBeGreaterThan(10);
  });

  it('the console calls a mistyped address no name and does not blame the DNS server', () => {
    const { state, solution } = lab.create(b2, 1);
    const end = run(state, ...solution);
    const { id } = end.nodes.find((n) => n.kind === 'pc');
    for (const cmd of ['ping', 'tracert', 'nslookup']) {
      for (const wrong of ['192.168.1.256', '9.9.9', '1.2.3.4.5', '192,168,1,1', '192.168.1.1/24', '192.168.1.1:80', '192.168.1.-1']) {
        const { note } = runCommand(end, id, `${cmd} ${wrong}`);
        expect(note, `${cmd} ${wrong}`).toMatch(/keine gültige IPv4-Adresse/);
        expect(note).not.toMatch(/ist ein Name|DNS/);
      }
      for (const v6 of ['::1', 'fe80::1', 'fe80::1%4', '2001:db8::1']) expect(runCommand(end, id, `${cmd} ${v6}`).note, v6).toMatch(/^\S+ sieht aus wie eine IPv6-Adresse/);
      for (const odd of ['http://www.beispiel.de', 'drücker', 'a..b', 'x-']) expect(runCommand(end, id, `${cmd} ${odd}`).note, odd).toMatch(/weder eine IPv4-Adresse noch ein Name/);
      for (const mac of ['aa:bb:cc:dd:ee:ff', '02-1A-2B-3C-4D-5E']) expect(runCommand(end, id, `${cmd} ${mac}`).note, mac).toMatch(/^\S+ ist eine MAC-Adresse\./);
      for (const name of ['GIBTSNICHT', 'gibtsnicht.']) expect(runCommand(end, id, `${cmd} ${name}`).note, name).toMatch(/keinen Eintrag für gibtsnicht\.$/i);
      expect(runCommand(end, id, `${cmd} 1und1.de`).note).toMatch(/keinen Eintrag/);
      expect(runCommand(end, id, `${cmd} gibtsnicht.de`).note).toMatch(/keinen Eintrag/);
      expect(runCommand(end, id, `${cmd} 9.9.9.9`).note ?? '').not.toMatch(/gültige/);
    }
  });

  it('an option the console does not know is named as such, not taken for a name or a server', () => {
    const { state, ids: [a] } = office('pc');
    for (const line of ['nslookup -type=mx beispiel.de', 'nslookup -q=mx beispiel.de 9.9.9.9', 'nslookup /type=a beispiel.de', 'ping -l 100 9.9.9.9', 'ping -6 9.9.9.9', 'tracert -h 5 9.9.9.9']) {
      const out = runCommand(state, a, line);
      expect(out.lines, line).toHaveLength(1);
      expect(out.lines[0], line).toMatch(/^Die Option -\S+ gibt es hier nicht\. Hier geh/);
    }
    for (const line of ['ipconfig -all', 'ipconfig/all', 'IPCONFIG.EXE/ALL']) expect(lines(state, a, line), line).toBe(lines(state, a, 'ipconfig /all'));
    for (const line of ['ping -T 9.9.9.9', 'ping /n 2 9.9.9.9', 'tracert -d 9.9.9.9', 'ping 9.9.9.9 -n 1', 'ping -t -t 9.9.9.9', 'ping -n 1 -n 2 9.9.9.9']) expect(runCommand(state, a, line).lines[0], line).not.toMatch(/Option|Syntax/);
    expect(lines(state, a, 'ping -n 1 -n 2 9.9.9.9')).toContain('Gesendet = 2');
    for (const cmd of ['ping', 'tracert']) expect(runCommand(state, a, `${cmd} beispiel.de.`).note).not.toContain('de. ist');
  });

  it('nslookup without an answer names the DNS server first, a mistyped name only in addition', () => {
    const { state, ids: [a] } = office('pc');
    const at = (dns) => run(state, { type: 'ip', node: a, dhcp: false, ip: '192.168.1.10', prefix: 24, gw: '192.168.1.1', dns });
    for (const asked of ['drucker_1', '192.168.1.300', 'drucker.firma.internal']) {
      expect(runCommand(at('192.168.1.77'), a, `nslookup ${asked}`).note, asked).toMatch(/^Der eingetragene DNS-Server 192\.168\.1\.77 antwortet nicht\./);
      expect(runCommand(at(''), a, `nslookup ${asked}`).note, asked).toMatch(/ist kein DNS-Server eingetragen/);
      expect(runCommand(at(''), a, 'nslookup beispiel.de.').note).toContain('Niemand übersetzt beispiel.de in eine IP-Adresse.');
    }
    expect(runCommand(at('192.168.1.77'), a, 'nslookup drucker_1').note).toMatch(/Außerdem: drucker_1 ist hier weder/);
    expect(runCommand(at('192.168.1.77'), a, 'nslookup drucker.firma.internal').note).not.toMatch(/Außerdem/);
  });

  it('tracert shows no hop whose answer ends at another device with the same address', () => {
    const m = lab.create(b2, 5);
    const end = run(m.state, ...m.solution);
    const pc = end.nodes.find((n) => n.name === 'PC Empfang');
    const router = end.nodes.find((n) => n.kind === 'router');
    expect(lines(end, pc.id, 'tracert 9.9.9.9')).toMatch(/ 1 .*<1 ms/);
    const twice = run(end, { type: 'iface', node: router.id, i: 1, ip: pc.cfg.ip, prefix: 24, pool: pool() });
    expect(lines(twice, pc.id, 'tracert 9.9.9.9')).toMatch(/ 1 .*Zeitüberschreitung/);
  });
});
