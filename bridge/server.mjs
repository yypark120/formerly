#!/usr/bin/env node
// Job Autofill bridge: a local MCP server (stdio) that Claude Code starts, plus a tiny HTTP endpoint on
// 127.0.0.1:8770 for the Chrome extension. The extension queues open text questions from an application form;
// Claude reads them with list_pending_drafts, writes answers from your evidence file, and returns them with
// submit_draft. The extension shows each draft in its panel; you decide whether to insert it. Nothing is
// ever submitted, and nothing leaves this machine.
// No dependencies. Queue lives in queue.json next to this file (shared if several Claude sessions run).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const QUEUE = path.join(DIR, "queue.json");
const PORT = +(process.env.JOB_AUTOFILL_BRIDGE_PORT || 8770);
// Facts Claude may draft from (your experience, numbers, stories). Set JOB_AUTOFILL_EVIDENCE to your own file.
const EVIDENCE = process.env.JOB_AUTOFILL_EVIDENCE || path.join(process.env.HOME || "", ".job-autofill/evidence.md");
const ANSWER_BANK = process.env.JOB_AUTOFILL_ANSWER_BANK || path.resolve(DIR, "../ANSWER_BANK.md");
const KEEP_MS = 3 * 24 * 3600 * 1000; // drop entries older than 3 days

const load = () => { try { return JSON.parse(fs.readFileSync(QUEUE, "utf8")); } catch { return { items: [] }; } };
const save = (q) => { const tmp = QUEUE + ".tmp"; fs.writeFileSync(tmp, JSON.stringify(q, null, 2)); fs.renameSync(tmp, QUEUE); };
const prune = (q) => { const now = Date.now(); q.items = q.items.filter((i) => now - Date.parse(i.created) < KEEP_MS); return q; };
const log = (...a) => process.stderr.write("[job-autofill-bridge] " + a.join(" ") + "\n");

// ---------- HTTP for the extension (127.0.0.1 only) ----------
function readBody(req) { return new Promise((res, rej) => { let b = ""; req.on("data", (c) => { b += c; if (b.length > 2e6) req.destroy(); }); req.on("end", () => { try { res(b ? JSON.parse(b) : {}); } catch (e) { rej(e); } }); }); }
const send = (res, code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin || "";
  if (origin && !origin.startsWith("chrome-extension://")) return send(res, 403, { error: "forbidden" }); // web pages can't use the bridge
  const url = new URL(req.url, "http://127.0.0.1");
  try {
    if (req.method === "GET" && url.pathname === "/health") return send(res, 200, { ok: true });
    if (req.method === "POST" && url.pathname === "/requests") {
      const body = await readBody(req); const q = prune(load()); const ids = [];
      const batch = crypto.randomUUID().slice(0, 8);
      for (const it of (body.items || []).slice(0, 25)) {
        const id = crypto.randomUUID().slice(0, 12);
        q.items.push({ id, batch, status: "queued", created: new Date().toISOString(), question: String(it.question || "").slice(0, 600), field: it.field, required: !!it.required, limit: it.limit || {}, context: body.context || {} });
        ids.push(id);
      }
      save(q); log(`queued ${ids.length} question(s)`);
      return send(res, 200, { ids });
    }
    if (req.method === "GET" && url.pathname === "/requests") {
      const ids = (url.searchParams.get("ids") || "").split(",").filter(Boolean); const q = load();
      return send(res, 200, { items: q.items.filter((i) => ids.includes(i.id)).map(({ id, status, text, note }) => ({ id, status, text, note })) });
    }
    if (req.method === "POST" && url.pathname === "/ack") {
      const body = await readBody(req); const q = load(); const it = q.items.find((i) => i.id === body.id);
      if (it) { it.status = body.status === "inserted" ? "inserted" : it.status; save(q); }
      return send(res, 200, { ok: true });
    }
    send(res, 404, { error: "not found" });
  } catch (e) { send(res, 400, { error: String(e) }); }
});
server.on("error", (e) => { if (e.code === "EADDRINUSE") log(`port ${PORT} already served by another bridge; sharing its queue file`); else log(e.message); });
server.listen(PORT, "127.0.0.1", () => log(`HTTP on 127.0.0.1:${PORT}`));

if (process.argv.includes("--http-only")) { /* keep running for manual use */ }
else {
  // ---------- MCP over stdio (newline-delimited JSON-RPC) ----------
  const GUIDE = `Draft answers for open text questions the user queued from a job application (Job Autofill extension).
Rules: use only facts from ${EVIDENCE} and the approved answers in ${ANSWER_BANK}; never invent numbers, employers, dates or outcomes; first person, plain and specific; respect limit.words / limit.chars; company-specific questions ("Why <company>?") must tie the user's real experience to the posting_excerpt. Match the user's own writing style if a sample is on file; keep it plain, no filler. If the question needs facts the user hasn't recorded (a personal preference, a specific conflict story, salary, availability), call decline_draft with a short note saying what they should supply. Never touch the form yourself: the extension shows drafts and the user inserts them.`;
  const TOOLS = [
    { name: "list_pending_drafts", description: "List questions waiting for a draft, with job context (title, site, posting excerpt, resume variant, length limits). Read this first. " + GUIDE, inputSchema: { type: "object", properties: { include_posting: { type: "boolean", description: "Include the posting excerpt (default true)." } } } },
    { name: "submit_draft", description: "Return a drafted answer for one queued question. It appears in the extension panel for the user to insert or dismiss.", inputSchema: { type: "object", properties: { id: { type: "string" }, text: { type: "string" }, note: { type: "string", description: "Optional short note for the user, e.g. a fact to double-check." } }, required: ["id", "text"] } },
    { name: "decline_draft", description: "Mark a question as needing the user (no facts on file, or a personal answer only they can give).", inputSchema: { type: "object", properties: { id: { type: "string" }, reason: { type: "string" } }, required: ["id", "reason"] } },
    { name: "clear_drafts", description: "Remove finished entries (inserted, dismissed or declined) from the queue.", inputSchema: { type: "object", properties: {} } },
  ];
  const text = (o) => ({ content: [{ type: "text", text: typeof o === "string" ? o : JSON.stringify(o, null, 2) }] });
  function call(name, a = {}) {
    const q = prune(load());
    if (name === "list_pending_drafts") {
      const pend = q.items.filter((i) => i.status === "queued");
      if (!pend.length) return text("No questions waiting. In the extension panel, click “Draft with Claude” next to an open question.");
      const byBatch = {};
      for (const i of pend) { const b = byBatch[i.batch] || (byBatch[i.batch] = { context: { ...i.context, posting_excerpt: a.include_posting === false ? undefined : i.context.posting_excerpt }, questions: [] }); b.questions.push({ id: i.id, question: i.question, field: i.field, required: i.required, limit: i.limit }); }
      return text({ guide: GUIDE, evidence_file: EVIDENCE, answer_bank: ANSWER_BANK, applications: Object.values(byBatch) });
    }
    const it = q.items.find((i) => i.id === a.id);
    if (name === "submit_draft") {
      if (!it) return text("Unknown id: " + a.id);
      const t = String(a.text || "").trim(); if (!t) return text("Empty draft.");
      const words = t.split(/\s+/).length;
      if (it.limit && it.limit.words && words > it.limit.words) return text(`Too long: ${words} words, limit ${it.limit.words}. Shorten and resubmit.`);
      if (it.limit && it.limit.chars && t.length > it.limit.chars) return text(`Too long: ${t.length} characters, limit ${it.limit.chars}. Shorten and resubmit.`);
      Object.assign(it, { status: "ready", text: t, note: a.note || "", answered: new Date().toISOString() }); save(q);
      return text(`Draft saved (${words} words). It now shows in the panel with Insert / Dismiss.`);
    }
    if (name === "decline_draft") { if (!it) return text("Unknown id: " + a.id); Object.assign(it, { status: "needs_you", note: String(a.reason || "") }); save(q); return text("Marked as needing the user."); }
    if (name === "clear_drafts") { const n = q.items.length; q.items = q.items.filter((i) => i.status === "queued" || i.status === "ready"); save(q); return text(`Removed ${n - q.items.length} finished entries.`); }
    throw Object.assign(new Error("Unknown tool " + name), { code: -32602 });
  }
  let buf = "";
  const out = (m) => process.stdout.write(JSON.stringify(m) + "\n");
  process.stdin.on("data", (d) => {
    buf += d; let n;
    while ((n = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, n).trim(); buf = buf.slice(n + 1); if (!line) continue;
      let m; try { m = JSON.parse(line); } catch { continue; }
      if (m.id === undefined) continue; // notifications
      try {
        if (m.method === "initialize") out({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: (m.params && m.params.protocolVersion) || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "job-autofill", version: "1.0.0" } } });
        else if (m.method === "ping") out({ jsonrpc: "2.0", id: m.id, result: {} });
        else if (m.method === "tools/list") out({ jsonrpc: "2.0", id: m.id, result: { tools: TOOLS } });
        else if (m.method === "tools/call") out({ jsonrpc: "2.0", id: m.id, result: call(m.params.name, m.params.arguments) });
        else out({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "Method not found" } });
      } catch (e) { out({ jsonrpc: "2.0", id: m.id, error: { code: e.code || -32603, message: String(e.message || e) } }); }
    }
  });
  process.stdin.on("end", () => process.exit(0));
}
