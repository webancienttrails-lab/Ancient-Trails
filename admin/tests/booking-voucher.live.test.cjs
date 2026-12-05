const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { spawn } = require('node:child_process');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

test('admin voucher previews, saves booking-only text, retains history and downloads the same PDF', { timeout: 180000 }, async t => {
  const root = path.resolve(__dirname, '../out');
  assert.ok(fs.existsSync(path.join(root, 'bookings/voucher/index.html')), 'Build the admin app before running this browser check.');
  const server = http.createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const filename = path.resolve(root, '.' + pathname, pathname.endsWith('/') ? 'index.html' : '');
    if (!filename.startsWith(root + path.sep) || !fs.existsSync(filename) || fs.statSync(filename).isDirectory()) {
      response.writeHead(404); response.end(); return;
    }
    const type = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml' }[path.extname(filename)] || 'application/octet-stream';
    response.writeHead(200, { 'Content-Type': type }); fs.createReadStream(filename).pipe(response);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const executable = [process.env.BROWSER_BIN, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium', '/usr/bin/google-chrome']
    .filter(Boolean).find(value => fs.existsSync(value));
  assert.ok(executable, 'Chrome or Chromium is required for this browser check.');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ancient-trails-voucher-'));
  const browser = spawn(executable, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'],
  { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let logs = '', launchError;
  browser.stderr.on('data', value => { logs = (logs + value).slice(-4000); });
  browser.on('error', error => { launchError = error; });
  let socket;
  t.after(async () => {
    socket?.close();
    if (browser.exitCode === null) browser.kill();
    await pause(300);
    const resolved = path.resolve(profile);
    if (path.dirname(resolved) === path.resolve(os.tmpdir()) && path.basename(resolved).startsWith('ancient-trails-voucher-')) {
      fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });
  for (let index = 0; index < 200 && !/DevTools listening on (ws:\/\/[^\s]+)/.test(logs); index++) {
    if (launchError) throw launchError;
    await pause(100);
  }
  const endpoint = logs.match(/DevTools listening on (ws:\/\/[^\s]+)/)?.[1];
  assert.ok(endpoint, logs);
  const target = await (await fetch(new URL('/json/new?about:blank', endpoint.replace(/^ws:/, 'http:')), { method: 'PUT' })).json();
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let nextId = 0;
  const pending = new Map(), exceptions = [];
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.id) { pending.get(message.id)?.(message); pending.delete(message.id); }
    if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails.text);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    const timeout = setTimeout(() => { pending.delete(id); reject(Error('CDP timed out: ' + method)); }, 20000);
    pending.set(id, result => { clearTimeout(timeout); result.error ? reject(Error(JSON.stringify(result.error))) : resolve(result.result); });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const waitFor = async (expression, label) => {
    for (let index = 0; index < 300; index++) { if (await evaluate(expression)) return; await pause(100); }
    throw Error('Timed out waiting for ' + label + ': ' + await evaluate('document.body.innerText.slice(-2000)'));
  };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const user={id:'voucher-admin-fixture',roles:['admin'],adminTabs:['bookings'],status:'active',firstName:'Test',lastName:'Admin',email:'admin@example.test',isMobileVerified:true};
    localStorage.setItem('ancient_trails_admin_session_id','voucher-fixture-session');
    localStorage.setItem('ancient_trails_admin_user',JSON.stringify(user));
    const source={booking:{id:'000000000000000000000003',bookingReference:'ATB-UNCHANGED-001',tourId:'HERITAGE',bookingStatus:'confirmed',paymentStatus:'paid',totalGuest:1,adultCount:1,guestDetails:[{firstName:'Test',lastName:'Traveller',email:'owner@example.test'}],travellers:[],grandTotal:46594,subtotal:44375,gstAmount:2219,gstPercentage:5,amountPaid:46594,balanceAmount:0,airfareExcluded:true,airFlightCharges:0,createdAt:'2026-12-01',updatedAt:'2026-12-01',hotelDetails:[{destination:'Hampi',hotel:'Saved Hotel',category:'Deluxe',nights:5}],flightDetails:[],pricingSnapshot:{departureDate:'2026-12-13',returnDate:'2026-12-18',accommodation:{rooms:[]}}},tour:{tourName:'Hampi',durationDn:'6D/5N',destinationId:'HAMPI'},departure:{departureDate:'2026-12-13',returnDate:'2026-12-18'},destination:{destinationName:'Hampi',city:'Hampi',state:'Karnataka',countryRegion:'India'}};
    const content={inclusions:['Guided entry'],exclusions:['Optional excursion'],termsAndConditions:['Carry original ID'],specialInstructions:'',additionalRemarks:''};
    let voucher={voucherNumber:'ATB-UNCHANGED-001',revision:0,content,updatedAt:null},history=[];
    window.__voucherWrites=[];window.__unexpectedApis=[];window.__voucherBlobs=[];
    window.__originalBooking=JSON.stringify(source);
    const originalFetch=window.fetch.bind(window);
    const response=data=>new Response(JSON.stringify({success:true,data}),{headers:{'Content-Type':'application/json'}});
    window.fetch=async(input,options={})=>{
      const url=String(input),method=(options.method||'GET').toUpperCase();
      if(!url.includes('/api/'))return originalFetch(input,options);
      if(url.includes('/api/admin/bookings/000000000000000000000003/voucher')){
        if(method==='PATCH'){
          const body=JSON.parse(options.body);window.__voucherWrites.push(body);
          if(body.revision!==voucher.revision)return new Response(JSON.stringify({success:false,message:'Stale revision'}),{status:409,headers:{'Content-Type':'application/json'}});
          if(!history.length)history.push({revision:0,content:voucher.content,changedAt:'2026-12-05T10:00:00Z',changedBy:user.id});
          voucher={...voucher,revision:voucher.revision+1,content:body.content,updatedAt:'2026-12-05T10:00:00Z'};
          history.unshift({revision:voucher.revision,content:body.content,changedAt:voucher.updatedAt,changedBy:user.id});
        }
        window.__currentBooking=JSON.stringify(source);
        return response({source,voucher,history});
      }
      if(url.includes('/site-settings'))return response({settings:{logo:'',contact:{},socialLinks:{}}});
      if(url.includes('/notifications'))return response({notifications:[],unreadCount:0});
      if(url.includes('/api/auth/'))return response({user,sessionId:'voucher-fixture-session'});
      window.__unexpectedApis.push({url,method});
      throw new Error('Unexpected fixture API: '+url);
    };
    const create=URL.createObjectURL.bind(URL);
    URL.createObjectURL=blob=>{if(blob.type==='application/pdf')window.__voucherBlobs.push(blob);return create(blob);};
  })();` });
  await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/bookings/voucher/?bookingId=000000000000000000000003&mode=edit` });
  await waitFor("document.querySelectorAll('textarea').length===5 && document.querySelector('iframe')?.src.startsWith('blob:')", 'editable voucher preview');
  const setField = async (index, value) => evaluate(`(() => {const field=document.querySelectorAll('textarea')[${index}];Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,${JSON.stringify(value)});field.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await setField(0, 'Booking-specific guided entry');
  await setField(3, 'Meet at platform 2');
  await setField(4, 'Window seat requested');
  assert.equal(await evaluate("[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Download PDF').disabled"), true);
  await evaluate("[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Save voucher').click()");
  await waitFor("window.__voucherWrites.length===1 && document.body.innerText.includes('Revision 1') && document.querySelectorAll('textarea').length===0 && document.querySelector('iframe')?.src.startsWith('blob:')", 'saved voucher');
  assert.equal(await evaluate('window.__currentBooking===window.__originalBooking'), true);
  const pdf = await evaluate('window.__voucherBlobs.at(-1).text()');
  for (const text of ['Booking-specific guided entry', 'Meet at platform 2', 'Window seat requested', 'FLIGHT / TRAIN DETAILS']) assert.ok(pdf.includes(text), text);
  assert.equal(pdf.includes('BOOKING SUMMARY'), false);
  assert.equal((pdf.match(/AIR \/ TRAIN FARE/g) || []).length, 1);
  await evaluate("[...document.querySelectorAll('details')].find(item=>item.querySelector('summary')?.textContent==='Voucher history').open=true");
  await evaluate("[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Use this revision'&&!button.disabled).click()");
  await waitFor("document.querySelector('textarea')?.value==='Guided entry'", 'previous revision in editor');
  await evaluate("[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Cancel').click()");
  assert.equal(await evaluate('window.__voucherWrites.length'), 1);
  assert.deepEqual(await evaluate('window.__unexpectedApis'), []);
  assert.deepEqual(exceptions, []);
  await send('Browser.close');
});
