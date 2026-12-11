// Helpers shared by the engine (content.js): company detection, success-page detection, text similarity,
// and a small PDF writer for cover letters. Loaded into the page just before content.js; no state.
(() => {
  if (window.__jaTrack) return;
  const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const words = (s) => clean(s).toLowerCase().replace(/[^a-z0-9+#]+/g, " ").split(" ").filter((w) => w.length > 1);
  const STOP = new Set(["the", "and", "for", "with", "of", "to", "in", "at", "an", "a", "or", "on", "job", "application", "apply", "role", "position", "opening", "careers", "career", "jobs"]);

  // ---------- company ----------
  const PATH_FIRST = /(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|smartrecruiters\.com|workable\.com|jobvite\.com|rippling\.com)$/i;
  const SUBDOMAIN = /^([a-z0-9-]+)\.(?:wd\d+\.)?(myworkdayjobs\.com|myworkdaysite\.com|bamboohr\.com|breezy\.hr|applytojob\.com|icims\.com|eightfold\.ai|paylocity\.com)$/i;
  const titleCase = (s) => s.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  function company() {
    const t = clean(document.title);
    // "Job Application for X at Acme", "X - Acme", "Acme - X | Lever" ...
    let m = t.match(/\bat ([^|–—-]{2,60})$/i);
    if (m) return clean(m[1]);
    const og = document.querySelector('meta[property="og:site_name"]');
    const ogv = og && clean(og.content);
    if (ogv && !/greenhouse|lever|ashby|workday|smartrecruiters|workable|jobvite|bamboo|icims|breezy|jazz|linkedin|indeed/i.test(ogv)) return ogv;
    const h = location.hostname.replace(/^www\./, "");
    const segs = location.pathname.split("/").filter(Boolean);
    const q = new URLSearchParams(location.search);
    if (q.get("for")) return titleCase(q.get("for"));
    if (PATH_FIRST.test(h) && segs[0] && !/^(embed|jobs|j|o|v\d+)$/i.test(segs[0])) return titleCase(decodeURIComponent(segs[0]));
    m = h.match(SUBDOMAIN);
    if (m) return titleCase(m[1].replace(/^careers-|-careers$/i, ""));
    // careers.acme.com / jobs.acme.co.uk / acme.com/careers
    const parts = h.split(".");
    const core = parts.length > 2 && /^(co|com|org|net|ac)$/.test(parts[parts.length - 2]) ? parts[parts.length - 3] : parts[parts.length - 2];
    return titleCase(core || h);
  }
  const companyKey = (s) => words(s).filter((w) => !/^(inc|llc|ltd|corp|corporation|co|company|group|plc|gmbh|the|technologies|technology|labs)$/.test(w)).join(" ");

  // ---------- similarity ----------
  function jaccard(a, b) {
    const A = new Set(words(a).filter((w) => !STOP.has(w))), B = new Set(words(b).filter((w) => !STOP.has(w)));
    if (!A.size || !B.size) return 0;
    let n = 0; for (const w of A) if (B.has(w)) n++;
    return n / (A.size + B.size - n);
  }
  // Job identity: host + path, plus the query parameters that name a job on embedded boards (Greenhouse's
  // gh_jid, Lever/iCIMS-style ids), so two jobs on one careers page don't collide.
  const JOB_PARAMS = ["gh_jid", "jobid", "job_id", "jid", "jobreqid", "req", "reqid", "requisitionid", "token", "id", "pid"];
  const jobKey = (url) => { try {
    const u = new URL(url), q = [];
    for (const [k, v] of u.searchParams) if (JOB_PARAMS.includes(k.toLowerCase()) && v) q.push(k.toLowerCase() + "=" + v);
    return ((u.hostname + u.pathname).replace(/\/(apply|application|thanks?|confirmation)\/?$/i, "").replace(/\/$/, "") + (q.length ? "?" + q.sort().join("&") : "")).toLowerCase();
  } catch (e) { return String(url); } };

  // ---------- success page ----------
  const SUCCESS = /thank(s| you) for (applying|your (application|interest|submission))|application (has been |was )?(successfully )?(submitted|received|complete)|we('ve| have) (successfully )?received your application|successfully (submitted|applied)|your application (is complete|has been sent)|application submitted/i;
  const isSuccess = () => SUCCESS.test((document.body && document.body.innerText || "").slice(0, 8000)) && !document.querySelector("input[type=file]:not([disabled]), textarea:not([disabled])");

  // ---------- dates ----------
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const monthNum = (m) => { if (m == null || m === "") return null; if (/^\d+$/.test(String(m))) return +m; const i = MONTHS.findIndex((x) => x.toLowerCase().startsWith(String(m).toLowerCase().slice(0, 3))); return i < 0 ? null : i + 1; };

  // ---------- PDF (letter size, Helvetica 11 pt, wrapped, multi-page) ----------
  // Helvetica advance widths (1/1000 em) for ASCII 32-126.
  const W = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
  // WinAnsi extras: curly quotes, dashes, ellipsis, bullet, accented Latin-1 letters.
  const WIN = { "‘": [0o221, 222], "’": [0o222, 222], "“": [0o223, 333], "”": [0o224, 333], "•": [0o225, 350], "–": [0o226, 556], "—": [0o227, 1000], "…": [0o205, 1000] };
  const ascii = (s) => String(s).replace(/ /g, " ").replace(/[^\x20-\x7e\n‘’“”•–—…À-ÿ]/g, "");
  const cw = (c) => { const k = c.charCodeAt(0); return WIN[c] ? WIN[c][1] : k >= 32 && k < 127 ? W[k - 32] : 556; };
  const width = (s, size) => [...s].reduce((n, c) => n + cw(c), 0) * size / 1000;
  function pdf(text, opts = {}) {
    const size = opts.size || 11, lead = size * 1.4, left = 72, top = 792 - 72, maxW = 612 - 144, bottom = 72;
    const lines = [];
    for (const para of ascii(text).split("\n")) {
      if (!para.trim()) { lines.push(""); continue; }
      let cur = "";
      for (const w of para.split(/ +/)) {
        const next = cur ? cur + " " + w : w;
        if (width(next, size) <= maxW || !cur) cur = next; else { lines.push(cur); cur = w; }
      }
      lines.push(cur);
    }
    const perPage = Math.floor((top - bottom) / lead) + 1, pages = [];
    for (let i = 0; i < lines.length; i += perPage) pages.push(lines.slice(i, i + perPage));
    const esc = (s) => [...s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)")].map((c) => { const k = c.charCodeAt(0); return WIN[c] ? "\\" + WIN[c][0].toString(8) : k > 126 ? "\\" + k.toString(8) : c; }).join("");
    const objs = [];
    objs[1] = "<< /Type /Catalog /Pages 2 0 R >>";
    objs[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
    const kids = [];
    pages.forEach((pg, i) => {
      const content = `BT /F1 ${size} Tf ${lead} TL ${left} ${top} Td\n` + pg.map((l) => `(${esc(l)}) Tj T*`).join("\n") + "\nET";
      const pid = 4 + i * 2, cid = pid + 1;
      objs[cid] = `<< /Length ${content.length} >>\nstream\n${content}\nendstream`;
      objs[pid] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${cid} 0 R >>`;
      kids.push(`${pid} 0 R`);
    });
    objs[2] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${kids.length} >>`;
    if (opts.title) objs.push(`<< /Title (${esc(ascii(opts.title))}) /Producer (Job Autofill) >>`);
    let out = "%PDF-1.4\n"; const offs = [];
    for (let i = 1; i < objs.length; i++) { offs[i] = out.length; out += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
    const xref = out.length;
    out += `xref\n0 ${objs.length}\n0000000000 65535 f \n` + offs.slice(1).map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("");
    out += `trailer\n<< /Size ${objs.length} /Root 1 0 R${opts.title ? ` /Info ${objs.length - 1} 0 R` : ""} >>\nstartxref\n${xref}\n%%EOF`;
    return btoa(out);
  }

  // ---------- resume matching ----------
  // Term weights for a resume's text, and a score of how well a posting fits them. Plain word overlap with
  // log-scaled counts: cheap, runs on every page, and good enough to tell a data resume from a consulting one.
  const RSTOP = new Set("the and for with you your our are was were will that this from have has had not but all any can may who what when where how their they them his her its into out about over under more most such than then there these those also each other some only very just able per via using use used work working team teams role roles job jobs including include includes within across well new year years experience experienced strong skills skill ability etc inc llc ltd company opportunity candidate candidates position please apply application equal employer status".split(" "));
  const rwords = (t) => (String(t || "").toLowerCase().match(/[a-z][a-z+#.]{2,}/g) || []).map((w) => w.replace(/\.+$/, "")).filter((w) => w.length > 2 && !RSTOP.has(w));
  function terms(text, max = 160) {
    const c = {}; for (const w of rwords(text)) c[w] = (c[w] || 0) + 1;
    return Object.fromEntries(Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, max).map(([w, n]) => [w, +(1 + Math.log(n)).toFixed(2)]));
  }
  function fit(resumeTerms, title, posting) {
    const tw = new Set(rwords(title)), pw = {}; for (const w of rwords(posting).slice(0, 6000)) pw[w] = (pw[w] || 0) + 1;
    let score = 0; const shared = [];
    for (const [w, wt] of Object.entries(resumeTerms || {})) {
      const s = (tw.has(w) ? 3 : 0) + (pw[w] ? Math.min(3, 1 + Math.log(pw[w])) : 0);
      if (s) { score += s * wt; shared.push([w, s * wt]); }
    }
    return { score: score / Math.sqrt(Object.keys(resumeTerms || {}).length || 1), shared: shared.sort((a, b) => b[1] - a[1]).slice(0, 4).map((x) => x[0]) };
  }
  // Role families (roles.json) a title and text belong to, best first. A title match outweighs keyword counts.
  function families(roles, title, text) {
    const t = String(title || "").toLowerCase(), body = " " + String(text || "").toLowerCase().replace(/\s+/g, " ").slice(0, 60000) + " ";
    return ((roles && roles.families) || []).map((f) => {
      let titleHit = false; try { titleHit = !!t && new RegExp(f.title, "i").test(t); } catch (e) {}
      const kws = f.kw.filter((k) => body.includes(k.length <= 3 ? " " + k + " " : k));
      return { id: f.id, label: f.label, title: titleHit, kw: kws.length, score: (titleHit ? 10 : 0) + kws.length };
    }).filter((x) => x.score >= 3).sort((a, b) => b.score - a.score);
  }
  window.__jaTrack = { company, companyKey, jaccard, jobKey, isSuccess, SUCCESS, MONTHS, monthNum, pdf, clean, terms, fit, families };
})();
