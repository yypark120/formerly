// Checks extension/roles.json: structure, regexes, keyword hygiene, and that every example title lands in its
// own family (in the top 2). Run: node test/validate_roles.mjs
import fs from "fs";

const roles = JSON.parse(fs.readFileSync(new URL("../extension/roles.json", import.meta.url)));
globalThis.window = globalThis; globalThis.document = {}; globalThis.location = {};
eval(fs.readFileSync(new URL("../extension/track.js", import.meta.url), "utf8"));
const { families } = globalThis.__jaTrack;

const errors = [], warnings = [];
const ids = new Set();
for (const f of roles.families || []) {
  const where = `family "${f.id || "?"}"`;
  for (const k of ["id", "label", "group", "title", "kw", "examples"]) if (!f[k] || (Array.isArray(f[k]) && !f[k].length)) errors.push(`${where}: missing "${k}"`);
  if (f.id && !/^[a-z][a-z0-9_]*$/.test(f.id)) errors.push(`${where}: id must be lowercase letters, digits and _`);
  if (ids.has(f.id)) errors.push(`${where}: duplicate id`); ids.add(f.id);
  try { new RegExp(f.title, "i"); } catch (e) { errors.push(`${where}: title regex doesn't compile: ${e.message}`); }
  const kw = f.kw || [];
  if (kw.length < 6) warnings.push(`${where}: only ${kw.length} keywords (aim for 8 to 20)`);
  for (const k of kw) if (k !== k.toLowerCase()) errors.push(`${where}: keyword "${k}" must be lowercase`);
  if (new Set(kw).size !== kw.length) errors.push(`${where}: duplicate keywords`);
  for (const t of f.examples || []) {
    const top = families(roles, t, "").slice(0, 2).map((x) => x.id);
    if (!top.includes(f.id)) errors.push(`${where}: example "${t}" classifies as [${top.join(", ") || "nothing"}]`);
  }
}
for (const w of warnings) console.log("warn  " + w);
for (const e of errors) console.log("FAIL  " + e);
console.log(errors.length ? `${errors.length} problem(s) in ${roles.families.length} families` : `all ${roles.families.length} families pass`);
process.exit(errors.length ? 1 : 0);
