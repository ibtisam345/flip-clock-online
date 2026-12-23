const Sessions = (() => {
  const KEY = "flipclock-sessions", DAYS = "flipclock-keepdays";
  const get = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (_) { return d; } };
  const set = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };
  const keepDays = () => get(DAYS, 7);
  function all() {                       // also removes expired sessions
    const list = get(KEY, []), cutoff = Date.now() - keepDays() * 86400000;
    const kept = list.filter(s => s.end >= cutoff);
    if (kept.length !== list.length) set(KEY, kept);
    return kept;
  }
  return {
    get, set, all, keepDays,
    setKeepDays(n) { set(DAYS, n); all(); },
    add(type, ms, end = Date.now()) {
      if (ms < 60000) return false;      // ignore anything under 1 minute
      set(KEY, [...all(), { id: end + "-" + Math.random().toString(36).slice(2), type, end, secs: Math.round(ms / 1000) }]);
      return true;
    },
    remove(id) { set(KEY, all().filter(s => s.id !== id)); },
    clear() { set(KEY, []); }
  };
})();