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
  const POMO = { focus: 25, short: 5, long: 15, every: 4, autoStart: true };   // minutes; edit freely
  const PHASE_NAME = { focus: "Focus", short: "Short break", long: "Long break" };
  const pomo = { active: false, running: false, phase: "focus", round: 1,
                 remaining: POMO.focus * 60000, endAt: 0 };

  const pomoBtn     = document.getElementById("pomoToggle");
  const pomoButtons = document.getElementById("pomoButtons");
  const pomoLabel   = document.getElementById("pomoLabel");
  const startBtn    = document.getElementById("pomoStart");
  const startLabel  = document.getElementById("pomoStartLabel");
  const resetBtn    = document.getElementById("pomoReset");
  const skipBtn     = document.getElementById("pomoSkip");
  const baseTitle   = document.title;

  const p2 = n => String(n).padStart(2, "0");
  const phaseMs = ph => POMO[ph] * 60000;

  /* sound: the audio context is created from a button press so browsers allow it */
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
      o.type = "sine"; o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, t0 + off);
      g.gain.exponentialRampToValueAtTime(0.25, t0 + off + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + off + 0.2);
      o.connect(g).connect(audioCtx.destination);
      o.start(t0 + off); o.stop(t0 + off + 0.22);
    });
  }

  function labelText() {
    return pomo.phase === "focus"
      ? "Focus · " + pomo.round + " of " + POMO.every
      : PHASE_NAME[pomo.phase];
  }
  function syncPomoUi() {
    startLabel.textContent = pomo.running ? "Pause"
      : (pomo.remaining < phaseMs(pomo.phase) ? "Resume" : "Start");
    root.dataset.phase = pomo.phase === "focus" ? "focus" : "break";
    pomoLabel.textContent = labelText();
  }

  function advance() {
    if (pomo.phase === "focus") {
      pomo.phase = (pomo.round % POMO.every === 0) ? "long" : "short";
    } else {
      pomo.round = pomo.phase === "long" ? 1 : pomo.round + 1;
      pomo.phase = "focus";
    }
    pomo.remaining = phaseMs(pomo.phase);
  }

  function phaseDone() {
    beep();
    try { if (navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch (_) {}
    const finished = pomo.phase;
    advance();
    if (POMO.autoStart) { pomo.running = true; pomo.endAt = Date.now() + pomo.remaining; }
    else pomo.running = false;
    status.textContent = finished === "focus" ? "Focus session done. Time for a break."
                                              : "Break over. Back to focus.";
    syncPomoUi();
  }

  function renderPomo() {
    if (pomo.running) {
      pomo.remaining = pomo.endAt - Date.now();
      if (pomo.remaining <= 0) phaseDone();
    }
    const secs = Math.max(0, Math.ceil(pomo.remaining / 1000));
    const mm = p2(Math.floor(secs / 60)), ss = p2(secs % 60);
    const animate = !document.hidden;
    cards.h.set(mm, animate);
    cards.m.set(ss, animate);
    document.title = mm + ":" + ss + " · " + PHASE_NAME[pomo.phase];
    clock.setAttribute("aria-label", PHASE_NAME[pomo.phase] + " " + mm + ":" + ss);
  }

  function setPomo(on) {
    if (on === pomo.active) return;
    if (!on && pomo.running) {                       // leaving pauses the timer
      pomo.remaining = Math.max(0, pomo.endAt - Date.now());
      pomo.running = false;
    }
    pomo.active = on;
    if (on) { root.dataset.mode = "pomo"; ensureAudio(); }
    else { delete root.dataset.mode; delete root.dataset.phase; document.title = baseTitle; }
    pomoBtn.setAttribute("aria-pressed", String(on));
    pomoButtons.hidden = !on;
    pomoLabel.hidden = !on;
    formatBtn.disabled = on;
    cards.h.reset(); cards.m.reset(); cards.s.reset();   // no stray flips when switching
    if (on) { syncPomoUi(); renderPomo(); } else render();
  }

  pomoBtn.addEventListener("click", () => setPomo(!pomo.active));

  startBtn.addEventListener("click", () => {
    ensureAudio();
    if (pomo.running) {
      pomo.remaining = Math.max(0, pomo.endAt - Date.now());
      pomo.running = false;
    } else {
      pomo.endAt = Date.now() + pomo.remaining;
      pomo.running = true;
    }
    status.textContent = "";
    syncPomoUi(); renderPomo();
  });
  resetBtn.addEventListener("click", () => {
    pomo.running = false;
    pomo.remaining = phaseMs(pomo.phase);
    status.textContent = "";
    syncPomoUi(); renderPomo();
  });
  skipBtn.addEventListener("click", () => {
    advance();
    if (pomo.running) pomo.endAt = Date.now() + pomo.remaining;
    status.textContent = "";
    syncPomoUi(); renderPomo();
  });

  /* shortcuts: P = Pomodoro, C = change theme, Space = start/pause */
  addEventListener("keydown", e => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    const k = e.key.toLowerCase();
    if (k === "p") pomoBtn.click();
    else if (k === "c") themeBtn.click();
    else if (e.code === "Space" && pomo.active && document.activeElement === document.body) {
      e.preventDefault(); startBtn.click();
    }
  });

  /* ---------- time ---------- */
  const pad = n => String(n).padStart(2, "0");
  let first = true;

  function render() {
    if (pomo.active) {renderPomo(); return;}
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