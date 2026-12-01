const SAMPLE = `def calculate_total(items, discount=0):
    total = 0
    for item in items:
        if item["active"]:
            if item["price"] > 0:
                if discount:
                    total += item["price"] * (1 - discount)
                else:
                    total += item["price"]
    return total
`;
const TITLES = {
  home: "Overview",
  review: "Code review",
  optimize: "Optimizer",
  history: "History",
  contact: "Contact us",
};
const state = {
  route: "home",
  history: [],
  user: null,
  restore: null,
  code: SAMPLE,
  language: "python",
  lastResult: null,
};
const content = document.getElementById("pageContent");
const toast = document.getElementById("toast");
let toastTimer;
function notify(message) {
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
}
function escapeHtml(text = "") {
  return String(text).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
}
function timeLabel(value) {
  const d = new Date(value);
  return d.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
function scoreClass(value) {
  return value >= 80 ? "good" : value >= 60 ? "warn" : "low";
}
function go(route) {
  if (!TITLES[route]) route = "home";
  state.route = route;
  if (location.hash !== `#${route}`)
    history.replaceState(null, "", `#${route}`);
  document.getElementById("crumbTitle").textContent = TITLES[route];
  document
    .querySelectorAll(".nav-link[data-route]")
    .forEach((a) => a.classList.toggle("active", a.dataset.route === route));
  document.getElementById("sidebar").classList.remove("open");
  render();
}
window.addEventListener("hashchange", () =>
  go(location.hash.slice(1) || "home"),
);
document
  .getElementById("menuToggle")
  .addEventListener("click", () =>
    document.getElementById("sidebar").classList.toggle("open"),
  );
document.addEventListener("click", (e) => {
  if (
    innerWidth <= 780 &&
    !e.target.closest(".sidebar") &&
    !e.target.closest(".menu-toggle")
  )
    document.getElementById("sidebar").classList.remove("open");
});
async function checkHealth() {
  try {
    const r = await fetch("/api/health");
    const d = await r.json();
    document.getElementById("statusDot").classList.add("ready");
    document.getElementById("statusText").textContent = d.ai_enabled
      ? "Groq connected"
      : "Local mode";
    document.getElementById("statusText").title = d.ai_enabled
      ? `AI model: ${d.model}`
      : "Add GROQ_API_KEY to enable AI";
  } catch {
    document.getElementById("statusText").textContent = "API offline";
  }
}
function footerHeading(eyebrow, title, desc, action = "") {
  return `<div class="page-heading"><div><div class="eyebrow">${eyebrow}</div><h1>${title}</h1><p>${desc}</p></div>${action}</div>`;
}
function chartSvg() {
  const now = new Date(),
    start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - 6);
  const counts = Array(7).fill(0);
  for (const item of state.history) {
    const d = new Date(item.date);
    d.setHours(0, 0, 0, 0);
    const i = Math.round((d - start) / 86400000);
    if (i >= 0 && i < 7) counts[i]++;
  }
  const max = Math.max(3, ...counts),
    xs = counts.map((_, i) => 26 + i * (494 / 6)),
    ys = counts.map((v) => 165 - (v / max) * 130),
    path = xs
      .map((x, i) => `${i ? "L" : "M"}${x.toFixed(1)} ${ys[i].toFixed(1)}`)
      .join(" "),
    area = `${path} L520 165 L26 165 Z`,
    labels = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return d.toLocaleDateString(undefined, { weekday: "short" });
    });
  return `<div class="chart-wrap"><div class="chart-y"><span>${max}</span><span>${Math.ceil((max * 2) / 3)}</span><span>${Math.ceil(max / 3)}</span><span>0</span></div><svg viewBox="0 0 520 190" preserveAspectRatio="none" aria-label="Your review count by day for the last seven days"><defs><linearGradient id="area" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#6579f2" stop-opacity=".19"/><stop offset="100%" stop-color="#6579f2" stop-opacity="0"/></linearGradient></defs><line class="chart-grid" x1="26" y1="18" x2="520" y2="18"/><line class="chart-grid" x1="26" y1="67" x2="520" y2="67"/><line class="chart-grid" x1="26" y1="116" x2="520" y2="116"/><line class="chart-grid" x1="26" y1="165" x2="520" y2="165"/><path class="chart-area" d="${area}"/><path class="chart-line" d="${path}"/>${counts.map((v, i) => (v ? `<circle class="chart-dot" cx="${xs[i]}" cy="${ys[i]}" r="4"/>` : "")).join("")}</svg></div><div class="chart-labels">${labels.map((x) => `<span>${x}</span>`).join("")}</div>${state.history.length ? "" : '<p class="editor-disclaimer">Run a review to start building your activity history.</p>'}`;
}
function recentRows() {
  if (!state.history.length)
    return `<tr><td colspan="4"><div class="empty-state"><strong>Your code history starts here</strong><p>Run a review to see your recent activity.</p><a class="text-link" href="#review">Open code review →</a></div></td></tr>`;
  return state.history
    .slice(0, 4)
    .map(
      (item) =>
        `<tr><td><div class="file-name"><span class="file-chip">${escapeHtml(item.language.slice(0, 2).toUpperCase())}</span>${escapeHtml(item.name || "Code snippet")}</div></td><td>${timeLabel(item.date)}</td><td>${escapeHtml(item.kind || "Review")}</td><td><span class="score-pill ${scoreClass(item.score || 70)}">${item.score || 70} / 100</span></td></tr>`,
    )
    .join("");
}
function homePage() {
  const count = state.history.length,
    scoreItems = state.history.filter((x) => Number.isFinite(x.score)),
    avg = scoreItems.length
      ? Math.round(
          scoreItems.reduce((a, x) => a + x.score, 0) / scoreItems.length,
        )
      : null,
    findings = state.history.reduce((a, x) => a + (x.findings || 0), 0),
    latest = state.history.find((x) => Number.isFinite(x.complexity)),
    complexity = latest ? latest.complexity : null;
  return `${footerHeading("YOUR CODE, IN FOCUS", "A clearer view of your codebase.", "Review quality, simplify complexity, and make your next change with confidence.", `<a class="primary-btn" href="#review">⌘ &nbsp; New code review <span>→</span></a>`)}<section class="stats-grid"><article class="stat-card"><div class="stat-top">Reviews run <span class="stat-icon">⌘</span></div><div class="stat-value">${count}</div><div class="stat-foot">${count ? "Saved in your account" : "Ready for your first review"}</div></article><article class="stat-card"><div class="stat-top">Average score <span class="stat-icon">↗</span></div><div class="stat-value">${avg === null ? "—" : avg}<small style="font:500 15px var(--sans);color:var(--muted)">${avg === null ? "" : " / 100"}</small></div><div class="stat-foot">${avg === null ? "Available after your first review" : "From your saved reviews"}</div></article><article class="stat-card"><div class="stat-top">Findings surfaced <span class="stat-icon">✓</span></div><div class="stat-value">${count ? findings : "—"}</div><div class="stat-foot">Issues found across saved reviews</div></article><article class="stat-card"><div class="stat-top">Latest complexity <span class="stat-icon">✳</span></div><div class="stat-value" style="font-size:23px">${complexity === null ? "—" : complexity}</div><div class="stat-foot">${complexity === null ? "Measured when you review" : "Cyclomatic estimate · latest review"}</div></article></section><section class="dashboard-grid"><article class="panel"><div class="panel-header"><div><h2>Review activity</h2><p>Your saved reviews, by day</p></div><span class="trend-label">Last 7 days</span></div>${chartSvg()}</article><article class="panel quality-panel"><div class="panel-header"><div><h2>Quality snapshot</h2><p>Calculated from your saved reviews</p></div><span class="trend-label">Your account</span></div><div class="quality-body"><div class="donut" style="background:conic-gradient(var(--blue) 0 ${avg || 0}%,var(--soft) ${avg || 0}%)"><div class="donut-inner"><b>${avg === null ? "—" : avg}</b><small>${avg === null ? "NO DATA" : "SCORE"}</small></div></div><div class="quality-legend"><div class="legend-item"><span class="legend-dot"></span>Review score <b>${avg === null ? "—" : `${avg}%`}</b></div><div class="legend-item"><span class="legend-dot green"></span>Readability <b>Not measured</b></div><div class="legend-item"><span class="legend-dot gray"></span>Complexity <b>${complexity === null ? "—" : complexity}</b></div></div></div><div class="quality-note"><strong>Tip:</strong> Start small. Review a function and address one finding at a time.</div></article></section><section class="panel recent-panel"><div class="panel-header"><div><h2>Recent reviews</h2><p>Your latest code checks</p></div><a class="text-link" href="#history">View history →</a></div><div style="overflow-x:auto"><table class="review-table"><thead><tr><th>Snippet</th><th>Reviewed</th><th>Type</th><th>Score</th></tr></thead><tbody>${recentRows()}</tbody></table></div></section>`;
}
function editor(language = state.language) {
  return `<section class="panel editor-panel"><div class="editor-toolbar"><div class="editor-meta"><span class="file-dot"></span><strong>Untitled snippet</strong><select class="language-select" id="languageSelect" aria-label="Code language"><option value="python" ${language === "python" ? "selected" : ""}>Python</option><option value="javascript" ${language === "javascript" ? "selected" : ""}>JavaScript</option><option value="typescript" ${language === "typescript" ? "selected" : ""}>TypeScript</option><option value="java" ${language === "java" ? "selected" : ""}>Java</option><option value="go" ${language === "go" ? "selected" : ""}>Go</option><option value="other" ${language === "other" ? "selected" : ""}>Other</option></select></div><div class="editor-actions"><button class="quiet-btn" id="sampleBtn">Load sample</button><button class="quiet-btn" id="clearBtn">Clear</button></div></div><div class="editor-body"><div class="line-numbers" id="lineNumbers">1</div><textarea class="code-input" id="codeInput" wrap="off" spellcheck="false" aria-label="Code to analyze" placeholder="Paste or write code here…">${escapeHtml(state.code)}</textarea></div><div class="editor-footer"><span id="codeStats">${state.code.split("\n").length} lines</span><span>Analysis runs on your server</span></div></section>`;
}
function reviewPage() {
  return `${footerHeading("CODE REVIEW", "Find the signal in your code.", "Get a focused review with clear findings and suggestions.")}<div class="code-layout">${editor()}<section class="panel result-panel" id="resultPanel"><div class="panel-header"><div><h2>Review findings</h2><p>Insights appear here after analysis</p></div><span class="trend-label">● Ready</span></div><div class="result-placeholder"><div class="result-orbit">⌘</div><strong>Ready when you are</strong><p>Run a review to uncover risks, complexity hotspots, and practical next steps.</p></div><button class="primary-btn review-run" id="runReview">Run code review <span>→</span></button><p class="editor-disclaimer">Never executes submitted code. Avoid pasting secrets.</p></section></div>`;
}
function optimizePage() {
  return `${footerHeading("COMPLEXITY LAB", "Simpler code. Same intent.", "Ask AI for a conservative refactor, then compare the complexity estimate.")}<div class="optimizer-grid">${editor()}<aside class="panel optimizer-info"><div class="info-icon">✳</div><h3>Optimization, with guardrails.</h3><p>REVIEW X proposes a refactor and explains the trade-offs. You stay in control of every change.</p><div class="step-list"><div class="step"><span class="step-number">1</span><span>Paste a function or small module.</span></div><div class="step"><span class="step-number">2</span><span>Review the proposed diff and notes.</span></div><div class="step"><span class="step-number">3</span><span>Run your own tests before merging.</span></div></div><div class="notice" style="margin-top:18px">ⓘ &nbsp;AI optimization needs a valid Groq API key on the server.</div><button class="primary-btn review-run" id="runOptimize">✳ &nbsp; Optimize code</button></aside><section class="panel opt-result" id="optResult" style="display:none;grid-column:1/-1"></section></div>`;
}
function historyPage() {
  let rows = state.history;
  if (!state.user)
    return `${footerHeading("YOUR ACTIVITY", "Review history.", "Sign in with your email to save and see your history.")}<div class="panel empty-state"><strong>You are not signed in</strong><p>Your reviews are saved under your email, so you can find them again on any device.</p><button class="primary-btn" data-login>Sign in with email</button></div>`;
  return `${footerHeading("YOUR ACTIVITY", "Review history.", "Every review and optimization saved under your email. Sign in on any device to see it.")}<div class="history-toolbar"><input id="historySearch" class="search-input" placeholder="Search snippets or language…" aria-label="Search history"><button class="quiet-btn" id="clearHistory" ${rows.length ? "" : "disabled"}>Clear history</button></div><div class="history-list" id="historyList">${historyItems(rows)}</div>`;
}
function historyItems(rows) {
  if (!rows.length)
    return `<div class="panel empty-state"><strong>No reviews yet</strong><p>Run your first code review and it will appear here.</p><a class="primary-btn" href="#review">Start a review</a></div>`;
  return rows
    .map(
      (x) =>
        `<article class="history-item"><div class="history-primary"><span class="file-chip">${escapeHtml(x.language.slice(0, 2).toUpperCase())}</span><div><strong>${escapeHtml(x.name || "Code snippet")}</strong><small>${escapeHtml(x.kind || "Review")} · ${escapeHtml(x.language)} · ${timeLabel(x.date)}</small></div></div><div class="history-side"><span class="score-pill ${scoreClass(x.score || 70)}">${x.score || 70} / 100</span><span>${x.findings || 0} findings</span><button data-open="${x.id}">Open</button><button class="del" data-del="${x.id}">Delete</button></div></article>`,
    )
    .join("");
}
function contactPage() {
  return `${footerHeading("WE’RE HERE TO HELP", "Let’s make REVIEW X better.", "Questions, feedback, or a feature idea? Send a note to the team.")}<div class="contact-grid"><section class="panel form-panel"><h2>Send us a message</h2><p>Share a little context and we’ll help you find the right next step.</p><form id="contactForm"><div class="form-grid"><div class="form-field"><label for="contactName">Your name</label><input class="form-control" id="contactName" name="name" placeholder="Alex Morgan" required></div><div class="form-field"><label for="contactEmail">Email address</label><input class="form-control" id="contactEmail" name="email" type="email" placeholder="alex@example.com" required></div><div class="form-field full"><label for="contactTopic">What can we help with?</label><select class="form-control" id="contactTopic" name="topic"><option>Product feedback</option><option>Technical support</option><option>Feature request</option><option>Something else</option></select></div><div class="form-field full"><label for="contactMessage">Message</label><textarea class="form-control textarea" id="contactMessage" name="message" placeholder="Tell us what’s on your mind…" required></textarea></div><div class="form-field full"><button class="primary-btn" type="submit">Open email app <span>↗</span></button></div></div></form></section><aside class="contact-aside"><article class="panel contact-card"><div class="info-icon">✉</div><h3>Direct support</h3><p>Use your email app to reach the REVIEW X team. Update the support address in the frontend configuration before launch.</p><a class="text-link" href="mailto:hello@reviewx.dev">hello@reviewx.dev ↗</a></article><article class="panel contact-card"><div class="info-icon">⌘</div><h3>Need a quick answer?</h3><p>Check that your API is running and your Groq key is configured in the server-side .env file.</p><a class="text-link" href="#review">Go to code review →</a></article><div class="notice">🔒 &nbsp;Your history is saved under your email. Contact messages open in your email app and are not stored here.</div></aside></div>`;
}
function render() {
  content.innerHTML =
    banner() +
    (
      {
        home: homePage,
        review: reviewPage,
        optimize: optimizePage,
        history: historyPage,
        contact: contactPage,
      }[state.route] || homePage
    )();
  bindPage();
}
function bindEditor() {
  const input = document.getElementById("codeInput");
  if (!input) return;
  const nums = document.getElementById("lineNumbers"),
    stats = document.getElementById("codeStats"),
    lang = document.getElementById("languageSelect");
  const update = () => {
    const n = input.value.split("\n").length;
    nums.textContent = Array.from({ length: n }, (_, i) => i + 1).join("\n");
    stats.textContent = `${n} lines · ${input.value.length} characters`;
    state.code = input.value;
  };
  input.addEventListener("input", update);
  input.addEventListener("scroll", () => (nums.scrollTop = input.scrollTop));
  lang.addEventListener("change", () => (state.language = lang.value));
  document.getElementById("sampleBtn").addEventListener("click", () => {
    input.value = SAMPLE;
    update();
    notify("Sample code loaded");
  });
  document.getElementById("clearBtn").addEventListener("click", () => {
    input.value = "";
    update();
    input.focus();
  });
  update();
}
function setButtonLoading(button, label) {
  button.disabled = true;
  button.innerHTML = `<span class="loading"><span class="spinner"></span>${label}</span>`;
}
async function runReview() {
  const btn = document.getElementById("runReview"),
    code = document.getElementById("codeInput").value,
    language = document.getElementById("languageSelect").value;
  if (!code.trim()) {
    notify("Add code before running a review");
    return;
  }
  setButtonLoading(btn, "Reviewing code…");
  try {
    const response = await fetch("/api/review", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, language }),
    });
    const data = await response.json();
    if (!response.ok)
      throw Error(data.detail || "Review could not be completed");
    state.lastResult = data;
    renderReviewResult(data);
    loadHistory();
    notify(
      data.ai_enabled
        ? "AI review complete"
        : "Local review complete · AI key not configured",
    );
  } catch (err) {
    document.getElementById("resultPanel").innerHTML =
      `<div class="error-box">${escapeHtml(err.message)}<p>Make sure the FastAPI server is running and try again.</p></div><button class="primary-btn review-run" id="runReview">Try again</button>`;
    document.getElementById("runReview").addEventListener("click", runReview);
  } finally {
    const current = document.getElementById("runReview");
    if (current) {
      current.disabled = false;
      current.innerHTML = "Run code review <span>→</span>";
    }
  }
}
function explainBlock(f) {
  if (!f.why && !f.bad) return "";
  return `<div class="explain">${f.why ? `<p><b>Why this matters</b> — ${escapeHtml(f.why)}</p>` : ""}${f.bad ? `<div class="ex bad"><span>✗ Problem</span><pre>${escapeHtml(f.bad)}</pre></div>` : ""}${f.good ? `<div class="ex good"><span>✓ Better</span><pre>${escapeHtml(f.good)}</pre></div>` : ""}</div>`;
}
function renderReviewResult(d) {
  const findings = d.findings || [];
  document.getElementById("resultPanel").innerHTML =
    `<div class="panel-header"><div><h2>Review findings</h2><p>${escapeHtml(d.analysis_mode || "Analysis complete")}</p></div><span class="score-pill ${scoreClass(d.score)}">${d.score} / 100</span></div><div class="result-summary">${escapeHtml(d.summary)}</div><div class="complexity-box" style="margin-bottom:11px"><div class="metric-row"><span>Complexity estimate</span><strong>${d.complexity_level} · ${d.complexity}</strong></div><div class="metric-row"><span>Lines · functions</span><strong>${d.lines} · ${d.functions}</strong></div></div>${findings.length ? findings.map((f) => `<div class="finding"><div class="finding-title"><span>${escapeHtml(f.title)}</span><span class="severity ${escapeHtml(f.severity)}">${escapeHtml(f.severity)}</span></div><p>${escapeHtml(f.description)}${f.line ? ` · Line ${f.line}` : ""}</p>${f.suggestion ? `<div class="suggestion"><b>Suggestion</b> — ${escapeHtml(f.suggestion)}</div>` : ""}${explainBlock(f)}</div>`).join("") : `<div class="empty-state" style="padding:15px"><strong>No local issues found</strong><p>${d.ai_enabled ? "No major findings surfaced in this review." : "Connect Groq for a deeper contextual review."}</p></div>`}${(d.suggestions || []).map((s) => `<div class="suggestion"><b>Next step</b> — ${escapeHtml(s)}</div>`).join("")}<p class="editor-disclaimer">Review suggestions critically; test before merging.</p><button class="primary-btn review-run" id="runReview">Run code review <span>→</span></button>`;
  document.getElementById("runReview").addEventListener("click", runReview);
}
async function runOptimize() {
  const btn = document.getElementById("runOptimize"),
    code = document.getElementById("codeInput").value,
    language = document.getElementById("languageSelect").value;
  if (!code.trim()) {
    notify("Add code before optimizing");
    return;
  }
  setButtonLoading(btn, "Finding a safer shape…");
  try {
    const response = await fetch("/api/optimize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, language }),
    });
    const data = await response.json();
    if (!response.ok) throw Error(data.detail || "Optimization unavailable");
    showOpt(data);
    loadHistory();
    notify("Optimization proposal ready");
  } catch (err) {
    document.getElementById("optResult").style.display = "block";
    document.getElementById("optResult").innerHTML =
      `<div class="error-box">${escapeHtml(err.message)}<p>AI optimization requires a valid Groq API key configured on the server.</p></div>`;
  } finally {
    btn.disabled = false;
    btn.innerHTML = "✳ &nbsp; Optimize code";
  }
}
function showOpt(data) {
  const box = document.getElementById("optResult");
  box.style.display = "block";
  box.innerHTML = `<div class="panel-header"><div><h2>Proposed optimization</h2><p>Review and test before adopting these changes.</p></div><button class="copy-btn" id="copyOptimized">Copy code</button></div><div class="dashboard-grid"><div><pre class="code-result">${escapeHtml(data.optimized_code)}</pre><div class="suggestion"><b>Complexity note</b> — ${escapeHtml(data.complexity_note)}<br><b>Behavior note</b> — ${escapeHtml(data.behavior_note)}</div><div class="step-list">${(data.changes || []).map((x, i) => `<div class="step"><span class="step-number">${i + 1}</span><span>${escapeHtml(x)}</span></div>`).join("")}</div></div><div class="complexity-box"><h3>Before & after estimate</h3><div class="metric-row"><span>Before</span><strong>${data.before.complexity_level} · ${data.before.complexity}</strong></div><div class="metric-row"><span>After</span><strong>${data.after.complexity_level} · ${data.after.complexity}</strong></div><div class="metric-row"><span>Review score</span><strong>${data.after.score} / 100</strong></div></div></div>`;
  document
    .getElementById("copyOptimized")
    .addEventListener("click", async () => {
      await navigator.clipboard.writeText(data.optimized_code);
      notify("Optimized code copied");
    });
}
function bindPage() {
  bindRestore();
  bindEditor();
  const review = document.getElementById("runReview");
  if (review) review.addEventListener("click", runReview);
  const opt = document.getElementById("runOptimize");
  if (opt) opt.addEventListener("click", runOptimize);
  const search = document.getElementById("historySearch");
  if (search)
    search.addEventListener("input", () => {
      const q = search.value.toLowerCase();
      document.getElementById("historyList").innerHTML = historyItems(
        state.history.filter((x) =>
          `${x.name} ${x.language} ${x.kind}`.toLowerCase().includes(q),
        ),
      );
    });
  const clear = document.getElementById("clearHistory");
  if (clear)
    clear.addEventListener("click", async () => {
      await fetch("/api/history", { method: "DELETE" });
      await loadHistory();
      render();
      notify("History cleared");
    });
  const form = document.getElementById("contactForm");
  if (form)
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const d = new FormData(form),
        subject = encodeURIComponent(`[REVIEW X] ${d.get("topic")}`),
        body = encodeURIComponent(
          `Name: ${d.get("name")}\nEmail: ${d.get("email")}\n\n${d.get("message")}`,
        );
      location.href = `mailto:hello@reviewx.dev?subject=${subject}&body=${body}`;
      notify("Opening your email app");
    });
}

/* ---------- Account, history sync, theme ---------- */
let token = localStorage.getItem("reviewx-token") || "";
const _fetch = window.fetch.bind(window);
window.fetch = (url, opts = {}) => {
  if (token && String(url).startsWith("/api")) {
    opts = {
      ...opts,
      headers: { ...(opts.headers || {}), Authorization: `Bearer ${token}` },
    };
  }
  return _fetch(url, opts);
};
const $ = (id) => document.getElementById(id);
function banner() {
  if (state.user || !["home", "review", "optimize"].includes(state.route))
    return "";
  return `<div class="guest-banner"><span><b>You are using REVIEW X as a guest.</b> Sign in with your email to save your history.</span><button class="primary-btn" data-login>Sign in</button></div>`;
}
function renderProfile() {
  const e = state.user,
    ini = e ? e[0].toUpperCase() : "G";
  $("topAvatar").textContent = ini;
  $("sideAvatar").textContent = ini;
  $("sideName").textContent = e || "Guest";
  $("sideSub").textContent = e ? "Signed in" : "Sign in to save history";
  $("topAvatar").title = e || "Guest";
}
function renderMenu() {
  const e = state.user;
  $("menuPop").innerHTML = e
    ? `<div class="who">Signed in as<b>${escapeHtml(e)}</b></div><button data-login>Switch account</button><button data-logout>Sign out</button>`
    : `<div class="who"><b>Guest</b>History is not saved</div><button data-login>Sign in with email</button>`;
}
function toggleMenu(force) {
  renderMenu();
  $("menuPop").classList.toggle("show", force);
}
function openLogin() {
  toggleMenu(false);
  $("loginErr").textContent = "";
  $("loginModal").classList.add("show");
  setTimeout(() => $("loginEmail").focus(), 50);
}
function closeLogin() {
  $("loginModal").classList.remove("show");
}
async function doLogin() {
  const email = $("loginEmail").value.trim(),
    btn = $("loginBtn");
  if (!email) {
    $("loginErr").textContent = "Please enter your email.";
    return;
  }
  btn.disabled = true;
  try {
    const r = await _fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      }),
      d = await r.json();
    if (!r.ok)
      throw Error(
        Array.isArray(d.detail) ? "Enter a valid email address" : d.detail,
      );
    token = d.token;
    localStorage.setItem("reviewx-token", token);
    state.user = d.email;
    closeLogin();
    renderProfile();
    await loadHistory();
    render();
    notify(d.created ? "Account created. Welcome!" : "Welcome back!");
  } catch (err) {
    $("loginErr").textContent = err.message;
  } finally {
    btn.disabled = false;
  }
}
async function logout() {
  try {
    await fetch("/api/logout", { method: "POST" });
  } catch {}
  clearSession();
  renderProfile();
  render();
  notify("Signed out");
}
function clearSession() {
  token = "";
  localStorage.removeItem("reviewx-token");
  state.user = null;
  state.history = [];
}
async function loadHistory() {
  if (!token) {
    state.history = [];
    return;
  }
  try {
    const r = await fetch("/api/history");
    if (r.status === 401) {
      clearSession();
      renderProfile();
      return;
    }
    state.history = await r.json();
    if (
      ["home", "history"].includes(state.route) &&
      !document.activeElement?.matches("input")
    )
      render();
  } catch {}
}
async function openItem(id) {
  try {
    const r = await fetch(`/api/history/${id}`);
    const d = await r.json();
    if (!r.ok) throw Error(d.detail);
    state.code = d.code;
    state.language = d.language;
    state.restore = { kind: d.kind, result: d.result };
    go(d.kind === "Optimization" ? "optimize" : "review");
  } catch (e) {
    notify(e.message || "Could not open item");
  }
}
function bindRestore() {
  const x = state.restore;
  if (!x) return;
  state.restore = null;
  if (x.kind === "Optimization" && $("optResult")) showOpt(x.result);
  else if ($("resultPanel")) renderReviewResult(x.result);
}
async function deleteItem(id) {
  await fetch(`/api/history/${id}`, { method: "DELETE" });
  await loadHistory();
  render();
  notify("Deleted");
}
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  try {
    localStorage.setItem("reviewx-theme", t);
  } catch {}
  $("themeToggle").textContent = t === "dark" ? "☀" : "☾";
  $("themeToggle").title =
    t === "dark" ? "Switch to light theme" : "Switch to dark theme";
  document.querySelector("meta[name=theme-color]").content =
    t === "dark" ? "#0e121b" : "#f4f6fb";
}
$("themeToggle").addEventListener("click", () =>
  applyTheme(
    document.documentElement.dataset.theme === "dark" ? "light" : "dark",
  ),
);
$("topAvatar").addEventListener("click", (e) => {
  e.stopPropagation();
  toggleMenu();
});
$("profileRow").addEventListener("click", (e) => {
  e.stopPropagation();
  state.user ? toggleMenu(true) : openLogin();
});
$("loginBtn").addEventListener("click", doLogin);
$("loginEmail").addEventListener("keydown", (e) => {
  if (e.key === "Enter") doLogin();
});
$("loginSkip").addEventListener("click", () => {
  sessionStorage.setItem("reviewx-guest", "1");
  closeLogin();
});
$("loginModal").addEventListener("click", (e) => {
  if (e.target.id === "loginModal") closeLogin();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeLogin();
});
document.addEventListener("click", (e) => {
  const t = e.target.closest(
    "[data-login],[data-logout],[data-open],[data-del]",
  );
  if (!e.target.closest(".menu-pop")) $("menuPop").classList.remove("show");
  if (!t) return;
  if (t.hasAttribute("data-login")) openLogin();
  else if (t.hasAttribute("data-logout")) {
    $("menuPop").classList.remove("show");
    logout();
  } else if (t.dataset.open) openItem(t.dataset.open);
  else if (t.dataset.del) deleteItem(t.dataset.del);
});
(async function init() {
  applyTheme(document.documentElement.dataset.theme || "light");
  if (token) {
    try {
      const r = await _fetch("/api/me", {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (r.ok) state.user = (await r.json()).email;
      else clearSession();
    } catch {}
  }
  renderProfile();
  const initial = location.hash.slice(1);
  go(TITLES[initial] ? initial : "home");
  checkHealth();
  await loadHistory();
  if (!state.user && !sessionStorage.getItem("reviewx-guest")) openLogin();
})();
