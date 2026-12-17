# break-app

An agent skill that runs a set of tests against your web app, finds bugs, proves them with tests, and fixes them after you approve.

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

1. **Scan** (automatic): visits linked pages, presses every button once, twice and with the server failing, checks phone width, tries script injection.
2. **Probe** (by the agent, after reading your code): the cases below.
3. **Prove**: one failing Playwright test per bug.
4. **Fix**: only what you approve, then the same test must pass.

The scan can be run on its own, from a project that has Playwright installed:

```
node skills/break-app/scripts/scan.mjs http://localhost:3000
```

## What it tries

| Probe | Typical damage |
|---|---|
| Double click | two orders |
| Response lost, user retries | charged twice |
| Failed request | "Saved!" when nothing was saved |
| Two tabs | one edit silently erases the other |
| Refresh or back after submit | form sent again |
| Out-of-order answers | stale search results |
| Hostile input | script runs, broken emoji |
| Every button and link | script error, dead link |
| Phone width | page scrolls sideways |

## Example

`examples/` is a small shop with bugs planted in it (`server.js`), the same shop with the bugs fixed (`server-fixed.js`), and the tests that tell them apart. Needs Node.js and Google Chrome.

```
cd examples
npm install
npm test            # buggy app: every test fails
npm run test:fixed  # fixed app: every test passes
```

Measured on Windows 10 with Google Chrome and Playwright 1.66:

| App | 12 tests, repeated twice | Automatic scan alone |
|---|---|---|
| `server.js` | 24 failed | 8 problems |
| `server-fixed.js` | 24 passed | 0 problems |

The example has no test for the back button or for a slow answer followed by a second action.
