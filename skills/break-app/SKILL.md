---
name: break-app
description: Read a locally running web app's code, then test the app and find its bugs (crashes, script errors, broken links, double clicks, failed or offline saves, bad input sent straight to the API, private data open without login, script injection, lost responses, two tabs, out-of-order answers, phone layout), prove each with a failing Playwright test, point to the cause at file:line, save a Markdown report, and fix only after approval. Use when the user asks to test, check, break or bug-hunt their web app, asks "what could go wrong before launch", or wants bugs and improvements found by actually running the app, even if they don't mention Playwright.
---

# break-app

Find the bugs real users trigger, and report as a bug only what you can reproduce with a test. Something seen in the code is a lead until a test fails because of it.

Answer in the user's language, in plain everyday words. Explain a technical term the first time, without talking down.

## 1. Scope

- Get the app URL and how to start it. Only test `localhost`, `127.0.0.1` or `[::1]`. These probes create junk data and duplicate requests, so never point them at a production or shared server, even if asked; ask for a local copy instead.
- A local app can still be wired to real services (payment, email, SMS, a paid AI API, a shared database). Look for this in the code. If it is, stop and ask for test mode or a stub.

## 2. Map the code

The scan only finds what is linked from the first page, and only presses what it can see. The code knows the rest, so read it before testing.

Search first, then read the parts that change data or check who the user is. Do not read a large project file by file. `references/frameworks.md` has the search patterns for Express, Next.js, FastAPI, Flask, Django, Streamlit and Gradio.

Write `.break-app/inventory.json`:

```json
{
  "pages": ["/admin", "/orders/1"],
  "api": [
    { "method": "GET", "path": "/api/users", "private": true },
    { "method": "POST", "path": "/api/orders", "body": { "item": "coffee", "qty": 1 } },
    { "method": "POST", "path": "/subscribe", "form": { "email": "test@example.com" } }
  ]
}
```

- `pages`: every page, including ones nothing links to.
- `api`: `body` is a **valid** JSON example and `form` a valid form submission; the scan breaks them one field at a time. `private: true` marks a `GET` that should not answer without login.
- Use real ids from test data in paths (`/orders/1`, not `/orders/:id`).

While reading, keep two lists: the actions that change data (probe these first), and suspicious code (user text put into HTML, a reply used without checking it succeeded, a check done only in the browser, a query built from a string, a permission check missing on one route).

## 3. Set up

Use the project's Playwright setup if it has one. Otherwise ask before installing `@playwright/test`. `channel: 'chrome'` uses an installed Chrome and avoids a browser download.

For a project without Node (a Python app, say), keep everything inside `.break-app/` so the project stays untouched: install there, run the scan from there with `--out .`.

With no existing config, write one: `workers: 1` (tests share one app's data), a `webServer` entry that starts the app, `use: { baseURL, channel: 'chrome' }`, and `expect: { timeout: 2000 }` so failing tests do not crawl.

Copy `scripts/abuse.mjs` from this skill's folder into the test folder (for example `tests/break/`) and import from it.

## 4. Scan

Run the automatic pass from the project folder, with the app running:

```
node <this skill's folder>/scripts/scan.mjs <app url> --routes .break-app/inventory.json
```

| Option | Use |
|---|---|
| `--routes <file>` | the inventory from step 2 |
| `--auth <file>` | test logged-in pages; a Playwright `storageState` file made with a test account |
| `--out <folder>` | where `scan.md` goes (default `.break-app`) |

It writes `scan.md`. For every page it checks links, script errors, missing files, unnamed fields, phone width, and what happens when the data fails to load, comes back empty or is very long. It presses each button once, twice, with the server failing and offline, then tries empty, very long and script input. It sends broken requests to the inventory's `api` entries, and never calls `DELETE` or paths that look destructive or paid.

Treat its findings as leads: confirm each with a test before reporting it. No findings does not mean no bugs.

The scan leaves junk in the app's data and may have stopped the app. **Restart or reset the app before writing tests.**

If the app has logins with bearer tokens rather than cookies, the direct requests go out without them; say that those were not tested.

## 5. Probe

The scan cannot know what the app means. Go through the actions and suspicious code from step 2:

| Probe | How | Bug if |
|---|---|---|
| Impatient clicking | `rapidClick(button)` | duplicate records, charges or requests |
| Lost response, then retry | `loseResponse(page, url)`, submit, submit again | the action happens twice |
| Failed request | `fail(page, url, 500, 'writes')`, also 401 | success is shown, input is lost, or the UI hangs |
| Acting before data loads | `slow(page, url)`, then type or save at once | saved data is wiped, typed text is replaced |
| Failed load | `fail(page, url, 500, 'reads')` | blank or stale content with no message |
| Two tabs | `twoTabs(context, url)`, edit in both, save both | a change disappears without a warning |
| Refresh after submit | submit, `page.reload()` | the form is submitted again |
| Back after submit | submit, `page.goBack()`, `page.goForward()` | resubmission or a half-finished state |
| Out-of-order answers | `slow(page, isOlderQuery)`, then send a newer query | the older answer overwrites the newer one |
| Slow answer | `slow(page, url)`, then act again | resubmission or a second conflicting action |
| Hostile input | each of `NASTY` in every text field | crash, script runs (after the `onerror` payload, `window.__xss` must be undefined), corrupted text, broken layout |
| Request the page never sends | `request.post(url, { data })` with missing, negative or huge values | it is accepted, or the server errors |
| Someone else's data | as one test user, request another's id | it is returned or changed |
| Rules of this app | totals, stock, limits, order of steps, taken from the code | the rule can be skipped or broken |

`slow` and `loseResponse` let the server do the work and tamper only with the answer, which is where duplicates come from.

In the two-tab probe, losing a field the second tab never touched is a bug. Both tabs editing the same field is a product decision: report it as an improvement.

Skip probes that don't apply, and say which you skipped.

## 6. Prove

For each problem, write one test that asserts the **correct** behavior, so it fails now and passes after the fix. Name it after what the user experiences (`double click creates one order`). Wait on conditions (`expect.poll`, `waitForResponse`), not fixed sleeps.

Ways a test lies:
- `waitForLoadState('networkidle')` after an action returns at once. Wait for the specific response.
- A `not.` assertion as the only check can pass on the starting state. Assert what should appear.
- When the correct behavior is "nothing changes" (a stale answer is ignored), the assertion is already true before the late answer lands. Wait for that answer to finish, then give the page a short moment to render; this is the one place a fixed wait belongs.
- Fixed ids, names or keys collide with data left by the previous run. Generate them per test, then confirm with `--repeat-each 3`.
- A test that can crash the server takes the other tests down. Give it its own server process.

Run it. Read the failure: if it fails for another reason (selector, timeout during setup), the test is wrong, not the app. Run it a second time; if the results differ, report it as flaky, not confirmed.

## 7. Report

Save this to `.break-app/report.md`, in the user's language, then tell them where it is and summarize it in chat. Stop there and wait for approval; do not edit app code yet. If `.break-app/` is not in `.gitignore`, suggest adding it.

```
# <app name> test report (<date>)

<how many bugs by severity, and the one to fix first>

## Covered
| Page, API or action found in the code | Tried | Result |

## Bugs (proven by a failing test)
### 1. <what the user sees>   severity: high | medium | low
- Reproduce: <steps>
- Test: <file> :: <test name>
- Cause: <file:line> — <why>
- Fix: <change>

## Suspected from code, not proven
- <what could happen> — <file:line> — <why it has no test>

## Improvements (not bugs)
- <suggestion> — <where>

## Not tested
- <probe or area> — <reason>
```

Every entry in the inventory gets a row under Covered, including the ones you did not test. That table is how the user knows what "no bugs" refers to.

Severity: **high** = crash, money, data lost or falsely reported as saved, private data or security. **medium** = the user is misled or stuck, or bad data is accepted. **low** = cosmetic or harmless.

## 8. Fix

Fix only the approved items, with the smallest change. Disabling a button only protects the UI: if a duplicate costs money or creates data, the server must reject it too, and a test should send the request twice to show that. Never change a test's expectation to make it pass. Re-run all the tests and report which pass and which still fail.
