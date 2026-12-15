/* =========================================================
   charts.js — tiny dependency-free SVG chart helpers
   Returns SVG markup so charts render inline with the views
   and automatically follow the light/dark CSS variables.
   ========================================================= */
(function () {
  const C = window.CHO2;

  const num = (n) => {
    const v = Math.round((n || 0) * 10) / 10;
    if (Math.abs(v) >= 1e6) return (v / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
    if (Math.abs(v) >= 1e3) return (v / 1e3).toFixed(1).replace(/\.0$/, '') + 'k';
    return String(v);
  };

  const niceTop = (max, ticks) => {
    if (!isFinite(max) || max <= 0) return ticks;
    const raw = max / ticks;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const norm = raw / mag;
    const mult = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
    return mult * mag * ticks;
  };

  C.chartEmpty = (msg) => `<p class="chart-empty">${C.esc(msg || 'No data to chart yet.')}</p>`;

  /* Grouped column chart.
     opts: { labels:[], series:[{ name, color, values:[] }], height, title }
     `color` may be a single color or an array (one per column). */
  C.chartBars = (opts) => {
    const labels = opts.labels || [];
    const series = opts.series || [];
    if (!labels.length || !series.length) return C.chartEmpty(opts.empty);

    const W = opts.width || 660;
    const H = opts.height || 220;
    const padL = 44, padR = 12, padT = 14, padB = 30;
    const iw = W - padL - padR;
    const ih = H - padT - padB;

    let max = 0;
    series.forEach((s) => s.values.forEach((v) => { if (v > max) max = v; }));
    if (max <= 0) return C.chartEmpty(opts.empty);
    const top = niceTop(max, 4);

    let out = `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" style="max-width:${W}px" role="img"`
      + ` aria-label="${C.esc(opts.title || 'Chart')}">`;

    for (let i = 0; i <= 4; i++) {
      const v = (top * i) / 4;
      const y = padT + ih - (v / top) * ih;
      out += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}"`
        + ` stroke="var(--line)" stroke-width="1"/>`;
      out += `<text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end"`
        + ` font-size="11" fill="var(--muted)">${num(v)}</text>`;
    }

    const n = labels.length;
    const groupW = iw / n;
    const gap = 1.5;
    const barW = Math.max(2, (groupW - gap * (series.length + 1)) / series.length);
    const every = Math.ceil(n / 7);

    labels.forEach((label, i) => {
      const gx = padL + groupW * i;
      if (i % every === 0) {
        out += `<text x="${(gx + groupW / 2).toFixed(1)}" y="${H - 10}" text-anchor="middle"`
          + ` font-size="10" fill="var(--muted)">${C.esc(label)}</text>`;
      }
      series.forEach((s, si) => {
        const v = s.values[i] || 0;
        if (v <= 0) return;
        const h = (v / top) * ih;
        const x = gx + gap * (si + 1) + barW * si;
        const y = padT + ih - h;
        const color = Array.isArray(s.color) ? (s.color[i] || 'var(--primary)') : s.color;
        out += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}"`
          + ` height="${Math.max(h, 1).toFixed(1)}" rx="2" fill="${color}">`
          + `<title>${C.esc(label)} · ${C.esc(s.name)}: ${num(v)}</title></rect>`;
      });
    });

    out += `<line x1="${padL}" y1="${padT + ih}" x2="${W - padR}" y2="${padT + ih}"`
      + ` stroke="var(--line-strong)" stroke-width="1"/></svg>`;
    return out;
  };

  /* Donut chart. opts: { segments:[{ label, value, color }], size, caption, title } */
  C.chartDonut = (opts) => {
    const segs = (opts.segments || []).filter((s) => s.value > 0);
    const total = segs.reduce((a, s) => a + s.value, 0);
    if (!total) return C.chartEmpty(opts.empty);

    const size = opts.size || 220;
    const cx = size / 2, cy = size / 2;
    const r = size * 0.33;
    const sw = size * 0.13;
    const circ = 2 * Math.PI * r;

    let out = `<svg class="chart-svg chart-donut" viewBox="0 0 ${size} ${size}" role="img"`
      + ` aria-label="${C.esc(opts.title || 'Chart')}">`;
    out += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none"`
      + ` stroke="var(--line)" stroke-width="${sw}"/>`;

    let offset = 0;
    segs.forEach((s) => {
      const len = (s.value / total) * circ;
      out += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${s.color}"`
        + ` stroke-width="${sw}" stroke-dasharray="${len.toFixed(2)} ${(circ - len).toFixed(2)}"`
        + ` stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})">`
        + `<title>${C.esc(s.label)}: ${num(s.value)} (${Math.round((s.value / total) * 100)}%)</title></circle>`;
      offset += len;
    });

    out += `<text x="${cx}" y="${cy - 2}" text-anchor="middle" font-size="${size * 0.12}"`
      + ` font-weight="700" fill="var(--ink)">${num(total)}</text>`;
    out += `<text x="${cx}" y="${cy + size * 0.09}" text-anchor="middle" font-size="${size * 0.05}"`
      + ` fill="var(--muted)">${C.esc(opts.caption || 'items')}</text></svg>`;
    return out;
  };

  C.chartLegend = (items) => '<div class="chart-legend">'
    + items.map((it) => `<span><span class="dot" style="background:${it.color}"></span>${C.esc(it.label)}</span>`).join('')
    + '</div>';
})();
