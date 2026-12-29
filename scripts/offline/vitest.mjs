// Minimal Vitest-compatible API on top of node:test (local fallback only).
import { describe, it, test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
export { describe, it, test, beforeEach, afterEach };

// it.each(rows)(name, fn): %s, %i, %j … in the name are filled in order.
const each = (run) => (rows) => (name, fn) => rows.forEach((row) => {
  const args = Array.isArray(row) ? row : [row];
  let i = 0;
  run(name.replace(/%[sdifjo]/g, (p) => { const v = args[i++]; return p === '%j' || typeof v === 'object' ? fmt(v) : String(v); }), () => fn(...args));
});
it.each = each(it);
if (test !== it) test.each = each(test);
describe.each = each(describe);

/** Vitest's toEqual (undefined = missing key) and, with `subset`, toMatchObject; knows expect.stringMatching etc. */
function matches(a, e, subset = false) {
  if (typeof e?.__match === 'function') return e.__match(a);
  if (Object.is(a, e)) return true;
  if (typeof a !== 'object' || typeof e !== 'object' || !a || !e || Array.isArray(a) !== Array.isArray(e)) return false;
  if (Array.isArray(e)) return a.length === e.length && e.every((x, i) => matches(a[i], x, subset));
  if (![Object.prototype, null].includes(Object.getPrototypeOf(e))) { try { assert.deepStrictEqual(a, e); return true; } catch { return false; } }
  const keys = new Set([...Object.keys(e), ...(subset ? [] : Object.keys(a))]);
  return [...keys].every((k) => matches(a[k], e[k], subset));
}

function fmt(v) { try { return JSON.stringify(v); } catch { return String(v); } }

function makeMatchers(actual, negate) {
  const check = (pass, msg) => {
    if (negate ? pass : !pass) throw new assert.AssertionError({ message: (negate ? 'NOT ' : '') + msg });
  };
  const deepEq = (a, b) => { try { assert.deepStrictEqual(a, b); return true; } catch { return false; } };
  return {
    toBe: (e) => check(Object.is(actual, e), `expected ${fmt(actual)} to be ${fmt(e)}`),
    toEqual: (e) => check(matches(actual, e), `expected ${fmt(actual)} to equal ${fmt(e)}`),
    toStrictEqual: (e) => check(deepEq(actual, e), `expected ${fmt(actual)} to strictly equal ${fmt(e)}`),
    toBeNull: () => check(actual === null, `expected ${fmt(actual)} to be null`),
    toBeUndefined: () => check(actual === undefined, `expected ${fmt(actual)} to be undefined`),
    toBeDefined: () => check(actual !== undefined, `expected value to be defined`),
    toBeTruthy: () => check(!!actual, `expected ${fmt(actual)} to be truthy`),
    toBeFalsy: () => check(!actual, `expected ${fmt(actual)} to be falsy`),
    toContain: (e) => check(actual != null && actual.includes(e), `expected ${fmt(actual)} to contain ${fmt(e)}`),
    toHaveLength: (n) => check(actual != null && actual.length === n, `expected length ${actual?.length} to be ${n}`),
    toBeGreaterThan: (n) => check(actual > n, `expected ${actual} > ${n}`),
    toBeGreaterThanOrEqual: (n) => check(actual >= n, `expected ${actual} >= ${n}`),
    toBeLessThan: (n) => check(actual < n, `expected ${actual} < ${n}`),
    toBeLessThanOrEqual: (n) => check(actual <= n, `expected ${actual} <= ${n}`),
    toBeCloseTo: (n, d = 2) => check(Math.abs(actual - n) < Math.pow(10, -d) / 2, `expected ${actual} to be close to ${n}`),
    toMatch: (re) => check(typeof actual === 'string' && (re instanceof RegExp ? re.test(actual) : actual.includes(re)), `expected ${fmt(actual)} to match ${re}`),
    toThrow: () => { let threw = false; try { actual(); } catch { threw = true; } check(threw, 'expected function to throw'); },
    toMatchObject: (e) => check(matches(actual, e, true), `expected ${fmt(actual)} to match ${fmt(e)}`),
    toHaveProperty: (k) => check(actual != null && Object.prototype.hasOwnProperty.call(actual, k), `expected property ${k}`),
  };
}

export function expect(actual, message) {
  const m = makeMatchers(actual, false);
  m.not = makeMatchers(actual, true);
  if (message) {
    for (const obj of [m, m.not]) for (const k of Object.keys(obj)) {
      if (typeof obj[k] !== 'function') continue;
      const f = obj[k];
      obj[k] = (...a) => { try { return f(...a); } catch (e) { e.message = `${message}: ${e.message}`; throw e; } };
    }
  }
  return m;
}
expect.arrayContaining = (items) => ({ __match: (a) => Array.isArray(a) && items.every((x) => a.some((y) => matches(y, x))) });
expect.objectContaining = (part) => ({ __match: (a) => matches(a, part, true) });
expect.stringContaining = (part) => ({ __match: (a) => typeof a === 'string' && a.includes(part) });
expect.stringMatching = (re) => ({ __match: (a) => typeof a === 'string' && new RegExp(re).test(a) });

const stubbed = new Map();
export const vi = {
  stubGlobal(name, value) {
    if (!stubbed.has(name)) stubbed.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  },
  unstubAllGlobals() {
    for (const [name, old] of stubbed) { if (old) Object.defineProperty(globalThis, name, old); else delete globalThis[name]; }
    stubbed.clear();
  },
  useFakeTimers: () => mock.timers.enable(),
  useRealTimers: () => mock.timers.reset(),
  fn(impl = () => undefined) {
    const calls = [];
    const f = (...args) => { calls.push(args); return impl(...args); };
    f.mock = { calls };
    f.mockClear = () => { calls.length = 0; return f; };
    return f;
  },
};
