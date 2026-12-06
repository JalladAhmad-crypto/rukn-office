// Reads the Jordan Customs "نموذج معاينة المركبات" PDF (the official one exported by the
// customs system, which carries real text) and returns its fields.
// Works offline: the PDF text is read with pdf.js and placed by its position on the page.
const path = require('path');
const { pathToFileURL } = require('url');

let pdfjsP = null;
function pdfjs() {
  if (!pdfjsP) {
    const p = require.resolve('pdfjs-dist/legacy/build/pdf.mjs');
    pdfjsP = import(pathToFileURL(p.replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep)).href);
  }
  return pdfjsP;
}

// labels of the upper table (label -> key); their value sits in the cell to their left
const TOP = {
  'رقم البيان': 'decl', 'تاريخ البيان': 'declDate', 'رقم الشاصي': 'vin', 'رقم المحرك': 'engine',
  'الموديل': 'year', 'ترميز الشاصي': 'vinCode', 'نوع الوقود': 'fuelRaw', 'نوع المركبة': 'type',
  'سعة المحرك': 'cc', 'صنف المركبة': 'cat', 'قدرة المحرك': 'kw', 'سعة البطارية': 'kwh',
  'صنف فرعي': 'sub', 'رقم الغرفة': 'room', 'المنشأ': 'origin', 'عدد الكبائن': 'cabins',
  'كود الاضافات': 'extrasCode', 'عدد المحاور': 'axles', 'الوزن القائم': 'weight',
  'لون': 'color', 'اللون الفرعي': 'color2', 'عدد الإطارات': 'tyres', 'عدد': null,
  'عدد الأبواب': 'doors', 'نوع الدفع': 'drive', 'طاقة الرفع': 'load',
  'صفة الإستخدام': 'usage', 'حالة المركبة': 'condition',
};
// other words that belong to labels (second lines, units)
const LABEL_BITS = new Set(['المركبة', 'المقاعد', 'الاسطوانات', 'CC', 'KW', 'KwH', 'kWh', '(V)(17)']);

const clean = (s) => String(s || '').normalize('NFKC').replace(/\s+/g, ' ').trim();

function fuelOf(raw) {
  const s = clean(raw);
  if (!s) return '';
  if (/REEV|ممدد|مدى/i.test(s)) return 'REEV';
  if (/مايلد|mild/i.test(s)) return 'مايلد هايبريد';
  if (/(بنزين|ديزل|petrol|diesel)/i.test(s) && /(كهرب|electric)/i.test(s)) return 'هايبريد';
  if (/هايبر|هجين|hybrid/i.test(s)) return 'هايبريد';
  if (/كهرب|electric/i.test(s)) return 'كهرباء';
  if (/ديزل|سولار|diesel/i.test(s)) return 'ديزل';
  if (/بنزين|petrol|gasoline/i.test(s)) return 'بنزين';
  return '';
}

async function parseInspection(buf) {
  const lib = await pdfjs();
  const doc = await lib.getDocument({ data: new Uint8Array(buf), useSystemFonts: true, isEvalSupported: false }).promise;
  const page = await doc.getPage(1);
  const tc = await page.getTextContent();
  const items = tc.items
    .map((it) => ({ s: clean(it.str), x: it.transform[4], y: it.transform[5], w: it.width }))
    .filter((it) => it.s);
  const all = items.map((i) => i.s).join(' ');
  if (!/معاينة/.test(all) || !/الشاصي/.test(all)) {
    throw new Error('هذا الملف مش نموذج معاينة مركبات، أو إنه صورة ممسوحة (سكانر) ما فيها نص');
  }

  const isLabel = (it) => it.s in TOP || LABEL_BITS.has(it.s);
  const out = {};

  // header numbers
  const hm = (re) => { const m = all.match(re); return m ? m[1] : ''; };
  out.formNo = hm(/رقم النموذج\s*:\s*(\d+)/);
  out.inspNo = hm(/رقم المعاينة\s*:\s*(\d+)/);

  // upper table: the cell left of each label, same row
  const gridTop = (items.find((i) => i.s === 'صفة الإستخدام') || { y: 0 }).y - 12;
  for (const L of items) {
    const key = TOP[L.s];
    if (!key || L.y < gridTop) continue;
    const row = items
      .filter((i) => i !== L && Math.abs(i.y - L.y) <= 12 && i.x + i.w <= L.x + 1 && i.x > 60)
      .sort((a, b) => b.x - a.x);
    const cell = [];
    for (const i of row) {
      if (isLabel(i)) break;
      if (cell.length && cell[0].x - (i.x + i.w) > 40 && Math.abs(cell[0].y - i.y) < 3) break;
      cell.push(i);
    }
    cell.sort((a, b) => b.y - a.y || b.x - a.x);
    out[key] = cell.map((i) => i.s).join(' ');
  }

  // extras grid: header rows (names) alternate with value rows (X / نعم / text)
  const notesL = items.find((i) => /^ملاحظات/.test(i.s));
  const gridBottom = notesL ? notesL.y + 8 : 0;
  const g = items.filter((i) => i.y < gridTop && i.y > gridBottom).sort((a, b) => b.y - a.y);
  const bands = [];
  for (const it of g) {
    const b = bands[bands.length - 1];
    if (b && b.lastY - it.y <= 12) { b.items.push(it); b.lastY = it.y; } else bands.push({ items: [it], lastY: it.y });
  }
  const extras = [];
  for (let k = 0; k + 1 < bands.length; k += 2) {
    const cols = [];
    for (const it of bands[k].items) {
      const c = it.x + it.w / 2;
      let col = cols.find((o) => Math.abs(o.c - c) < 16);
      if (!col) { col = { c, parts: [], vals: [] }; cols.push(col); }
      col.parts.push(it);
    }
    for (const it of bands[k + 1].items) {
      const c = it.x + it.w / 2;
      const col = cols.reduce((best, o) => (!best || Math.abs(o.c - c) < Math.abs(best.c - c) ? o : best), null);
      if (col && Math.abs(col.c - c) < 26) col.vals.push(it);
    }
    cols.sort((a, b) => b.c - a.c);
    for (const col of cols) {
      const name = col.parts.sort((a, b) => b.y - a.y || b.x - a.x).map((i) => i.s).join(' ').replace(/\s*\+$/, '');
      const val = col.vals.sort((a, b) => b.y - a.y || b.x - a.x).map((i) => i.s).join('');
      if (!val || /^x$/i.test(val) || /^(لا|0|لايوجد|لا يوجد|غير موجود|بدون)$/.test(val)) continue;
      extras.push(val === 'نعم' ? name : `${name}: ${val}`);
    }
  }
  out.extras = extras;

  // notes under "ملاحظات:"
  if (notesL) {
    const sign = items.find((i) => /^توقيع/.test(i.s));
    out.notes = items
      .filter((i) => i !== notesL && i.y < notesL.y - 2 && i.y > (sign ? sign.y + 4 : notesL.y - 60))
      .sort((a, b) => b.y - a.y || b.x - a.x).map((i) => i.s).join(' ');
  }
  out.fuel = fuelOf(out.fuelRaw);
  const num = (s) => { const m = String(s || '').match(/\d+(\.\d+)?/); return m ? +m[0] : 0; };
  out.kwh = num(out.kwh) || '';
  out.kw = num(out.kw) || '';
  out.cc = num(out.cc) || '';
  if (out.color2) out.color = [out.color, out.color2].filter(Boolean).join(' / ');
  for (const k of Object.keys(out)) if (out[k] === '' || out[k] == null) delete out[k];
  return out;
}

module.exports = { parseInspection, fuelOf };
