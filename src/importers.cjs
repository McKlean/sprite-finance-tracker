// CSV importers for Santander, NatWest, Monzo, Trading 212 and Crypto.com exports (plus a generic fallback).
const crypto = require('node:crypto');

function parseCSV(text) {
  text = String(text).replace(/^﻿/, '');
  const rows = [];
  let row = [], field = '', quoted = false;
  const delim = (text.split('\n', 1)[0].match(/;/g) || []).length > (text.split('\n', 1)[0].match(/,/g) || []).length ? ';' : ',';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false; }
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(x => x.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some(x => x.trim() !== '')) rows.push(row);
  return rows;
}

function toObjects(rows) {
  const [head, ...body] = rows;
  const keys = head.map(h => h.trim());
  return {keys, records: body.map(r => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])))};
}

// "£1,234.56" "(12.30)" "-12.30" "12.30 DR" -> pence (integer) or NaN
function parseMoney(value) {
  if (typeof value === 'number') return Math.round(value * 100);
  let s = String(value ?? '').trim();
  if (!s) return NaN;
  let negative = /^\(.*\)$/.test(s) || /^-/.test(s) || /\bDR\b/i.test(s) || /-$/.test(s);
  s = s.replace(/[^0-9.,]/g, '');
  if (/,\d{1,2}$/.test(s) && !/\./.test(s)) s = s.replace(',', '.'); // European decimal comma
  s = s.replace(/,/g, '');
  if (!s) return NaN;
  const n = Math.round(parseFloat(s) * 100);
  return negative ? -Math.abs(n) : n;
}
const parseNumber = v => { const n = parseFloat(String(v ?? '').replace(/[^0-9.\-eE]/g, '')); return Number.isFinite(n) ? n : NaN; };

const MONTHS = {jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,sept:9,oct:10,nov:11,dec:12};
// -> {date:'YYYY-MM-DD', time:'HH:MM'} or null
function parseDate(value) {
  const s = String(value ?? '').trim();
  let m, y, mo, d, time = '';
  const t = s.match(/(\d{1,2}):(\d{2})/); if (t) time = t[1].padStart(2, '0') + ':' + t[2];
  if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})/))) [y, mo, d] = [m[1], m[2], m[3]];
  else if ((m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})/))) { d = m[1]; mo = m[2]; y = m[3].length === 2 ? '20' + m[3] : m[3]; }
  else if ((m = s.match(/^(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})/)) && MONTHS[m[2].toLowerCase().slice(0, m[2].toLowerCase().startsWith('sept') ? 4 : 3)]) { d = m[1]; mo = MONTHS[m[2].toLowerCase().slice(0, m[2].toLowerCase().startsWith('sept') ? 4 : 3)]; y = m[3]; }
  else return null;
  const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const check = new Date(iso + 'T00:00:00Z');
  if (Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== iso) return null;
  return {date: iso, time};
}

const lower = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.toLowerCase(), v]));
const pick = (rec, names) => { for (const n of names) if (rec[n] !== undefined && rec[n] !== '') return rec[n]; return ''; };

// Monzo category names -> our category ids
const monzoCategories = {
  groceries:'groceries', 'eating out':'eating-out', transport:'transport', bills:'bills', entertainment:'entertainment',
  shopping:'shopping', holidays:'holidays', charity:'gifts', gifts:'gifts', cash:'cash', health:'health', 'personal care':'health',
  family:'general', finances:'fees', expenses:'business', general:'general', income:'other-income'
};

function detect(keys) {
  const k = keys.map(x => x.toLowerCase());
  const has = n => k.includes(n);
  if (has('action') && has('isin') && has('no. of shares')) return 'trading212';
  if (has('timestamp (utc)') && has('transaction kind')) return 'cryptocom';
  if (has('transaction id') && has('money out') && has('money in') && has('emoji')) return 'monzo';
  if (has('transaction id') && has('emoji') && has('amount')) return 'monzo';
  if (has('date') && (has('description') || has('details') || has('narrative') || has('memo'))) return 'bank';
  return '';
}

function parseBank(records, format) {
  const rows = [], errors = [];
  records.forEach((raw, i) => {
    const r = lower(raw);
    const d = parseDate(pick(r, ['date', 'transaction date', 'posting date', 'booking date', 'completed date', 'time']));
    if (!d) { errors.push({line: i + 2, reason: 'Unrecognised date'}); return; }
    let amount = parseMoney(pick(r, ['amount', 'value', 'transaction amount']));
    if (Number.isNaN(amount)) {
      const credit = parseMoney(pick(r, ['money in', 'paid in', 'credit', 'credits', 'credit amount']));
      const debit = parseMoney(pick(r, ['money out', 'paid out', 'debit', 'debits', 'debit amount']));
      amount = (Number.isNaN(credit) ? 0 : Math.abs(credit)) - (Number.isNaN(debit) ? 0 : Math.abs(debit));
      if (Number.isNaN(credit) && Number.isNaN(debit)) { errors.push({line: i + 2, reason: 'No amount'}); return; }
    }
    let description = pick(r, ['description', 'details', 'narrative', 'memo', 'name', 'reference']);
    const type = pick(r, ['type', 'transaction type']);
    const balance = parseMoney(pick(r, ['balance', 'running balance']));
    rows.push({date: d.date, time: d.time, amount, description: tidy(description), balanceAfter: Number.isNaN(balance) ? undefined : balance, reference: type});
  });
  return {rows, errors};
}

// Strip bank noise such as "CARD PAYMENT TO TESCO ON 12-03-2024".
function tidy(s) {
  return String(s).replace(/\s+/g, ' ')
    .replace(/^(card payment to|card purchase|contactless payment to|payment to|direct debit payment to|bill payment to)\s+/i, '')
    .replace(/\s+on\s+\d{1,2}[-/]\d{1,2}[-/]\d{2,4}.*$/i, '')
    .replace(/,?\s*reference.*$/i, m => m.length > 40 ? '' : m)
    .trim();
}

function parseMonzo(records) {
  const rows = [], errors = [];
  records.forEach((raw, i) => {
    const r = lower(raw);
    const d = parseDate((r['date'] || '') + ' ' + (r['time'] || ''));
    if (!d) { errors.push({line: i + 2, reason: 'Unrecognised date'}); return; }
    let amount = parseMoney(r['amount']);
    if (Number.isNaN(amount)) amount = (parseMoney(r['money in']) || 0) - Math.abs(parseMoney(r['money out']) || 0);
    if (Number.isNaN(amount)) { errors.push({line: i + 2, reason: 'No amount'}); return; }
    const type = r['type'] || '';
    const name = r['name'] || '';
    const row = {
      date: d.date, time: d.time, amount, merchant: name,
      description: [name, r['description'] && r['description'] !== name ? r['description'] : ''].filter(Boolean).join(' · '),
      notes: (r['notes and #tags'] || '').replace(/#\S+/g, '').trim(),
      tags: (r['notes and #tags'] || '').match(/#\S+/g) || [],
      reference: r['transaction id'] || ''
    };
    const cat = monzoCategories[(r['category'] || '').toLowerCase()];
    if (cat && cat !== 'general') row.category = cat;
    if (/pot transfer/i.test(type)) { row.potName = name; row.kind = 'transfer'; row.category = 'savings'; }
    rows.push(row);
  });
  return {rows, errors};
}

function parseTrading212(records) {
  const trades = [], cash = [], errors = [];
  records.forEach((raw, i) => {
    const r = lower(raw);
    const d = parseDate(r['time'] || r['time (utc)']);
    if (!d) { errors.push({line: i + 2, reason: 'Unrecognised date'}); return; }
    const action = (r['action'] || '').toLowerCase();
    const total = parseMoney(r['total']);
    const id = r['id'] || '';
    if (/buy|sell/.test(action) && !/currency/.test(action)) {
      const quantity = parseNumber(r['no. of shares']);
      if (!(quantity > 0)) { errors.push({line: i + 2, reason: 'No share quantity'}); return; }
      trades.push({
        date: d.date, time: d.time, side: /sell/.test(action) ? 'sell' : 'buy', symbol: r['ticker'] || r['isin'], isin: r['isin'], name: r['name'],
        quantity, priceNative: parseNumber(r['price / share']), currency: r['currency (price / share)'] || 'GBP',
        value: Math.abs(Number.isNaN(total) ? 0 : total), reference: id
      });
    } else if (/dividend/.test(action)) cash.push({date: d.date, time: d.time, amount: Math.abs(total || 0), description: 'Dividend · ' + (r['name'] || r['ticker']), category: 'interest', kind: 'income', reference: id});
    else if (/interest/.test(action)) cash.push({date: d.date, time: d.time, amount: Math.abs(total || 0), description: 'Interest on cash', category: 'interest', kind: 'income', reference: id});
    else if (/deposit/.test(action)) cash.push({date: d.date, time: d.time, amount: Math.abs(total || 0), description: 'Deposit', reference: id});
    else if (/withdraw/.test(action)) cash.push({date: d.date, time: d.time, amount: -Math.abs(total || 0), description: 'Withdrawal', reference: id});
    else if (/fee|tax/.test(action)) cash.push({date: d.date, time: d.time, amount: -Math.abs(total || 0), description: tidy(r['action']), category: 'fees', reference: id});
  });
  return {trades, cash, errors};
}

const FIAT = new Set(['GBP','USD','EUR','AUD','CAD','CHF','JPY','SGD','AED']);
function parseCryptoCom(records) {
  const trades = [], errors = [];
  records.forEach((raw, i) => {
    const r = lower(raw);
    const d = parseDate(r['timestamp (utc)']);
    if (!d) { errors.push({line: i + 2, reason: 'Unrecognised date'}); return; }
    const kind = (r['transaction kind'] || '').toLowerCase();
    const cur = (r['currency'] || '').toUpperCase(), amount = parseNumber(r['amount']);
    const toCur = (r['to currency'] || '').toUpperCase(), toAmount = parseNumber(r['to amount']);
    const nativeCur = (r['native currency'] || 'GBP').toUpperCase();
    const native = Math.abs(parseNumber(r['native amount']) || 0);
    const value = nativeCur === 'GBP' ? Math.round(native * 100) : 0; // non-GBP values are priced later
    const base = {date: d.date, time: d.time, reference: [r['timestamp (utc)'], kind, cur, r['amount']].join('|'), nativeCurrency: nativeCur, name: ''};
    const add = (side, symbol, quantity, v) => { if (symbol && !FIAT.has(symbol) && quantity > 0) trades.push({...base, side, symbol, quantity, value: v}); };
    if (/purchase|viban_purchase/.test(kind) && toCur && !FIAT.has(toCur)) add('buy', toCur, toAmount || amount, value);
    else if (/purchase/.test(kind) && !FIAT.has(cur)) add('buy', cur, Math.abs(amount), value);
    else if (/crypto_exchange|dust_conversion|swap/.test(kind) || (toCur && !FIAT.has(cur) && !FIAT.has(toCur))) { add('sell', cur, Math.abs(amount), value); add('buy', toCur, toAmount, value); }
    else if (/viban_exchange|sell|withdrawal_to_fiat/.test(kind) && !FIAT.has(cur)) add('sell', cur, Math.abs(amount), value);
    else if (/reward|cashback|interest|earn|airdrop|referral|rebate|bonus/.test(kind) && amount > 0 && !FIAT.has(cur)) add('reward', cur, amount, value);
    else if (/deposit/.test(kind) && amount > 0 && !FIAT.has(cur)) add('buy', cur, amount, value);
    else if (/withdrawal/.test(kind) && amount < 0 && !FIAT.has(cur)) add('sell', cur, Math.abs(amount), value);
  });
  return {trades, errors};
}

function parseFile(text) {
  const rows = parseCSV(text);
  if (rows.length < 2) throw Error('That file looks empty.');
  // Some banks put title lines above the header; find the first row that looks like a header.
  let start = rows.findIndex(r => detect(r.map(x => x.trim())));
  if (start < 0) throw Error('Could not recognise this file. Expected columns such as Date, Description and Amount.');
  const {keys, records} = toObjects(rows.slice(start));
  const format = detect(keys);
  if (format === 'trading212') return {format, ...parseTrading212(records)};
  if (format === 'cryptocom') return {format, ...parseCryptoCom(records)};
  if (format === 'monzo') return {format, ...parseMonzo(records)};
  return {format, ...parseBank(records)};
}

const fingerprint = text => crypto.createHash('sha1').update(text).digest('hex').slice(0, 12);

// Stable identity of a statement file: its format plus any account number it carries, else its column layout.
function fileKey(text) {
  const rows = parseCSV(text);
  const start = rows.findIndex(r => detect(r.map(x => x.trim())));
  if (start < 0) return '';
  const {keys, records} = toObjects(rows.slice(start));
  const format = detect(keys);
  const lowerKeys = keys.map(k => k.toLowerCase());
  const idCol = ['account number', 'account no', 'account name'].find(c => lowerKeys.includes(c));
  const id = idCol && records[0] ? lower(records[0])[idCol].replace(/[^0-9a-z]/gi, '').toLowerCase() : '';
  return format + ':' + (id || lowerKeys.join('|'));
}

module.exports = {fileKey, parseCSV, parseMoney, parseDate, parseFile, parseBank, parseMonzo, parseTrading212, parseCryptoCom, detect, tidy, fingerprint};
