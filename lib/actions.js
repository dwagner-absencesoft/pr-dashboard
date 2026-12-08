const PASSING = /^(SUCCESS|SKIPPED|NEUTRAL)$/;
const PENDING = /^(PENDING|QUEUED|IN_PROGRESS|WAITING|REQUESTED|EXPECTED)$/;

// Urgency: 1 = blocked on you, 2 = needs a nudge, 3 = FYI / ready.
function actionsFor(pr) {
  const out = [];
  const add = (urgency, text) => out.push({ urgency, pr, text });
  const failed = pr.checks.filter(c => c.classification);
  const real = failed.filter(c => c.classification.kind === 'REAL');
  const other = failed.filter(c => c.classification.kind !== 'REAL');

  const byCause = Map.groupBy(real, c => `${c.classification.location}|${c.classification.reason}`);
  for (const group of byCause.values()) {
    const { location, reason } = group[0].classification;
    add(1, `${group.map(c => `"${c.name}"`).join(', ')} failing: ${location ? `${location}: ` : ''}${reason}`);
  }
  if (pr.mergeable === 'CONFLICTING') add(1, 'merge conflicts with base branch');
  if (pr.reviewDecision === 'CHANGES_REQUESTED') add(1, 'changes requested');
  if (pr.threads?.human) add(1, `${pr.threads.human} unresolved review thread${pr.threads.human > 1 ? 's' : ''} from people`);

  if (pr.rerun?.triggered) add(2, `rerun triggered for ${other.map(c => `"${c.name}"`).join(', ')}`);
  else if (other.length) add(2, `${other.map(c => `"${c.name}"`).join(', ')} failing (${other[0].classification.kind.toLowerCase()}${pr.rerun ? ', already rerun once' : ''}): ${other[0].classification.reason}`);
  if (pr.threads?.bot) add(2, `${pr.threads.bot} unresolved bot review thread${pr.threads.bot > 1 ? 's' : ''}`);
  const humans = pr.reviewers.filter(r => !r.bot);
  if (!pr.isDraft && pr.reviewDecision !== 'APPROVED' && !humans.some(r => /PENDING|RE-REQUESTED/.test(r.state)))
    add(2, humans.length ? `no review pending (${humans.map(r => `${r.login} ${r.state.toLowerCase().replace(/_/g, ' ')}`).join(', ')}): re-request one` : 'no human reviewer: request one');
  if (pr.env && !pr.env.healthy) add(2, `environment unhealthy (${pr.env.code ?? pr.env.error})`);

  const green = pr.checks.length && pr.checks.every(c => PASSING.test(c.state));
  if (!pr.isDraft && pr.reviewDecision === 'APPROVED' && pr.mergeable === 'MERGEABLE' && green) add(3, 'approved, mergeable and green: ready to merge');
  return out;
}

const actions = prs => prs.flatMap(actionsFor).sort((a, b) => a.urgency - b.urgency);

function health(pr) {
  if (pr.checks.some(c => c.classification) || pr.mergeable === 'CONFLICTING' || pr.reviewDecision === 'CHANGES_REQUESTED') return 'bad';
  if (pr.checks.some(c => PENDING.test(c.state)) || (pr.env && !pr.env.healthy)) return 'warn';
  return 'ok';
}

module.exports = { actions, health };
