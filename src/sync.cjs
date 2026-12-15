// Optional live data: Trading 212 read-only API and Crypto.com public prices. Nothing here ever places orders.
const T212 = {live: 'https://live.trading212.com/api/v0', demo: 'https://demo.trading212.com/api/v0'};

async function getJSON(fetchImpl, url, headers = {}, timeout = 15000) {
  const res = await fetchImpl(url, {headers: {Accept: 'application/json', ...headers}, signal: AbortSignal.timeout(timeout)});
  if (res.status === 401 || res.status === 403) throw Error('The service rejected the credentials (HTTP ' + res.status + '). Check the key has read permissions.');
  if (res.status === 429) throw Error('Rate limited by the service. Wait a minute and try again.');
  if (!res.ok) throw Error('Request failed (HTTP ' + res.status + ').');
  return res.json();
}

const num = v => { const n = Number(v); return Number.isFinite(n) ? n : null; };

// Normalises both the legacy and the current Trading 212 position shapes. Values are GBP pence.
function normaliseT212Position(p) {
  const inst = p.instrument || {};
  const quantity = num(p.quantity) ?? 0;
  const wallet = p.walletImpact || {};
  let valueGBP = num(wallet.currentValue);
  let costGBP = num(wallet.totalCost);
  const currency = inst.currency || p.currency || '';
  const currentPrice = num(p.currentPrice);
  if (valueGBP === null && num(p.ppl) !== null && num(p.averagePrice) !== null && currency === 'GBP') {
    costGBP = quantity * p.averagePrice; valueGBP = costGBP + p.ppl;
  }
  if (valueGBP === null && currentPrice !== null && /^(GBP|GBX)$/.test(currency)) valueGBP = quantity * currentPrice / (currency === 'GBX' ? 100 : 1);
  return {symbol: inst.ticker || p.ticker, name: inst.name || p.name || inst.ticker || p.ticker, isin: inst.isin || '', quantity, currency, priceNative: currentPrice,
    valueGBP: valueGBP === null ? null : Math.round(valueGBP * 100), costGBP: costGBP === null ? null : Math.round(costGBP * 100)};
}

async function trading212({key, secret, demo = false, fetchImpl = fetch}) {
  if (!key) throw Error('Add your Trading 212 API key first.');
  const headers = {Authorization: 'Basic ' + Buffer.from(`${key}:${secret || ''}`).toString('base64')};
  const base = demo ? T212.demo : T212.live;
  let positions;
  try { positions = await getJSON(fetchImpl, base + '/equity/positions', headers); }
  catch (e) { if (/rejected|Rate/.test(e.message)) throw e; positions = await getJSON(fetchImpl, base + '/equity/portfolio', headers); }
  if (!Array.isArray(positions)) throw Error('Unexpected response from Trading 212.');
  let cash = null;
  try {
    // Trading 212 allows one request per few seconds on these endpoints.
    await new Promise(r => setTimeout(r, fetchImpl === fetch ? 5200 : 0));
    const c = await getJSON(fetchImpl, base + '/equity/account/cash', headers);
    cash = {free: Math.round((num(c.free) ?? 0) * 100), total: Math.round((num(c.total) ?? 0) * 100)};
  } catch {}
  return {positions: positions.map(normaliseT212Position).filter(p => p.symbol && p.quantity > 0), cash};
}

async function fxToGBP(fetchImpl, from = 'USD') {
  const urls = [`https://api.frankfurter.dev/v1/latest?base=${from}&symbols=GBP`, `https://api.frankfurter.app/latest?from=${from}&to=GBP`];
  for (const u of urls) { try { const j = await getJSON(fetchImpl, u); if (j?.rates?.GBP) return j.rates.GBP; } catch {} }
  throw Error('Could not fetch the USD to GBP exchange rate.');
}

// Public Crypto.com Exchange tickers; no key needed. Returns {SYMBOL: gbpPrice}.
async function cryptoPrices(symbols, fetchImpl = fetch) {
  const rate = await fxToGBP(fetchImpl, 'USD');
  const out = {}, missing = [], changes = {};
  for (const symbol of [...new Set(symbols.map(s => s.toUpperCase()))]) {
    let price = null, change = null;
    for (const quote of ['USD', 'USDT', 'USDC']) {
      try {
        const j = await getJSON(fetchImpl, `https://api.crypto.com/exchange/v1/public/get-tickers?instrument_name=${encodeURIComponent(symbol)}_${quote}`);
        const last = num(j?.result?.data?.[0]?.a);
        if (last) { price = last; change = num(j.result.data[0].c); break; }
      } catch {}
    }
    if (price) { out[symbol] = price * rate; changes[symbol] = change; } else missing.push(symbol);
  }
  return {prices: out, missing, rate, changes};
}

module.exports = {trading212, cryptoPrices, normaliseT212Position, fxToGBP};
