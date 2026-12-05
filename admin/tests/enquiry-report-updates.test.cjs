const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const XLSX = require('xlsx');

function load(file, imports = {}) {
  const exports = {};
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText,
    { exports, Intl, Date, require: name => imports[name] || {} });
  return exports;
}
function extract(file, names, context) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const declarations = ast.statements.filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text)).map(node => node.getText(ast)).join('\n');
  const exports = {};
  vm.runInNewContext(ts.transpileModule(declarations + '\nexports.functions = {' + names.join(',') + '};', { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { exports, ...context });
  return exports.functions;
}

test('Excel enquiry export omits internal fields and round trips country code, phone, referral and category', () => {
  const lib = load('lib/enquiries.ts');
  const { enquiryExportRows } = extract('app/enquiries/page.tsx', ['enquiryExportRows'], { splitEnquiryPhone: lib.splitEnquiryPhone });
  const rows = enquiryExportRows([{ enquiryReference: 'GEN0001', name: '=NAME', email: 'fixture@example.test', phone: '+447700900123', countryCode: '+44', subject: 'Tour enquiry - Hampi', tourId: 'TOUR1', tourName: 'Hampi', source: 'Referral', referredBy: 'Existing client', message: 'Private message', status: 'New' }]);
  assert.deepEqual(Array.from(rows[0]).filter(field => ['Created At','Updated At','Date','Time','Message','Status'].includes(field)), []);
  const workbook = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), 'Enquiries');
  const restored = XLSX.read(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' });
  const record = XLSX.utils.sheet_to_json(restored.Sheets.Enquiries)[0];
  assert.equal(record['Country Code'], '+44'); assert.equal(record.Phone, '7700900123');
  assert.equal(restored.Sheets.Enquiries.B2.t, 's'); assert.equal(restored.Sheets.Enquiries.B2.f, undefined);
  const normalized = Object.fromEntries(Object.entries(record).map(([key,value]) => [key.toLowerCase().replace(/[^a-z]/g,''),value]));
  const payload = lib.createEnquiryImportPayload(normalized);
  assert.equal(payload.countryCode, '+44'); assert.equal(payload.phone, '7700900123'); assert.equal(payload.referredBy, 'Existing client');
  assert.equal(lib.getEnquiryCategory(payload), 'group');
  assert.equal(lib.createEnquiryImportPayload({ name:'Old CSV',phone:'+919000000000',countrycode:91,email:'fixture@example.test' }).phone, '9000000000');
});

test('invoice Excel export preserves numeric amounts and saved invoice numbers', () => {
  let saved;
  const xlsx = { ...XLSX, writeFile(book, filename) { assert.match(filename, /\.xlsx$/); saved = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }); } };
  const { toXlsx } = extract('app/reports/page.tsx', ['toXlsx'], { XLSX: xlsx, dateFormat: new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata'}) });
  toXlsx([{ invoiceNumber:'AT-INV-000001',dateValue:new Date('2026-12-01'),clientName:'Fixture',members:2,tourName:'Hampi',beforeTax:1000,cgst:25,sgst:25,tcs:0,withTax:1050,fare:200,total:1250,remark:'' }]);
  const sheet = XLSX.read(saved, { type: 'buffer' }).Sheets.Invoices;
  const row = XLSX.utils.sheet_to_json(sheet)[0]; assert.equal(row['Invoice No.'],'AT-INV-000001'); assert.equal(row['Final Amount'],1250); assert.equal(sheet.L2.t,'n');
});

test('month report requests keep authentication and send a calendar month instead of a rolling day count', async () => {
  let url;
  const reports = load('lib/reports.ts', { '@/lib/api': { apiRequest: async value => { url = value; } }, '@/lib/admin-auth': { getAdminSession: () => ({ sessionId:'fixture' }) } });
  await reports.getAdminReport('2026-12'); assert.equal(url, '/api/admin/dashboard/reports?month=2026-12');
});

test('following a dashboard link exits a dirty editor without a save prompt or automatic submission', () => {
  const handlers = {};
  class Element { closest() { return null; } }
  class Form extends Element { constructor() { super(); this.dataset={adminUnsaved:'true'}; } }
  class Anchor extends Element {
    closest(selector) { return selector.includes('a[') ? this : null; }
    getAttribute(key) { return key === 'href' ? '/enquiries' : null; }
    hasAttribute() { return false; }
    textContent = 'Enquiries';
  }
  const form = new Form(); let warnings = 0, blocked = 0;
  const document = { querySelectorAll:()=>[],querySelector:()=>form.dataset.adminUnsaved ? form : null,addEventListener:(name,handler)=>{handlers[name]=handler;},removeEventListener(){} };
  const source = fs.readFileSync(path.join(__dirname,'../components/admin-dashboard/admin-save-reminder.tsx'),'utf8');
  const exports = {};
  vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports,document,Element,HTMLFormElement:Form,HTMLAnchorElement:Anchor,window:{addEventListener(){},removeEventListener(){}},require:name=>name==='react'?{useRef:()=>({current:0}),useEffect:fn=>fn()}:name==='next/navigation'?{usePathname:()=>'/pages/home'}:{useToast:()=>({warning(){warnings++;}})}});
  exports.AdminSaveReminder();
  form.dataset.adminUnsaved='true';
  handlers.click({target:new Anchor(),preventDefault(){blocked++;},stopPropagation(){blocked++;},stopImmediatePropagation(){blocked++;}});
  assert.equal(form.dataset.adminUnsaved,undefined); assert.equal(warnings,0); assert.equal(blocked,0);
});
