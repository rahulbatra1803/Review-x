# REVIEW X

A responsive code-review workspace with a FastAPI backend, deterministic local checks, and optional Groq-powered review/optimization. The UI is English-only. Submitted source is analyzed as text/AST; the server never executes it.

## Run locally

```bash
cd review-x
python -m venv .venv
source .venv/bin/activate  # Windows: .venv\\Scripts\\activate
pip install -r requirements.txt
cp .env.example .env
# Add GROQ_API_KEY to .env to enable AI review and optimization.
uvicorn app:app --reload
```

Open http://127.0.0.1:8000. Local Python checks work without a key. AI optimization requires a valid Groq API key; the key stays on the server and is never sent to the browser. The configured default is `openai/gpt-oss-20b`; change `GROQ_MODEL` if that model is not available to your account.

## Accounts and history

Sign in with just an email: a new email creates an account automatically, and the same email shows the same saved history on any device. History is stored in SQLite (`data/reviewx.db`, created automatically). There is no password or email verification, so anyone who knows an email can open its history. Add OTP/password sign-in before any public deployment.

The theme (light/dark) follows your system by default and can be switched with the button in the top bar.

## Tests

```bash
pytest
```

## API

- `GET /api/health` — service and AI-key status.
- `POST /api/review` — `{ "language": "python", "code": "..." }`; local Python AST checks plus optional Groq findings.
- `POST /api/login` — `{ "email": "..." }`; creates the account if new, returns a bearer token.
- `GET /api/history`, `GET/DELETE /api/history/{id}`, `DELETE /api/history` — per-account history (bearer token).
- `POST /api/optimize` — same payload; requires Groq and returns proposed code with before/after estimates.

Set a 40,000-character input limit at the API boundary. Do not deploy publicly without authentication, rate limiting, HTTPS, and appropriate data-retention controls. Avoid pasting secrets or proprietary source into any hosted AI service unless permitted by your organization.
