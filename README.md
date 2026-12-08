# pr-dashboard

One HTML page that answers "what do I need to do about my open pull requests?"

It lists your open PRs across any number of GitHub repos, works out what needs you, and writes a self-contained `dashboard.html` that refreshes itself. Schedule it to run every hour and keep the page open in a browser tab.

![Dashboard rendered from examples/sample-data.json](docs/screenshot.png)

For each PR it shows:

- **Actions**: a to-do list ordered by urgency. It covers real CI failures (with file:line), merge conflicts, changes requested, unresolved review threads from people and from bots, PRs with no review pending, unhealthy preview environments, and PRs that are ready to merge.
- **CI checks**: only the latest run of each check counts. For each failure it reads the failed log and labels it **REAL** (compile error, test assertion, lint, `npm audit`), **INFRA** (artifact download, timeout, auth, network) or **UNKNOWN**.
- **Reviews**: who has reviewed, who is still pending, and what state each review is in. Bots (Copilot, Dependabot, ...) are tagged and kept separate.
- **Jira** (optional): the status and assignee of the ticket found in the branch name or title.
- **Preview environment** (optional): the latest matching URL from the PR comments, with its HTTP status.

It runs as a plain Node script with no dependencies and no AI calls. A run takes about 10 seconds.

## Requirements

- Node.js 22 or later
- [GitHub CLI](https://cli.github.com/), signed in (`gh auth login`) with access to the repos

## Quick start

```sh
git clone <this repo> pr-dashboard
cd pr-dashboard
npm run demo                         # renders examples/sample-data.json so you can see the page
cp config.example.json config.json   # then edit "repos"
node pr-dashboard.js --open
```

The dashboard is written to `out/dashboard.html`.

## Configuration

`config.json` sits next to the script. You can point at another file with `--config`. Only `repos` is required.

| Key | Default | Meaning |
|---|---|---|
| `repos` | (required) | `["owner/name", ...]` |
| `title` | `My open pull requests` | Page heading |
| `author` | `@me` | Whose PRs to list (any `gh pr list --author` value) |
| `ticketPattern` | `[A-Z][A-Z0-9]+-\d+` | Case-sensitive regex for ticket keys in the branch name or title, for example `PROJ-\d+` |
| `jira.baseUrl` | none | For example `https://your-company.atlassian.net`. Leave it out to turn Jira off |
| `env.urlPattern` | none | Regex for preview-environment URLs in PR comments. The last match is checked |
| `env.healthyCodes` | any status < 400 | Statuses that count as healthy, for example `[200, 302]` when the env redirects to a login page |
| `botReviewers` | Copilot, Dependabot, ... | Login substrings to treat as bots |
| `rerun` | `false` | Same as `--rerun` (see below) |
| `timeZone` | system zone | IANA zone for the "Updated" time, for example `America/Denver` |
| `refreshSeconds` | `1800` | How often the open page reloads itself |
| `output` / `rerunStateFile` | `out/...` | Paths, relative to the config file |

### Jira credentials

Credentials come from environment variables only and are never stored in the config:

- **Jira Cloud:** `JIRA_EMAIL` and `JIRA_API_TOKEN` (create a token at https://id.atlassian.com/manage-profile/security/api-tokens)
- **Jira Data Center / Server:** `JIRA_PAT`

If Jira is configured but the variables are missing, or a call fails, the page shows a banner and renders everything else.

## Options

```
--config <file>     config file (default: config.json next to the script)
--rerun             rerun failed checks classified as INFRA, at most once per head commit
--open              open the dashboard in the browser when done
--from-json <file>  render saved data instead of calling GitHub
--save-json <file>  also write the collected data as JSON (handy for debugging)
```

The dashboard is read-only by default. The only write it can make is `--rerun`, which runs `gh run rerun --failed`. It does so only when every failed check on a PR is classified INFRA, and only once per commit; the record is kept in `out/reruns.json`. It never merges, approves, comments or touches Jira.

## Run it on a schedule

**Windows** (Task Scheduler):

```powershell
powershell -ExecutionPolicy Bypass -File scheduling\install-windows-task.ps1            # hourly
powershell -ExecutionPolicy Bypass -File scheduling\install-windows-task.ps1 -Minutes 30 -Rerun
powershell -ExecutionPolicy Bypass -File scheduling\install-windows-task.ps1 -Uninstall
```

Set Jira variables for the scheduled task with `setx JIRA_EMAIL you@example.com` and `setx JIRA_API_TOKEN ...` (each one, once). The output of the last run goes to `out\last-run.log`.

**macOS / Linux** (cron), run every hour on the hour:

```cron
0 * * * * cd /path/to/pr-dashboard && JIRA_EMAIL=... JIRA_API_TOKEN=... /usr/bin/env node pr-dashboard.js > out/last-run.log 2>&1
```

If `gh` and `node` are not on cron's minimal `PATH`, use full paths. `gh` must already be signed in as the same user.

## Development

```sh
npm test    # node:test, no dependencies
```

| File | Role |
|---|---|
| `pr-dashboard.js` | CLI: parses arguments, loads config, writes the HTML |
| `lib/collect.js` | Calls `gh` (PR list, GraphQL for reviews and threads, failed logs), Jira and the env URLs |
| `lib/classify.js` | Labels a failed log as REAL, INFRA or UNKNOWN. Add patterns here for your stack |
| `lib/actions.js` | The rules that turn PR state into the Actions list and the health dot |
| `lib/render.js` | Builds the HTML page |

To change a rule, edit `lib/actions.js`, add a case to `examples/sample-data.json`, and check it with `npm run demo`.
