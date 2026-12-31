/* =========================================================
   CIGILLION: game logic
   One shared pack per day. Answers are revealed only at the end.
   ========================================================= */
(function () {
  "use strict";

  // ---------- Tunables ----------
  const ROD_MM = 60;            // burn this much to reach the filter
  const QUESTION_TIME = 25;     // seconds per question
  const ROUND_SIZE = 7;         // questions per pack
  const LAUNCH = [2026, 12, 21]; // pack #1 (local date)
  const STORAGE_KEY = "cigillion-v2";

  // Brackets, lowest to highest. A correct answer's bracket comes from its
  // estimated % of players (see questions.js).
  const BRACKETS = [
    { id: 0, name: "WENT OUT",      mm: 0,  emoji: "❌" },
    { id: 1, name: "DIDN'T INHALE", mm: 2,  emoji: "😶" },
    { id: 2, name: "DECENT TOKE",   mm: 5,  emoji: "💨" },
    { id: 3, name: "FAT CLOUD",     mm: 8,  emoji: "☁️" },
    { id: 4, name: "SMOKE RINGS",   mm: 12, emoji: "⭕" },
  ];
  const RARE_SHOWN = 24; // rare answers listed per question in the end review

  function bracketFor(pct) {
    if (pct >= 15) return BRACKETS[1];
    if (pct >= 5) return BRACKETS[2];
    if (pct >= 1.5) return BRACKETS[3];
    return BRACKETS[4];
  }
  const LEGEND = [
    [BRACKETS[1], "everyone said it"],
    [BRACKETS[2], "pretty common"],
    [BRACKETS[3], "not many got it"],
    [BRACKETS[4], "barely anyone"],
  ];

  // ---------- Small helpers ----------
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const rand = (a, b) => a + Math.random() * (b - a);
  const fmtPct = (p) => (p < 1 ? "<1%" : `${Math.round(p)}%`);

  // ---------- Dates & packs ----------
  function localDayNumber(d) { // whole days since epoch for a local calendar date
    return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
  }
  const LAUNCH_DAY = Math.round(Date.UTC(LAUNCH[0], LAUNCH[1] - 1, LAUNCH[2]) / 86400000);
  function packNumber(d = new Date()) { return Math.max(1, localDayNumber(d) - LAUNCH_DAY + 1); }
  function prettyDate(d = new Date()) {
    return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }).toUpperCase();
  }
  function untilMidnight() {
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const s = Math.max(0, Math.floor((next - now) / 1000));
    const p = (n) => String(n).padStart(2, "0");
    return `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`;
  }

  // ---------- Text matching ----------
  function norm(s) {
    return String(s)
      .toLowerCase()
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/&/g, " and ")
      .replace(/['’‘`".]/g, "")
      .replace(/[^a-z0-9+]+/g, " ")
      .trim()
      .replace(/^(the|a|an) /, "");
  }
  const compact = (s) => norm(s).replace(/ /g, "");
  const singular = (c) => (c.length > 3 && c.endsWith("s") ? c.slice(0, -1) : c);
  function lev(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      let rowMin = i;
      for (let j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (cur[j] < rowMin) rowMin = cur[j];
      }
      if (rowMin > max) return max + 1;
      prev = cur;
    }
    return prev[b.length];
  }
  const tolerance = (len) => (len <= 4 ? 0 : len <= 7 ? 1 : 2);

  // ---------- Seeded randomness ----------
  function hashStr(s) {
    let h = 1779033703 ^ s.length;
    for (let i = 0; i < s.length; i++) {
      h = Math.imul(h ^ s.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    return h >>> 0;
  }
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffle(arr, rng) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // ---------- Question bank ----------
  const prepQuestion = (q) => ({
    ...q,
    // Guesses that are always wrong, e.g. the example the prompt gives away.
    exclude: (q.exclude || []).map(compact),
    answers: q.answers.map(([name, pct, aliases = [], kw = []]) => {
      const keys = new Set();
      [name, ...aliases].forEach((s) => {
        const c = compact(s);
        if (c) { keys.add(c); keys.add(singular(c)); }
      });
      return { name, pct, bracket: bracketFor(pct), keys: [...keys], kw: kw.map((set) => set.map(norm)) };
    }),
  });
  const BANK = (window.CIG_QUESTIONS || []).map(prepQuestion);

  // Special packs (js/specials.js) replace the normal deal for one pack
  // number. They stay out of BANK so they never shift the everyday packs.
  const SPECIALS = {};
  Object.entries(window.CIG_SPECIALS || {}).forEach(([n, sp]) => {
    SPECIALS[n] = { ...sp, questions: sp.questions.map(prepQuestion) };
  });
  const ALL_QUESTIONS = BANK.concat(...Object.values(SPECIALS).map((sp) => sp.questions));
  const findQuestion = (id) => ALL_QUESTIONS.find((x) => x.id === id);
  function packLabel(n) {
    const sp = SPECIALS[n];
    return sp ? `PACK #${n} · ${sp.title.toUpperCase()}` : `PACK #${n}`;
  }

  function matchAnswer(q, input) {
    const c = compact(input);
    if (!c) return null;
    const cands = [c, singular(c)];
    if (q.exclude.some((k) => cands.includes(k))) return null;
    for (const a of q.answers) if (a.keys.some((k) => cands.includes(k))) return a;
    const n = " " + norm(input) + " ";
    for (const a of q.answers) if (a.kw.some((set) => set.every((w) => n.includes(w)))) return a;
    let best = null, bestD = Infinity;
    for (const a of q.answers) {
      for (const k of a.keys) {
        const tol = tolerance(Math.min(k.length, c.length));
        if (!tol) continue;
        const d = lev(c, k, tol);
        if (d <= tol && d < bestD) { best = a; bestD = d; }
      }
    }
    return best;
  }

  // ---------- No-reuse dealing (from pack #12, 1 Jan 2027) ----------
  // Packs #1-#11 were dealt by the reshuffling cycle below, which repeated
  // questions. From pack #12 on, a question is never dealt twice: packs are
  // taken in order from a fixed queue, so appending new questions to the
  // bank can never change a pack that has already been dealt or bring a
  // played question back.
  //
  // The queue starts with the 25 questions that had never been dealt by
  // 31 Dec 2026 (the other 43 of the then-68-question bank are retired for
  // good), ordered so the first packs spread their categories. Every
  // question appended after those 68 joins the back of the queue in the
  // order it was added. With 7 added a day and 7 dealt a day the queue
  // holds steady, roughly 25 questions (about 3-4 packs) ahead.
  //
  // This only works while the bank is append-only: never remove, rename or
  // reorder existing questions in questions.js, or the queue shifts and a
  // question could be dealt again.
  const NO_REUSE_FROM_PACK = 12; // 1 Jan 2027; pack #11 (31 Dec 2026) is unchanged
  const LEGACY_BANK_SIZE = 68;   // bank size when no-reuse dealing was introduced
  const UNPLAYED_AT_SWITCH = [
    // Pack #12
    "brands-world", "tv", "songs", "f1-sponsors", "cig-parts",
    "rolling-tobacco", "poet-smokers",
    // Pack #13
    "cigar-brands", "smoke-albums", "footballer-smokers",
    "president-smokers", "cigarette-other-languages", "nicotiana-species",
    "place-name-brands",
    // Pack #14
    "smoke-film-titles", "golfer-smokers", "cigar-figures",
    "playwright-smokers", "nicotine-songs", "smoke-phrases",
    "discontinued-brands",
    // Start of pack #15, completed by the next questions appended
    "thinker-smokers", "jazz-smokers", "racing-driver-smokers",
    "director-smokers",
  ];

  function noReuseQueue() {
    const byId = new Map(BANK.map((q) => [q.id, q]));
    const unplayed = UNPLAYED_AT_SWITCH.map((id) => byId.get(id)).filter(Boolean);
    return unplayed.concat(BANK.slice(LEGACY_BANK_SIZE));
  }

  function packFor(n) {
    if (SPECIALS[n]) return SPECIALS[n].questions.slice(0, ROUND_SIZE);
    if (n >= NO_REUSE_FROM_PACK) {
      // A special pack replaces a day's deal without consuming the queue,
      // so it neither skips nor repeats any queued question.
      const specialsSince = Object.keys(SPECIALS)
        .filter((k) => Number(k) >= NO_REUSE_FROM_PACK && Number(k) < n).length;
      const slot = (n - NO_REUSE_FROM_PACK - specialsSince) * ROUND_SIZE;
      const pack = noReuseQueue().slice(slot, slot + ROUND_SIZE);
      if (pack.length === ROUND_SIZE) {
        return shuffle(pack, mulberry32(hashStr("cigillion-pack-" + n)));
      }
      // Emergency only: the queue has run dry because new questions stopped
      // being added. Fall through to the old reshuffling deal rather than
      // serving a short or broken pack.
    }
    return legacyPackFor(n);
  }

  // The original deal, kept for packs #1-#11 (so today's pack never changes
  // under players) and as the emergency fallback above. It deals the bank
  // into packs of 7, spreading categories out; every pack in a cycle uses
  // different questions, then the deck is reshuffled, so questions repeat.
  function legacyPackFor(n) {
    const perCycle = Math.max(1, Math.floor(BANK.length / ROUND_SIZE));
    const cycle = Math.floor((n - 1) / perCycle);
    const slot = (n - 1) % perCycle;
    const rng = mulberry32(hashStr("cigillion-cycle-" + cycle));
    let pool = shuffle(BANK, rng);
    let pack = [];
    for (let p = 0; p <= slot; p++) {
      pack = [];
      const used = new Set();
      while (pack.length < ROUND_SIZE && pool.length) {
        const counts = {};
        pool.forEach((q) => (counts[q.cat] = (counts[q.cat] || 0) + 1));
        let cands = pool.filter((q) => !used.has(q.cat));
        if (!cands.length) cands = pool;
        let pick = cands[0];
        for (const q of cands) if (counts[q.cat] > counts[pick.cat]) pick = q;
        pack.push(pick);
        used.add(pick.cat);
        pool = pool.filter((q) => q !== pick);
      }
    }
    return shuffle(pack, mulberry32(hashStr("cigillion-pack-" + n)));
  }

  // ---------- Persistence ----------
  function load() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}; } catch { return {}; }
  }
  function save(s) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(s)); } catch { /* private mode */ }
  }

  // ---------- Pixel art (drawn with box-shadows) ----------
  function pixelArt(host, rows, palette, px) {
    const shadows = [];
    rows.forEach((row, y) => {
      [...row].forEach((ch, x) => {
        if (palette[ch]) shadows.push(`${(x + 1) * px}px ${(y + 1) * px}px 0 ${palette[ch]}`);
      });
    });
    host.innerHTML = "";
    const dot = el("i");
    dot.style.cssText = `left:${-px}px;top:${-px}px;width:${px}px;height:${px}px;box-shadow:${shadows.join(",")}`;
    host.appendChild(dot);
    host.style.width = rows[0].length * px + "px";
    host.style.height = rows.length * px + "px";
  }

  const CLOUD = [
    "........wwwwww..........",
    "......wwwwwwwwww...www..",
    "...wwwwwwwwwwwwwwwwwwww.",
    ".wwwwwwwwwwwwwwwwwwwwwww",
    "wwwwwwwwwwwwwwwwwwwwwwww",
    "gggwwwwwggggwwwwwwgggggg",
    ".gggggggggggggggggggggg.",
  ];
  const CLOUD_PAL = { w: "#ffffff", g: "#f1dadd" };

  const ASHTRAY = [
    "..................................",
    "........ggeewwwwwwwwwwwwwwwwooooooo",
    "........ggeewwwwwwwwwwwwwwwwooooooo",
    ".kkkkkkkkkkkkkkkkkkkkkkkkkkkk......",
    "kkkkkkkkkkkkkkkkkkkkkkkkkkkkkk.....",
    "kkkkkkkkkkkkkkkkkkkkkkkkkkkkkk.....",
    ".kkkkkkkkkkkkkkkkkkkkkkkkkkkk......",
    "...kkkkkkkkkkkkkkkkkkkkkkkkk.......",
  ];
  const ASHTRAY_PAL = { k: "#1a0610", w: "#f6efee", o: "#c9833a", e: "#ff2b45", g: "#9a9094" };

  // Santa hat for the start-screen cig (Christmas theme). Same 6px grid as
  // the ashtray; it sits on the filter end of the cigarette.
  const SANTA_HAT = [
    "...rrrrr.......",
    "..rrrrrrrr.....",
    "..rrrrrrrrrd...",
    ".rrrrrrr.rrrd..",
    ".rrrrrrr...rd..",
    ".rrrrrrrd..www.",
    "rrrrrrrrd.wwwww",
    "rrrrrrrrrdwwwwf",
    "wwwwwwwwwww.ff.",
    "fwwwwwwwwwf....",
  ];
  const SANTA_HAT_PAL = { r: "#d0122e", d: "#7a0a1a", w: "#ffffff", f: "#d9cfd1" };

  const PUFF = [".ss.", "ssss", "ssss", ".ss."];
  const PUFF_BIG = ["..sss..", ".sssss.", "sssssss", "sssssss", ".sssss.", "..sss.."];
  const RING = ["..rrrr..", ".r....r.", "r......r", ".r....r.", "..rrrr.."];

  function spawnPuff(layer, x, y, opts = {}) {
    const n = el("div", "puff");
    const art = el("div", "pix");
    const map = opts.ring ? RING : opts.big ? PUFF_BIG : PUFF;
    const px = opts.px || 3;
    pixelArt(art, map, { s: "rgba(255,255,255,0.75)", r: "rgba(255,255,255,0.95)" }, px);
    art.style.position = "absolute";
    art.style.left = -(map[0].length * px) / 2 + "px";
    art.style.top = -(map.length * px) / 2 + "px";
    n.appendChild(art);
    n.style.left = x + rand(-3, 3) + "px";
    n.style.top = y + "px";
    const spread = opts.spread || 30;
    n.style.setProperty("--dx", rand(-spread, spread) + "px");
    n.style.setProperty("--dy", -rand(opts.rise * 0.7, opts.rise) + "px");
    n.style.setProperty("--t", (opts.t || rand(2.2, 3.2)) + "s");
    n.style.setProperty("--sc", opts.ring ? 2.6 : rand(1.6, 2.6));
    n.addEventListener("animationend", () => n.remove());
    layer.appendChild(n);
  }

  // ---------- Cigarette ----------
  const cigArea = $("cig-area");
  const cig = $("cig");
  const rod = $("rod");
  const ash = $("ash");
  const smokeLayer = $("smoke-layer");
  const mmReadout = $("mm-readout");

  function buildGauge() {
    const g = $("gauge");
    g.innerHTML = "";
    for (let mm = 0; mm <= ROD_MM; mm += 5) {
      const major = mm % 10 === 0;
      const t = el("div", "tick" + (major ? "" : " minor") + (mm === ROD_MM ? " tick-end" : ""));
      t.style.top = (mm / ROD_MM) * 100 + "%";
      if (major) t.appendChild(el("span", null, String(mm)));
      g.appendChild(t);
    }
    g.appendChild(el("div", "marker"));
  }

  let shownMm = 0;
  function setBurn(mm, animate) {
    const ratio = (Math.min(mm, ROD_MM) / ROD_MM).toFixed(4);
    cigArea.style.setProperty("--burn", ratio);
    $("smog").style.setProperty("--burn", ratio);
    if (!animate) { shownMm = mm; mmReadout.firstChild.nodeValue = String(mm); return; }
    const from = shownMm, t0 = performance.now();
    shownMm = mm;
    const step = (now) => {
      const k = Math.min(1, (now - t0) / 1200);
      mmReadout.firstChild.nodeValue = String(Math.round(from + (mm - from) * k));
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    mmReadout.classList.remove("bump");
    void mmReadout.offsetWidth;
    mmReadout.classList.add("bump");
  }
  function setAsh(px) { cigArea.style.setProperty("--ash", px + "px"); }
  function dropAsh() {
    if (!ash.offsetHeight) return;
    ash.classList.add("fall");
    setTimeout(() => {
      ash.style.transition = "none";
      ash.classList.remove("fall");
      setAsh(0);
      void ash.offsetWidth;
      ash.style.transition = "";
    }, 900);
  }
  function emberPoint() {
    const a = cigArea.getBoundingClientRect();
    const r = rod.getBoundingClientRect();
    return { x: r.left - a.left + r.width / 2, y: r.top - a.top - 8 - ash.offsetHeight };
  }
  function cigPuff(opts = {}) {
    if (!cigArea.offsetParent) return;
    const p = emberPoint();
    spawnPuff(smokeLayer, p.x, p.y, { rise: p.y + 30, ...opts });
  }
  function smokeBurst(bracketId) {
    const [puffs, rings] = { 0: [1, 0], 1: [3, 0], 2: [7, 0], 3: [14, 0], 4: [8, 6] }[bracketId] || [2, 0];
    const big = bracketId >= 3;
    for (let i = 0; i < puffs; i++) setTimeout(() => cigPuff({ big, spread: big ? 60 : 34, px: big ? 4 : 3 }), i * 90);
    for (let i = 0; i < rings; i++) setTimeout(() => cigPuff({ ring: true, spread: 20, t: rand(2.8, 3.6) }), 300 + i * 380);
  }

  let idleTimer = null;
  function startIdleSmoke() {
    clearInterval(idleTimer);
    idleTimer = setInterval(() => {
      if (cig.classList.contains("lit") && !cig.classList.contains("out")) cigPuff({ spread: 18, t: rand(3, 4), px: 2 });
    }, 650);
  }

  // Ashtray on the start-screen horizon, with its own little smoke trail
  // Seasonal dressing for a special pack's theme (only "xmas" so far).
  function applyTheme() {
    const sp = SPECIALS[packNumber()];
    const theme = sp && sp.theme;
    if (!theme) return;
    document.body.classList.add("theme-" + theme);
    if (theme !== "xmas") return;
    const hat = el("div", "pix xmas-hat");
    hat.style.cssText = `position:absolute;left:${18 * 6}px;top:${-9 * 6}px`;
    pixelArt(hat, SANTA_HAT, SANTA_HAT_PAL, 6);
    $("ashtray-wrap").appendChild(hat);
    const snow = el("div", "snow");
    snow.setAttribute("aria-hidden", "true");
    for (let i = 0; i < 70; i++) {
      const f = el("i");
      const size = [3, 3, 4, 6][Math.floor(rand(0, 4))];
      const t = rand(9, 18);
      f.style.cssText = `left:${rand(0, 100)}%;width:${size}px;height:${size}px;` +
        `--drift:${rand(-60, 60)}px;animation-duration:${t}s;animation-delay:${-rand(0, t)}s;opacity:${rand(0.55, 1)}`;
      snow.appendChild(f);
    }
    document.body.appendChild(snow);
  }

  function drawStartScene() {
    applyTheme();
    pixelArt($("ashtray"), ASHTRAY, ASHTRAY_PAL, 6);
    ["cloud-1", "cloud-2", "cloud-3"].forEach((id, i) => pixelArt($(id), CLOUD, CLOUD_PAL, [9, 7, 5][i]));
    const layer = $("ashtray-smoke");
    setInterval(() => {
      if ($("screen-start").hidden) return;
      spawnPuff(layer, 10 * 6 + 3, 6, { rise: 150, spread: 26, px: 3, t: rand(3, 4.2) });
    }, 700);
  }

  // ---------- State ----------
  // store.day = { pack, results: [{ qid, ans, how, typed }], qStart, done }
  let store = load();
  let game = null;
  let timer = null;
  let resultShownAt = 0;

  function today() {
    const pack = packNumber();
    if (!store.day || store.day.pack !== pack) {
      store.day = { pack, results: [], qStart: null, done: false };
      save(store);
    }
    return store.day;
  }

  function hydrate(day) {
    const questions = packFor(day.pack);
    const results = day.results.map((r) => {
      const q = questions.find((x) => x.id === r.qid) || findQuestion(r.qid);
      const answer = r.ans ? q.answers.find((a) => a.name === r.ans) || null : null;
      const bracket = answer ? answer.bracket : BRACKETS[0];
      return { q, answer, bracket, how: r.how, typed: r.typed, mm: bracket.mm };
    });
    return {
      pack: day.pack,
      questions,
      results,
      idx: results.length,
      total: results.reduce((s, r) => s + r.mm, 0),
      locked: false,
      wrong: [],
    };
  }

  // ---------- Views ----------
  function showStart() {
    document.body.classList.remove("playing");
    $("screen-start").hidden = false;
    $("screen-game").hidden = true;
    renderStart();
    window.scrollTo(0, 0);
  }
  function showGame(view) {
    document.body.classList.add("playing");
    $("screen-start").hidden = true;
    $("screen-game").hidden = false;
    ["question", "result", "end"].forEach((v) => ($("view-" + v).hidden = v !== view));
    $("answers").hidden = view !== "end";
  }

  function renderStart() {
    const day = today();
    const label = packLabel(day.pack);
    $("start-tab").textContent = `${label} · ${prettyDate()}`;
    $("start-pack").textContent = label;
    const note = $("done-note");
    const btn = $("btn-start");
    if (day.done) {
      const g = hydrate(day);
      btn.innerHTML = "&#9660;&nbsp; YOUR RESULTS &nbsp;&#9660;";
      note.hidden = false;
      note.textContent = `You smoked ${g.total}mm today. Next pack in ${untilMidnight()}.`;
    } else if (day.results.length) {
      btn.innerHTML = "&#9660;&nbsp; KEEP SMOKING &nbsp;&#9660;";
      note.hidden = false;
      note.textContent = `${day.results.length}/${ROUND_SIZE} drags taken.`;
    } else {
      btn.innerHTML = "&#9660;&nbsp; LIGHT UP &nbsp;&#9660;";
      note.hidden = true;
    }
  }

  function legendInto(ul) {
    ul.innerHTML = "";
    LEGEND.forEach(([b, desc]) => {
      const li = el("li");
      li.appendChild(el("b", "br-" + b.id, b.name));
      li.appendChild(el("span", null, `${desc} · +${b.mm}mm`));
      ul.appendChild(li);
    });
  }

  function renderPips(container) {
    container.innerHTML = "";
    for (let i = 0; i < ROUND_SIZE; i++) {
      const r = game.results[i];
      const p = el("div", "pip");
      if (r) p.classList.add("r-" + r.bracket.id);
      else if (i === game.idx) p.classList.add("current");
      container.appendChild(p);
    }
  }

  // ---------- Flow ----------
  function begin() {
    const day = today();
    game = hydrate(day);
    $("game-pack").textContent = packLabel(day.pack);
    cig.classList.remove("out", "done");
    smokeLayer.innerHTML = "";
    setAsh(0);
    setBurn(game.total, false);
    if (day.done) return endGame(false);
    cig.classList.add("lit");
    startIdleSmoke();
    renderQuestion();
  }

  function renderQuestion() {
    const q = game.questions[game.idx];
    game.locked = false;
    game.wrong = [];
    renderPips($("pips"));
    $("q-count").textContent = `${game.idx + 1}/${ROUND_SIZE}`;
    $("q-cat").textContent = q.cat.toUpperCase();
    $("q-prompt").textContent = q.prompt;
    $("q-note").hidden = !q.note;
    $("q-note").textContent = q.note || "";
    $("feedback").textContent = "";
    $("wrong-list").innerHTML = "";
    $("answer-input").value = "";
    showGame("question");
    setTimeout(() => $("answer-input").focus(), 30);
    dropAsh();

    // The clock keeps running across reloads, so refreshing can't buy time.
    const day = today();
    if (!day.qStart) { day.qStart = Date.now(); save(store); }
    startTimer(day.qStart);
  }

  function startTimer(startedAt) {
    clearInterval(timer);
    const fill = $("timer-fill"), num = $("timer-num"), bar = $("timer");
    const tick = () => {
      const left = Math.max(0, QUESTION_TIME - (Date.now() - startedAt) / 1000);
      fill.style.width = (left / QUESTION_TIME) * 100 + "%";
      num.textContent = Math.ceil(left);
      bar.classList.toggle("low", left <= 6);
      if (left <= 0) finishQuestion(null, "timeout");
    };
    tick();
    timer = setInterval(tick, 100);
  }

  function submitGuess(text) {
    if (game.locked) return;
    const guess = text.trim();
    if (!guess) return;
    const hit = matchAnswer(game.questions[game.idx], guess);
    if (hit) return finishQuestion(hit, "hit", guess);

    const form = $("answer-form");
    form.classList.remove("shake");
    void form.offsetWidth;
    form.classList.add("shake");
    $("feedback").textContent = "> not in our pack. try again.";
    const key = compact(guess);
    if (!game.wrong.includes(key)) {
      game.wrong.push(key);
      $("wrong-list").appendChild(el("span", null, guess));
    }
    $("answer-input").value = "";
  }

  function finishQuestion(answer, how, typed) {
    if (game.locked) return;
    game.locked = true;
    clearInterval(timer);
    const q = game.questions[game.idx];
    const bracket = answer ? answer.bracket : BRACKETS[0];
    const r = { q, answer, bracket, how, typed: typed || "", mm: bracket.mm };
    game.results.push(r);
    game.total += r.mm;

    const day = today();
    day.results.push({ qid: q.id, ans: answer ? answer.name : null, how, typed: r.typed });
    day.qStart = null;
    if (day.results.length >= ROUND_SIZE) day.done = true;
    save(store);

    smokeBurst(bracket.id);
    setBurn(game.total, true);
    if (r.mm) setAsh(Math.min(32, 8 + r.mm * 2));
    if (game.total >= ROD_MM) cig.classList.add("done");
    renderResult(r);
  }

  function renderResult(r) {
    renderPips($("pips-result"));
    $("q-count-result").textContent = `${game.idx + 1}/${ROUND_SIZE}`;
    $("r-typed").textContent = r.typed ? `"${r.typed}"` : r.how === "skip" ? "(stubbed it out)" : "(nothing, time ran out)";
    const badge = $("r-badge");
    badge.className = "result-badge br-" + r.bracket.id;
    badge.textContent = r.bracket.name;
    $("r-gain").textContent = `+${r.mm}MM`;
    $("btn-next").innerHTML = game.idx === ROUND_SIZE - 1 ? "&#9660;&nbsp; SEE THE DAMAGE &nbsp;&#9660;" : "&#9660;&nbsp; NEXT DRAG &nbsp;&#9660;";
    showGame("result");
    resultShownAt = performance.now();
    setTimeout(() => $("btn-next").focus(), 50);
  }

  function next() {
    if (!game) return;
    if (game.idx < ROUND_SIZE - 1) { game.idx++; renderQuestion(); }
    else endGame(true);
  }

  function verdict(mm) {
    if (mm >= ROD_MM) return "Smoked to the filter";
    if (mm >= 45) return "Down to the last drag";
    if (mm >= 30) return "Halfway to the butt";
    if (mm >= 15) return "A few good puffs";
    return "Barely lit";
  }

  function endGame(fresh) {
    clearInterval(timer);
    clearInterval(idleTimer);
    game.idx = ROUND_SIZE;
    cig.classList.add("lit");
    setTimeout(() => cig.classList.add("out"), fresh ? 600 : 0);
    if (game.total >= ROD_MM) cig.classList.add("done");
    dropAsh();

    const total = game.total;
    $("end-pack").textContent = `${packLabel(game.pack)} · ${prettyDate()}`;
    $("end-verdict").textContent = verdict(total);
    $("end-mm").textContent = total;
    $("end-mm-label").textContent = total > ROD_MM ? `MM SMOKED · ${total - ROD_MM}MM INTO THE FILTER` : "MM SMOKED";
    const fill = $("end-bar-fill");
    fill.style.width = "0";
    requestAnimationFrame(() => requestAnimationFrame(() => (fill.style.width = (Math.min(total, ROD_MM) / ROD_MM) * 82 + "%")));
    renderPips($("pips-end"));
    $("share-note").textContent = "";
    renderReview();

    if (fresh) {
      const s = store.stats || {};
      s.played = (s.played || 0) + 1;
      s.filters = (s.filters || 0) + (total >= ROD_MM ? 1 : 0);
      s.best = Math.max(s.best || 0, total);
      s.smokeRings = (s.smokeRings || 0) + game.results.filter((r) => r.bracket.id === 4).length;
      s.streak = s.lastPack === game.pack - 1 ? (s.streak || 0) + 1 : 1;
      s.lastPack = game.pack;
      store.stats = s;
      save(store);
    }
    showGame("end");
    tickCountdowns();
  }

  function renderReview() {
    const list = $("review-list");
    list.innerHTML = "";
    game.results.forEach((r, i) => {
      const q = r.q;
      const card = el("article", "pix-box rv");
      const head = el("div", "rv-head");
      head.appendChild(el("span", null, `Q${i + 1} · ${q.cat.toUpperCase()}`));
      head.appendChild(el("span", "br-" + r.bracket.id, `+${r.mm}MM`));
      card.appendChild(head);
      card.appendChild(el("p", "rv-prompt", q.prompt));

      const you = el("div", "rv-you");
      const said = r.answer ? `You: ${r.answer.name} (${fmtPct(r.answer.pct)})` : r.how === "skip" ? "You stubbed it out" : "You ran out of time";
      you.appendChild(el("span", "t", said));
      you.appendChild(el("span", "b br-" + r.bracket.id, r.bracket.name));
      card.appendChild(you);

      const sorted = q.answers.slice().sort((a, b) => b.pct - a.pct);
      const top = sorted.slice(0, 6);
      if (r.answer && !top.includes(r.answer) && r.answer.bracket.id < 4) top.push(r.answer);
      card.appendChild(el("h3", null, "MOST COMMON"));
      const board = el("ol", "board");
      top.forEach((a) => {
        const li = el("li", a === r.answer ? "mine" : "");
        const bar = el("i");
        bar.style.width = (a.pct / sorted[0].pct) * 100 + "%";
        li.appendChild(bar);
        li.appendChild(el("span", null, a.name));
        li.appendChild(el("span", "pct", fmtPct(a.pct)));
        board.appendChild(li);
      });
      card.appendChild(board);

      // Some questions have 100+ rare answers: show a sample (always
      // including the player's own) and say how many more there are.
      const rare = q.answers.filter((a) => a.bracket.id === 4).sort((a, b) => b.pct - a.pct);
      if (rare.length) {
        card.appendChild(el("h3", null, "SMOKE RINGS (RARE ANSWERS)"));
        const chips = el("ul", "chips");
        const shown = rare.slice(0, RARE_SHOWN);
        if (rare.includes(r.answer) && !shown.includes(r.answer)) shown[shown.length - 1] = r.answer;
        shown.forEach((a) => chips.appendChild(el("li", a === r.answer ? "mine" : "", a.name)));
        if (rare.length > shown.length) chips.appendChild(el("li", "more", `+${rare.length - shown.length} more`));
        card.appendChild(chips);
      }
      list.appendChild(card);
    });
  }

  function shareText() {
    const grid = game.results.map((r) => r.bracket.emoji).join("");
    const url = /^https?:/.test(location.href) ? "\n" + location.href.split("#")[0] : "";
    const sp = SPECIALS[game.pack];
    const tag = sp ? ` ${sp.emoji || ""} ${sp.title}`.replace(/  +/g, " ") : "";
    return `CIGILLION #${game.pack} 🚬${tag}\n${game.total}/${ROD_MM}mm · ${verdict(game.total)}\n${grid}${url}`;
  }
  async function share() {
    const text = shareText();
    const note = $("share-note");
    try {
      await navigator.clipboard.writeText(text);
      note.textContent = "> copied. pass it round.";
    } catch {
      const ta = el("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand("copy"); } catch { /* ignore */ }
      ta.remove();
      note.textContent = ok ? "> copied. pass it round." : text;
    }
  }

  function renderStats() {
    const s = store.stats || {};
    const grid = $("stats-grid");
    grid.innerHTML = "";
    [
      [s.played || 0, "PACKS SMOKED"],
      [s.streak || 0, "DAY STREAK"],
      [(s.best || 0) + "MM", "BEST BURN"],
      [s.filters || 0, "TO THE FILTER"],
    ].forEach(([v, label]) => {
      const d = el("div", "stat");
      d.appendChild(el("b", null, String(v)));
      d.appendChild(el("span", null, label));
      grid.appendChild(d);
    });
  }

  function tickCountdowns() {
    const t = `NEXT PACK IN ${untilMidnight()}`;
    $("start-countdown").textContent = t;
    $("end-countdown").textContent = t;
    // a new day started while the page was open
    if (store.day && store.day.pack !== packNumber() && !$("screen-start").hidden) renderStart();
  }

  function goHome() {
    clearInterval(timer);
    clearInterval(idleTimer);
    game = null;
    showStart();
  }

  // ---------- Wire up ----------
  $("btn-start").addEventListener("click", begin);
  $("answer-form").addEventListener("submit", (e) => { e.preventDefault(); submitGuess($("answer-input").value); });
  $("btn-skip").addEventListener("click", () => finishQuestion(null, "skip"));
  $("btn-next").addEventListener("click", next);
  $("btn-share").addEventListener("click", share);
  $("home-link").addEventListener("click", goHome);
  $("btn-menu").addEventListener("click", () => { renderStats(); $("modal-menu").showModal(); });
  $("jump-answers").addEventListener("click", (e) => { e.preventDefault(); $("answers").scrollIntoView({ behavior: "smooth" }); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !$("view-result").hidden && !$("screen-game").hidden
        && performance.now() - resultShownAt > 350 && document.activeElement !== $("btn-next")) next();
  });

  legendInto($("legend-start"));
  legendInto($("legend-menu"));
  buildGauge();
  drawStartScene();
  showStart();
  tickCountdowns();
  setInterval(tickCountdowns, 1000);

  // For quick checks in the console
  window.cigillion = {
    bank: BANK,
    specials: SPECIALS,
    packFor,
    packNumber,
    match: (qid, text) => {
      const q = findQuestion(qid);
      const a = q && matchAnswer(q, text);
      return a ? `${a.name} (${a.pct}%, ${a.bracket.name})` : null;
    },
  };
})();
