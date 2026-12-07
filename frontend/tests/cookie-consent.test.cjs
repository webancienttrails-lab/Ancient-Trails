/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function load(storage = new Map()) {
  const events = new EventTarget();
  const window = {
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
  };
  const exports = {};
  const source = fs.readFileSync(path.join(__dirname, "../lib/cookie-consent.ts"), "utf8");
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { window, exports, Event });
  return { api: exports, window, storage };
}

test("missing, corrupt, incomplete or obsolete preferences never permit optional tracking", () => {
  const { api } = load();
  for (const value of [null, undefined, "", "broken", "null", "{}",
    '{"version":0,"essential":true,"analytics":true,"marketing":true}',
    '{"version":1,"essential":false,"analytics":true,"marketing":true}',
    '{"version":1,"essential":true,"analytics":"true","marketing":true}']) {
    assert.equal(api.parseCookieConsent(value), null);
  }
});

test("all category combinations persist across reloads while essential stays enabled", () => {
  const storage = new Map();
  for (const analytics of [false, true]) for (const marketing of [false, true]) {
    const { api } = load(storage);
    api.saveCookieConsent({ essential: false, analytics, marketing });
    const reloaded = load(storage).api;
    assert.equal(JSON.stringify(reloaded.parseCookieConsent(reloaded.readCookieConsent())),
      JSON.stringify({ version: 1, essential: true, analytics, marketing }));
  }
});

test("unavailable storage retains the latest choice for the visit even if an old record exists", () => {
  const { api, window } = load();
  api.saveCookieConsent({ analytics: true, marketing: true });
  window.localStorage.setItem = () => { throw Error("Storage blocked"); };
  api.saveCookieConsent({ analytics: false, marketing: false });
  assert.equal(api.parseCookieConsent(api.readCookieConsent()).analytics, false);
  window.localStorage.getItem = () => { throw Error("Storage blocked"); };
  assert.equal(api.parseCookieConsent(api.readCookieConsent()).marketing, false);
});

test("same-tab changes and other-tab updates notify subscribers and cleanup unsubscribes", () => {
  const { api, window, storage } = load();
  let calls = 0;
  const unsubscribe = api.subscribeCookieConsent(() => calls++);
  api.saveCookieConsent({ analytics: true, marketing: false });
  assert.equal(calls, 1);
  storage.set(api.COOKIE_CONSENT_KEY, JSON.stringify({ version: 1, essential: true, analytics: false, marketing: true }));
  const event = new Event("storage");
  event.key = api.COOKIE_CONSENT_KEY;
  window.dispatchEvent(event);
  assert.equal(calls, 2);
  assert.equal(api.parseCookieConsent(api.readCookieConsent()).analytics, false);
  unsubscribe();
  api.saveCookieConsent({ analytics: false, marketing: false });
  assert.equal(calls, 2);
});

test("tracking initializes only for its granted category and stops when permission is revoked", () => {
  let consent = null;
  let previous;
  let cleanup;
  const React = {
    createContext: () => ({}),
    useContext: () => ({ consent }),
    useEffect: (effect, dependencies) => {
      if (previous && dependencies.every((value, index) => value === previous[index])) return;
      cleanup?.();
      cleanup = effect();
      previous = dependencies;
    },
  };
  const exports = {};
  const source = fs.readFileSync(path.join(__dirname, "../components/privacy/cookie-consent.tsx"), "utf8");
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText, {
    exports, require: name => name === "react" ? React : {},
  });
  let started = 0;
  let stopped = 0;
  const initialize = () => { started++; return () => stopped++; };
  exports.useOptionalTracking("analytics", initialize);
  assert.equal(started, 0);
  consent = { essential: true, analytics: false, marketing: true };
  exports.useOptionalTracking("analytics", initialize);
  assert.equal(started, 0);
  consent.analytics = true;
  exports.useOptionalTracking("analytics", initialize);
  assert.equal(started, 1);
  exports.useOptionalTracking("analytics", initialize);
  assert.equal(started, 1);
  consent.analytics = false;
  exports.useOptionalTracking("analytics", initialize);
  assert.equal(stopped, 1);
});
