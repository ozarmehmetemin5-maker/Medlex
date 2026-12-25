/* MedLex coach: spaced repetition and fading translation. Pure functions; no DOM, no storage.
 *
 * Scheduling is SM-2 with four buttons instead of grades 0-5:
 *   1 Tekrar = failed (0-2)  10 min, ease -0.20, repetitions restart
 *   2 Zor    = 3             about ivl*1.2, ease -0.15 (not while first learning)
 *   3 İyi    = 4             1 day, 6 days, then ivl*ease; ease unchanged
 *   4 Kolay  = 5             4 days, 9 days, then ivl*ease*1.3; ease +0.10
 * Late: overdue days, counted up to one extra interval, add half to İyi and all to Kolay.
 * Early: an interval grows only from the days that really passed, so repeating a card on
 * the same day neither inflates it nor counts as another repetition.
 */
(function (root) {
  "use strict";

  const MIN = 60e3, DAY = 864e5, AGAIN_MIN = 10, HARD_MIN = 60;
  const EASE_START = 2.5, EASE_MIN = 1.3, EASE_MAX = 3, IVL_MAX = 365, DUE_HOUR = 4;
  // "Known" = recalled on at least two different days and now trusted for 6+ days.
  // One success only shows short-term memory; waiting for 21 days would keep help on too long.
  const KNOWN_REPS = 2, KNOWN_IVL = 6;
  const CAT_ORDER = { term: 0, abbr: 1, phrase: 2 };
  const SPACING_BUDGET = 300000; // comparisons; keeps huge, near-identical decks fast

  const isNum = (x) => typeof x === "number" && Number.isFinite(x);
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const list = (x) => (Array.isArray(x) ? x.filter(Boolean) : []);
  const str = (x) => (x === null || x === undefined ? "" : String(x));
  const clock = (now) => (isNum(+now) && now ? +now : Date.now());
  const key = (t) => str(t).toLocaleLowerCase("en-US").replace(/\s+/g, " ").trim();

  function make(term, unit, now) {
    const time = clock(now), sentences = list(unit && unit.sentences);
    const s = sentences.find((x) => x.id === term.s) ||
      sentences.find((x) => position(term, plain(x.en)) >= 0) || {};
    return {
      k: key(term.t), t: str(term.t).trim(), cat: term.cat || "term", ipa: str(term.ipa),
      gen: str(term.gen), ctx: str(term.ctx), note: str(term.note),
      parts: list(term.parts).map((p) => (Array.isArray(p) ? p.slice() : p)),
      en: str(s.en), tr: str(s.tr), unit: str(unit && unit.id), unitTitle: str(unit && unit.title),
      added: time, ease: EASE_START, ivl: 0, reps: 0, lapses: 0, due: time, last: 0, known: false,
    };
  }

  /* ---------- scheduling ---------- */

  // Usable numbers from a card whose stored fields may be missing or corrupt.
  function state(card) {
    const c = card || {};
    const ivl = isNum(c.ivl) ? clamp(Math.round(c.ivl), 0, IVL_MAX) : 0;
    const guess = ivl >= KNOWN_IVL ? 2 : ivl >= 1 ? 1 : 0;
    return {
      ivl,
      ease: isNum(c.ease) && c.ease > 0 ? clamp(c.ease, EASE_MIN, EASE_MAX) : EASE_START,
      reps: isNum(c.reps) ? Math.max(0, Math.floor(c.reps)) : guess,
      lapses: isNum(c.lapses) ? Math.max(0, Math.floor(c.lapses)) : 0,
      last: isNum(c.last) && c.last > 0 ? c.last : 0,
      due: isNum(c.due) ? c.due : 0,
    };
  }

  // Calendar days, independent of daylight-saving changes.
  function dayNumber(ms) {
    const d = new Date(ms);
    return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY);
  }

  function dueAt(now, days) {
    const d = new Date(now);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, DUE_HOUR).getTime();
  }

  // The one source for grade() and preview(): days for Zor/İyi/Kolay; 0 for Zor = one-hour step.
  function plan(s, now) {
    const { ivl, ease, reps } = s;
    const trusted = s.last && s.last <= now + DAY; // otherwise assume the review is on time
    let elapsed = trusted ? Math.max(0, dayNumber(now) - dayNumber(s.last)) : Math.max(1, ivl);
    if (trusted && now < s.due) elapsed = Math.min(elapsed, Math.max(0, ivl - 1));
    const early = reps > 0 && elapsed < Math.max(1, ivl);

    let hard, good, easy;
    if (reps === 0) {
      [hard, good, easy] = [0, 1, 4];
    } else if (early) {
      hard = ivl;
      good = Math.max(1, ivl, Math.round(elapsed * ease));
      easy = Math.round(elapsed * ease * 1.3);
    } else {
      const late = Math.min(elapsed - ivl, ivl);
      hard = Math.round(ivl * 1.2);
      good = Math.max(ivl + 1, Math.round((ivl + late / 2) * ease));
      easy = Math.round((ivl + late) * ease * 1.3);
      if (reps === 1) [hard, good, easy] = [Math.max(3, hard), Math.max(6, good), Math.max(9, easy)];
    }
    // Strict Zor < İyi < Kolay, also at the cap.
    good = Math.min(good, IVL_MAX - 1);
    easy = clamp(easy, good + 1, IVL_MAX);
    hard = Math.min(hard, good - 1);
    return { hard, good, easy, early, counts: reps === 0 || elapsed >= 1 };
  }

  function grade(card, g, now) {
    const s = state(card), time = clock(now);
    const next = { ...card, ...s, known: !!card && card.known === true };
    if (![1, 2, 3, 4].includes(g)) return next;
    next.last = time;

    if (g === 1) {
      next.ivl = 0;
      next.reps = 0;
      next.lapses = s.lapses + (s.reps > 0 ? 1 : 0);
      next.ease = tidyEase(s.ease - 0.2);
      next.due = time + AGAIN_MIN * MIN;
      next.known = false; // the reader just showed otherwise
      return next;
    }

    const p = plan(s, time);
    next.ivl = [p.hard, p.good, p.easy][g - 2];
    if (g === 2 && s.reps > 0) next.ease = tidyEase(s.ease - 0.15);
    if (g === 4 && !p.early) next.ease = tidyEase(s.ease + 0.1);
    if (next.ivl > 0 && p.counts) next.reps = s.reps + 1;
    next.due = next.ivl > 0 ? dueAt(time, next.ivl) : time + HARD_MIN * MIN;
    return next;
  }

  const tidyEase = (e) => clamp(Math.round(e * 100) / 100, EASE_MIN, EASE_MAX);

  function preview(card, now) {
    const p = plan(state(card), clock(now));
    return [`${AGAIN_MIN} dk`, p.hard ? days(p.hard) : "1 saat", days(p.good), days(p.easy)];
  }

  function days(n) {
    if (n < 60) return `${n} gün`;
    if (n >= 365) return "1 yıl";
    return `${str(Math.round((n / 30.4) * 10) / 10).replace(".", ",")} ay`;
  }

  /* ---------- status and queue ---------- */

  const isNew = (s) => s.reps === 0 && !s.last;

  // New cards are not "due"; queue() adds them separately.
  function isDue(card, now) {
    if (!card || card.known === true) return false;
    const s = state(card), time = clock(now);
    if (isNew(s)) return false;
    return s.due <= time || s.due > dueAt(time, IVL_MAX + 1); // impossible date: ask now
  }

  function knows(card) {
    if (!card) return false;
    if (card.known === true) return true;
    const s = state(card);
    return s.reps >= KNOWN_REPS && s.ivl >= KNOWN_IVL;
  }

  function status(card, now) {
    if (card && card.known === true) return "Biliniyor";
    if (isNew(state(card))) return "Yeni";
    if (isDue(card, now)) return "Vadesi geldi";
    return knows(card) ? "Öğrenildi" : "Çalışılıyor";
  }

  function queue(cards, now, options) {
    const time = clock(now), wanted = options && options.newLimit;
    const newLimit = typeof wanted === "number" && wanted >= 0 ? Math.floor(wanted) : 10;
    const seen = new Set(), due = [], fresh = [];
    for (const card of list(cards)) {
      const k = key(card.k || card.t);
      if (!k || seen.has(k) || card.known === true) continue;
      seen.add(k);
      const item = { card, k, gen: key(card.gen) };
      if (isNew(state(card))) fresh.push(item);
      else if (isDue(card, time)) due.push(item);
    }
    const by = (f) => (a, b) => f(a.card) - f(b.card);
    due.sort(by((c) => state(c).due));
    fresh.sort(by((c) => (isNum(c.added) ? c.added : 0)));

    const budget = { left: SPACING_BUDGET };
    const first = spaceOut(due, null, budget);
    const second = spaceOut(fresh.slice(0, newLimit), first[first.length - 1], budget);
    return first.concat(second).map((x) => x.card);
  }

  // Forms of one term: same meaning (MCV / mean corpuscular volume), one inside the other
  // (anemia / iron deficiency anemia), or a long shared beginning (microcytic / microcytosis).
  function related(a, b) {
    if (a.gen && a.gen === b.gen) return true;
    const [short, long] = a.k.length <= b.k.length ? [a.k, b.k] : [b.k, a.k];
    if (` ${long} `.includes(` ${short} `)) return true;
    let same = 0;
    while (same < short.length && short[same] === long[same]) same++;
    return same >= 5 && same >= short.length * 0.6;
  }

  // Keeps the order, pulling a later card forward only when two related cards would touch.
  function spaceOut(items, before, budget) {
    const clash = (a, b) => !!a && !!b && budget.left-- > 0 && related(a, b);
    const rest = items.slice(), out = [];
    let prev = before;
    while (rest.length) {
      const i = rest.findIndex((x) => !clash(prev, x));
      if (i < 0) break;
      prev = rest.splice(i, 1)[0];
      out.push(prev);
    }
    // Only relatives of the last card are left: fit them into earlier gaps if possible.
    for (const x of rest) {
      let at = out.length;
      for (let i = out.length - 1; i >= 0; i--) {
        if (!clash(out[i], x) && !clash(i ? out[i - 1] : before, x)) { at = i; break; }
      }
      out.splice(at, 0, x);
    }
    return out;
  }

  /* ---------- coach: coverage, warm-up, fading translation ---------- */

  const plain = (x) => str(x).replace(/[\u2010-\u2015]/g, "-").replace(/\u2019/g, "'").replace(/\s+/g, " ");
  const isWordChar = (c) => !!c && /[\p{L}\p{N}]/u.test(c);

  // First whole-word position of any form of the term, or -1. Abbreviations keep their case.
  function position(term, text) {
    const exact = term.cat === "abbr";
    const hay = exact ? text : text.toLowerCase();
    let best = -1;
    for (const form of [term.t, ...list(term.forms)]) {
      const f = plain(form).trim(), needle = exact ? f : f.toLowerCase();
      if (!needle) continue;
      for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) {
        if (isWordChar(hay[i - 1]) || isWordChar(hay[i + needle.length])) continue;
        if (best < 0 || i < best) best = i;
        break;
      }
    }
    return best;
  }

  // The term's own card decides; a card saved under another surface form is the fallback.
  function knowsTerm(term, cardMap) {
    if (!cardMap || typeof cardMap.get !== "function") return false;
    const own = cardMap.get(key(term.t));
    return own ? knows(own) : list(term.forms).some((f) => knows(cardMap.get(key(f))));
  }

  function uniqueTerms(unit) {
    const seen = new Set();
    return list(unit && unit.terms).filter((t) => {
      const k = key(t.t);
      return k && !seen.has(k) && seen.add(k);
    });
  }

  // pct is rounded down: 100 only when every term is known.
  function coverage(unit, cardMap) {
    const terms = uniqueTerms(unit), unknown = terms.filter((t) => !knowsTerm(t, cardMap));
    const total = terms.length, known = total - unknown.length;
    return { known, total, pct: total ? Math.floor((known / total) * 100) : 0, unknown };
  }

  // Order: more sentences containing it, then term > abbr > phrase, then earliest in the text.
  function warmup(unit, cardMap, n) {
    const texts = list(unit && unit.sentences).map((s) => plain(s.en));
    const rank = (t) => (t.cat in CAT_ORDER ? CAT_ORDER[t.cat] : 3);
    return coverage(unit, cardMap).unknown
      .map((term) => {
        let count = 0, first = Infinity;
        texts.forEach((text, i) => {
          const at = position(term, text);
          if (at < 0) return;
          if (!count++) first = i * 1e5 + at;
        });
        return { term, count, first };
      })
      .sort((a, b) => b.count - a.count || rank(a.term) - rank(b.term) ||
        (a.first === b.first ? 0 : a.first - b.first))
      .slice(0, isNum(n) && n >= 0 ? Math.floor(n) : 6)
      .map((x) => x.term);
  }

  // A unit without any terms gives the coach nothing to judge by, so its Turkish stays visible.
  function needsHelp(sentence, unit, cardMap) {
    const terms = uniqueTerms(unit);
    if (!terms.length) return true;
    if (!sentence) return false;
    const text = plain(sentence.en);
    return terms.some((t) => !knowsTerm(t, cardMap) &&
      ((!!t.s && t.s === sentence.id) || position(t, text) >= 0));
  }

  /* ---------- Anki export ---------- */

  // Columns: term, meaning, IPA, word parts, note, English, Turkish, unit title.
  function tsv(cards) {
    const cell = (x) => {
      const v = str(x).replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029]+/g, " ").trim();
      return /"|^#/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; // Anki reads quotes and leading #
    };
    const rows = list(cards).filter((c) => key(c.t)).map((c) => {
      const gen = str(c.gen).trim(), ctx = str(c.ctx).trim();
      const meaning = gen && ctx && key(gen) !== key(ctx) ? `${gen} (metinde: ${ctx})` : gen || ctx;
      const parts = list(c.parts).map((p) => list(p).join(" = ")).filter(Boolean).join(" + ");
      return [c.t, meaning, c.ipa, parts, c.note, c.en, c.tr, c.unitTitle].map(cell).join("\t");
    });
    return ["#separator:tab", "#html:false", ...rows].join("\n") + "\n";
  }

  root.Srs = {
    key, make, grade, preview, isDue, status, queue, knows, coverage, warmup, needsHelp, tsv,
  };
})(window);
