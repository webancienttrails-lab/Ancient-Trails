/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let nextId = 0;
  const pending = new Map();
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.id) pending.get(message.id)?.(message);
  };
  return {
    send(method, params = {}) {
      return new Promise((resolve, reject) => {
        const id = ++nextId;
        const timeout = setTimeout(() => { pending.delete(id); reject(Error(`Browser timed out: ${method}`)); }, 30000);
        pending.set(id, message => {
          clearTimeout(timeout);
          pending.delete(id);
          message.error ? reject(Error(JSON.stringify(message.error))) : resolve(message.result);
        });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
    close() { socket.close(); },
  };
}

test("cookie consent persists, reopens and stays usable on mobile", { timeout: 240000 }, async t => {
  const candidates = [process.env.BROWSER_BIN,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter(Boolean);
  const executable = candidates.find(candidate => fs.existsSync(candidate));
  assert.ok(executable, "Install Chrome/Chromium or set BROWSER_BIN to run this browser test.");
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "ancient-trails-cookie-consent-"));
  const browser = spawn(executable, ["--headless=new", "--disable-gpu", "--no-first-run",
    "--no-default-browser-check", "--remote-debugging-address=127.0.0.1",
    "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], {
    windowsHide: true, stdio: ["ignore", "ignore", "pipe"],
  });
  let launchError;
  let logs = "";
  browser.on("error", error => { launchError = error; });
  browser.stderr.on("data", data => { logs = (logs + data).slice(-2000); });
  let client;
  t.after(async () => {
    if (client) { await client.send("Browser.close").catch(() => {}); client.close(); }
    for (let i = 0; i < 20 && browser.exitCode === null; i++) await pause(100);
    if (browser.exitCode === null) browser.kill();
    // Only remove the unique temporary profile created by this test.
    const resolved = path.resolve(profile);
    if (path.dirname(resolved) === path.resolve(os.tmpdir()) && path.basename(resolved).startsWith("ancient-trails-cookie-consent-")) {
      fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });
  const portFile = path.join(profile, "DevToolsActivePort");
  for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) {
    if (launchError) throw launchError;
    assert.equal(browser.exitCode, null, `Browser exited before starting: ${logs}`);
    await pause(100);
  }
  assert.ok(fs.existsSync(portFile), `Browser did not start: ${logs}`);
  const [port] = fs.readFileSync(portFile, "utf8").trim().split(/\r?\n/);
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  client = await connect(targets.find(target => target.type === "page").webSocketDebuggerUrl);
  async function evaluate(expression) {
    const result = await client.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    assert.equal(result.exceptionDetails, undefined, JSON.stringify(result.exceptionDetails));
    return result.result.value;
  }
  async function waitFor(expression, description) {
    const deadline = Date.now() + 45000;
    while (Date.now() < deadline) {
      const value = await evaluate(expression);
      if (value) return value;
      await pause(200);
    }
    assert.fail(`Timed out waiting for ${description}`);
  }

  const origin = process.env.COOKIE_TEST_SITE_URL || "http://127.0.0.1:3001";
  const panel = "document.querySelector('.cookie-consent-panel')";
  const key = "ancient-trails:cookie-consent";
  await client.send("Page.enable");
  await client.send("Page.navigate", { url: `${origin}/cookie-policy` });
  await waitFor(panel, "consent on a direct policy-page visit");
  assert.equal(await evaluate(`${panel}.getAttribute('aria-modal')`), "false");
  assert.equal(await evaluate(`localStorage.getItem('${key}')`), null);
  assert.deepEqual(await evaluate(`Array.from(${panel}.querySelectorAll('a')).map(a => new URL(a.href).pathname)`), ["/privacy-policy", "/cookie-policy"]);

  async function click(label, footer = false) {
    const scope = footer ? "document.querySelector('footer')" : panel;
    await evaluate(`Array.from(${scope}.querySelectorAll('button')).find(b => b.textContent.trim() === ${JSON.stringify(label)}).click()`);
  }
  async function saved() { return evaluate(`JSON.parse(localStorage.getItem('${key}'))`); }

  await click("Manage Preferences");
  assert.deepEqual(await evaluate(`Array.from(${panel}.querySelectorAll('input')).map(i => [i.getAttribute('aria-label'), i.checked])`), [
    ["Essential cookies", true], ["Analytics cookies", false], ["Marketing cookies", false],
  ]);
  await evaluate(`${panel}.querySelector('[aria-label="Essential cookies"]').click()`);
  assert.equal(await evaluate(`${panel}.querySelector('[aria-label="Essential cookies"]').checked`), true);
  await evaluate(`${panel}.querySelector('[aria-label="Analytics cookies"]').click()`);
  await click("Save Preferences");
  await waitFor(`!${panel}`, "popup dismissal");
  assert.deepEqual(await saved(), { version: 1, essential: true, analytics: true, marketing: false });

  await client.send("Page.reload");
  await waitFor("document.querySelector('footer button') && document.readyState === 'complete'", "refresh");
  await pause(1000);
  assert.equal(await evaluate(`Boolean(${panel})`), false);

  await click("Cookie Preferences", true);
  await waitFor(panel, "footer reopening");
  assert.equal(await evaluate("document.activeElement.id"), "cookie-consent-heading");
  assert.equal(await evaluate(`${panel}.querySelector('[aria-label="Analytics cookies"]').checked`), true);
  await click("Reject Optional Cookies");
  assert.deepEqual(await saved(), { version: 1, essential: true, analytics: false, marketing: false });

  await client.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 640, deviceScaleFactor: 1, mobile: true });
  await click("Cookie Preferences", true);
  await pause(400);
  assert.equal(await evaluate(`(() => { const r=${panel}.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; })()`), true);
  assert.equal(await evaluate("document.documentElement.style.overflow === 'hidden' || document.body.style.overflow === 'hidden'"), false);
  await click("Accept All Cookies");
  assert.deepEqual(await saved(), { version: 1, essential: true, analytics: true, marketing: true });
  await client.send("Page.navigate", { url: `${origin}/privacy-policy` });
  await waitFor("document.querySelector('footer button') && document.readyState === 'complete'", "another landing page");
  await pause(1000);
  assert.equal(await evaluate(`Boolean(${panel})`), false);
});
