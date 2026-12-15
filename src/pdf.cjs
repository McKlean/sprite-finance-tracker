// PDF statement reader. Text is read with its page position, so columns (paid in / withdrawn / balance)
// are told apart by where they sit rather than by text order, which many bank PDFs scramble.
const {parseMoney} = require('./importers.cjs');

const MONTHS = {JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12};
const FULL = {january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12};
const MONEY = /^£?\s?-?[\d,]*\d\.\d{2}(\s?-)?$/;
const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

// pages: [{items:[{str,x,y,w}]}], y measured downwards from the top of the page.
async function extract(buffer) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({data: new Uint8Array(buffer), useSystemFonts: true, verbosity: 0}).promise;
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n), vp = page.getViewport({scale: 1}), tc = await page.getTextContent();
    pages.push({items: tc.items.filter(i => i.str && i.str.trim()).map(i => ({str: i.str.trim(), x: i.transform[4], y: vp.height - i.transform[5], w: i.width}))});
  }
  return pages;
}

// Group runs that share a baseline into lines, left to right.
function toLines(items, tol = 2.5) {
  const lines = [];
  for (const it of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const line = lines.find(l => Math.abs(l.y - it.y) <= tol);
    if (line) line.items.push(it); else lines.push({y: it.y, items: [it]});
  }
  for (const l of lines) { l.items.sort((a, b) => a.x - b.x); l.text = l.items.map(i => i.str).join(' '); }
  return lines.sort((a, b) => a.y - b.y);
}
const right = i => i.x + i.w;
const moneyOf = i => MONEY.test(i.str.replace(/\s+/g, ' ')) ? parseMoney(i.str.replace(/\s+/g, ' ')) : NaN;
const isMoney = i => MONEY.test(i.str.replace(/\s+/g, ' '));
const allText = pages => pages.flatMap(p => toLines(p.items).map(l => l.text)).join('\n');

// ---- NatWest style: Date | Description | Paid In | Withdrawn | Balance
function parseTable(pages) {
  const rows = [], errors = [];
  let prev = null, lastDate = null, lastMonth = 0, year = null;
  const yearMatch = allText(pages).match(/\b\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3}\s+(\d{4})\b/);
  if (yearMatch) year = +yearMatch[1];
  let cols = null;
  for (const page of pages) {
    const lines = toLines(page.items);
    const hdr = lines.find(l => /\bDate\b/i.test(l.text) && /Description/i.test(l.text) && /(Paid In|Money in|Credit)/i.test(l.text) && /(Withdrawn|Paid out|Money out|Debit)/i.test(l.text));
    if (hdr) {
      const edge = re => { const i = hdr.items.find(x => re.test(x.str)); return i ? right(i) : null; };
      cols = {in: edge(/paid in|money in|credit/i), out: edge(/withdrawn|paid out|money out|debit/i), bal: edge(/balance/i)};
      const descItem = hdr.items.find(x => /description/i.test(x.str));
      cols.descX = descItem ? descItem.x - 4 : 100;
    }
    if (!cols || !cols.in || !cols.out) continue;
    let open = null;
    for (const line of lines.filter(l => !hdr || l.y > hdr.y + 3)) {
      if (/^(National Westminster|Interest \(variable\)|Account Name)/i.test(line.text)) break;
      const dateTxt = line.items.filter(i => i.x < cols.descX).map(i => i.str).join(' ');
      const dm = dateTxt.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3})(?:\s+(\d{4}))?$/);
      if (dm && MONTHS[dm[2].toUpperCase()]) {
        const m = MONTHS[dm[2].toUpperCase()];
        if (dm[3]) year = +dm[3]; else if (lastMonth && m < lastMonth) year++;
        lastMonth = m; lastDate = iso(year, m, +dm[1]);
      }
      const desc = [], money = {in: null, out: null, bal: null};
      for (const it of line.items) {
        if (it.x < cols.descX) continue;
        if (isMoney(it) && right(it) > cols.in - 40) {
          const v = moneyOf(it), cands = [['in', cols.in], ['out', cols.out], ['bal', cols.bal]].filter(c => c[1]);
          const best = cands.reduce((a, b) => Math.abs(right(it) - a[1]) <= Math.abs(right(it) - b[1]) ? a : b);
          if (Math.abs(right(it) - best[1]) < 22) money[best[0]] = v; else desc.push(it.str);
        } else desc.push(it.str);
      }
      if (!money.in && money.in !== 0 && money.out === null && money.bal === null && /^\d{1,4}$/.test(desc.join(' ').trim())) continue; // wrapped tail of a reference
      open = open || {desc: []};
      open.desc.push(...desc);
      const hasMoney = money.in !== null || money.out !== null || money.bal !== null;
      if (!hasMoney) continue;
      const text = open.desc.join(' ').replace(/\s+/g, ' ').trim();
      const bal = money.bal;
      if (/^(balance )?(brought|carried) forward/i.test(text)) { if (bal !== null) prev = bal; open = null; continue; }
      let amount = null;
      if (money.in !== null) amount = Math.abs(money.in);
      if (money.out !== null) amount = (amount || 0) - Math.abs(money.out);
      if (bal !== null && prev !== null) {
        const delta = bal - prev;
        if (amount === null || Math.abs(delta) !== Math.abs(amount)) amount = delta; // the running balance is the ground truth
      }
      if (amount === null || !lastDate) { errors.push({line: Math.round(line.y), reason: 'Could not read a transaction row'}); open = null; continue; }
      rows.push({date: lastDate, amount, description: text, balanceAfter: bal === null ? undefined : bal});
      if (bal !== null) prev = bal; else if (prev !== null) prev += amount;
      open = null;
    }
  }
  return {rows, errors};
}

// ---- NatWest credit card: Trans Date | Post Date | Reference | Description | Amount (trailing "-" = credit)
function parseCard(pages) {
  const rows = [], errors = [];
  const text = allText(pages);
  const sd = text.match(/Summary\s+(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/);
  const stmt = sd && FULL[sd[2].toLowerCase()] ? {y: +sd[3], m: FULL[sd[2].toLowerCase()], d: +sd[1]} : null;
  if (!stmt) throw Error('Could not find the statement date in this card statement.');
  let newBalance = null;
  for (const page of pages) {
    const lines = toLines(page.items);
    for (const line of lines) {
      if (/New Balance/i.test(line.text) && newBalance === null) { const m = line.items.filter(isMoney).map(moneyOf).filter(v => !Number.isNaN(v)); if (m.length) newBalance = Math.abs(m[m.length - 1]); }
      const left = line.items.filter(i => i.x < 205).map(i => i.str).join(' ');
      const dm = left.match(/^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{1,2})\s+([A-Za-z]{3})/);
      if (!dm || !MONTHS[dm[2].toUpperCase()]) continue;
      const m = MONTHS[dm[2].toUpperCase()];
      const y = m > stmt.m ? stmt.y - 1 : stmt.y;
      const amt = line.items.filter(i => i.x >= 480 && /[\d,]+\.\d{2}/.test(i.str));
      if (!amt.length) { errors.push({line: Math.round(line.y), reason: 'No amount on a card row'}); continue; }
      const credit = /-\s*$/.test(amt.map(i => i.str).join(' ')) || line.items.some(i => i.x >= 560 && i.str === '-');
      const value = Math.abs(parseMoney(amt[0].str.replace(/-/g, '')));
      const desc = line.items.filter(i => i.x >= 205 && i.x < 480).map(i => i.str).join(' ').replace(/\s+/g, ' ').trim();
      const ref = left.replace(dm[0], '').trim();
      rows.push({date: iso(y, m, +dm[1]), amount: credit ? value : -value, description: desc, reference: ref});
    }
  }
  return {rows, errors, statementDate: iso(stmt.y, stmt.m, stmt.d), newBalance};
}

function tidyNatWest(description) {
  let s = description.replace(/\s+/g, ' ').trim(), merchant = s;
  let m;
  if (/^(CARD PAYMENT TO|DIRECT DEBIT PAYMENT TO|BILL PAYMENT|BANK GIRO CREDIT|STANDING ORDER|FASTER PAYMENTS? RECEIPT|CREDIT FROM|CASH WITHDRAWAL|TRANSFER)/i.test(s) || /\(VIA (GOOGLE|APPLE) PAY\)/i.test(s)) {
    merchant = s.replace(/,?\s*MANDATE NO\s*\d*$/i, '').replace(/,?\s*ON \d{2}-\d{2}-\d{4}$/i, '').replace(/\s*\(VIA (?:GOOGLE|APPLE) PAY\),?/i, '');
    if ((m = merchant.match(/^BANK GIRO CREDIT REF \S+ (.*?)(?:,\s*\d+)?$/i))) merchant = m[1];
    else if ((m = merchant.match(/^BILL PAYMENT FROM (.*?),?\s+REFERENCE\b.*$/i))) merchant = 'From ' + m[1];
    else if ((m = merchant.match(/^BILL PAYMENT VIA FASTER PAYMENT TO (.*?)\s+REFERENCE\b.*$/i))) merchant = 'To ' + m[1];
    else if ((m = merchant.match(/^DIRECT DEBIT PAYMENT TO (.*?)\s+REF\b.*$/i))) merchant = m[1];
    else if ((m = merchant.match(/^CARD PAYMENT TO (.*)$/i))) merchant = m[1];
    merchant = merchant.replace(/\s+/g, ' ').replace(/[,\s]+$/, '').trim();
    return {description: s, merchant};
  }
  if ((m = s.match(/^Card Transaction \d{4} \d{2}[A-Z]{3}\d{2} (?:CD )?(.*)$/i))) merchant = m[1];
  else if ((m = s.match(/^Direct Debit (.*)$/i))) merchant = m[1];
  else if ((m = s.match(/^Automated Credit (?:[A-Z0-9]{6,} )?(.*?)(?: FP \d.*)?$/i))) merchant = m[1];
  else if ((m = s.match(/^OnLine Transaction (From|To) A\/C (\d+).*$/i))) merchant = '';
  merchant = merchant.replace(/\s+(USD|EUR|CAD|AUD|JPY|CHF|SEK|NOK|DKK|PLN)\s+[\d.,]+\s+VRATE.*$/i, '').replace(/\s+(GB|GBR)$/i, '').replace(/\s+\d{10,}$/, '').trim();
  if (/^OnLine Transaction (From|To) A\/C/i.test(s)) s = s.replace(/^OnLine Transaction (From|To) A\/C (\d+).*$/i, (_, d, n) => `Transfer ${d.toLowerCase()} account ${n}`);
  return {description: s, merchant};
}

function summarise(pages) {
  const text = allText(pages);
  const card = text.match(/MasterCard Number\s+((?:\d{4}\s?){3}(\d{4}))/i);
  if (card) return {type: 'card', last4: card[2]};
  const acct = text.match(/\b(\d{8})\b\s+(\d{2}-\d{2}-\d{2})/) || text.match(/Account number:?\s*(\d{8})/i);
  return {type: 'table', accountNumber: acct ? acct[1] : '', sortCode: acct ? acct[2] : ''};
}

// -> same shape the CSV importer produces, plus an `anchor` (a date and the bank's own balance on it)
function parsePages(pages) {
  const info = summarise(pages);
  if (info.type === 'card') {
    const r = parseCard(pages);
    if (!r.rows.length && !r.errors.length) throw Error('No transactions found in this card statement.');
    return {format: 'bank', source: 'pdf', signed: true, key: 'pdf:card:' + info.last4, rows: r.rows.map(x => ({...x, ...tidyNatWest(x.description)})), errors: r.errors,
      anchor: r.newBalance === null ? null : {date: r.statementDate, balance: -r.newBalance}, meta: info};
  }
  const r = parseTable(pages);
  if (!r.rows.length) throw Error('Could not find a table of transactions in this PDF. Download the CSV from your bank instead, or ask for this layout to be supported.');
  const last = [...r.rows].reverse().find(x => x.balanceAfter !== undefined);
  return {format: 'bank', source: 'pdf', signed: true, key: 'pdf:' + (info.accountNumber || 'table'), rows: r.rows.map(x => ({...x, ...tidyNatWest(x.description)})), errors: r.errors,
    anchor: last ? {date: last.date, balance: last.balanceAfter} : null, meta: info};
}

async function parsePDF(buffer) { return parsePages(await extract(buffer)); }

module.exports = {parsePDF, parsePages, parseTable, parseCard, toLines, extract, tidyNatWest};
