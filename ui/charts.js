// Dependency-free SVG charts. Each returns an SVG/HTML string.
const palette = ['#e34855','#7cc4f5','#74d9b1','#e8bd75','#a78bfa','#f472b6','#2dd4bf','#f59a6b','#818cf8','#fbbf24','#34d399','#c084fc'];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const gbp = (p, o = {}) => {
  const v = (p || 0) / 100;
  const s = Math.abs(v).toLocaleString('en-GB', {minimumFractionDigits: o.dp ?? 2, maximumFractionDigits: o.dp ?? 2});
  return (v < 0 ? '-' : o.plus && v > 0 ? '+' : '') + '£' + s;
};
const gbp0 = p => gbp(p, {dp: 0});
const compact = p => { const v = Math.abs(p) / 100, s = v >= 1e6 ? (v / 1e6).toFixed(1) + 'm' : v >= 1e4 ? Math.round(v / 1e3) + 'k' : v >= 1e3 ? (v / 1e3).toFixed(1) + 'k' : Math.round(v); return (p < 0 ? '-' : '') + '£' + s; };
const pct = (v, dp = 0) => (v * 100).toFixed(dp) + '%';
const niceMax = v => { if (v <= 0) return 100; const e = Math.pow(10, Math.floor(Math.log10(v))); const n = v / e; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * e; };
const monthLabel = (p, long) => { const [y, m] = p.split('-').map(Number); return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', {month: long ? 'long' : 'short', year: long ? 'numeric' : undefined, timeZone: 'UTC'}); };

function donut(items, {size = 190, thickness = 26, centre = ''} = {}) {
  const total = items.reduce((s, i) => s + i.value, 0);
  if (!total) return `<div class="empty">Nothing to show yet</div>`;
  const r = size / 2 - thickness / 2 - 2, c = size / 2, circ = 2 * Math.PI * r;
  let offset = 0;
  const arcs = items.map(i => {
    const len = i.value / total * circ;
    const el = `<circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="${i.color}" stroke-width="${thickness}" stroke-dasharray="${Math.max(0, len - 1.5)} ${circ - Math.max(0, len - 1.5)}" stroke-dashoffset="${-offset}" transform="rotate(-90 ${c} ${c})" data-tip="${esc(i.label)}: ${esc(gbp(i.value))} (${pct(i.value / total, 1)})"/>`;
    offset += len; return el;
  }).join('');
  return `<svg class="chart" viewBox="0 0 ${size} ${size}" style="max-width:${size}px;margin:auto">${arcs}<text x="${c}" y="${c - 2}" text-anchor="middle" style="fill:#eff0f3;font-size:17px;font-weight:600">${esc(centre)}</text><text x="${c}" y="${c + 15}" text-anchor="middle">total</text></svg>`;
}

// series: [{name, color, values:[]}] with shared labels. Grouped columns.
function bars(labels, series, {height = 230, format = compact} = {}) {
  const W = 640, H = height, L = 46, B = 24, T = 10, R = 8;
  const max = niceMax(Math.max(1, ...series.flatMap(s => s.values.map(v => Math.abs(v)))));
  const min = Math.min(0, ...series.flatMap(s => s.values));
  const lo = min < 0 ? -niceMax(-min) : 0;
  const y = v => T + (H - T - B) * (1 - (v - lo) / (max - lo));
  const gw = (W - L - R) / labels.length, bw = Math.min(26, (gw - 8) / series.length);
  let g = '';
  for (let i = 0; i <= 4; i++) { const v = lo + (max - lo) * i / 4; g += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 3}" text-anchor="end">${format(v)}</text>`; }
  let b = '';
  labels.forEach((lab, i) => {
    const x0 = L + gw * i + (gw - bw * series.length) / 2;
    series.forEach((s, j) => {
      const v = s.values[i] || 0, y0 = y(0), y1 = y(v);
      b += `<rect x="${x0 + bw * j}" y="${Math.min(y0, y1)}" width="${bw - 2}" height="${Math.max(1, Math.abs(y0 - y1))}" rx="2" fill="${s.color}" data-tip="${esc(lab)} · ${esc(s.name)}: ${esc(gbp(v))}"/>`;
    });
    b += `<text x="${L + gw * i + gw / 2}" y="${H - 7}" text-anchor="middle">${esc(lab)}</text>`;
  });
  return `<svg class="chart" viewBox="0 0 ${W} ${H}">${g}${b}</svg>${legend(series)}`;
}
const legend = series => `<div class="legend">${series.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}</div>`;

// Lines with optional area fill. series: [{name,color,values,area}]
function lines(labels, series, {height = 220, format = compact, dots = true, tip = gbp} = {}) {
  const W = 640, H = height, L = 46, B = 24, T = 10, R = 10;
  const all = series.flatMap(s => s.values.filter(v => v !== null && v !== undefined));
  if (!all.length) return `<div class="empty">Nothing to show yet</div>`;
  let max = Math.max(...all, 1), min = Math.min(...all, 0);
  const hi = niceMax(max), lo = min < 0 ? -niceMax(-min) : 0;
  const y = v => T + (H - T - B) * (1 - (v - lo) / (hi - lo || 1));
  const x = i => L + (W - L - R) * (labels.length === 1 ? .5 : i / (labels.length - 1));
  let g = '';
  for (let i = 0; i <= 4; i++) { const v = lo + (hi - lo) * i / 4; g += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 3}" text-anchor="end">${format(v)}</text>`; }
  const step = Math.ceil(labels.length / 10);
  labels.forEach((l, i) => { if (i % step === 0 || i === labels.length - 1) g += `<text x="${x(i)}" y="${H - 7}" text-anchor="middle">${esc(l)}</text>`; });
  const paths = series.map((s, si) => {
    const pts = s.values.map((v, i) => v === null || v === undefined ? null : [x(i), y(v), v, i]).filter(Boolean);
    if (!pts.length) return '';
    const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('');
    const area = s.area ? `<path d="${d}L${pts[pts.length - 1][0]} ${y(Math.max(lo, 0))}L${pts[0][0]} ${y(Math.max(lo, 0))}Z" fill="${s.color}" opacity=".13"/>` : '';
    const dash = s.dash ? ' stroke-dasharray="5 4"' : '';
    const d2 = dots && labels.length <= 40 ? pts.map(p => `<circle cx="${p[0]}" cy="${p[1]}" r="3.2" fill="${s.color}" data-tip="${esc(labels[p[3]])} · ${esc(s.name)}: ${esc(tip(p[2]))}"/>`).join('') : pts.map(p => `<circle cx="${p[0]}" cy="${p[1]}" r="6" fill="transparent" data-tip="${esc(labels[p[3]])} · ${esc(s.name)}: ${esc(tip(p[2]))}"/>`).join('');
    return `${area}<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2"${dash}/>${d2}`;
  }).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}">${g}${paths}</svg>${series.length > 1 ? legend(series) : ''}`;
}

function hbars(items, {max, format = gbp} = {}) {
  const top = max || Math.max(1, ...items.map(i => i.value));
  return `<div class="list">${items.map(i => `<div class="item"><span class="dot" style="background:${i.color}"></span><span class="grow">${esc(i.label)}</span>${i.extra ? `<span class="muted">${i.extra}</span>` : ''}<span class="num" style="min-width:84px">${format(i.value)}</span></div><div class="bar thin" style="margin:-6px 0 4px 17px"><i style="width:${Math.min(100, i.value / top * 100)}%;background:${i.color}"></i></div>`).join('')}</div>`;
}

function stack(parts) {
  const total = parts.reduce((s, p) => s + Math.max(0, p.value), 0) || 1;
  return `<div class="bar" style="height:14px">${parts.map(p => `<i style="width:${Math.max(0, p.value) / total * 100}%;background:${p.color}" data-tip="${esc(p.label)}: ${esc(gbp(p.value))}"></i>`).join('')}</div>${legend(parts.map(p => ({name: `${p.label} ${gbp0(p.value)}`, color: p.color})))}`;
}

function heat(values, {color = '#e34855'} = {}) { // 7 weekday bars
  const max = Math.max(1, ...values), days = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  const order = [1,2,3,4,5,6,0];
  return `<div style="display:grid;grid-template-columns:repeat(7,1fr);gap:8px;align-items:end;height:120px">${order.map(d => `<div style="display:grid;gap:6px;justify-items:center;align-content:end;height:100%"><div style="width:100%;height:${Math.max(3, values[d] / max * 92)}px;background:${color};opacity:${.3 + .7 * values[d] / max};border-radius:3px" data-tip="${days[d]}: ${esc(gbp(values[d]))}"></div><span class="muted" style="font-size:10px">${days[d]}</span></div>`).join('')}</div>`;
}
