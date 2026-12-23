(() => {
  "use strict";
  const root = document.documentElement;
  const clock = document.getElementById("clock");
  const controls = document.getElementById("controls");
  const status = document.getElementById("status");
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

  /* ---------- flip cards ---------- */
  function makeCard(extraClass, withMeridiem) {
    const el = document.createElement("div");
    el.className = "card" + (extraClass ? " " + extraClass : "");
    el.setAttribute("aria-hidden", "true");
    el.innerHTML =
      '<div class="half top"><span></span></div>' +
      '<div class="half bottom"><span></span></div>' +
      '<div class="half top flap"><span></span></div>' +
      '<div class="half bottom flap"><span></span></div>' +
      (withMeridiem ? '<div class="meridiem"></div>' : "");
    const q = s => el.querySelectorAll(s);
    const card = {
      el, value: null,
      staticTop: q(".top:not(.flap) span")[0],
      staticBottom: q(".bottom:not(.flap) span")[0],
      flapTop: q(".top.flap span")[0],
      flapBottom: q(".bottom.flap span")[0],
      meridiem: el.querySelector(".meridiem")
    };
    const flapBottomEl = q(".bottom.flap")[0];
    let timer = null;

    function cleanup() {
      clearTimeout(timer);
      timer = null;
      flapBottomEl.removeEventListener("animationend", onEnd);
    }
    function finish() {
      cleanup();
      card.staticBottom.textContent = card.value;
      el.classList.remove("flipping");
    }
    function onEnd(e) {
      if (e.target === flapBottomEl && e.animationName === "rise") finish();
    }

    card.reset = () => { cleanup(); card.value = null; el.classList.remove("flipping"); };

    card.set = (val, animate) => {
      if (val === card.value) return;
      const old = card.value;
      card.value = val;
      cleanup();
      if (!animate || old === null || reduceMotion.matches) {
        card.staticTop.textContent = card.staticBottom.textContent = val;
        el.classList.remove("flipping");
        return;
      }
      el.classList.remove("flipping");        // restart cleanly if mid-flip
      card.staticBottom.textContent = old;
      void el.offsetWidth;
      card.staticTop.textContent = val;
      card.flapTop.textContent = old;
      card.flapBottom.textContent = val;
      el.classList.add("flipping");
      flapBottomEl.addEventListener("animationend", onEnd);
      timer = setTimeout(finish, 900);        // safety net if animationend never fires
    };
    return card;
  }

  const cards = { h: makeCard("", true), m: makeCard("", false), s: makeCard("sec", false) };
  clock.append(cards.h.el, cards.m.el, cards.s.el);

  /* ---------- keep digits inside the card whatever font is available ---------- */
  function fitFont() {
    try {
      const ctx = document.createElement("canvas").getContext("2d");
      if (!ctx) return;
      ctx.font = "700 100px " + getComputedStyle(clock).fontFamily;
      let widest = 0;
      for (let i = 0; i < 10; i++) widest = Math.max(widest, ctx.measureText(i + "" + i).width);
      const em = widest / 100 + 0.04;          // two glyphs plus the 0.04em (--ls) gap between them
      if (em <= 0) return;
      const fit = Math.min(1, (0.90 * 0.94) / (0.84 * em));
      root.style.setProperty("--fit", fit.toFixed(3));
    } catch (_) {}
  }
  fitFont();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitFont);

  /* ---------- format toggle (HH:MM / HH:MM:SS) ---------- */
  const formatBtn = document.getElementById("format");
  const formatLabel = document.getElementById("formatLabel");
  let format = "hms";
  try { if (localStorage.getItem("flipclock-format") === "hm") format = "hm"; } catch (_) {}

  function applyFormat(next, fromUser) {
    format = next;
    root.dataset.format = next;
    formatLabel.textContent = next === "hms" ? "HH:MM:SS" : "HH:MM";
    formatBtn.setAttribute("aria-label", "Time format, currently " + formatLabel.textContent + ". Press to switch.");
    cards.s.reset();                         // seconds start instantly, no stale flip
    if (next === "hms" && fromUser) {
      cards.s.el.classList.remove("appear");
      void cards.s.el.offsetWidth;
      cards.s.el.classList.add("appear");
    }
    render();
    if (fromUser) { try { localStorage.setItem("flipclock-format", next); } catch (_) {} }
  }
  formatBtn.addEventListener("click", () => applyFormat(format === "hms" ? "hm" : "hms", true));


  /* ---------- themes ---------- */
  const THEMES = [
    ["classic", "Classic"], ["amber", "Amber"], ["green", "Matrix"],
    ["red", "Night red"], ["blue", "Ice"], ["violet", "Violet"]
  ];
  const themeBtn = document.getElementById("theme");
  const themeLabel = document.getElementById("themeLabel");
  let themeIdx = 0;
  try {
    const i = THEMES.findIndex(t => t[0] === localStorage.getItem("flipclock-theme"));
    if (i >= 0) themeIdx = i;
  } catch (_) {}

  function applyTheme(i, fromUser) {
    themeIdx = i;
    root.dataset.theme = THEMES[i][0];
    themeLabel.textContent = "Theme: " + THEMES[i][1];
    if (fromUser) { try { localStorage.setItem("flipclock-theme", THEMES[i][0]); } catch (_) {} }
  }
  themeBtn.addEventListener("click", () => applyTheme((themeIdx + 1) % THEMES.length, true));
  applyTheme(themeIdx, false);

  /* ---------- Pomodoro ---------- */
  /* ---------- Pomodoro ---------- */
  const POMO = { focus: 25, short: 5, long: 15, every: 4, ...Sessions.get("flipclock-pomo", {}) };
  const PHASE_NAME = { focus: "Focus", short: "Short break", long: "Long break" };
  const phaseMs = ph => POMO[ph] * 60000;
  const pomo = { running: false, phase: "focus", round: 1,
                 total: phaseMs("focus"), remaining: phaseMs("focus"), endAt: 0 };
  const up = Sessions.get("flipclock-up", { acc: 0, startAt: 0 });   // survives reload
  const DAY_CAP = 86399000;                                          // 23:59:59
  let mode = "clock";

  const $ = id => document.getElementById(id);
  const pomoBtn = $("pomoToggle"), upBtn = $("upToggle"), pomoButtons = $("pomoButtons"),
        pomoLabel = $("pomoLabel"), startBtn = $("pomoStart"), startLabel = $("pomoStartLabel"),
        resetBtn = $("pomoReset"), skipBtn = $("pomoSkip"), timesBtn = $("pomoTimes"),
        settings = $("pomoSettings");
  const baseTitle = document.title;
  const p2 = n => String(n).padStart(2, "0");

  let audioCtx = null;
  function ensureAudio() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === "suspended") audioCtx.resume();
    } catch (_) {}
  }
  function beep() {
    if (!audioCtx) return;
    const t0 = audioCtx.currentTime;
    [0, 0.25, 0.5].forEach(off => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.25, t0 + off);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + off + 0.2);
      o.connect(g).connect(audioCtx.destination);
      o.start(t0 + off); o.stop(t0 + off + 0.22);
    });
  }

  const upMs = () => Math.min(DAY_CAP, up.acc + (up.startAt ? Date.now() - up.startAt : 0));
  const saveUp = () => Sessions.set("flipclock-up", up);

  function syncUi() {
    const isUp = mode === "up";
    const running = isUp ? !!up.startAt : pomo.running;
    const started = isUp ? up.acc > 0 : pomo.remaining < pomo.total;
    startLabel.textContent = running ? "Pause" : started ? "Resume" : "Start";
    resetBtn.textContent = isUp ? "Save and reset" : "Reset";
    skipBtn.hidden = timesBtn.hidden = isUp;
    if (mode === "pomo") root.dataset.phase = pomo.phase === "focus" ? "focus" : "break";
    else delete root.dataset.phase;
    pomoLabel.textContent = isUp ? "Count up"
      : pomo.phase === "focus" ? "Focus · " + pomo.round + " of " + POMO.every
      : PHASE_NAME[pomo.phase];
  }

  function logFocus(end) {
    if (pomo.phase === "focus") Sessions.add("focus", pomo.total - Math.max(0, pomo.remaining), end);
  }
  function loadPhase() { pomo.total = pomo.remaining = phaseMs(pomo.phase); }
  function advance() {
    if (pomo.phase === "focus") {
      pomo.phase = pomo.round >= POMO.every ? "long" : "short";
    } else {
      pomo.round = pomo.phase === "long" ? 1 : pomo.round + 1;
      pomo.phase = "focus";
    }
    loadPhase();
  }
  function phaseDone() {
    beep();
    try { if (navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch (_) {}
    pomo.remaining = 0;
    logFocus(pomo.endAt);
    status.textContent = pomo.phase === "focus" ? "Focus session saved. Time for a break."
                                                : "Break over. Back to focus.";
    advance();
    pomo.endAt = Date.now() + pomo.remaining;   // next phase starts by itself
    syncUi();
  }

  function show(mm, ss, hh) {
    const animate = !document.hidden;
    const parts = hh === undefined ? [mm, ss] : [hh, mm, ss];
    [cards.h, cards.m, cards.s].forEach((c, i) => { if (parts[i] !== undefined) c.set(parts[i], animate); });
    document.title = parts.join(":") + " · " + pomoLabel.textContent;
    clock.setAttribute("aria-label", pomoLabel.textContent + " " + parts.join(":"));
  }
  function renderPomo() {
    if (pomo.running) {
      pomo.remaining = pomo.endAt - Date.now();
      if (pomo.remaining <= 0) phaseDone();
    }
    const secs = Math.max(0, Math.ceil(pomo.remaining / 1000));
    show(p2(Math.floor(secs / 60)), p2(secs % 60));
  }
  function finishUp(end) {
    const saved = Sessions.add("countup", upMs(), end);
    up.acc = up.startAt = 0;
    saveUp();
    status.textContent = saved ? "Session saved." : "Not saved: under 1 minute.";
    syncUi();
  }
  function renderUp() {
    if (up.startAt && upMs() >= DAY_CAP) finishUp(up.startAt + DAY_CAP - up.acc);
    const s = Math.floor(upMs() / 1000);
    show(p2(Math.floor(s / 60) % 60), p2(s % 60), p2(Math.floor(s / 3600)));
  }

  function setMode(next) {
    if (mode === "pomo" && pomo.running) {          // leaving pauses Pomodoro
      pomo.remaining = Math.max(0, pomo.endAt - Date.now());
      pomo.running = false;
    }
    mode = next;
    if (mode === "clock") { delete root.dataset.mode; document.title = baseTitle; }
    else { root.dataset.mode = mode; ensureAudio(); }
    pomoBtn.setAttribute("aria-pressed", String(mode === "pomo"));
    upBtn.setAttribute("aria-pressed", String(mode === "up"));
    pomoButtons.hidden = pomoLabel.hidden = mode === "clock";
    settings.hidden = true;
    formatBtn.disabled = mode !== "clock";
    cards.h.reset(); cards.m.reset(); cards.s.reset();
    status.textContent = "";
    syncUi(); render();
  }
  pomoBtn.addEventListener("click", () => setMode(mode === "pomo" ? "clock" : "pomo"));
  upBtn.addEventListener("click", () => setMode(mode === "up" ? "clock" : "up"));
  $("stats").addEventListener("click", () => window.open("stats.html", "_blank"));

  startBtn.addEventListener("click", () => {
    ensureAudio();
    status.textContent = "";
    if (mode === "up") {
      if (up.startAt) { up.acc = upMs(); up.startAt = 0; }
      else up.startAt = Date.now();
      saveUp();
    } else if (pomo.running) {
      pomo.remaining = Math.max(0, pomo.endAt - Date.now());
      pomo.running = false;
    } else {
      pomo.endAt = Date.now() + pomo.remaining;
      pomo.running = true;
    }
    syncUi(); render();
  });
  function endPhase(skip) {
    if (pomo.running) pomo.remaining = pomo.endAt - Date.now();
    logFocus();
    if (skip) advance(); else { pomo.running = false; loadPhase(); }
    if (pomo.running) pomo.endAt = Date.now() + pomo.remaining;
    status.textContent = "";
    syncUi(); render();
  }
  resetBtn.addEventListener("click", () => {
    if (mode === "up") { finishUp(); render(); } else endPhase(false);
  });
  skipBtn.addEventListener("click", () => endPhase(true));

  timesBtn.addEventListener("click", () => { settings.hidden = !settings.hidden; });
  ["focus", "short", "long", "every"].forEach(k => {
    const input = $("set-" + k);
    input.value = POMO[k];
    input.addEventListener("change", () => {
      POMO[k] = Math.min(+input.max, Math.max(1, Math.round(+input.value) || 1));
      input.value = POMO[k];
      Sessions.set("flipclock-pomo", POMO);
      if (!pomo.running && pomo.remaining === pomo.total) loadPhase();
      syncUi(); render();
    });
  });

  addEventListener("keydown", e => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.target.tagName === "INPUT") return;
    const k = e.key.toLowerCase();
    if (k === "p") pomoBtn.click();
    else if (k === "u") upBtn.click();
    else if (k === "c") themeBtn.click();
    else if (e.code === "Space" && mode !== "clock" && document.activeElement === document.body) {
      e.preventDefault(); startBtn.click();
    }
  });

  /* ---------- time ---------- */
  const pad = n => String(n).padStart(2, "0");
  let first = true;

  function render() {
    if (mode === "pomo") return renderPomo();
    if (mode === "up") return renderUp();
    const d = new Date();
    const h24 = d.getHours();
    const h12 = h24 % 12 || 12;
    const animate = !first && !document.hidden;
    cards.h.set(pad(h12), animate);
    cards.m.set(pad(d.getMinutes()), animate);
    if (format === "hms") cards.s.set(pad(d.getSeconds()), animate);
    const mer = h24 < 12 ? "AM" : "PM";
    if (cards.h.meridiem.textContent !== mer) cards.h.meridiem.textContent = mer;
    const label = h12 + ":" + pad(d.getMinutes()) + " " + mer;
    if (clock.getAttribute("aria-label") !== label) clock.setAttribute("aria-label", label);
    first = false;
  }
  let tickTimer;
  function loop() {
    clearTimeout(tickTimer);
    render();
    tickTimer = setTimeout(loop, 1000 - (Date.now() % 1000) + 8);   // stay aligned to the second
  }
  applyFormat(format, false);
  loop();
  document.addEventListener("visibilitychange", () => { if (!document.hidden) loop(); });

  /* ---------- hide controls and cursor when idle ---------- */
  let idleTimer;
  let idleAtPress = false;
  const wakeUi = () => {
    document.body.classList.remove("idle");
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => document.body.classList.add("idle"), 4000);
  };
  ["mousemove", "pointerdown", "touchstart", "keydown"].forEach(t =>
    addEventListener(t, wakeUi, { passive: true }));
  // the first tap on a hidden control only reveals the controls
  addEventListener("pointerdown", () => { idleAtPress = document.body.classList.contains("idle"); }, true);
  addEventListener("click", e => {
    if (idleAtPress && controls.contains(e.target)) { e.preventDefault(); e.stopPropagation(); }
    idleAtPress = false;
  }, true);
  // A clicked or tapped button keeps focus, and :focus-within would then keep the
  // controls on screen forever. Drop focus after pointer clicks (keyboard users,
  // whose clicks have detail 0, keep theirs).
  controls.addEventListener("click", e => {
    const btn = e.target.closest && e.target.closest("button");
    if (btn && e.detail > 0) btn.blur();
  });
  wakeUi();

  /* ---------- full screen ---------- */
  const fullBtn = document.getElementById("full");
  const fullLabel = document.getElementById("fullLabel");
  const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
  const canFs = !!(root.requestFullscreen || root.webkitRequestFullscreen);
  const notes = [];

  function fsUi() {
    const on = !!fsEl();
    fullBtn.setAttribute("aria-pressed", String(on));
    fullLabel.textContent = on ? "Exit full screen" : "Full screen";
  }
  if (!canFs) {
    fullBtn.disabled = true;
    notes.push("Full screen isn’t available in this browser.");
  } else {
    fullBtn.addEventListener("click", async () => {
      try {
        if (fsEl()) await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
        else await (root.requestFullscreen || root.webkitRequestFullscreen).call(root);
      } catch (_) {
        status.textContent = "Couldn’t switch to full screen. Your browser may have blocked it.";
      }
    });
    document.addEventListener("fullscreenchange", fsUi);
    document.addEventListener("webkitfullscreenchange", fsUi);
  }

  /* ---------- Wake Lock ---------- */
  const wakeBtn = document.getElementById("wake");
  const wakeLabel = document.getElementById("wakeLabel");
  let sentinel = null;
  let wanted = false;
  let busy = false;

  function wakeState() {
    const on = !!sentinel;
    wakeBtn.setAttribute("aria-pressed", String(on));
    wakeLabel.textContent = on ? "Screen stays on" : "Keep screen on";
  }
  async function acquire() {
    if (busy || sentinel) return;
    busy = true;
    try {
      const s = await navigator.wakeLock.request("screen");
      sentinel = s;
      s.addEventListener("release", () => { if (sentinel === s) sentinel = null; wakeState(); });
      status.textContent = "The screen will stay on while this page is open.";
    } catch (_) {
      sentinel = null;
      wanted = false;
      status.textContent = "Couldn’t keep the screen on. Battery saver or browser settings may be blocking it.";
    }
    busy = false;
    wakeState();
  }
  async function release() {
    wanted = false;
    const s = sentinel;
    sentinel = null;
    try { if (s) await s.release(); } catch (_) {}
    status.textContent = "The screen can turn off normally again.";
    wakeState();
  }
  if (!("wakeLock" in navigator)) {
    wakeBtn.disabled = true;
    notes.push(window.isSecureContext
      ? "This browser doesn’t support keeping the screen on."
      : "Keeping the screen on needs a secure page (https or localhost).");
  } else {
    wakeBtn.addEventListener("click", () => {
      if (busy) return;
      if (sentinel) release(); else { wanted = true; acquire(); }
    });
    // browsers drop the lock when the tab is hidden; take it back on return
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && wanted && !sentinel) acquire();
    });
  }
    if (notes.length) status.textContent = notes.join(" ");

  /* ---------- keyboard shortcuts: F = full screen, T = format, S = stay screen on ---------- */
  addEventListener("keydown", e => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;   // leave Ctrl+T, Cmd+F etc. alone
    const k = e.key.toLowerCase();
    if (k === "f") fullBtn.click();
    else if (k === "t") formatBtn.click();
    else if (k === "s") wakeBtn.click();
  });
})();