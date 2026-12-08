const { actions, health } = require('./actions');

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const link = (href, text) => (href ? `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(text)}</a>` : esc(text));
const repoName = repo => repo.split('/')[1];
const prLabel = pr => `${repoName(pr.repo)}#${pr.number}`;

const STATE_CLASS = { SUCCESS: 'ok', SKIPPED: 'na', NEUTRAL: 'na', CANCELLED: 'na', APPROVED: 'ok', COMMENTED: 'na', CHANGES_REQUESTED: 'bad', PENDING: 'warn', 'RE-REQUESTED': 'warn', DISMISSED: 'na' };

function checksCell(pr) {
  const counts = {};
  for (const c of pr.checks) counts[c.state] = (counts[c.state] || 0) + 1;
  const summary = Object.entries(counts).map(([s, n]) => `<span class="pill ${STATE_CLASS[s] || (/FAIL|ERROR|TIMED_OUT/.test(s) ? 'bad' : 'warn')}">${n} ${esc(s.toLowerCase())}</span>`).join(' ');
  const failures = pr.checks.filter(c => c.classification).map(c =>
    `<div class="fail">${link(c.url, c.name)} <span class="pill ${c.classification.kind === 'REAL' ? 'bad' : 'warn'}">${c.classification.kind}</span>`
    + `${c.classification.location ? ` <code>${esc(c.classification.location)}</code>` : ''}<br><small>${esc(c.classification.reason)}</small></div>`).join('');
  return `${summary || '<span class="na">none</span>'}${failures}`;
}

function row(pr) {
  const h = health(pr);
  const reviewers = pr.reviewers.map(r => `<span class="pill ${STATE_CLASS[r.state] || 'na'}" title="${esc(r.state)}">${esc(r.login)}${r.bot ? ' 🤖' : ''}</span>`).join(' ') || '<span class="na">none</span>';
  const tickets = pr.jira.map(t => `${link(t.url, t.key)}${t.status ? `<br><small>${esc(t.status)} · ${esc(t.assignee)}</small>` : ''}`).join('<br>') || '<span class="na">n/a</span>';
  const threads = pr.threads ? `${pr.threads.human} / ${pr.threads.bot}` : '?';
  const env = pr.env ? `<span class="pill ${pr.env.healthy ? 'ok' : 'bad'}">${esc(pr.env.code ?? pr.env.error)}</span> ${link(pr.env.url, new URL(pr.env.url).host)}` : '<span class="na">n/a</span>';
  const order = { bad: 0, warn: 1, ok: 2 }[h];
  return `<tr>
<td data-sort="${order}"><span class="dot ${h}"></span></td>
<td data-sort="${esc(prLabel(pr))}">${link(pr.url, prLabel(pr))}${pr.isDraft ? ' <span class="pill na">draft</span>' : ''}<br><small>${esc(pr.title)}</small></td>
<td>${tickets}</td>
<td>${checksCell(pr)}</td>
<td>${pr.reviewDecision ? `${esc(pr.reviewDecision.replace(/_/g, ' ').toLowerCase())}<br>` : ''}${reviewers}</td>
<td data-sort="${pr.threads ? pr.threads.human * 1000 + pr.threads.bot : -1}">${threads}</td>
<td><span class="pill ${{ MERGEABLE: 'ok', CONFLICTING: 'bad' }[pr.mergeable] || 'warn'}">${esc(pr.mergeable?.toLowerCase())}</span></td>
<td>${env}</td>
</tr>`;
}

function render(data, cfg) {
  const updated = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: cfg.timeZone || undefined, timeZoneName: 'short' }).format(new Date(data.generatedAt));
  const items = actions(data.prs);
  const banner = data.errors.length
    ? `<div class="banner err"><b>Some data could not be loaded; the rest is shown.</b><ul>${data.errors.map(e => `<li>${esc(e)}</li>`).join('')}</ul></div>` : '';
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="${cfg.refreshSeconds}">
<title>${esc(cfg.title)}</title>
<style>
:root{--bg:#f6f7f9;--fg:#1d2330;--card:#fff;--line:#d8dce3;--head:#e9ecf1;--muted:#5f6673;--link:#0b57d0;--ok:#dff3e3;--bad:#fbdcdc;--warn:#fff1cc;--na:#eceef1}
@media (prefers-color-scheme:dark){:root{--bg:#14161a;--fg:#e4e6ea;--card:#1c1f25;--line:#323741;--head:#252a32;--muted:#9aa1ad;--link:#8ab4f8;--ok:#1f3b27;--bad:#4a2224;--warn:#463a17;--na:#2a2e35}}
body{font:14px/1.45 system-ui,Segoe UI,Arial,sans-serif;margin:24px;background:var(--bg);color:var(--fg)}
h1{margin:0;font-size:22px}h2{font-size:16px;margin:22px 0 8px}.muted,small{color:var(--muted)}
a{color:var(--link);text-decoration:none}a:hover{text-decoration:underline}
.banner{padding:8px 12px;border-radius:6px;margin:12px 0}.banner.err{background:var(--bad)}.banner ul{margin:4px 0 0;padding-left:18px}
ol.actions{padding-left:22px}ol.actions li{margin:4px 0}.u1::marker{color:#d93025;font-weight:700}.u2::marker{color:#e37400}.u3::marker{color:#188038}
table{border-collapse:collapse;width:100%;background:var(--card);font-size:13px}
th,td{border:1px solid var(--line);padding:6px 8px;vertical-align:top;text-align:left}
td:nth-child(2){min-width:220px}td:nth-child(4){min-width:260px}
th{background:var(--head);cursor:pointer;user-select:none;position:sticky;top:0}th[aria-sort]::after{content:attr(data-arrow)}
.pill{display:inline-block;padding:0 7px;border-radius:9px;font-size:12px;margin:1px 0;background:var(--na)}
.ok{background:var(--ok)}.bad{background:var(--bad)}.warn{background:var(--warn)}.na{background:var(--na)}span.na:not(.pill){background:none;color:var(--muted)}
.dot{display:inline-block;width:12px;height:12px;border-radius:50%}.dot.ok{background:#188038}.dot.warn{background:#e3a008}.dot.bad{background:#d93025}
.fail{margin-top:6px}code{font-size:12px}input{padding:5px 8px;margin:0 0 8px;width:260px;background:var(--card);color:var(--fg);border:1px solid var(--line);border-radius:4px}
</style>
</head>
<body>
<h1>${esc(cfg.title)}</h1>
<div class="muted">Updated ${esc(updated)} · ${data.prs.length} open PR${data.prs.length === 1 ? '' : 's'} in ${cfg.repos.map(esc).join(', ')}</div>
${banner}
<h2>Actions</h2>
${items.length ? `<ol class="actions">${items.map(a => `<li class="u${a.urgency}">${link(a.pr.url, prLabel(a.pr))}: ${esc(a.text)}</li>`).join('')}</ol>` : '<p class="muted">Nothing needs you right now.</p>'}
<h2>Pull requests</h2>
<input id="filter" type="search" placeholder="Filter rows...">
<table id="prs">
<thead><tr><th>Health</th><th>PR</th><th>Ticket</th><th>Checks</th><th>Reviews</th><th title="unresolved threads: people / bots">Threads</th><th>Mergeable</th><th>Env</th></tr></thead>
<tbody>
${data.prs.length ? data.prs.map(row).join('\n') : '<tr><td colspan="8" class="muted">No open PRs found.</td></tr>'}
</tbody>
</table>
<script>
const tbody = document.querySelector('#prs tbody');
document.querySelectorAll('#prs th').forEach((th, i) => th.addEventListener('click', () => {
  const asc = th.getAttribute('aria-sort') !== 'ascending';
  document.querySelectorAll('#prs th').forEach(h => h.removeAttribute('aria-sort'));
  th.setAttribute('aria-sort', asc ? 'ascending' : 'descending');
  th.dataset.arrow = asc ? ' \\u25B2' : ' \\u25BC';
  const key = tr => { const td = tr.children[i]; return td.dataset.sort ?? td.textContent.trim(); };
  [...tbody.rows].sort((a, b) => key(a).localeCompare(key(b), undefined, { numeric: true }) * (asc ? 1 : -1)).forEach(r => tbody.append(r));
}));
document.getElementById('filter').addEventListener('input', e => {
  const q = e.target.value.toLowerCase();
  for (const r of tbody.rows) r.hidden = !r.textContent.toLowerCase().includes(q);
});
</script>
</body>
</html>
`;
}

module.exports = { render };
