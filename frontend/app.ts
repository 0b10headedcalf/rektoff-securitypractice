import { basicSetup, EditorView } from "codemirror";
import { rust } from "@codemirror/lang-rust";
import { rustCompletions } from "./completions";
import { hintLockReason } from "./hints";
import { rektoffTheme } from "./theme";

interface LevelSummary {
  id: string;
  title: string;
  estimated_minutes: number | null;
}

interface Level {
  description: string;
  source: string;
  estimated_minutes: number | null;
  hints: string[];
}

type Stage = "queued" | "building" | "testing" | "done";

interface JobState {
  stage: Stage;
  passed: boolean | null;
  checks: { name: string; passed: boolean; detail: string | null; withdrawals?: Withdrawal[] }[];
  compile_error: string | null;
  error: string | null;
  queue_ms: number | null;
  build_ms: number | null;
  test_ms: number | null;
  explanation: string | null;
}

const STAGE_TEXT: Record<Stage, string> = {
  queued: "Waiting in the queue…",
  building: "Compiling your program…",
  testing: "Attacking your fix…",
  done: "",
};

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing #${id}`);
  return node as T;
}

const descriptionEl = el<HTMLDivElement>("description");
const submitButton = el<HTMLButtonElement>("submit");
const resetButton = el<HTMLButtonElement>("reset");
const statusEl = el<HTMLDivElement>("status");
const checksEl = el<HTMLUListElement>("checks");
const compileErrorEl = el<HTMLPreElement>("compile-error");
const timingsEl = el<HTMLDivElement>("timings");
const levelsEl = el<HTMLElement>("levels");
const hintButton = el<HTMLButtonElement>("hint");
const hintListEl = el<HTMLOListElement>("hint-list");
const hintNoteEl = el<HTMLDivElement>("hint-note");
const explanationEl = el<HTMLElement>("explanation");

let editor: EditorView | undefined;
let originalSource = "";
let currentLevel = "";
let busy = false;

/** Per-level progress, reset whenever a level is opened. */
let hints: string[] = [];
let revealedHints = 0;
let failedAttempts = 0;
let levelOpenedAt = 0;
let estimatedMinutes: number | null = null;

/** Appends `text` to `node`, turning `code` and **bold** spans into elements. */
function appendInline(node: HTMLElement, text: string) {
  for (const [i, part] of text.split("`").entries()) {
    if (i % 2) {
      const code = document.createElement("code");
      code.textContent = part;
      node.append(code);
      continue;
    }
    for (const [j, piece] of part.split("**").entries()) {
      if (j % 2) {
        const strong = document.createElement("strong");
        strong.textContent = piece;
        node.append(strong);
      } else {
        node.append(piece);
      }
    }
  }
}

/**
 * Renders the levels' small Markdown subset: # and ## headings, paragraphs,
 * fenced code blocks, `code` and **bold**.
 */
function renderMarkdown(target: HTMLElement, markdown: string) {
  target.replaceChildren();
  // Splitting on fence lines leaves code at the odd indexes.
  for (const [i, chunk] of markdown.trim().split(/^```.*$/m).entries()) {
    if (i % 2) {
      const pre = document.createElement("pre");
      pre.textContent = chunk.replace(/^\n|\n$/g, "");
      target.append(pre);
      continue;
    }
    for (const block of chunk.trim().split(/\n\s*\n/)) {
      if (!block) continue;
      const level = block.match(/^(#{1,2}) /)?.[1]?.length ?? 0;
      const node = document.createElement(level ? `h${level}` : "p");
      appendInline(node, block.slice(level ? level + 1 : 0).replace(/\n/g, " "));
      target.append(node);
    }
  }
}

function renderDescription(markdown: string) {
  renderMarkdown(descriptionEl, markdown);
  if (estimatedMinutes == null) return;
  const badge = document.createElement("div");
  badge.className = "estimate";
  badge.textContent = `≈ ${estimatedMinutes} min`;
  badge.title = "Estimated time to complete";
  descriptionEl.querySelector("h1")?.after(badge);
}

/** Re-evaluates whether the next hint may be shown. Runs every second. */
function refreshHintButton() {
  if (!currentLevel || hints.length === 0) {
    hintButton.hidden = true;
    hintNoteEl.textContent = "";
    return;
  }
  hintButton.hidden = false;
  const reason = hintLockReason({
    revealed: revealedHints,
    total: hints.length,
    failedAttempts,
    elapsedMs: Date.now() - levelOpenedAt,
    estimatedMs: estimatedMinutes == null ? null : estimatedMinutes * 60_000,
  });
  hintButton.textContent =
    revealedHints === 0 ? "Show hint" : `Next hint (${revealedHints + 1}/${hints.length})`;
  hintButton.disabled = busy || reason != null;
  hintNoteEl.textContent = reason ?? "";
}

function revealHint() {
  const hint = hints[revealedHints];
  if (hint == null) return;
  const item = document.createElement("li");
  appendInline(item, hint);
  hintListEl.append(item);
  revealedHints++;
  refreshHintButton();
}

function setSource(source: string) {
  editor?.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: source } });
}

function clearResults() {
  checksEl.replaceChildren();
  compileErrorEl.hidden = true;
  timingsEl.textContent = "";
  statusEl.className = "status";
  explanationEl.hidden = true;
  explanationEl.replaceChildren();
}

function showStatus(text: string, kind: "" | "pass" | "fail" | "busy" = "") {
  statusEl.textContent = text;
  statusEl.className = `status ${kind}`.trim();
}

function showResult(state: JobState) {
  if (state.error) {
    showStatus(state.error, "fail");
  } else if (state.compile_error) {
    showStatus("Your program did not compile.", "fail");
    compileErrorEl.textContent = state.compile_error;
    compileErrorEl.hidden = false;
  } else if (state.passed) {
    showStatus("All checks passed. The exploit no longer works.", "pass");
  } else {
    showStatus("Not yet. Some checks failed:", "fail");
  }

  for (const check of state.checks) {
    const item = document.createElement("li");
    item.className = check.passed ? "pass" : "fail";
    item.textContent = `${check.passed ? "✓" : "✗"} ${check.name}`;
    if (!check.passed && check.detail) {
      const detail = document.createElement("div");
      detail.className = "detail";
      detail.textContent = check.detail;
      item.append(detail);
    }
    for (const row of check.withdrawals ?? []) item.append(balanceTable(row));
    checksEl.append(item);
  }

  const stages = [
    ["queue", state.queue_ms],
    ["build", state.build_ms],
    ["test", state.test_ms],
  ].filter(([, ms]) => ms != null);
  timingsEl.textContent = stages.map(([name, ms]) => `${name} ${ms} ms`).join(" · ");

  if (state.passed && state.explanation) {
    renderMarkdown(explanationEl, state.explanation);
    explanationEl.hidden = false;
  }
  // Server-side failures are not the player's attempt, so they do not count.
  if (!state.passed && !state.error) failedAttempts++;
  refreshHintButton();
}

type Withdrawal = {
  amount: number;
  accepted: boolean;
  expected: [number, number, number];
  actual: [number, number, number];
};

function balanceTable(row: Withdrawal): HTMLTableElement {
  const table = document.createElement("table");
  table.className = "balance-table";
  table.createCaption().textContent = `${row.amount.toLocaleString()} lamports · ${row.accepted ? "accepted" : "rejected"}`;
  const header = table.createTHead().insertRow();
  for (const label of ["Account", "Expected change", "Actual change"]) {
    const cell = document.createElement("th");
    cell.scope = "col";
    cell.textContent = label;
    header.append(cell);
  }
  const body = table.createTBody();
  ["Vault", "Treasury", "Recipient"].forEach((label, i) => {
    const tr = body.insertRow();
    const account = document.createElement("th");
    account.scope = "row";
    account.textContent = label;
    tr.append(account);
    for (const value of [row.expected[i]!, row.actual[i]!]) {
      tr.insertCell().textContent = value.toLocaleString(undefined, { signDisplay: "exceptZero" });
    }
  });
  return table;
}

async function submit() {
  if (!editor) return;
  setBusy(true);
  clearResults();
  showStatus("Submitting…", "busy");

  const finish = () => setBusy(false);
  try {
    const response = await fetch("/api/submit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ level: currentLevel, source: editor.state.doc.toString() }),
    });
    if (!response.ok) {
      showStatus(`Could not submit: ${await response.text()}`, "fail");
      return finish();
    }
    const { id } = (await response.json()) as { id: string };

    const events = new EventSource(`/api/submit/${id}/events`);
    events.addEventListener("status", (event) => {
      const state = JSON.parse((event as MessageEvent).data) as JobState;
      showStatus(STAGE_TEXT[state.stage], "busy");
    });
    events.addEventListener("done", (event) => {
      events.close();
      showResult(JSON.parse((event as MessageEvent).data) as JobState);
      finish();
    });
    events.onerror = async () => {
      // The stream dropped: fall back to asking once for the current state.
      events.close();
      const latest = await fetch(`/api/submit/${id}`).catch(() => undefined);
      const state = latest?.ok ? ((await latest.json()) as JobState) : undefined;
      if (state?.stage === "done") showResult(state);
      else showStatus("Lost connection to the server. Please submit again.", "fail");
      finish();
    };
  } catch {
    showStatus("Could not reach the server.", "fail");
    finish();
  }
}

/** Levels cannot be switched while a submission is running. */
function setBusy(value: boolean) {
  busy = value;
  submitButton.disabled = busy;
  for (const button of levelsEl.querySelectorAll("button")) button.disabled = busy;
  refreshHintButton();
}

async function loadLevel(id: string) {
  const response = await fetch(`/api/levels/${id}`).catch(() => undefined);
  if (!response?.ok) {
    showStatus("Could not load the level. Is the backend running?", "fail");
    return;
  }
  const level = (await response.json()) as Level;
  currentLevel = id;
  originalSource = level.source;
  hints = level.hints;
  revealedHints = 0;
  failedAttempts = 0;
  levelOpenedAt = Date.now();
  estimatedMinutes = level.estimated_minutes;
  hintListEl.replaceChildren();
  renderDescription(level.description);
  clearResults();
  showStatus("");

  if (editor) {
    setSource(level.source);
  } else {
    editor = new EditorView({
      doc: level.source,
      extensions: [basicSetup, rust(), rustCompletions, rektoffTheme],
      parent: el("editor"),
    });
  }
  for (const button of levelsEl.querySelectorAll("button")) {
    if (button.dataset.level === id) button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
  }
  history.replaceState(null, "", `#${id}`);
  submitButton.disabled = false;
  resetButton.disabled = false;
  refreshHintButton();
}

/** Builds the level picker, then opens the level named in the URL or the first one. */
async function start() {
  const response = await fetch("/api/levels").catch(() => undefined);
  const levels = response?.ok ? ((await response.json()) as LevelSummary[]) : [];
  const first = levels[0];
  if (!first) {
    showStatus("Could not load the levels. Is the backend running?", "fail");
    return;
  }
  for (const [index, level] of levels.entries()) {
    const button = document.createElement("button");
    button.textContent = `Level ${index + 1}`;
    button.title =
      level.estimated_minutes == null
        ? level.title
        : `${level.title} (≈ ${level.estimated_minutes} min)`;
    button.dataset.level = level.id;
    button.addEventListener("click", () => loadLevel(level.id));
    levelsEl.append(button);
  }
  const wanted = location.hash.slice(1);
  await loadLevel(levels.some((level) => level.id === wanted) ? wanted : first.id);
}

submitButton.addEventListener("click", submit);
hintButton.addEventListener("click", revealHint);
setInterval(refreshHintButton, 1000);
resetButton.addEventListener("click", () => {
  setSource(originalSource);
  clearResults();
  showStatus("");
});

start();
