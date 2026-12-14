// All review actions and gateway responses are fixtures; no booking, payment or message is sent.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let nextId = 0; const pending = new Map();
  socket.onmessage = event => { const result = JSON.parse(event.data); if (result.id) pending.get(result.id)?.(result); };
  return { send(method, params = {}) { return new Promise((resolve, reject) => {
    const id = ++nextId; const timeout = setTimeout(() => { pending.delete(id); reject(Error('Browser timeout: ' + method)); }, 45000);
    pending.set(id, result => { clearTimeout(timeout); pending.delete(id); result.error ? reject(Error(JSON.stringify(result.error))) : resolve(result.result); });
    socket.send(JSON.stringify({ id, method, params }));
  }); }, close() { socket.close(); } };
}

test('admin booking review at 375, 768 and 1280 px gates both actions and verifies mocked payment', { timeout: 240000 }, async t => {
  const executable = [process.env.BROWSER_BIN, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].filter(Boolean).find(file => fs.existsSync(file));
  assert.ok(executable, 'Install Chrome/Chromium or set BROWSER_BIN');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ancient-trails-admin-review-'));
  const browser = spawn(executable, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let launchError, logs = '', client;
  browser.on('error', error => { launchError = error; }); browser.stderr.on('data', data => { logs = (logs + data).slice(-2000); });
  t.after(async () => {
    if (client) { await client.send('Browser.close').catch(() => {}); client.close(); }
    for (let i = 0; i < 20 && browser.exitCode === null; i++) await pause(100);
    if (browser.exitCode === null) browser.kill();
    const resolved = path.resolve(profile);
    if (path.dirname(resolved) === path.resolve(os.tmpdir()) && path.basename(resolved).startsWith('ancient-trails-admin-review-')) fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) { if (launchError) throw launchError; assert.equal(browser.exitCode, null, logs); await pause(100); }
  assert.ok(fs.existsSync(portFile), logs);
  const [port] = fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/);
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  client = await connect(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
  const fixture = {
    booking: { id: 'review-fixture', bookingReference: 'AT-REVIEW-FIXTURE', bookingStatus: 'payment_pending', tourId: 'TOURTEST', adultCount: 1, childCount: 0, totalGuest: 1,
      paymentOption: 'advance', paymentStatus: 'pending', paymentCurrency: 'INR', grandTotal: 10000, subtotal: 9500, gstAmount: 500, packageTotal: 10000, depositAmount: 2500, amountPaid: 0, balanceAmount: 10000,
      guestDetails: [], travellers: [{ id: 'adult-1', type: 'adult', title: 'Ms', firstName: 'Browser', lastName: 'Fixture', mobileNumber: '9000000000', countryCode: '+91', email: 'fixture@example.test', address: 'Fixture address', pincode: '411001', dateOfBirth: '1990-01-01' }],
      accommodationDetails: { singleOccupancyOneRoom: 1 }, pricingSnapshot: { departureDate: '2027-04-01', returnDate: '2027-04-03', accommodation: { optionTitle: 'Single occupancy' } } },
    tour: { name: 'Heritage Review Fixture' }, review: { bookingVersion: 'b'.repeat(64), termsVersion: '2020-05-31', termsAccepted: false, confirmedAt: null }, termsHref: '/terms-and-conditions',
  };
  await client.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const data=${JSON.stringify(fixture)}; window.__reviewActions=[];
    const original=window.fetch;
    window.fetch=async(url,options={})=>{
      const value=String(url), method=options.method||'GET';
      if(value.includes('/api/booking-review/')){
        const action=value.split('/').slice(4).join('/');
        if(method==='POST')window.__reviewActions.push(action);
        if(action==='submit'){data.review.termsAccepted=true;data.review.confirmedAt=new Date().toISOString();}
        if(action==='payment/order')return Response.json({success:true,data:{checkout:{key:'rzp_test_fixture',orderId:'order_fixture',amount:250000,amountRupees:2500,currency:'INR',prefill:{}}}});
        if(action==='payment/verify'){data.booking.paymentStatus='paid';data.booking.amountPaid=2500;data.booking.balanceAmount=7500;}
        return Response.json({success:true,data});
      }
      if(value.includes('/api/')&&method!=='GET')return Response.json({success:false,message:'Fixture blocks unrelated writes'},{status:400});
      return original(url,options);
    };
    window.Razorpay=class{constructor(options){this.options=options;}on(){}open(){this.options.handler({razorpay_order_id:'order_fixture',razorpay_payment_id:'pay_fixture',razorpay_signature:'fixture-proof'});}};
  })();` });
  async function evaluate(expression) {
    const result = await client.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    assert.equal(result.exceptionDetails, undefined, JSON.stringify(result.exceptionDetails)); return result.result.value;
  }
  async function waitFor(expression, description) {
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) { const value = await evaluate(expression); if (value) return value; await pause(100); }
    throw Error('Timed out: ' + description);
  }
  await client.send('Page.enable');
  const origin = process.env.REVIEW_TEST_FRONTEND_ORIGIN || 'http://localhost:3001';
  for (const width of [375, 768, 1280]) {
    await client.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
    await client.send('Page.navigate', { url: origin + '/booking/review/' + 'a'.repeat(64) });
    await waitFor("document.querySelector('[data-booking-review]')?.textContent.includes('AT-REVIEW-FIXTURE')", 'review data loaded');
    assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), true, 'No horizontal overflow at ' + width);
    assert.equal(await evaluate("[...document.querySelectorAll('[data-booking-review] button')].filter(b=>['Submit Booking','Pay Now'].includes(b.textContent.trim())).every(b=>b.disabled)"), true);
    await evaluate("document.querySelector('[data-booking-review] input[type=checkbox]').click()");
    await waitFor("[...document.querySelectorAll('[data-booking-review] button')].filter(b=>['Submit Booking','Pay Now'].includes(b.textContent.trim())).every(b=>!b.disabled)", 'both actions enabled after acceptance');
    await evaluate("[...document.querySelectorAll('[data-booking-review] button')].find(b=>b.textContent.trim()==='Submit Booking').click()");
    await waitFor("document.body.textContent.includes('No payment was taken')", 'confirmation without payment');
    assert.deepEqual(await evaluate('window.__reviewActions'), ['submit']);
    await evaluate("[...document.querySelectorAll('[data-booking-review] button')].find(b=>b.textContent.trim()==='Pay Now').click()");
    await waitFor("document.body.textContent.includes('Choose Payment Method')", 'normal payment options');
    assert.equal(await evaluate("document.body.textContent.includes('NEFT / RTGS / IMPS') && document.body.textContent.includes('Cash / Cheque')"), true);
    await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Online Payment') && b.textContent.includes('UPI')).click()");
    await waitFor("[...document.querySelectorAll('button')].some(b=>b.textContent.includes('Pay Full'))", 'advance and full choices');
    await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Pay Full')).click()");
    await waitFor("document.body.textContent.includes('Payment Verified')", 'gateway verification updates status');
    assert.deepEqual(await evaluate('window.__reviewActions'), ['submit', 'payment/order', 'payment/verify']);
  }
});
