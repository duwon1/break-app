---
name: break-app
description: Run a set of tests against a locally running web app and find its bugs (script errors, broken links, phone layout, double clicks, failed saves, script injection, lost responses, two tabs, out-of-order answers), prove each with a failing Playwright test, point to the cause at file:line, and fix it only after approval. Use when the user asks to test, check, break or bug-hunt their web app, asks "what could go wrong before launch", or wants bugs and improvements found by actually running the app, even if they don't mention Playwright.
---

# break-app

Find the bugs real users trigger, and report only the ones you can reproduce with a test. A guess from reading code is a lead, not a bug.

Answer in the user's language, in plain everyday words. Explain a technical term the first time, without talking down.

## 1. Scope

- Get the app URL and how to start it. Only test `localhost`, `127.0.0.1` or `[::1]`. These probes create junk data and duplicate requests, so never point them at a production or shared server, even if asked; ask for a local copy instead.
- Check whether the local app talks to real services (payment, email, SMS). If it does, stop and ask for test mode or a stub.
- Read the routes, forms and submit handlers. List the actions that change data; those are probed first.

## 2. Set up

Use the project's Playwright setup if it has one. Otherwise ask before installing `@playwright/test`. `channel: 'chrome'` uses an installed Chrome and avoids a browser download.

Copy `scripts/abuse.mjs` from this skill's folder into the test folder (for example `tests/break/`) and import from it.

## 3. Scan

Run the automatic pass from the project folder, with the app running:

```
node <this skill's folder>/scripts/scan.mjs <app url>
```

It visits linked pages, presses every button (once, twice, and with the server failing), checks phone width and tries script injection. It skips buttons that look destructive or paid. Its findings are leads: confirm each with a test in step 5 before reporting it. No findings does not mean no bugs.

## 4. Probe

The scan cannot know what the app means. Read the code, then try these on the actions that matter:


| Probe | How | Bug if |
|---|---|---|
| Impatient clicking | `rapidClick(button)` | duplicate records, charges or requests |
| Lost response, then retry | `loseResponse(page, url)`, submit, submit again | the action happens twice |
| Failed request | `fail(page, url)` | success is shown, input is lost, or the UI hangs |
| Two tabs | `twoTabs(context, url)`, edit in both, save both | a change disappears without a warning |
| Refresh after submit | submit, `page.reload()` | the form is submitted again |
| Back after submit | submit, `page.goBack()`, `page.goForward()` | resubmission or a half-finished state |
| Out-of-order answers | `slow(page, isOlderQuery)`, then send a newer query | the older answer overwrites the newer one |
| Slow answer | `slow(page, url)`, then act again | resubmission or a second conflicting action |
| Hostile input | each of `NASTY` in every text field | crash, script runs (after the `onerror` payload, `window.__xss` must be undefined), corrupted text, broken layout |

`slow` and `loseResponse` let the server do the work and tamper only with the answer, which is where duplicates come from.

In the two-tab probe, losing a field the second tab never touched is a bug. Both tabs editing the same field is a product decision: report it as an improvement.

Skip probes that don't apply, and say which you skipped.

## 5. Prove

For each problem, write one test that asserts the **correct** behavior, so it fails now and passes after the fix. Name it after what the user experiences (`double click creates one order`). Wait on conditions (`expect.poll`, `waitForResponse`), not fixed sleeps.

Ways a test lies:
- `waitForLoadState('networkidle')` after an action returns at once. Wait for the specific response.
- A `not.` assertion as the only check can pass on the starting state. Assert what should appear.
- When the correct behavior is "nothing changes" (a stale answer is ignored), the assertion is already true before the late answer lands. Wait for that answer to finish and give the page a moment to render before asserting.
- Fixed ids, names or keys collide with data left by the previous run. Generate them per test, then confirm with `--repeat-each 3`.

Run it. Read the failure: if it fails for another reason (selector, timeout during setup), the test is wrong, not the app. Run it a second time; if the results differ, report it as flaky, not confirmed.

## 6. Report

Stop here and wait for approval. Do not edit app code yet.

```
## Bugs (proven by a failing test)
### 1. <what the user sees>   severity: high | medium | low
- Reproduce: <steps>
- Test: <file> :: <test name>
- Cause: <file:line> — <why>
- Fix: <change>

## Improvements (not bugs)
- <suggestion> — <where>

## Not tested
- <probe or area> — <reason>
```

Severity: high = money, data loss or security; medium = the user is misled or stuck; low = cosmetic.

## 7. Fix

Fix only the approved items, with the smallest change. Disabling a button only protects the UI: if a duplicate costs money or creates data, the server must reject it too, and a test should send the request twice to show that. Never change a test's expectation to make it pass. Re-run all the tests and report which pass and which still fail.
