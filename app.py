from __future__ import annotations

import ast
import json
import logging
import os
import hashlib
import re
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from openai import OpenAI
from pydantic import BaseModel, Field, field_validator

ROOT = Path(__file__).resolve().parent
load_dotenv(ROOT / ".env")
app = FastAPI(title="REVIEW X", version="1.0.0", description="Code review and optimization workspace")
app.mount("/static", StaticFiles(directory=ROOT / "static"), name="static")


class CodeRequest(BaseModel):
    code: str = Field(min_length=1, max_length=40000)
    language: str = Field(default="python", max_length=30)


EXPLAIN = {
    "Python syntax error": ("Python cannot read this line, so the program will not even start.",
        "def broken(:\n    pass", "def broken():\n    pass"),
    "High branching": ("Too many if/for/while in one function makes it hard to read, test and fix. More paths means more places for bugs.",
        "if a:\n    if b:\n        if c:\n            run()", "if not (a and b and c):\n    return\nrun()"),
    "Deep nesting": ("Every extra indent level forces you to remember one more condition. Flat code is easier to read and safer to change.",
        "for item in items:\n    if item[\"active\"]:\n        if item[\"price\"] > 0:\n            total += item[\"price\"]",
        "for item in items:\n    if not item[\"active\"]:\n        continue\n    if item[\"price\"] <= 0:\n        continue\n    total += item[\"price\"]"),
    "Mutable default": ("The list is created only once and reused on every call, so old data leaks into new calls.",
        "def add(x, items=[]):\n    items.append(x)\n    return items\n# add(1) -> [1]\n# add(2) -> [1, 2]  (surprise!)",
        "def add(x, items=None):\n    if items is None:\n        items = []\n    items.append(x)\n    return items"),
    "Broad exception": ("A bare except hides every error, even real bugs, so you never learn what went wrong.",
        "try:\n    risky()\nexcept:\n    pass", "try:\n    risky()\nexcept ValueError as e:\n    print(e)"),
}


def _enrich(findings: list[dict[str, Any]]) -> list[dict[str, Any]]:
    for f in findings:
        for prefix, (why, bad, good) in EXPLAIN.items():
            if f["title"].startswith(prefix):
                f.update(why=why, bad=bad, good=good)
                break
    return findings


def _depth(node: ast.AST, d: int = 0) -> int:
    deepest = d
    for child in ast.iter_child_nodes(node):
        nd = d + 1 if isinstance(child, (ast.If, ast.For, ast.AsyncFor, ast.While, ast.Try, ast.With)) else d
        deepest = max(deepest, _depth(child, nd))
    return deepest


def _complexity_python(source: str) -> tuple[int, int, int, list[dict[str, Any]]]:
    """Parse Python without executing it; return LOC, max cyclomatic, function count, findings."""
    findings: list[dict[str, Any]] = []
    lines = len([line for line in source.splitlines() if line.strip()])
    try:
        tree = ast.parse(source)
    except SyntaxError as exc:
        findings.append({
            "severity": "high", "title": "Python syntax error",
            "description": exc.msg, "line": exc.lineno or 1,
            "suggestion": "Fix the syntax issue before running or reviewing this code.",
        })
        return lines, 1, 0, findings

    funcs = [n for n in ast.walk(tree) if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))]
    scores: list[int] = []
    for fn in funcs:
        branches = sum(isinstance(n, (ast.If, ast.For, ast.AsyncFor, ast.While, ast.ExceptHandler,
                                         ast.IfExp, ast.comprehension, ast.Match)) for n in ast.walk(fn))
        bool_ops = sum(max(0, len(n.values) - 1) for n in ast.walk(fn) if isinstance(n, ast.BoolOp))
        scores.append(1 + branches + bool_ops)
        if 1 + branches + bool_ops > 10:
            findings.append({
                "severity": "medium", "title": f"High branching in {fn.name}()",
                "description": f"Estimated cyclomatic complexity is {1 + branches + bool_ops}.",
                "line": fn.lineno, "suggestion": "Split decision paths into focused helper functions and use guard clauses.",
            })
        if _depth(fn) >= 4:
            findings.append({
                "severity": "medium", "title": f"Deep nesting in {fn.name}()",
                "description": f"Blocks are nested {_depth(fn)} levels deep, which makes the logic hard to follow.",
                "line": fn.lineno, "suggestion": "Use early continue/return (guard clauses) to flatten the code.",
            })
        for arg in fn.args.defaults:
            if isinstance(arg, (ast.List, ast.Dict, ast.Set)):
                findings.append({
                    "severity": "high", "title": f"Mutable default in {fn.name}()",
                    "description": "A mutable default is shared between calls and can create surprising state.",
                    "line": getattr(arg, "lineno", fn.lineno),
                    "suggestion": "Use None as the default and create a new value inside the function.",
                })
                break
    for node in ast.walk(tree):
        if isinstance(node, ast.ExceptHandler) and node.type is None:
            findings.append({
                "severity": "medium", "title": "Broad exception handler",
                "description": "A bare except can hide unexpected errors and make failures difficult to diagnose.",
                "line": node.lineno,
                "suggestion": "Catch the expected exception types and handle them explicitly.",
            })
    return lines, max(scores or [1]), len(funcs), findings


def _analyze(req: CodeRequest) -> dict[str, Any]:
    lang = req.language.strip().lower()
    code = req.code
    local_findings: list[dict[str, Any]] = []
    if lang in {"python", "py"}:
        lines, complexity, functions, local_findings = _complexity_python(code)
    else:
        lines = len([line for line in code.splitlines() if line.strip()])
        branch_count = len(re.findall(r"\b(if|else\s+if|elif|for|while|case|catch)\b|&&|\|\|", code))
        complexity = 1 + branch_count
        functions = len(re.findall(r"\b(function\s+\w+|def\s+\w+|\w+\s*\([^)]*\)\s*\{)", code))
        if complexity > 10:
            local_findings.append({
                "severity": "medium", "title": "High branching estimate",
                "description": f"A lightweight token scan estimates cyclomatic complexity at {complexity}.",
                "line": 1, "suggestion": "Reduce nested branches or extract cohesive helper functions.",
            })
    level = "Low" if complexity <= 5 else "Moderate" if complexity <= 10 else "High"
    score = max(35, 100 - max(0, complexity - 1) * 4 - len(local_findings) * 7)
    return {"lines": lines, "complexity": complexity, "complexity_level": level,
            "functions": functions, "score": score, "findings": _enrich(local_findings)}


def _groq_json(system_prompt: str, user_prompt: str) -> dict[str, Any] | None:
    key = os.getenv("GROQ_API_KEY")
    if not key:
        return None
    client = OpenAI(api_key=key, base_url=os.getenv("GROQ_BASE_URL", "https://api.groq.com/openai/v1"))
    model = os.getenv("GROQ_MODEL", "openai/gpt-oss-20b")
    try:
        response = client.chat.completions.create(
            model=model,
            messages=[{"role": "system", "content": system_prompt}, {"role": "user", "content": user_prompt}],
            temperature=0.2,
            response_format={"type": "json_object"},
        )
        raw = response.choices[0].message.content or "{}"
        match = re.search(r"\{.*\}", raw, re.DOTALL)
        return json.loads(match.group(0) if match else raw)
    except Exception as exc:
        # Never expose provider response details, API keys, or request metadata to the browser.
        logging.getLogger("reviewx").warning("Groq request failed (%s)", type(exc).__name__)
        return None


# ---------- Accounts + history (SQLite, email-only sign-in) ----------
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]{2,}$")


@contextmanager
def db():
    path = Path(os.getenv("REVIEWX_DB", ROOT / "data" / "reviewx.db"))
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    conn.executescript("""
        CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, created_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, created_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS history(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, kind TEXT, language TEXT, name TEXT,
            score INTEGER, findings INTEGER, complexity INTEGER, code TEXT, result TEXT, created_at TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS idx_history_user ON history(user_id, id DESC);
    """)
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


class LoginRequest(BaseModel):
    email: str = Field(max_length=254)

    @field_validator("email")
    @classmethod
    def _valid(cls, v: str) -> str:
        v = v.strip().lower()
        if not EMAIL_RE.match(v):
            raise ValueError("Enter a valid email address")
        return v


def _user_from(authorization: str | None) -> sqlite3.Row | None:
    if not authorization or not authorization.lower().startswith("bearer "):
        return None
    with db() as conn:
        return conn.execute("SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?",
                            (_hash(authorization[7:].strip()),)).fetchone()


def _require_user(authorization: str | None) -> sqlite3.Row:
    user = _user_from(authorization)
    if not user:
        raise HTTPException(status_code=401, detail="Please sign in with your email first.")
    return user


def _snippet_name(code: str, language: str) -> str:
    m = re.search(r"\b(?:def|class|function)\s+(\w+)", code)
    if m:
        return m.group(1) + ("()" if "class" not in m.group(0) else "")
    first = next((ln.strip() for ln in code.splitlines() if ln.strip()), "Code snippet")
    return first[:40]


def _save_history(user: sqlite3.Row | None, kind: str, req: "CodeRequest", result: dict[str, Any], stats: dict[str, Any]) -> bool:
    if not user:
        return False
    with db() as conn:
        conn.execute("INSERT INTO history(user_id,kind,language,name,score,findings,complexity,code,result,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
                     (user["id"], kind, req.language, _snippet_name(req.code, req.language), stats["score"], len(stats["findings"]),
                      stats["complexity"], req.code, json.dumps(result), _now()))
        conn.execute("DELETE FROM history WHERE user_id=? AND id NOT IN (SELECT id FROM history WHERE user_id=? ORDER BY id DESC LIMIT 100)",
                     (user["id"], user["id"]))
    return True


@app.post("/api/login")
def login(req: LoginRequest) -> dict[str, Any]:
    """Email-only sign-in: unknown emails get a new account automatically."""
    with db() as conn:
        row = conn.execute("SELECT id FROM users WHERE email=?", (req.email,)).fetchone()
        created = row is None
        uid = conn.execute("INSERT INTO users(email,created_at) VALUES(?,?)", (req.email, _now())).lastrowid if created else row["id"]
        token = secrets.token_urlsafe(32)
        conn.execute("INSERT INTO sessions(token_hash,user_id,created_at) VALUES(?,?,?)", (_hash(token), uid, _now()))
    return {"token": token, "email": req.email, "created": created}


@app.get("/api/me")
def me(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    return {"email": _require_user(authorization)["email"]}


@app.post("/api/logout")
def logout(authorization: str | None = Header(default=None)) -> dict[str, bool]:
    if authorization and authorization.lower().startswith("bearer "):
        with db() as conn:
            conn.execute("DELETE FROM sessions WHERE token_hash=?", (_hash(authorization[7:].strip()),))
    return {"ok": True}


@app.get("/api/history")
def history_list(authorization: str | None = Header(default=None)) -> list[dict[str, Any]]:
    user = _require_user(authorization)
    with db() as conn:
        rows = conn.execute("SELECT id,kind,language,name,score,findings,complexity,created_at AS date FROM history WHERE user_id=? ORDER BY id DESC",
                            (user["id"],)).fetchall()
    return [dict(r) for r in rows]


@app.get("/api/history/{item_id}")
def history_item(item_id: int, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    user = _require_user(authorization)
    with db() as conn:
        r = conn.execute("SELECT * FROM history WHERE id=? AND user_id=?", (item_id, user["id"])).fetchone()
    if not r:
        raise HTTPException(status_code=404, detail="History item not found.")
    return {**dict(r), "result": json.loads(r["result"] or "{}")}


@app.delete("/api/history/{item_id}")
def history_delete(item_id: int, authorization: str | None = Header(default=None)) -> dict[str, bool]:
    user = _require_user(authorization)
    with db() as conn:
        conn.execute("DELETE FROM history WHERE id=? AND user_id=?", (item_id, user["id"]))
    return {"ok": True}


@app.delete("/api/history")
def history_clear(authorization: str | None = Header(default=None)) -> dict[str, bool]:
    user = _require_user(authorization)
    with db() as conn:
        conn.execute("DELETE FROM history WHERE user_id=?", (user["id"],))
    return {"ok": True}


@app.get("/")
def home() -> FileResponse:
    return FileResponse(ROOT / "static" / "index.html")


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {"status": "ok", "ai_enabled": bool(os.getenv("GROQ_API_KEY")),
            "model": os.getenv("GROQ_MODEL", "openai/gpt-oss-20b")}


@app.post("/api/review")
def review(req: CodeRequest, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    user = _user_from(authorization)
    local = _analyze(req)
    ai = _groq_json(
        "You are a careful senior code reviewer. Do not execute code. Return only JSON with keys: summary (string), "
        "findings (array of objects with severity [high|medium|low], title, description, line (integer or null), suggestion, "
        "why (1-2 plain sentences a beginner understands), bad (short example of the problem), good (short fixed example)), "
        "suggestions (array of strings). Use very simple language. Be specific, avoid inventing issues, and preserve behavior.",
        f"Language: {req.language}\nReview this code:\n```\n{req.code}\n```",
    )
    if ai:
        merged = {**local, "summary": str(ai.get("summary", "Review complete.")),
                  "findings": (ai.get("findings") if isinstance(ai.get("findings"), list) else []) + local["findings"],
                  "suggestions": ai.get("suggestions", []) if isinstance(ai.get("suggestions"), list) else [],
                  "ai_enabled": True, "analysis_mode": "Groq AI + local Python checks"}
    else:
        summary = ("Local checks found items worth reviewing." if local["findings"] else
                   "Local checks are clear. Connect Groq for deeper AI review.")
        merged = {**local, "summary": summary, "suggestions": [
            "Connect a Groq API key to enable contextual review and tailored refactoring suggestions."
        ], "ai_enabled": False, "analysis_mode": "Local static checks"}
    merged["saved"] = _save_history(user, "Code review", req, merged, merged)
    return merged


@app.post("/api/optimize")
def optimize(req: CodeRequest, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    user = _user_from(authorization)
    result = _groq_json(
        "You are a conservative code optimizer. Never execute code. Return only JSON with keys: optimized_code (string), "
        "changes (array of short plain-language strings: what changed and why it is better), complexity_note (string), behavior_note (string). Preserve behavior, input/output contracts, "
        "and edge cases. If no safe improvement is obvious, return the original code unchanged and explain why.",
        f"Language: {req.language}\nImprove readability and reduce complexity where safe.\nCode:\n```\n{req.code}\n```",
    )
    if not result or not isinstance(result.get("optimized_code"), str):
        raise HTTPException(status_code=503, detail="AI optimization is unavailable. Add a valid GROQ_API_KEY in .env and try again.")
    optimized = result["optimized_code"]
    before = _analyze(req)
    after = _analyze(CodeRequest(code=optimized, language=req.language))
    out = {"optimized_code": optimized,
            "changes": result.get("changes", []) if isinstance(result.get("changes"), list) else [],
            "complexity_note": str(result.get("complexity_note", "Complexity estimate updated.")),
            "behavior_note": str(result.get("behavior_note", "Review and test changes before merging.")),
            "before": before, "after": after, "ai_enabled": True}
    out["saved"] = _save_history(user, "Optimization", req, out, after)
    return out


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("app:app", host="127.0.0.1", port=int(os.getenv("PORT", "8000")), reload=True)