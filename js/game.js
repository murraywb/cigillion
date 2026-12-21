/* =========================================================
   CIGILLION — game logic
   ========================================================= */
(function () {
  "use strict";

  // ---------- Tunables ----------
  const ROD_MM = 60;          // tobacco length: burn this much to reach the filter
  const QUESTION_TIME = 25;   // seconds per question
  const ROUND_SIZE = 7;       // questions per pack
  const STORAGE_KEY = "cigillion-v1";

  // Brackets, lowest to highest. `min` is the minimum estimated % of players
  // giving the answer for it to land in that bracket (checked high-to-low).
  const BRACKETS = [
    { id: 0, name: "Went out",      mm: 0,  emoji: "❌" },
    { id: 1, name: "Didn't inhale", mm: 2,  emoji: "😶", min: 15 },
    { id: 2, name: "Decent toke",   mm: 5,  emoji: "💨", min: 5 },
    { id: 3, name: "Fat cloud",     mm: 8,  emoji: "☁️", min: 1.5 },
    { id: 4, name: "Smoke rings",   mm: 12, emoji: "⭕", min: 0 },
  ];
  function bracketFor(pct) {
    if (pct >= 15) return BRACKETS[1];
    if (pct >= 5) return BRACKETS[2];
    if (pct >= 1.5) return BRACKETS[3];
    return BRACKETS[4];
  }

  // ---------- Helpers ----------
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const rand = (a, b) => a + Math.random() * (b - a);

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
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
        if (cur[j] < rowMin) rowMin = cur[j];
      }
      if (rowMin > max) return max + 1;
      prev = cur;
    }
    return prev[b.length];
  }
  const tolerance = (len) => (len <= 4 ? 0 : len <= 7 ? 1 : 2);

  // Seeded RNG for the daily pack
  function hashStr(s) {
    let h = 1779033703 ^ s.length;
    for (let i = 0; i < s.length; i++) {
      h = Math.imul(h ^ s.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    return (h >>> 0);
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
  function todayKey() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  function prettyDate() {
    return new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  }
  const fmtPct = (p) => (p < 1 ? "<1%" : `${Math.round(p)}%`);

  // ---------- Question bank prep ----------
  const BANK = (window.CIG_QUESTIONS || []).map((q) => ({
    ...q,
    answers: q.answers.map(([name, pct, aliases = [], kw = []]) => {
      const keys = new Set();
      [name, ...aliases].forEach((s) => {
        const c = compact(s);
        if (c) { keys.add(c); keys.add(singular(c)); }
      });
      return {
        name, pct,
        bracket: bracketFor(pct),
        keys: [...keys],
        kw: kw.map((set) => set.map(norm)),
      };
    }),
  }));

  function matchAnswer(q, input) {
    const c = compact(input);
    if (!c) return null;
    const cands = [c, singular(c)];
    // 1. exact match on name/alias
    for (const a of q.answers) {
      if (a.keys.some((k) => cands.includes(k))) return a;
    }
    // 2. keyword sets (slogans, long titles)
    const n = " " + norm(input) + " ";
    for (const a of q.answers) {
      if (a.kw.some((set) => set.every((w) => n.includes(w)))) return a;
    }
    // 3. forgiving typo match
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

  function pickPack(rng) {
    const shuffled = shuffle(BANK, rng);
    const chosen = [], usedCats = new Set();
    for (const q of shuffled) { // first pass: one per category
      if (chosen.length >= ROUND_SIZE) break;
      if (!usedCats.has(q.cat)) { chosen.push(q); usedCats.add(q.cat); }
    }
    for (const q of shuffled) { // top up
      if (chosen.length >= ROUND_SIZE) break;
      if (!chosen.includes(q)) chosen.push(q);
    }
    return shuffle(chosen, rng);
  }

  // ---------- Persistence ----------
  function loadStore() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}; } catch { return {}; }
  }
  function saveStore(s) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(s)); } catch { /* private mode */ }
  }

  // ---------- Cigarette rendering ----------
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
      if (major) {
        const label = el("span", null, mm === ROD_MM ? "60" : String(mm));
        t.appendChild(label);
        if (mm === ROD_MM) t.appendChild(el("span", "lbl-long", "FILTER"));
      }
      g.appendChild(t);
    }
    g.appendChild(el("div", "marker"));
  }

  let shownMm = 0;
  function setBurn(mm, animateCounter) {
    const clamped = Math.min(mm, ROD_MM);
    cigArea.style.setProperty("--burn", (clamped / ROD_MM).toFixed(4));
    if (!animateCounter) {
      shownMm = mm;
      mmReadout.firstChild.nodeValue = String(mm);
      return;
    }
    const from = shownMm, to = mm, t0 = performance.now(), dur = 1300;
    const step = (now) => {
      const k = Math.min(1, (now - t0) / dur);
      const v = Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3)));
      mmReadout.firstChild.nodeValue = String(v);
      if (k < 1) requestAnimationFrame(step);
    };
    shownMm = mm;
    requestAnimationFrame(step);
    mmReadout.classList.remove("bump");
    void mmReadout.offsetWidth;
    mmReadout.classList.add("bump");
  }

  function setAsh(px) { cigArea.style.setProperty("--ash", px + "px"); }
  function dropAsh() {
    if (parseFloat(getComputedStyle(cigArea).getPropertyValue("--ash")) <= 0) return;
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
    return { x: r.left - a.left + r.width / 2, y: r.top - a.top - 6 };
  }

  function puff(opts = {}) {
    const p = emberPoint();
    const n = el("div", opts.ring ? "ring" : "puff");
    const rise = p.y + 40;
    n.style.left = p.x + rand(-4, 4) + "px";
    n.style.top = p.y + "px";
    n.style.setProperty("--dx", rand(-(opts.spread || 30), opts.spread || 30) + "px");
    n.style.setProperty("--dy", -rand(rise * 0.75, rise) + "px");
    n.style.setProperty("--t", (opts.t || rand(2.2, 3.2)) + "s");
    if (!opts.ring) n.style.setProperty("--s", (opts.size || rand(16, 30)) + "px");
    n.addEventListener("animationend", () => n.remove());
    smokeLayer.appendChild(n);
  }

  function smokeBurst(bracketId) {
    const plan = { 0: [1, 0], 1: [3, 0], 2: [7, 0], 3: [14, 0], 4: [8, 6] }[bracketId] || [2, 0];
    const big = bracketId >= 3;
    for (let i = 0; i < plan[0]; i++) {
      setTimeout(() => puff({ size: big ? rand(36, 70) : rand(20, 38), spread: big ? 60 : 35 }), i * 90);
    }
    for (let i = 0; i < plan[1]; i++) {
      setTimeout(() => puff({ ring: true, spread: 26, t: rand(2.8, 3.6) }), 300 + i * 380);
    }
  }

  let idleTimer = null;
  function startIdleSmoke() {
    stopIdleSmoke();
    idleTimer = setInterval(() => {
      if (cig.classList.contains("lit") && !cig.classList.contains("out")) {
        puff({ size: rand(10, 18), spread: 22, t: rand(3, 4) });
      }
    }, 650);
  }
  function stopIdleSmoke() { clearInterval(idleTimer); idleTimer = null; }

  function resetCig() {
    cig.classList.remove("lit", "out", "done");
    setAsh(0);
    setBurn(0, false);
    smokeLayer.innerHTML = "";
  }

  // ---------- Screens ----------
  const screens = ["start", "question", "reveal", "end"];
  function show(name) {
    screens.forEach((s) => ($(`screen-${s}`).hidden = s !== name));
  }

  // ---------- Game state ----------
  let game = null;
  let timer = null;
  let revealShownAt = 0;

  function newGame(mode, questions) {
    game = {
      mode,
      dateKey: todayKey(),
      questions,
      idx: 0,
      results: [],
      total: 0,
      locked: false,
    };
    resetCig();
    startIdleSmoke();
    renderQuestion();
  }

  function startDaily() {
    const rng = mulberry32(hashStr("cigillion:" + todayKey()));
    newGame("daily", pickPack(rng));
  }
  function startUnlimited() {
    newGame("unlimited", pickPack(Math.random));
  }

  function renderPips(container) {
    container.innerHTML = "";
    for (let i = 0; i < ROUND_SIZE; i++) {
      const r = game.results[i];
      const p = el("div", "pip");
      if (r) { p.classList.add("r-" + r.bracket.id); if (r.bracket.id === 0) p.textContent = "×"; }
      else if (i === game.idx) p.classList.add("current");
      container.appendChild(p);
    }
  }

  function renderQuestion() {
    const q = game.questions[game.idx];
    game.locked = false;
    game.wrong = [];
    renderPips($("pips"));
    $("q-count").textContent = `${game.idx + 1} / ${ROUND_SIZE}`;
    $("q-cat").textContent = q.cat;
    $("q-prompt").textContent = q.prompt;
    $("q-note").hidden = !q.note;
    $("q-note").textContent = q.note || "";
    $("feedback").textContent = "";
    $("wrong-list").innerHTML = "";
    const input = $("answer-input");
    input.value = "";
    show("question");
    setTimeout(() => input.focus(), 30);

    dropAsh();
    if (!cig.classList.contains("lit")) {
      cig.classList.add("lit");
      setTimeout(() => smokeBurst(1), 200);
    }
    startTimer();
  }

  function startTimer() {
    clearInterval(timer);
    const t0 = performance.now();
    const fill = $("timer-fill"), num = $("timer-num"), bar = fill.parentElement;
    bar.classList.remove("low");
    const tick = () => {
      const left = Math.max(0, QUESTION_TIME - (performance.now() - t0) / 1000);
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
    const q = game.questions[game.idx];
    const hit = matchAnswer(q, guess);
    if (hit) return finishQuestion(hit, "hit", guess);

    const form = $("answer-form");
    form.classList.remove("shake");
    void form.offsetWidth;
    form.classList.add("shake");
    $("feedback").textContent = "Not in our pack. Try another.";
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
    const result = { q, answer, bracket, how, typed, mm: bracket.mm };
    game.results.push(result);
    game.total += bracket.mm;

    renderReveal(result);
    smokeBurst(bracket.id);
    setBurn(game.total, true);
    if (bracket.mm > 0) setAsh(Math.min(30, 6 + bracket.mm * 1.6));
    if (game.total >= ROD_MM) cig.classList.add("done");
  }

  function renderReveal(r) {
    const q = r.q;
    renderPips($("pips-reveal"));
    $("q-count-reveal").textContent = `${game.idx + 1} / ${ROUND_SIZE}`;
    $("r-cat").textContent = q.cat;
    $("r-prompt").textContent = q.prompt;

    const card = $("result-card");
    card.className = "result-card r-" + r.bracket.id;
    $("r-badge").textContent = `${r.bracket.emoji} ${r.bracket.name}`;
    $("r-gain").textContent = r.mm ? `+${r.mm}mm smoked` : "+0mm";
    if (r.answer) {
      $("r-answer").textContent = `${r.answer.name}: ${r.answer.pct < 1 ? "under 1%" : "about " + fmtPct(r.answer.pct)} of players said this`;
    } else {
      $("r-answer").textContent = r.how === "skip" ? "You stubbed it out." : "Time's up. The ember went cold.";
    }

    // most common answers
    const sorted = q.answers.slice().sort((a, b) => b.pct - a.pct);
    const top = sorted.slice(0, 5);
    if (r.answer && !top.includes(r.answer) && r.answer.bracket.id < 4) top.push(r.answer);
    const max = sorted[0].pct;
    const list = $("r-common");
    list.innerHTML = "";
    top.forEach((a) => {
      const li = el("li", a === r.answer ? "mine" : "");
      const bar = el("span", "bar");
      li.appendChild(bar);
      li.appendChild(el("span", null, a.name));
      li.appendChild(el("span", "pct", fmtPct(a.pct)));
      list.appendChild(li);
      requestAnimationFrame(() => requestAnimationFrame(() => (bar.style.width = (a.pct / max) * 100 + "%")));
    });

    // rare answers
    const rare = shuffle(q.answers.filter((a) => a.bracket.id === 4 && a !== r.answer), Math.random).slice(0, 6);
    if (r.answer && r.answer.bracket.id === 4) rare.unshift(r.answer);
    const rl = $("r-rare");
    rl.innerHTML = "";
    rare.forEach((a) => rl.appendChild(el("li", a === r.answer ? "mine" : "", a.name)));
    rl.previousElementSibling.hidden = rare.length === 0;

    $("btn-next").textContent = game.idx === ROUND_SIZE - 1 ? "See the damage" : "Next drag";
    show("reveal");
    revealShownAt = performance.now();
    setTimeout(() => $("btn-next").focus(), 50);
  }

  function nextQuestion() {
    if (!game) return;
    if (game.idx < ROUND_SIZE - 1) {
      game.idx++;
      renderQuestion();
    } else {
      endGame();
    }
  }

  function verdict(mm) {
    if (mm >= ROD_MM) return "Smoked to the filter";
    if (mm >= 45) return "Down to the last drag";
    if (mm >= 30) return "Halfway to the butt";
    if (mm >= 15) return "A few good puffs";
    return "Barely lit";
  }

  function endGame() {
    stopIdleSmoke();
    setTimeout(() => cig.classList.add("out"), 600);
    dropAsh();

    const total = game.total;
    $("end-mode").textContent = game.mode === "daily" ? `Daily pack · ${prettyDate()}` : "Unlimited pack";
    $("end-verdict").textContent = verdict(total);
    $("end-mm").textContent = total;
    $("end-mm-label").textContent = total > ROD_MM ? `mm smoked · ${total - ROD_MM}mm into the filter` : "mm smoked";
    const fill = $("end-bar-fill");
    fill.style.width = "0";
    requestAnimationFrame(() => requestAnimationFrame(() => (fill.style.width = (Math.min(total, ROD_MM) / ROD_MM) * 82 + "%")));

    const recap = $("end-recap");
    recap.innerHTML = "";
    game.results.forEach((r) => {
      const li = el("li");
      li.appendChild(el("span", "pip r-" + r.bracket.id, r.bracket.id === 0 ? "×" : ""));
      const mid = el("span");
      mid.appendChild(el("div", "rq", r.q.prompt));
      mid.appendChild(el("div", "ra", r.answer ? r.answer.name : r.how === "skip" ? "Stubbed out" : "Went out"));
      li.appendChild(mid);
      li.appendChild(el("span", "rmm", `+${r.mm}mm`));
      recap.appendChild(li);
    });
    $("share-note").textContent = "";

    // stats
    const s = loadStore();
    s.played = (s.played || 0) + 1;
    s.filters = (s.filters || 0) + (total >= ROD_MM ? 1 : 0);
    s.best = Math.max(s.best || 0, total);
    s.totalMm = (s.totalMm || 0) + total;
    s.smokeRings = (s.smokeRings || 0) + game.results.filter((r) => r.bracket.id === 4).length;
    if (game.mode === "daily" && (!s.daily || s.daily.date !== game.dateKey)) {
      s.daily = { date: game.dateKey, mm: total, emojis: game.results.map((r) => r.bracket.emoji).join("") };
    }
    saveStore(s);

    show("end");
  }

  function shareText() {
    const head = game.mode === "daily" ? `CIGILLION · ${prettyDate()}` : "CIGILLION · Unlimited";
    const line = `🚬 ${game.total}/${ROD_MM}mm · ${verdict(game.total)}`;
    const grid = game.results.map((r) => r.bracket.emoji).join("");
    const url = /^https?:/.test(location.href) ? "\n" + location.href.split("#")[0] : "";
    return `${head}\n${line}\n${grid}${url}`;
  }

  async function share() {
    const text = shareText();
    const note = $("share-note");
    try {
      await navigator.clipboard.writeText(text);
      note.textContent = "Copied. Go pass it round.";
    } catch {
      const ta = el("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); note.textContent = "Copied. Go pass it round."; }
      catch { note.textContent = text; }
      ta.remove();
    }
  }

  function goHome() {
    clearInterval(timer);
    stopIdleSmoke();
    game = null;
    resetCig();
    renderStart();
    show("start");
  }

  function renderStart() {
    $("start-date").textContent = `Daily pack · ${prettyDate()}`;
    const s = loadStore();
    const note = $("daily-done-note");
    if (s.daily && s.daily.date === todayKey()) {
      note.hidden = false;
      note.textContent = `You smoked ${s.daily.mm}mm on today's pack ${s.daily.emojis}. You can play it again, but your first go is the one that counts.`;
    } else {
      note.hidden = true;
    }
  }

  function renderStats() {
    const s = loadStore();
    const grid = $("stats-grid");
    grid.innerHTML = "";
    const items = [
      [s.played || 0, "Packs smoked"],
      [s.filters || 0, "To the filter"],
      [(s.best || 0) + "mm", "Best burn"],
      [s.smokeRings || 0, "Smoke rings"],
    ];
    items.forEach(([v, label]) => {
      const d = el("div", "stat");
      d.appendChild(el("b", null, String(v)));
      d.appendChild(el("span", null, label));
      grid.appendChild(d);
    });
  }

  // ---------- Wire up ----------
  $("btn-daily").addEventListener("click", startDaily);
  $("btn-unlimited").addEventListener("click", startUnlimited);
  $("answer-form").addEventListener("submit", (e) => {
    e.preventDefault();
    submitGuess($("answer-input").value);
  });
  $("btn-skip").addEventListener("click", () => finishQuestion(null, "skip"));
  $("btn-next").addEventListener("click", nextQuestion);
  $("btn-share").addEventListener("click", share);
  $("btn-replay").addEventListener("click", () => newGame(game.mode, game.questions));
  $("btn-new").addEventListener("click", startUnlimited);
  $("home-link").addEventListener("click", goHome);
  $("btn-help").addEventListener("click", () => $("modal-help").showModal());
  $("btn-stats").addEventListener("click", () => { renderStats(); $("modal-stats").showModal(); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !$("screen-reveal").hidden && performance.now() - revealShownAt > 350
        && document.activeElement !== $("btn-next")) {
      nextQuestion();
    }
  });

  buildGauge();
  resetCig();
  renderStart();
  show("start");

  // First visit: show the rules
  const s = loadStore();
  if (!s.seenHelp) {
    s.seenHelp = true;
    saveStore(s);
    setTimeout(() => $("modal-help").showModal(), 400);
  }

  // Exposed for quick console testing
  window.cigillion = { matchAnswer: (qid, text) => {
    const q = BANK.find((x) => x.id === qid);
    const a = q && matchAnswer(q, text);
    return a ? `${a.name} (${a.pct}%, ${a.bracket.name})` : null;
  }, bank: BANK };
})();
