// Profile editing for the Applications page: resume parsing (pdf.js, on this computer), a form model that maps
// to profile JSON, and the form itself. Exposes window.JAProfile.
(() => {
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const STATES = { AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming", PR: "Puerto Rico" };
  const DECLINE = ["I don't wish to answer", "Decline to self-identify", "Prefer not to say", "I do not want to answer", "Decline to answer"];
  const YES = (t) => ({ text: t, choices: [t] });

  // Options for questions a resume can't answer. Each option: [label, choices accepted on forms].
  const OPT = {
    yesno: [["Yes", ["Yes"]], ["No", ["No"]]],
    gender: [["Male", ["Male", "Man"]], ["Female", ["Female", "Woman"]], ["Non-binary", ["Non-binary", "Nonbinary", "Non-Binary", "Genderqueer or non-binary"]], ["I don't wish to answer", DECLINE]],
    yesnod: [["Yes", ["Yes"]], ["No", ["No"]], ["I don't wish to answer", DECLINE]],
    orientation: [["Heterosexual / straight", ["Heterosexual", "Straight", "Heterosexual or straight", "Straight / Heterosexual"]], ["Gay or lesbian", ["Gay or Lesbian", "Gay", "Lesbian"]], ["Bisexual", ["Bisexual"]], ["Queer", ["Queer"]], ["Asexual", ["Asexual"]], ["I don't wish to answer", DECLINE]],
    hispanic: [["Yes, Hispanic or Latino", ["Yes", "Hispanic or Latino", "Hispanic/Latino"]], ["No", ["No", "Not Hispanic or Latino"]], ["I don't wish to answer", DECLINE]],
    race: [["American Indian or Alaska Native", ["American Indian or Alaska Native"]], ["Asian", ["Asian"]], ["Black or African American", ["Black or African American", "Black"]], ["Native Hawaiian or Other Pacific Islander", ["Native Hawaiian or Other Pacific Islander"]], ["White", ["White"]], ["Two or more races", ["Two or More Races", "Two or more races"]], ["I don't wish to answer", DECLINE]],
    veteran: [["Not a protected veteran", ["I am not a protected veteran", "I am not a veteran", "No", "Not a veteran"]], ["Protected veteran", ["I identify as one or more of the classifications of protected veteran", "I am a protected veteran", "Yes"]], ["I don't wish to answer", DECLINE]],
    disability: [["No disability", ["No, I do not have a disability and have not had one in the past", "No, I don't have a disability", "No"]], ["Yes, I have a disability", ["Yes, I have a disability (or previously had a disability)", "Yes, I have a disability", "Yes"]], ["I don't wish to answer", ["I do not want to answer", ...DECLINE]]],
  };

  // The form. Each field: [key, label, type, extra]. Sections are shown in setup and on the Profile tab.
  const SECTIONS = {
    contact: { title: "Contact", fields: [["first_name", "First name"], ["last_name", "Last name"], ["preferred_name", "Preferred first name", "text", "e.g. Leave empty if the same"], ["email", "Email", "email"], ["phone", "Phone", "tel"], ["linkedin", "LinkedIn URL"], ["github", "GitHub or website"]] },
    education: { title: "Education", fields: [["school", "School", "text", "", "wide"], ["degree", "Degree", "text", "e.g. Bachelor of Science"], ["major", "Major"], ["gpa", "GPA", "text", "Leave empty to skip GPA questions"], ["start_month", "Start month", "month"], ["start_year", "Start year"], ["end_month", "Graduation month", "month"], ["end_year", "Graduation year"]] },
    location: { title: "Where you live", fields: [["line1", "Street address", "text", "", "wide"], ["city", "City"], ["state", "State or region"], ["zip", "ZIP / postal code"], ["country", "Country"]] },
    eligibility: { title: "Work eligibility and availability", fields: [["work_authorized", "Authorized to work in the US?", "yesno"], ["sponsorship", "Need visa sponsorship now or later?", "yesno"], ["us_citizen", "US citizen?", "yesno"], ["relocate", "Willing to relocate?", "yesno"], ["onsite", "Willing to work on site?", "yesno"], ["start_date", "Earliest start date", "date"], ["internship_term", "Term you're applying for", "text", "e.g. Summer 2027"]] },
    selfid: { title: "Voluntary self-identification", note: "Employers ask these for equal-opportunity reporting; answering is optional and doesn't affect your application. Each defaults to “I don't wish to answer”.", fields: [["gender", "Gender", "gender"], ["transgender", "Transgender?", "yesnod"], ["sexual_orientation", "Sexual orientation", "orientation"], ["lgbtq", "LGBTQ+?", "yesnod"], ["hispanic", "Hispanic or Latino?", "hispanic"], ["race", "Race", "race"], ["veteran", "Veteran status", "veteran"], ["disability", "Disability status", "disability"]] },
  };
  const ANS_KEYS = ["work_authorized", "sponsorship", "us_citizen", "relocate", "onsite", "gender", "transgender", "sexual_orientation", "lgbtq", "hispanic", "race", "veteran", "disability"];

  const one = (v) => (Array.isArray(v) ? v[0] : v) || "";
  const optLabel = (type, a) => {
    if (!a) return "";
    const opts = OPT[type] || OPT.yesno; const want = [a.text, ...(a.choices || [])].filter(Boolean).map((x) => String(x).toLowerCase());
    const hit = opts.find(([l, ch]) => want.some((w) => w === l.toLowerCase() || ch.some((c) => c.toLowerCase() === w)));
    return hit ? hit[0] : "";
  };
  const typeOf = (k) => { for (const s of Object.values(SECTIONS)) for (const f of s.fields) if (f[0] === k) return f[2] || "text"; return "text"; };

  // ---------- profile JSON <-> flat form model ----------
  function toModel(p) {
    p = p || {}; const id = p.identity || {}, ad = p.address || {}, ed = p.education || {}, an = p.answers || {};
    const m = {
      first_name: id.first_name || "", last_name: id.last_name || "", preferred_name: id.preferred_name && id.preferred_name !== id.first_name ? id.preferred_name : "", email: id.email || "", phone: id.phone || "", linkedin: id.linkedin || "", github: id.github || id.website || "",
      line1: ad.line1 || "", city: ad.city || "", state: ad.state_abbr || one(ad.state), zip: ad.zip || "", country: one(ad.country),
      school: one(ed.school), degree: (Array.isArray(ed.degree) ? ed.degree.find((d) => / of /i.test(d)) || ed.degree[0] : ed.degree) || "", major: ed.major_text || one(ed.discipline), gpa: ed.gpa_text || (ed.gpa != null ? String(ed.gpa) : ""),
      start_month: ed.start_month || "", start_year: ed.start_year || "", end_month: ed.end_month || "", end_year: ed.end_year || "",
      start_date: (an.start_date && an.start_date.date) || "", internship_term: (an.internship_term && an.internship_term.text) || "",
      experience: Array.isArray(p.experience) ? p.experience.filter((e) => e && (e.title || e.company)).map((e) => ({ title: e.title || "", company: e.company || "", location: e.location || "", start: { month: (e.start && e.start.month) || "", year: (e.start && e.start.year) || "" }, end: { month: (e.end && e.end.month) || "", year: (e.end && e.end.year) || "" }, current: !!e.current, description: e.description || "" })) : [],
    };
    for (const k of ANS_KEYS) m[k] = optLabel(typeOf(k), an[k]) || (OPT[typeOf(k)] && typeOf(k) !== "yesno" ? "I don't wish to answer" : "");
    return m;
  }
  const isExample = (p) => !p || /^Example profile/.test(p._note || "") || (p.identity && /example\.com$/.test(p.identity.email || ""));

  // Writes only the fields that changed from `before`, so hand-tuned choice lists in an existing profile survive.
  function apply(base, m, before) {
    const p = JSON.parse(JSON.stringify(base || {})); const changed = (k) => JSON.stringify(m[k]) !== JSON.stringify(before[k]);
    p.identity = p.identity || {}; p.address = p.address || {}; p.education = p.education || {}; p.answers = p.answers || {};
    const id = p.identity, ad = p.address, ed = p.education, an = p.answers;
    if (changed("first_name") || changed("last_name") || changed("preferred_name")) {
      id.first_name = m.first_name; id.last_name = m.last_name; id.preferred_name = m.preferred_name || m.first_name;
      id.full_name = [m.first_name, m.last_name].filter(Boolean).join(" "); id.legal_name = [m.first_name, id.middle_name, m.last_name].filter(Boolean).join(" ");
    }
    if (changed("email")) id.email = m.email;
    if (changed("phone")) { id.phone = m.phone; id.phone_digits = m.phone.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, ""); }
    if (changed("linkedin")) id.linkedin = m.linkedin;
    if (changed("github")) id.github = m.github;
    if (changed("line1")) ad.line1 = m.line1;
    if (changed("zip")) ad.zip = m.zip;
    if (changed("city") || changed("state") || changed("country")) {
      const ab = Object.keys(STATES).find((k) => k === m.state.toUpperCase() || STATES[k].toLowerCase() === m.state.toLowerCase());
      ad.city = m.city; ad.state = ab ? [STATES[ab], ab] : [m.state].filter(Boolean); ad.state_abbr = ab || "";
      const us = !m.country || /^(us|usa|united states)/i.test(m.country);
      ad.country = us ? ["United States", "United States of America", "USA", "US"] : [m.country];
      const st = ab || m.state;
      p.location = { text: [m.city, st].filter(Boolean).join(", "), search: m.city, choices: [[m.city, ab ? STATES[ab] : m.state, us ? "United States" : m.country].filter(Boolean).join(", "), [m.city, st].filter(Boolean).join(", "), m.city].filter(Boolean) };
    }
    if (changed("school")) { ed.school = [m.school, m.school.replace(/ - .*$/, "").replace(/^The /, "")].filter((x, i, a) => x && a.indexOf(x) === i); ed.school_search = m.school.split(/ - |,/)[0]; }
    if (changed("degree")) {
      const d = m.degree, lvl = /bachelor|^b\.?\s?[a-z]{1,3}\.?\b/i.test(d) ? "Bachelor" : /master|^m\.?\s?[a-z]{1,3}\.?\b|mba/i.test(d) ? "Master" : /associate/i.test(d) ? "Associate" : /ph\.?d|doctor/i.test(d) ? "Doctorate" : "";
      ed.degree = [...(lvl === "Doctorate" ? ["Doctorate", "PhD", "Ph.D."] : lvl ? [`${lvl}'s Degree`, `${lvl}'s`, `${lvl}s`] : []), d, ...(lvl === "Bachelor" && /science/i.test(d) ? ["BS", "B.S."] : lvl === "Bachelor" && /arts/i.test(d) ? ["BA", "B.A."] : []), lvl].filter((x, i, a) => x && a.indexOf(x) === i);
    }
    if (changed("major")) { ed.discipline = [m.major].filter(Boolean); ed.major_text = m.major; }
    if (changed("gpa")) { ed.gpa_text = m.gpa; ed.gpa = m.gpa && !isNaN(+m.gpa) ? +m.gpa : null; }
    for (const k of ["start_month", "start_year", "end_month", "end_year"]) if (changed(k)) ed[k] = m[k];
    if (changed("end_month") || changed("end_year")) {
      const y = m.end_year, mo = m.end_month; ed.grad_text = [mo, y].filter(Boolean).join(" ");
      const season = /^(apr|may|jun)/i.test(mo) ? "Spring" : /^(nov|dec|jan)/i.test(mo) ? "Fall" : /^(jul|aug|sep)/i.test(mo) ? "Summer" : "";
      ed.grad_choices = [ed.grad_text, y, season && `${season} ${y}`].filter(Boolean);
      const now = new Date(), cur = now.getMonth() >= 7 ? now.getFullYear() + 1 : now.getFullYear();
      const left = +y - cur; const yr = [["Senior", "Fourth Year", "4th Year"], ["Junior", "Third Year", "3rd Year"], ["Sophomore", "Second Year", "2nd Year"], ["Freshman", "First Year", "1st Year"]][left];
      ed.year_in_school = yr || (left < 0 ? ["Graduate", "Alumni"] : ed.year_in_school || []);
    }
    for (const k of ANS_KEYS) if (changed(k) && m[k]) {
      const hit = (OPT[typeOf(k)] || OPT.yesno).find(([l]) => l === m[k]);
      if (hit) an[k] = { ...(an[k] || {}), text: hit[1][0], choices: hit[1] };
      if (k === "us_citizen" && m[k] === "Yes") an[k].choices = ["Yes", "U.S. Citizen", "US Citizen", "Citizen"];
    }
    if (changed("start_date") && m.start_date) {
      const d = new Date(m.start_date + "T12:00:00"); const mo = MONTHS[d.getMonth()], y = d.getFullYear();
      an.start_date = { text: `${mo} ${d.getDate()}, ${y}`, date: m.start_date, choices: [`${mo} ${y}`, m.internship_term].filter(Boolean) };
    }
    if (changed("internship_term") && m.internship_term) an.internship_term = { text: m.internship_term, choices: [m.internship_term, m.internship_term.split(" ")[0]] };
    if (changed("experience")) p.experience = m.experience.filter((e) => e.title || e.company).map((e) => ({ ...e, end: e.current ? null : e.end }));
    delete p._note;
    return p;
  }

  // ---------- resume text ----------
  async function pdfLines(buf) {
    const pdfjs = await import(chrome.runtime.getURL("vendor/pdfjs/pdf.min.mjs"));
    pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("vendor/pdfjs/pdf.worker.min.mjs");
    const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise;
    const lines = [];
    for (let n = 1; n <= Math.min(doc.numPages, 4); n++) {
      const items = (await (await doc.getPage(n)).getTextContent()).items.filter((i) => i.str && i.str.trim());
      items.sort((a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4]);
      let cur = null;
      for (const it of items) {
        const x = it.transform[4], y = it.transform[5], size = Math.abs(it.transform[0]) || 10;
        if (!cur || Math.abs(cur.y - y) > size * 0.45) { cur = { y, cols: [[it.str]], end: x + it.width, size }; lines.push(cur); continue; }
        const gap = x - cur.end;
        if (gap > size * 2.5) cur.cols.push([it.str]); else cur.cols[cur.cols.length - 1].push((gap > size * 0.15 && !/\s$/.test(cur.cols[cur.cols.length - 1].slice(-1)[0]) ? " " : "") + it.str);
        cur.end = Math.max(cur.end, x + it.width);
      }
      // Items on one baseline arrive in x order only after the sort above; re-sorting by x keeps columns intact.
    }
    return lines.map((l) => { const cols = l.cols.map((c) => c.join("").replace(/\s+/g, " ").trim()).filter(Boolean); return { cols, text: cols.join(" | ") }; }).filter((l) => l.text);
  }

  // Word resumes: a .docx is a zip; read word/document.xml with the browser's own inflate and turn paragraphs
  // (and table rows, which resumes use for right-aligned dates) into the same lines pdfLines returns.
  async function zipEntry(buf, name) {
    const u = new Uint8Array(buf), dv = new DataView(buf);
    let e = u.length - 22; while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error("not a .docx file");
    let p = dv.getUint32(e + 16, true); const n = dv.getUint16(e + 10, true);
    for (let i = 0; i < n; i++) {
      const method = dv.getUint16(p + 10, true), size = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
      const fname = new TextDecoder().decode(u.subarray(p + 46, p + 46 + nl));
      if (fname === name) {
        const start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true), data = u.subarray(start, start + size);
        if (method === 0) return new TextDecoder().decode(data);
        const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
        return await new Response(stream).text();
      }
      p += 46 + nl + xl + cl;
    }
    throw new Error("no document text in this .docx");
  }
  async function docxLines(buf) {
    const xml = new DOMParser().parseFromString(await zipEntry(buf, "word/document.xml"), "application/xml");
    const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    const paraCols = (p) => {
      const cols = [""];
      for (const r of p.getElementsByTagNameNS(W, "r")) for (const c of r.childNodes) {
        if (c.localName === "t") cols[cols.length - 1] += c.textContent;
        else if (c.localName === "tab") cols.push("");
        else if (c.localName === "br") cols[cols.length - 1] += " ";
      }
      const bullet = p.getElementsByTagNameNS(W, "numPr").length ? "• " : "";
      const out = cols.map((c) => c.replace(/\s+/g, " ").trim()).filter(Boolean);
      if (bullet && out.length) out[0] = bullet + out[0];
      return out;
    };
    const lines = [], body = xml.getElementsByTagNameNS(W, "body")[0];
    const walk = (node) => {
      for (const el of node.children) {
        if (el.localName === "p") { const cols = paraCols(el); if (cols.length) lines.push({ cols, text: cols.join(" | ") }); }
        else if (el.localName === "tbl") {
          for (const tr of el.getElementsByTagNameNS(W, "tr")) {
            // One line per row: each cell's first paragraph becomes a column; extra paragraphs follow as lines.
            const cells = [...tr.children].filter((c) => c.localName === "tc").map((tc) => [...tc.children].filter((x) => x.localName === "p").map(paraCols).filter((c) => c.length));
            const first = cells.flatMap((c) => c[0] || []);
            if (first.length) lines.push({ cols: first, text: first.join(" | ") });
            const rest = Math.max(0, ...cells.map((c) => c.length - 1));
            for (let k = 1; k <= rest; k++) { const cols = cells.flatMap((c) => c[k] || []); if (cols.length) lines.push({ cols, text: cols.join(" | ") }); }
          }
        } else if (el.children && el.children.length) walk(el);
      }
    };
    if (body) walk(body);
    return lines;
  }
  // PDF or Word, decided by the file's first bytes.
  async function resumeLines(buf) {
    const head = new Uint8Array(buf.slice(0, 4));
    if (head[0] === 0x50 && head[1] === 0x4b) return docxLines(buf);
    return pdfLines(buf);
  }

  const MON = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
  const DATE = `(?:${MON}\\s*'?(\\d{4}|\\d{2})|(\\d{1,2})/(\\d{4})|((?:19|20)\\d{2}))`;
  const RANGE_RE = new RegExp(`${DATE}\\s*(?:–|-|—|to|until)\\s*(?:${DATE}|(present|current|now|ongoing))`, "i");
  const ONE_DATE_RE = new RegExp(DATE, "gi");
  const LOC_RE = /\b([A-Z][A-Za-z.'-]+(?: [A-Z][A-Za-z.'-]+){0,3}),\s*([A-Z]{2})\b(?![a-z])|\bRemote\b/;
  const TITLE_RE = /\b(intern|internship|analyst|engineer|developer|programmer|manager|assistant|associate|consultant|lead|director|coordinator|specialist|researcher|research|fellow|president|officer|tutor|teaching|founder|co-founder|designer|scientist|representative|ambassador|chair|member|volunteer|cashier|server|clerk|technician|administrator|strategist|advisor|mentor|instructor)\b/i;
  const SEC_RE = /^(education|academic|(?:work |professional |relevant |research )?experience|employment|work history|projects?|technical projects|leadership|activities|involvement|skills|technical skills|honors|awards|certifications?|publications|volunteer(?:ing)?|interests|summary|profile|objective|coursework|relevant coursework)\b[\s&:a-z]*$/i;
  const toDate = (m) => {
    if (!m) return null;
    const s = m[0]; const r = new RegExp(DATE, "i").exec(s); if (!r) return null;
    if (r[1]) { const i = MONTHS.findIndex((x) => x.toLowerCase().startsWith(r[1].slice(0, 3).toLowerCase())); return { month: MONTHS[i], year: r[2].length === 2 ? "20" + r[2] : r[2] }; }
    if (r[3]) return { month: MONTHS[+r[3] - 1] || "", year: r[4] };
    return { month: "", year: r[5] };
  };
  const dates = (s) => [...String(s).matchAll(ONE_DATE_RE)].map((m) => toDate(m)).filter(Boolean);
  const BUL = /^\s*[•▪●◦·\-–*‣⁃\uF000-\uF8FF]\s*/;
  const bullet = (t) => BUL.test(t);

  function parseResume(lines) {
    const out = { experience: [] }, all = lines.map((l) => l.text).join("\n");
    const em = all.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/); if (em) out.email = em[0];
    const ph = all.match(/(\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/); if (ph) out.phone = ph[0].trim();
    const li = all.match(/(?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/[\w%-]+\/?/i); if (li) out.linkedin = "https://" + li[0].replace(/^https?:\/\//, "").replace(/^www\./, "www.");
    const gh = all.match(/(?:https?:\/\/)?(?:www\.)?github\.com\/[\w-]+/i); if (gh) out.github = "https://" + gh[0].replace(/^https?:\/\//, "");
    // Sections
    const secs = []; let cur = { name: "header", lines: [] }; secs.push(cur);
    for (const l of lines) { if (l.cols.length === 1 && l.text.length < 40 && SEC_RE.test(l.text.replace(/[^\w &]/g, "").trim())) { cur = { name: l.text.toLowerCase(), lines: [] }; secs.push(cur); } else cur.lines.push(l); }
    const head = secs[0].lines;
    const nameLine = head.find((l) => /^[A-Za-z][A-Za-z.'’-]*( \(?[A-Za-z][A-Za-z.'’-]*\)?){1,3}$/.test(l.cols[0]) && !SEC_RE.test(l.cols[0]));
    if (nameLine) { const raw = nameLine.cols[0]; const nick = raw.match(/\(([A-Za-z.'’-]+)\)|["“]([A-Za-z.'’-]+)["”]/); const w = raw.replace(/\(.*?\)|["“].*?["”]/g, "").trim().split(/\s+/); const cap = (x) => (x === x.toUpperCase() ? x[0] + x.slice(1).toLowerCase() : x); out.first_name = cap(w[0]); out.last_name = cap(w[w.length - 1]); if (nick) out.preferred_name = cap(nick[1] || nick[2]); }
    const loc = head.map((l) => l.text).join(" | ").match(LOC_RE);
    if (loc && loc[1]) { out.city = loc[1]; out.state = loc[2]; }
    // Education
    const edu = secs.find((s) => /^(education|academic)/.test(s.name));
    if (edu) {
      const txt = edu.lines.map((l) => l.text);
      const sl = edu.lines.find((l) => /universit|college|institute|school|academy|polytechnic/i.test(l.cols[0]));
      if (sl) out.school = sl.cols[0].split(/\s+[|•·]\s+/)[0].replace(RANGE_RE, "").split(/\s+[–—-]\s+/)[0].replace(/,\s*[A-Z][a-z]+,\s*[A-Z]{2}$/, "").trim();
      const dl = txt.find((t) => /bachelor|master|associate|ph\.?\s?d|doctor|\bb\.?\s?[sa]\.?\b|\bm\.?\s?[sa]\.?\b|\bmba\b|\bb\.?eng|\bbse\b|\bbba\b/i.test(t));
      if (dl) {
        const d = dl.split(" | ")[0].split(/\s+[|•·]\s+/)[0].replace(BUL, "").replace(/[,;]?\s*(gpa|cumulative).*$/i, "").trim();
        const m = d.match(/^(.*?)\s+(?:in|of)\s+(?!science\b|arts\b|business administration\b|engineering\b)(.+)$/i) || d.match(/^(.*?(?:science|arts|engineering|administration))\s+(?:in\s+)?(.+)$/i);
        if (m) { out.degree = m[1].replace(/,\s*$/, "").trim(); out.major = m[2].replace(/[,;|:(].*$/, "").replace(/\s*(expected|anticipated|class of).*$/i, "").replace(new RegExp(`\\s*${DATE}.*$`, "i"), "").trim(); }
        else out.degree = d.replace(new RegExp(`\\s*${DATE}.*$`, "i"), "").trim();
      }
      const g = txt.join(" ").match(/gpa[:\s]*([0-4]\.\d{1,3})/i); if (g) out.gpa = g[1];
      const ds = dates(txt.join(" "));
      if (ds.length >= 2) { [out.start_month, out.start_year] = [ds[0].month, ds[0].year]; [out.end_month, out.end_year] = [ds[ds.length - 1].month, ds[ds.length - 1].year]; }
      else if (ds.length === 1) { out.end_month = ds[0].month; out.end_year = ds[0].year; }
    }
    // Experience: an entry starts at a line with a date range; its partner line (title or company) sits next to it.
    for (const s of secs.filter((x) => /experience|employment|work history/.test(x.name))) {
      const L = s.lines; const used = new Set();
      for (let i = 0; i < L.length && out.experience.length < 6; i++) {
        const r = L[i].text.match(RANGE_RE); if (!r || bullet(L[i].text)) continue;
        const strip = (l) => l.cols.flatMap((c) => c.replace(RANGE_RE, "").split(/\s+[|•·]\s+/)).map((c) => c.replace(/^[\s|–—,-]+|[\s|–—,-]+$/g, "")).filter(Boolean);
        const here = strip(L[i]);
        // The partner line looks like a header: short, no closing period, often a location in its own column.
        const headerish = (k) => k >= 0 && k < L.length && !used.has(k) && !bullet(L[k].text) && !RANGE_RE.test(L[k].text) && !SEC_RE.test(L[k].text) && L[k].text.length < 90 && !/[.;]$/.test(L[k].text) && (L[k].cols.length > 1 || LOC_RE.test(L[k].text) || !/^[a-z]/.test(L[k].text));
        const prevOk = headerish(i - 1) && (i - 1 === 0 || bullet(L[i - 2].text) || /[.;]$/.test(L[i - 2].text) || SEC_RE.test(L[i - 2].text) || used.has(i - 2) || L[i - 2].text.length >= 90);
        let j = prevOk ? i - 1 : headerish(i + 1) ? i + 1 : -1;
        const there = j >= 0 ? strip(L[j]) : [];
        used.add(i); if (j >= 0) used.add(j);
        const pickLoc = (cols) => { const k = cols.findIndex((c) => LOC_RE.test(c) && c.length < 40); return k >= 0 ? cols.splice(k, 1)[0] : ""; };
        const locA = pickLoc(here), locB = pickLoc(there);
        let a, b;
        if (here.length >= 2 && !there.length) [a, b] = here;
        else if (here.length >= 2 && there.length) { a = here.join(" "); b = there.join(" "); }
        else { a = here.join(" "); b = there.join(" "); if (!b && /\s[–—-]\s|,\s/.test(a)) [a, b] = a.split(/\s[–—-]\s|,\s(?=[A-Z])/, 2); }
        if (here.length >= 2 && there.length === 0) { /* title | company on one line */ }
        let title = a, company = b;
        if (TITLE_RE.test(b) && !TITLE_RE.test(a)) [title, company] = [b, a];
        const start = toDate(r[0].match(new RegExp(DATE, "i"))), endM = r[0].slice(r[0].search(/(–|-|—|to|until)/i) + 1);
        const current = /present|current|now|ongoing/i.test(endM); const end = current ? { month: "", year: "" } : dates(endM)[0] || { month: "", year: "" };
        const desc = [];
        for (let k = Math.max(i, j) + 1; k < L.length && desc.length < 3; k++) {
          if (RANGE_RE.test(L[k].text) && !bullet(L[k].text)) break;
          if (k + 1 < L.length && RANGE_RE.test(L[k + 1].text) && !bullet(L[k + 1].text) && headerish(k)) break; // next entry's header
          const t = L[k].text.replace(BUL, "");
          if (bullet(L[k].text) || !desc.length || /[.;]$/.test(desc[desc.length - 1])) desc.push(t); else desc[desc.length - 1] += " " + t;
        }
        out.experience.push({ title: (title || "").trim(), company: (company || "").trim(), location: (locA || locB).trim(), start: start || { month: "", year: "" }, end, current, description: desc.join(" ").replace(/\s+/g, " ").slice(0, 600) });
      }
    }
    return out;
  }

  // ---------- form ----------
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  function input(k, label, type, hint, wide, v) {
    const opts = OPT[type];
    const ctrl = opts ? `<select data-k="${k}"><option value="">—</option>${opts.map(([l]) => `<option${l === v ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>`
      : type === "month" ? `<select data-k="${k}"><option value="">—</option>${MONTHS.map((mo) => `<option${mo === v ? " selected" : ""}>${mo}</option>`).join("")}</select>`
      : `<input data-k="${k}" type="${type === "date" ? "date" : type === "email" ? "email" : type === "tel" ? "tel" : "text"}" value="${esc(v)}"${hint && !/^e\.g\./.test(hint) ? "" : hint ? ` placeholder="${esc(hint.replace(/^e\.g\. /, ""))}"` : ""}>`;
    return `<label class="${wide ? "wide" : ""}">${esc(label)}${ctrl}${hint && !/^e\.g\./.test(hint) ? `<span class="hint">${esc(hint)}</span>` : ""}</label>`;
  }
  function renderSections(box, names, m) {
    box.innerHTML = names.map((n) => { const S = SECTIONS[n]; return `<fieldset class="psec"><legend>${esc(S.title)}</legend>${S.note ? `<p class="hint">${esc(S.note)}</p>` : ""}<div class="grid">${S.fields.map(([k, l, t, h, w]) => input(k, l, t || "text", h, w, m[k])).join("")}</div></fieldset>`; }).join("");
  }
  function renderExperience(box, m) {
    const row = (e, i) => `<div class="xp" data-i="${i}"><div class="grid">
      <label>Job title<input data-x="title" value="${esc(e.title)}"></label><label>Company<input data-x="company" value="${esc(e.company)}"></label>
      <label>Location<input data-x="location" value="${esc(e.location)}"></label><label class="sw2"><span>Dates</span><span class="dates">
        <select data-x="start.month" aria-label="Start month"><option value="">Month</option>${MONTHS.map((mo) => `<option${mo === e.start.month ? " selected" : ""}>${mo}</option>`).join("")}</select><input data-x="start.year" aria-label="Start year" placeholder="Year" value="${esc(e.start.year)}">
        <span>to</span>${e.current ? `<b>Present</b>` : `<select data-x="end.month" aria-label="End month"><option value="">Month</option>${MONTHS.map((mo) => `<option${mo === e.end.month ? " selected" : ""}>${mo}</option>`).join("")}</select><input data-x="end.year" aria-label="End year" placeholder="Year" value="${esc(e.end.year)}">`}</span></label>
      <label class="wide row2"><input type="checkbox" data-x="current"${e.current ? " checked" : ""}> I currently work here</label>
      <label class="wide">Description<textarea data-x="description" rows="2">${esc(e.description)}</textarea></label></div>
      <button type="button" class="btn ghost danger" data-xdel="${i}">Remove</button></div>`;
    box.innerHTML = (m.experience.length ? m.experience.map(row).join("") : `<p class="hint">No jobs yet. Forms with “Add work experience” sections (Workday and others) use this list.</p>`) + `<button type="button" class="btn" data-xadd>Add a job</button>`;
  }

  window.JAProfile = { toModel, apply, isExample, pdfLines, docxLines, resumeLines, parseResume, renderSections, renderExperience, SECTIONS, MONTHS };
})();
