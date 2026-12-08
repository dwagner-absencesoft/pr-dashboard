#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { collect } = require('./lib/collect');
const { render } = require('./lib/render');

const USAGE = `Usage: node pr-dashboard.js [options]

  --config <file>     config file (default: config.json next to this script)
  --rerun             rerun failed checks classified as infra/flaky, once per head commit
  --open              open the dashboard in the default browser when done
  --from-json <file>  render from saved data instead of calling GitHub (e.g. examples/sample-data.json)
  --save-json <file>  also write the collected data as JSON
  -h, --help          show this help`;

const DEFAULTS = {
  title: 'My open pull requests',
  author: '@me',
  ticketPattern: '[A-Z][A-Z0-9]+-\\d+',
  botReviewers: ['copilot', 'dependabot', 'github-actions', 'coderabbit', 'sonarcloud'],
  jira: null,
  env: null,
  rerun: false,
  timeZone: null,
  refreshSeconds: 1800,
  output: 'out/dashboard.html',
  rerunStateFile: 'out/reruns.json',
};

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') args.help = true;
    else if (a === '--rerun' || a === '--open') args[a.slice(2)] = true;
    else if (['--config', '--from-json', '--save-json'].includes(a) && argv[i + 1]) args[a.slice(2).replace(/-(\w)/, (_, c) => c.toUpperCase())] = argv[++i];
    else throw new Error(`Unknown or incomplete option: ${a}\n\n${USAGE}`);
  }
  return args;
}

function loadConfig(file) {
  if (!fs.existsSync(file)) throw new Error(`Config not found: ${file}\nCopy config.example.json to config.json and set "repos".`);
  const cfg = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
  if (!Array.isArray(cfg.repos) || !cfg.repos.length || cfg.repos.some(r => !/^[\w.-]+\/[\w.-]+$/.test(r)))
    throw new Error(`"repos" must be a non-empty list of "owner/name" in ${file}`);
  const dir = path.dirname(file);
  cfg.output = path.resolve(dir, cfg.output);
  cfg.rerunStateFile = path.resolve(dir, cfg.rerunStateFile);
  return cfg;
}

function openInBrowser(file) {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', file]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [file]];
  spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) return console.log(USAGE);
  const cfg = loadConfig(path.resolve(args.config || path.join(__dirname, 'config.json')));
  const data = args.fromJson
    ? JSON.parse(fs.readFileSync(args.fromJson, 'utf8'))
    : await collect(cfg, { rerun: args.rerun || cfg.rerun });

  fs.mkdirSync(path.dirname(cfg.output), { recursive: true });
  fs.writeFileSync(cfg.output, render(data, cfg));
  if (args.saveJson) fs.writeFileSync(args.saveJson, JSON.stringify(data, null, 2));
  console.log(`${data.prs.length} PRs, ${data.errors.length} errors -> ${cfg.output}`);
  for (const e of data.errors) console.error(`  ! ${e}`);
  if (args.open) openInBrowser(cfg.output);
}

main().catch(e => { console.error(e.message); process.exit(1); });
