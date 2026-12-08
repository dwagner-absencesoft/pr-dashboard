const INFRA = /download-artifact|Unable to download artifact|artifact not found|timed? ?out|The operation was canceled|exceeded the maximum execution time|401 Unauthorized|403 Forbidden|token (has )?expired|authentication failed|ECONNRESET|ETIMEDOUT|503 Service|502 Bad Gateway|rate limit|No space left|lost communication with the server|runner has received a shutdown signal/i;
const REAL = /error (CS|TS|MSB)\d+|AssertionError|Assert\.\w+|Expected:|expect\(|Build FAILED|\[FAIL\]|Tests? failed|FAILED:|\d+ failed|npm ERR! Test failed|ESLint|Lint errors|\d+ vulnerabilities \(/i;
const LOCATION = /([\w./\\-]+\.(?:cs|ts|tsx|js|jsx|py|go|java|rb|ps1|sql))(?::(\d+)|\((\d+),\d+\))/;

// gh --log-failed prefixes each line with "<job>\t<step>\t<ISO timestamp> "
const stripPrefix = line => line.replace(/^[^\t]*\t[^\t]*\t\S+Z ?/, '').trim();

function classifyLog(log) {
  const lines = log.split(/\r?\n/).map(stripPrefix).filter(Boolean);
  const real = lines.filter(l => REAL.test(l));
  if (real.length) {
    const located = real.map(l => l.match(LOCATION)).find(Boolean) || lines.map(l => l.match(LOCATION)).find(Boolean);
    return {
      kind: 'REAL',
      reason: real[0].slice(0, 300),
      location: located ? `${located[1]}:${located[2] || located[3]}` : null,
    };
  }
  const infra = lines.find(l => INFRA.test(l));
  if (infra) return { kind: 'INFRA', reason: infra.slice(0, 300) };
  const lastError = lines.filter(l => /error/i.test(l)).at(-1);
  return { kind: 'UNKNOWN', reason: (lastError || lines.at(-1) || 'empty log').slice(0, 300) };
}

module.exports = { classifyLog };
