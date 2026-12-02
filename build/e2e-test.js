// End-to-end run of the desktop app: drives every tab, checks business rules, makes screenshots and PDFs.
const { _electron } = require('playwright');
const fs = require('fs');
const path = require('path');
const APP = require('path').join(__dirname, '..');
const OUT = process.argv[2];
const DATA = path.join(OUT, 'userdata');
fs.rmSync(DATA, { recursive: true, force: true });
fs.mkdirSync(DATA, { recursive: true });

const ok = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('  ✓ ' + m); };

(async () => {
  const app = await _electron.launch({
    executablePath: require(APP + '/node_modules/electron'),
    args: [APP, '--no-sandbox'],
    env: { ...process.env, RUKN_DATA_DIR: DATA },
  });
  const w = await app.firstWindow();
  await w.setViewportSize({ width: 1280, height: 800 });
  const errs = [];
  w.on('pageerror', (e) => errs.push(e.message));
  w.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await w.waitForSelector('#nav button');
  const shot = (n) => w.screenshot({ path: path.join(OUT, n + '.png') });
  const go = (t) => w.evaluate((t) => go(t), t);
  const S = () => w.evaluate(() => JSON.parse(JSON.stringify(S)));

  ok(await w.evaluate(() => DESK && !!window.api), 'desktop bridge active');
  ok(await w.evaluate(() => document.fonts.check('16px Tajawal', 'ركن')), 'Tajawal font loaded locally');

  // traders
  await go('cl');
  await w.click('text=+ ملف تاجر جديد');
  await w.fill('#t_n', 'أبو خالد للسيارات'); await w.fill('#t_p', '0791234567'); await w.fill('#t_a', 'الزرقاء - المنطقة الحرة');
  await w.click('text=حفظ ملف التاجر');
  // transaction with autofill
  await go('tx');
  await w.click('text=+ معاملة جديدة');
  await w.fill('#n_n', 'أبو خالد للسيارات'); await w.dispatchEvent('#n_n', 'input');
  ok((await w.inputValue('#n_p')) === '0791234567', 'trader details auto-filled in new transaction');
  await w.fill('#n_o', 'محمد أحمد العلي'); await w.fill('#n_v', 'JTDBR32E720123456'); await w.fill('#n_c', 'Toyota Camry'); await w.fill('#n_m', '2023');
  await w.click('text=حفظ المعاملة');
  await w.click('text=+ معاملة جديدة');
  await w.fill('#n_n', 'شركة النور'); await w.fill('#n_o', 'سامي يوسف'); await w.fill('#n_v', '5YJ3E1EA7KF000001'); await w.fill('#n_c', 'Tesla Model 3');
  await w.click('text=حفظ المعاملة');
  let s = await S();
  ok(s.txs.length === 2 && s.traders.length === 2, 'two transactions, new trader file created automatically');
  await shot('01-transactions');

  // archive: only for an existing open transaction
  await go('arc');
  ok(await w.isVisible('#a_n'), 'archive "new" lists open transactions');
  await w.click('text=فتح ملف الأرشيف');
  await w.fill('#dti_' + (await S()).files[0].id, 'البيان الجمركي');
  fs.writeFileSync(path.join(OUT, 'sample.png'), fs.readFileSync(APP + '/build/icon.png'));
  await w.setInputFiles('#dfi_' + (await S()).files[0].id, path.join(OUT, 'sample.png'));
  await w.click('text=+ إضافة وثيقة');
  await w.waitForFunction(() => S.files[0].docs.length === 1);
  await w.waitForFunction(() => { const i = document.querySelector('.dth img'); return i && i.complete && i.naturalWidth > 0; });
  ok(true, 'document uploaded and thumbnail served from local archive');
  await shot('02-archive');

  // invoice
  await go('inv');
  await w.click('text=+ فاتورة جديدة');
  await w.selectOption('#it', { index: 0 });
  await w.fill('#idc', '2025/123456');
  const fee = async (k, a) => { await w.fill('#f' + k, String(a)); };
  await fee(0, 50); await fee(1, 1200); await fee(3, 12); await fee(6, 40); await fee(8, 15); await fee(9, 10);
  await w.dispatchEvent('#f0', 'input');
  await w.click('text=إصدار الفاتورة');
  s = await S();
  ok(s.invs.length === 1 && s.invs[0].total === 1327, 'invoice total 1327.00');
  // receipt with overpayment -> trader balance
  await w.evaluate(() => rvStart(S.invs[0].id));
  await w.fill('#rv_a', '1400');
  await w.click('text=حفظ فقط');
  s = await S();
  ok(s.traders[0].bal === 73 && s.rcpts[0].no === 'RV-000001', 'overpayment 73.00 added to trader balance');
  // edit invoice down -> recalculated
  await w.evaluate(() => editI(S.invs[0].id));
  await w.fill('#f1', '1100'); await w.dispatchEvent('#f1', 'input');
  await w.click('text=حفظ التعديل');
  s = await S();
  ok(s.invs[0].total === 1227 && Math.abs(s.traders[0].bal - 173) < 1e-6, 'invoice lowered: excess moved to balance (173.00)');
  await w.evaluate(() => ipick(S.invs[0].id));
  await shot('03-invoices');

  // print preview + real PDF
  await w.evaluate(() => printInv(S.invs[0].id));
  await w.waitForTimeout(400);
  await shot('04-invoice-preview');
  const pdfOf = async (name) => {
    const buf = await app.evaluate(async ({ BrowserWindow }) => {
      const wc = BrowserWindow.getAllWindows()[0].webContents;
      const b = await wc.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true });
      return b.toString('base64');
    });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(buf, 'base64'));
  };
  await pdfOf('invoice.pdf');
  await w.evaluate(() => paClose());

  // reports: revenue rule
  await go('rep');
  await w.click('text=استخراج التقرير');
  const rep = await w.evaluate(() => LASTREP.kpis);
  ok(rep[0][1].startsWith('58.00'), 'fees revenue = 50 + 2×(كارسير12, ترخيص, إخراج, تنازل) = 58.00');
  await shot('05-report');
  await w.evaluate(() => repPrint());
  await pdfOf('report.pdf');
  await w.evaluate(() => paClose());

  // vehicles
  await go('veh');
  await w.evaluate(() => { vmode = 'new'; render(); });
  await w.fill('#v_t', 'BYD Song'); await w.fill('#v_c', 'Plus'); await w.fill('#v_y', '2025');
  await w.selectOption('#v_u', 'كهرباء'); await w.fill('#v_k', '71.8');
  await w.fill('#v_e', '18500'); await w.fill('#v_d', '1500'); await w.dispatchEvent('#v_d', 'input'); await w.fill('#v_f', '75'); await w.dispatchEvent('#v_f', 'input');
  await w.click('text=حفظ القيد');
  await shot('06-vehicles');

  // stock
  await go('stk');
  await w.evaluate(() => { smode = 'add'; render(); });
  await w.fill('#s_v', 'WVWZZZ1KZAW000111'); await w.click('button:has-text("إضافة للمخزون") >> nth=1');
  await w.evaluate(() => { smode = 'out'; render(); });
  await w.fill('#o_to', 'أحمد'); await w.fill('#o_of', 'مكتب الأمل'); await w.fill('#o_p', '25');
  await w.click('button:has-text("إخراج من المخزون") >> nth=1');
  ok((await S()).stock[0].out.price === 25, 'stock item sold out of stock');
  await w.evaluate(() => { smode = 'view'; SF = 'الكل'; render(); });
  await shot('07-stock');

  // quotation
  await go('quo');
  await w.evaluate(() => { qmode = 'new'; render(); });
  await w.selectOption('#q_bk', 'البنك العربي');
  await w.fill('#q_p', 'خالد محمود'); await w.fill('#q_ty', 'Toyota'); await w.fill('#q_ct', 'Land Cruiser'); await w.fill('#q_md', '2024');
  await w.fill('#q_cl', 'أبيض'); await w.fill('#q_v', 'JTMHV05J804000001'); await w.fill('#q_pr', '245000'); await w.dispatchEvent('#q_pr', 'input');
  ok((await w.textContent('#q_w')).startsWith('مائتان وخمسة وأربعون ألفاً'), 'price in words: ' + (await w.textContent('#q_w')));
  ok(await w.evaluate(() => priceWords(200000)) === 'مائتا ألف دينار أردني فقط لا غير', '200000 → "مائتا ألف"');
  await w.click('text=حفظ عرض السعر');
  await w.evaluate(() => quoPrint(S.quotes[0].id));
  await w.waitForTimeout(400);
  await shot('08-quote-preview');
  await pdfOf('quote.pdf');
  await w.evaluate(() => paClose());

  // settings + export/import round trip
  await go('set');
  await shot('09-settings');
  const exported = JSON.stringify(await S());
  fs.writeFileSync(path.join(OUT, 'export.json'), exported);
  // simulate the prototype's localStorage dump being imported in a clean install
  await w.evaluate(() => { S.txs = []; S.invs = []; S.traders = []; S.quotes = []; save(); render(); });
  await w.setInputFiles('#imf', path.join(OUT, 'export.json'));
  w.once('dialog', (d) => d.accept());
  await w.click('button:has-text("استيراد")');
  await w.waitForEvent('load');
  await w.waitForSelector('#nav button');
  ok(await w.evaluate(() => S.invs.length === 1 && S.txs.length === 2), 'import restored data after reload');
  ok(true, 'import restored data from JSON');

  await go('home');
  await shot('10-home');

  // persistence: restart the app, data must still be there
  await app.close();
  const app2 = await _electron.launch({ executablePath: require(APP + '/node_modules/electron'), args: [APP, '--no-sandbox'], env: { ...process.env, RUKN_DATA_DIR: DATA } });
  const w2 = await app2.firstWindow();
  await w2.waitForSelector('#nav button');
  const n = await w2.evaluate(() => [S.txs.length, S.invs.length, S.quotes.length, S.files[0].docs.length]);
  ok(n.join() === '2,1,1,1', 'data survives restart ' + n.join());
  await app2.close();
  ok(fs.readdirSync(path.join(DATA, 'snapshots')).some((f) => f.startsWith('daily-')), 'daily safety copy written');
  ok(errs.length === 0, 'no page errors ' + (errs.length ? JSON.stringify(errs) : ''));
  console.log('ALL PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
