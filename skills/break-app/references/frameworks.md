# Finding routes and risks

Search with these patterns, then read the matching handlers. Paths are regular expressions for the Grep tool.

## Any app

| Looking for | Pattern |
|---|---|
| Real outside services (stop and ask) | `stripe\|tosspayments\|portone\|iamport\|paypal\|sendgrid\|nodemailer\|smtplib\|twilio\|openai\|anthropic\|generativeai` |
| Database that may not be local | `DATABASE_URL\|MONGO\|SUPABASE\|firebase` |
| User text put into HTML | `innerHTML\|dangerouslySetInnerHTML\|v-html\|mark_safe\|\|\s*safe\|unsafe_allow_html` |
| Query built from a string | `execute\(\s*f["']\|SELECT .*\$\{\|SELECT .*" *\+` |
| Login and permission checks | `login_required\|Depends\(\|requireAuth\|isAuthenticated\|getServerSession\|verify.*token` |

Also read where the browser calls `fetch` or `axios`: a missing `res.ok` check, a missing `catch`, or no loading state each map to a probe.

A route without a permission check, next to routes that have one, deserves a test.

## Express and plain Node

- Routes: `\.(get|post|put|patch|delete)\(\s*['"\x60]`, `Router\(\)`, `app\.use\(`
- Plain `http`: `req\.method`, `pathname ===`, `req\.url`
- Body shape: what the handler reads from `req.body`

## Next.js

- Pages: `app/**/page.*`, `pages/**/*.{js,jsx,tsx}`
- API: `app/**/route.*` (exported `GET`, `POST`, ...), `pages/api/**`
- Server actions: `'use server'`. They have no stable URL, so test them through the page.

## FastAPI

- If the app is running, `GET /openapi.json` lists every route and body shape. Start there.
- Routes: `@\w+\.(get|post|put|patch|delete)\(`; body shape: `BaseModel` classes

## Flask

- `flask --app <module> routes` lists every route. Otherwise `@\w+\.route\(`

## Django

- `urls.py`: `path\(|re_path\(`
- Forms need a CSRF token, so the scan's direct requests are turned away with 403. Test those handlers through the page, or with a token in your own test.

## Streamlit

- Pages: `pages/`; actions: `st\.button|st\.form|st\.chat_input`; state: `st\.session_state`
- There is no HTTP API: leave `api` empty. Actions travel over a websocket, so the scan's double-click, failed-save and offline checks **do not see them**. Probe by hand with Playwright (rapid clicks, two tabs, reload, hostile input) and say in the report what was not covered.

## Gradio

- Actions: `gr\.Button|\.click\(|\.submit\(`
- They go through Gradio's queue, not a plain form post, so the same limit as Streamlit applies.
