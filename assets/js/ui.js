
(function () {
  const C = window.CHO2;

  C.tbl = (headers, rows) => rows.length
    ? `<div class="tw"><table><thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead>`
    + `<tbody>${rows.map((cells) => `<tr>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
    : '<p class="empty">Nothing to show yet.</p>';

  C.badge = (item) => C.isExpired(item)
    ? '<span class="b red">Expired</span>'
    : C.isLow(item)
      ? '<span class="b amber">Low stock</span>'
      : C.isSoon(item)
        ? '<span class="b amber">Expiring</span>'
        : '<span class="b green">OK</span>';

  C.card = (cls, label, value) => `<div class="stat ${cls}">`
    + '<span class="stat-dot" aria-hidden="true"></span>'
    + `<p class="stat-label">${label}</p><p class="stat-value">${value}</p></div>`;

  C.fld = (label, control) => `<label>${label}${control}</label>`;

  C.panel = (title, html) => `<div class="panel"><h3>${title}</h3>${html}</div>`;

  C.skeleton = () => '<div class="panel skeleton-panel" aria-busy="true" aria-label="Loading">'
    + '<div class="skl skl-line w30"></div>'
    + '<div class="skl skl-line"></div>'
    + '<div class="skl skl-line"></div>'
    + '<div class="skl skl-line w70"></div>'
    + '</div>';

  C.errorState = (message) => '<div class="error-banner" role="alert">'
    + `<p>${C.esc(message)}</p>`
    + '<button type="button" onclick="retry()">Retry</button></div>';
})();
