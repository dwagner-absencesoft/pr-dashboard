const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { classifyLog } = require('./classify');

const PR_FIELDS = 'number,title,headRefName,headRefOid,url,reviewDecision,mergeable,statusCheckRollup,isDraft';
const FAILED = /^(FAILURE|TIMED_OUT|ERROR|STARTUP_FAILURE|ACTION_REQUIRED)$/;

const PR_DETAIL_QUERY = `query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){
  comments(last:60){nodes{body}}
  latestReviews(first:30){nodes{author{login} state}}
  reviewRequests(first:30){nodes{requestedReviewer{... on User{login} ... on Team{name} ... on Bot{login}}}}
  reviewThreads(first:100){nodes{isResolved comments(first:1){nodes{author{login}}}}}
}}}`;

function gh(args, timeout = 120000) {
  return new Promise((resolve, reject) =>
    execFile('gh', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout, windowsHide: true }, (err, stdout, stderr) =>
      err ? reject(new Error((stderr || err.message).trim().split('\n')[0])) : resolve(stdout)));
}

// Case-sensitive: keys are uppercase, so kebab-case branch words like "bump-node-22" don't match.
const ticketsIn = (text, pattern) => [...new Set(text.match(new RegExp(`\\b(?:${pattern})\\b`, 'g')) || [])];

function latestChecks(rollup) {
  const latest = {};
  for (const c of rollup || []) {
    const name = c.name || c.context;
    const key = `${c.workflowName || ''}|${name}`;
    const started = c.startedAt || c.createdAt || '';
    if (latest[key] && latest[key].started >= started) continue;
    const url = c.detailsUrl || c.targetUrl || '';
    const state = c.__typename === 'StatusContext' ? c.state : c.status !== 'COMPLETED' ? c.status : c.conclusion;
    latest[key] = { name, workflow: c.workflowName || '', state: (state || 'UNKNOWN').toUpperCase(), url, runId: url.match(/actions\/runs\/(\d+)/)?.[1] || null, started };
  }
  return Object.values(latest).map(({ started, ...c }) => c);
}

async function envHealth(url, healthyCodes) {
  try {
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10000) });
    return { url, code: res.status, healthy: healthyCodes ? healthyCodes.includes(res.status) : res.status < 400 };
  } catch (e) {
    return { url, code: null, healthy: false, error: e.cause?.code || e.message };
  }
}

async function jiraLookup(keys, jira, errors) {
  if (!keys.length || !jira?.baseUrl) return {};
  const { JIRA_EMAIL, JIRA_API_TOKEN, JIRA_PAT } = process.env;
  const auth = JIRA_PAT ? `Bearer ${JIRA_PAT}`
    : JIRA_EMAIL && JIRA_API_TOKEN ? `Basic ${Buffer.from(`${JIRA_EMAIL}:${JIRA_API_TOKEN}`).toString('base64')}` : null;
  if (!auth) {
    errors.push('Jira: set JIRA_EMAIL + JIRA_API_TOKEN (Cloud) or JIRA_PAT (Data Center) to show ticket status');
    return {};
  }
  const url = `${jira.baseUrl.replace(/\/$/, '')}${JIRA_PAT ? '/rest/api/2/search' : '/rest/api/3/search/jql'}`;
  const search = async batch => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: auth, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ jql: `key in (${batch.join(',')})`, fields: ['status', 'assignee'], maxResults: 100 }),
      signal: AbortSignal.timeout(20000),
    });
    // Jira rejects the whole query (400) if any key doesn't exist, so retry one at a time.
    if (res.status === 400 && batch.length > 1) return (await Promise.all(batch.map(k => search([k]).catch(() => [])))).flat();
    if (res.status === 400) return [];
    if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    return (await res.json()).issues || [];
  };
  try {
    return Object.fromEntries((await search(keys)).map(i =>
      [i.key, { status: i.fields.status?.name, assignee: i.fields.assignee?.displayName || 'Unassigned' }]));
  } catch (e) {
    errors.push(`Jira: ${e.message}`);
    return {};
  }
}

async function classifyFailures(repo, checks, errors) {
  const byRun = {};
  for (const c of checks.filter(c => FAILED.test(c.state))) {
    if (!c.runId) { c.classification = { kind: 'UNKNOWN', reason: 'not a GitHub Actions run' }; continue; }
    byRun[c.runId] ??= gh(['run', 'view', c.runId, '-R', repo, '--log-failed'], 180000)
      .then(classifyLog, e => { errors.push(`gh run view ${c.runId} (${repo}): ${e.message}`); return { kind: 'UNKNOWN', reason: 'log unavailable' }; });
    c.classification = await byRun[c.runId];
  }
}

async function rerunInfraFailures(pr, rerunState, errors) {
  if (rerunState[pr.sha]) return { runIds: rerunState[pr.sha], triggered: false };
  const failed = pr.checks.filter(c => c.classification);
  if (!failed.length || failed.some(c => c.classification.kind !== 'INFRA')) return null;
  const runIds = [...new Set(failed.map(c => c.runId))];
  try {
    for (const id of runIds) await gh(['run', 'rerun', id, '-R', pr.repo, '--failed']);
    rerunState[pr.sha] = runIds;
    return { runIds, triggered: true };
  } catch (e) {
    errors.push(`rerun on ${pr.repo}#${pr.number}: ${e.message}`);
    return null;
  }
}

async function collectPr(repo, raw, cfg, errors) {
  const [owner, name] = repo.split('/');
  const isBot = login => /\[bot\]$/.test(login) || cfg.botReviewers.some(b => login.toLowerCase().includes(b.toLowerCase()));
  const pr = {
    repo, number: raw.number, title: raw.title, url: raw.url, branch: raw.headRefName, sha: raw.headRefOid,
    isDraft: raw.isDraft, mergeable: raw.mergeable, reviewDecision: raw.reviewDecision,
    tickets: ticketsIn(`${raw.headRefName} ${raw.title}`, cfg.ticketPattern),
    checks: latestChecks(raw.statusCheckRollup), reviewers: [], threads: null, env: null,
  };

  let detail = null;
  try {
    detail = JSON.parse(await gh(['api', 'graphql', '-f', `query=${PR_DETAIL_QUERY}`, '-F', `o=${owner}`, '-F', `r=${name}`, '-F', `n=${raw.number}`])).data.repository.pullRequest;
  } catch (e) {
    errors.push(`GraphQL ${repo}#${raw.number}: ${e.message}`);
  }
  if (detail) {
    pr.threads = { human: 0, bot: 0 };
    for (const t of detail.reviewThreads.nodes.filter(t => !t.isResolved))
      pr.threads[isBot(t.comments.nodes[0]?.author?.login || 'ghost') ? 'bot' : 'human']++;

    const pending = detail.reviewRequests.nodes.map(n => n.requestedReviewer?.login || n.requestedReviewer?.name).filter(Boolean);
    for (const { author, state } of detail.latestReviews.nodes)
      if (author?.login) pr.reviewers.push({ login: author.login, state: pending.includes(author.login) ? 'RE-REQUESTED' : state, bot: isBot(author.login) });
    for (const login of pending.filter(p => !pr.reviewers.some(r => r.login === p)))
      pr.reviewers.push({ login, state: 'PENDING', bot: isBot(login) });

    if (cfg.env?.urlPattern) {
      const envRe = new RegExp(cfg.env.urlPattern, 'gi');
      const urls = detail.comments.nodes.flatMap(c => c.body.match(envRe) || []).map(u => u.replace(/[.,;:)]+$/, ''));
      if (urls.length) pr.env = await envHealth(urls.at(-1), cfg.env.healthyCodes);
    }
  }
  await classifyFailures(repo, pr.checks, errors);
  return pr;
}

async function collect(cfg, { rerun = false } = {}) {
  const errors = [];
  const rerunState = fs.existsSync(cfg.rerunStateFile) ? JSON.parse(fs.readFileSync(cfg.rerunStateFile, 'utf8')) : {};
  const prs = (await Promise.all(cfg.repos.map(async repo => {
    try {
      const list = JSON.parse(await gh(['pr', 'list', '-R', repo, '--author', cfg.author, '--state', 'open', '--limit', '100', '--json', PR_FIELDS]));
      return await Promise.all(list.map(raw => collectPr(repo, raw, cfg, errors)));
    } catch (e) {
      errors.push(`gh pr list ${repo}: ${e.message}`);
      return [];
    }
  }))).flat();

  const jira = await jiraLookup([...new Set(prs.flatMap(p => p.tickets))], cfg.jira, errors);
  const jiraBase = cfg.jira?.baseUrl?.replace(/\/$/, '');
  for (const pr of prs) {
    pr.jira = pr.tickets.map(key => ({ key, url: jiraBase && `${jiraBase}/browse/${key}`, ...jira[key] }));
    if (rerun) pr.rerun = await rerunInfraFailures(pr, rerunState, errors);
    else if (rerunState[pr.sha]) pr.rerun = { runIds: rerunState[pr.sha], triggered: false };
  }
  if (rerun) {
    fs.mkdirSync(path.dirname(cfg.rerunStateFile), { recursive: true });
    fs.writeFileSync(cfg.rerunStateFile, JSON.stringify(rerunState, null, 2));
  }
  return { generatedAt: new Date().toISOString(), errors, prs };
}

module.exports = { collect, latestChecks, ticketsIn };
