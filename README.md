# break-app

An agent skill that reads your web app's code, runs tests against the running app, proves the bugs it finds with tests, writes a Markdown report, and fixes what you approve.

It only runs against a local server.

## Install

In Claude Code:

```
/plugin marketplace add duwon1/break-app
/plugin install break-app@break-app
```

For other agents:

```
npx skills add duwon1/break-app
```

## Use

```
/break-app:break-app http://localhost:3000
```

Or just ask: "Break my app at http://localhost:3000"

## What it does

1. **Map**: the agent reads your code and lists pages, API routes, actions that change data and suspicious spots.
2. **Scan** (automatic): every listed page and button, plus broken requests to the listed API routes.
3. **Probe**: the cases that need to know what your app means.
4. **Prove**: one failing Playwright test per bug.
5. **Report**: `.break-app/report.md`, with a table of what was and was not covered.
6. **Fix**: only what you approve, then the same test must pass.

The scan can be run on its own, from a project that has Playwright installed:

```
node skills/break-app/scripts/scan.mjs http://localhost:3000
```

Options: `--routes inventory.json` (pages and API routes), `--auth state.json` (logged-in pages), `--out folder`.

## What it tries

| Area | Typical damage |
|---|---|
| Double click, lost response and retry | two orders |
| Failed or offline save | "Saved!" when nothing was saved |
| Data fails to load, is empty or very long | blank page, script error, broken layout |
| Acting before data has loaded | saved data wiped |
| Two tabs, out-of-order answers | edits or newer results lost |
| Refresh or back after submit | form sent again |
| Empty, very long and script input | script runs, page stretches |
| Broken requests sent straight to the API | server crashes, bad data stored |
| API without login | other people's data exposed |
| Every page and button | script error, dead link, missing file, unnamed field, sideways scroll on phones |

## Limits

- It cannot cover every situation. The report lists what was not tested.
- Rules only your app has (prices, permissions) need the agent or you to write them down as tests.
- Streamlit and Gradio send actions over a websocket or queue, so the automatic double-click and failed-save checks do not apply. It has not been tried on a Python app.
- Logged-in scanning (`--auth`) has not been tried against a real login, and apps that log in with bearer tokens get their API requests sent without one.
- Tried only on Windows 10 with Google Chrome.

## Example

`examples/` is a small shop with bugs planted in it (`server.js`), the same shop with the bugs fixed (`server-fixed.js`), and the tests that tell them apart. Needs Node.js and Google Chrome.

```
cd examples
npm install
npm test            # buggy app: every test fails
npm run test:fixed  # fixed app: every test passes
```

Measured on Windows 10 with Google Chrome and Playwright 1.66:

| App | 23 tests, repeated twice | Automatic scan with `--routes inventory.json` |
|---|---|---|
| `server.js` | 46 failed | 22 problems |
| `server-fixed.js` | 46 passed | 0 problems |

The example has no test for the back button or for a slow answer followed by a second action.
