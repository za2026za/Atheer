/* متابعة التلاوة: مطابقة النص المسموع بموضعه في المصحف، وتقدير موضع القارئ بين النتائج.
   منقول من تطبيق أثير (QuranText.kt و Follower.kt) بالقيم نفسها. نص المصحف: مشروع تنزيل (tanzil.net). */
"use strict";
(function (root) {
  const PAGES = 604, N = 3, BUCKET = 6, MAX_HITS = 40, NEAR_BACK = 40, NEAR_FORWARD = 160, NEAR_COVERAGE = 0.34;

  const DIACRITICS = /[ؐ-ًؚ-ٰٟۖ-ۭـ]/g;
  const ALEFS = /[أإآا]/g;
  const NON_ARABIC = /[^ء-ي ]/g;
  /** توحيد الكتابة: حذف التشكيل وتوحيد الألفات والياء والتاء المربوطة والهمزات. */
  function normalize(text) {
    let t = text.replace(/ٱ/g, "ا").replace(DIACRITICS, "").replace(ALEFS, "ا");
    t = t.replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/ؤ/g, "و").replace(/ئ/g, "ي").replace(/ء/g, "");
    t = t.replace(NON_ARABIC, " ");
    return t.trim().split(/\s+/).filter(Boolean);
  }
  const BASMALA = normalize("بسم الله الرحمن الرحيم");
  const floorDiv = (a, b) => Math.floor(a / b);

  class QuranText {
    /** clean: نص simple-clean من تنزيل (سورة|آية|نص)، meta: صفحات المدينة والأجزاء وأسماء السور. */
    constructor(clean, meta) {
      this.ayat = []; this.pageStarts = meta.pages; this.juzStarts = meta.juz; this.suraNames = meta.suras.map((s) => s.name);
      const vocab = new Map(), words = [], wordAyah = [];
      let ayahNo = -1;
      for (const line of clean.split("\n")) {
        const p = line.split("|");
        if (p.length < 3 || !/^\d/.test(p[0])) continue;
        ayahNo++;
        const s = +p[0], a = +p[1];
        this.ayat.push([s, a]);
        let w = normalize(p.slice(2).join("|"));
        // البسملة في أول السور (عدا الفاتحة والتوبة) ليست من الآية الأولى
        if (a === 1 && s !== 1 && s !== 9 && w.slice(0, 4).join(" ") === BASMALA.join(" ")) w = w.slice(4);
        for (const x of w) {
          let id = vocab.get(x); if (id === undefined) { id = vocab.size; vocab.set(x, id); }
          words.push(id); wordAyah.push(ayahNo);
        }
      }
      if (this.ayat.length !== 6236) throw new Error("نص المصحف غير مكتمل");
      this.vocab = vocab; this.words = Int32Array.from(words); this.wordAyah = Int32Array.from(wordAyah);
      this.V = vocab.size + 1;
      this.ayahIndex = new Map(); this.ayat.forEach(([s, a], i) => this.ayahIndex.set(s * 1000 + a, i));
      // فهرس العبارات الثلاثية
      const map = new Map();
      for (let i = 0; i + N <= words.length; i++) {
        const k = this.tri(words[i], words[i + 1], words[i + 2]);
        const arr = map.get(k); if (arr) arr.push(i); else map.set(k, [i]);
      }
      this.trigrams = map;
    }
    get wordCount() { return this.words.length; }
    tri(a, b, c) { return a < 0 || b < 0 || c < 0 ? -1 : (a * this.V + b) * this.V + c; }
    indexOf(s, a) { const i = this.ayahIndex.get(s * 1000 + a); return i === undefined ? -1 : i; }
    ayahIndexOfWord(w) { return this.wordAyah[Math.min(Math.max(w, 0), this.wordAyah.length - 1)]; }
    firstWordOfAyah(ai) { let lo = 0, hi = this.wordAyah.length; while (lo < hi) { const m = (lo + hi) >> 1; if (this.wordAyah[m] < ai) lo = m + 1; else hi = m; } return lo; }
    static cmp(p, s, a) { return p[0] !== s ? p[0] - s : p[1] - a; }
    pageOf(s, a) { let lo = 0, hi = this.pageStarts.length; while (lo < hi) { const m = (lo + hi) >> 1; if (QuranText.cmp(this.pageStarts[m], s, a) <= 0) lo = m + 1; else hi = m; } return Math.min(Math.max(lo, 1), PAGES); }
    juzOf(s, a) { let j = 1; this.juzStarts.forEach((p, i) => { if (QuranText.cmp(p, s, a) <= 0) j = i + 1; }); return j; }
    pageStartAyah(page) { const p = this.pageStarts[Math.min(Math.max(page, 1), PAGES) - 1]; return this.indexOf(p[0], p[1]); }

    /** يبحث عن النص المسموع في المصحف؛ null إن لم يكن قرآنًا أو لم يكفِ. near: موضع الكلمة الحالي (أو -1). */
    locate(transcript, near = -1) {
      const q = normalize(transcript).map((x) => { const v = this.vocab.get(x); return v === undefined ? -1 : v; });
      if (q.length < N) return null;
      if (near >= 0) { const r = this.locateNear(q, near); if (r) return r; }
      const votes = new Map();
      for (let j = 0; j + N <= q.length; j++) {
        const hits = this.trigrams.get(this.tri(q[j], q[j + 1], q[j + 2])); if (!hits || hits.length > MAX_HITS) continue;
        const w = 1 / Math.sqrt(hits.length);
        for (const i of hits) { const b = floorDiv(i - j, BUCKET); votes.set(b, (votes.get(b) || 0) + w); }
      }
      let bestK = null, bestV = -1; for (const [k, v] of votes) if (v > bestV) { bestV = v; bestK = k; }
      if (bestK === null) return null;
      let last = -1;
      for (let j = 0; j + N <= q.length; j++) {
        const hits = this.trigrams.get(this.tri(q[j], q[j + 1], q[j + 2])); if (!hits) continue;
        for (const i of hits) if (floorDiv(i - j, BUCKET) === bestK) last = i + N - 1;
      }
      if (last < 0) return null;
      const total = Math.max(q.length - N + 1, 1);
      return this.loc(last, bestV, bestV / total, q.length);
    }
    locateNear(q, near) {
      const lo = near - NEAR_BACK, hi = near + NEAR_FORWARD, votes = new Map();
      for (let j = 0; j + N <= q.length; j++) {
        const hits = this.trigrams.get(this.tri(q[j], q[j + 1], q[j + 2])); if (!hits) continue;
        for (const i of hits) if (i >= lo && i <= hi) { const b = floorDiv(i - j, BUCKET); votes.set(b, (votes.get(b) || 0) + 1); }
      }
      let bestK = null, bestV = -1; for (const [k, v] of votes) if (v > bestV) { bestV = v; bestK = k; }
      if (bestK === null) return null;
      const total = Math.max(q.length - N + 1, 1), coverage = bestV / total;
      if (bestV < 2 || coverage < NEAR_COVERAGE) return null;
      let last = -1, lastQ = -1;
      for (let j = 0; j + N <= q.length; j++) {
        const hits = this.trigrams.get(this.tri(q[j], q[j + 1], q[j + 2])); if (!hits) continue;
        for (const i of hits) if (i >= lo && i <= hi && floorDiv(i - j, BUCKET) === bestK && i + N - 1 >= last) { last = i + N - 1; lastQ = j + N - 1; }
      }
      if (last < 0) return null;
      // كلمات بعد آخر عبارة متطابقة: كلمةً كلمة، مع تجاوز كلمة واحدة أخطأ فيها التعرّف
      let k = lastQ + 1;
      while (k < q.length && last + 1 < this.words.length) {
        if (q[k] === this.words[last + 1]) { last++; k++; }
        else if (k + 1 < q.length && q[k + 1] === this.words[last + 1]) k++;
        else break;
      }
      return this.loc(last, bestV, coverage, q.length);
    }
    loc(word, score, coverage, n) {
      const ai = this.wordAyah[word], [s, a] = this.ayat[ai];
      return { wordIndex: word, ayahIndex: ai, sura: s, aya: a, page: this.pageOf(s, a), score, coverage, words: n };
    }
  }

  const C = {
    MIN_COVERAGE: 0.3, MIN_SCORE: 1.5, MISSES: 3, NOT_RECITATION_MS: 12000, FORWARD: 400, BACK: 40, AGREE: 60,
    DEFAULT_PACE: 1.0, MIN_PACE: 0.5, MAX_PACE: 2.2, PACE_SPAN_MS: 14000, PACE_MIN_S: 3.5,
    // المتصفح أبطأ في التعرّف من التطبيق، فنسمح بتقدير أطول بين النتائج
    MAX_AHEAD_MS: 6000, BEHIND_LIMIT: 3,
  };

  /** يقبل النتائج المتسقة ويرفض القفزات المفردة. */
  class Tracker {
    constructor() { this.reset(); }
    reset() { this.current = -1; this.candidate = -1; this.misses = 0; this.firstMissAt = 0; this.jumped = false; this.lastStatus = "listening"; }
    get position() { return this.current; }
    accept(text, loc, at) {
      const valid = loc && loc.coverage >= C.MIN_COVERAGE && loc.score >= C.MIN_SCORE;
      if (!valid) {
        if (this.misses === 0) this.firstMissAt = at;
        this.misses++;
        if (this.misses >= C.MISSES && at - this.firstMissAt >= C.NOT_RECITATION_MS && this.lastStatus !== "not") {
          this.candidate = -1; this.lastStatus = "not"; return { status: "not" };
        }
        return null;
      }
      this.misses = 0;
      const pos = loc.wordIndex, d = pos - this.current;
      let ok;
      if (this.current < 0) ok = true;
      else if (d >= -C.BACK && d <= C.FORWARD) ok = true;
      else if (this.candidate >= 0 && Math.abs(pos - this.candidate) <= C.AGREE) ok = true;
      else { this.candidate = pos; ok = false; }
      if (!ok) return null;
      this.jumped = this.current >= 0 && !(d >= -C.BACK && d <= C.FORWARD);
      this.candidate = -1;
      this.current = this.current >= 0 && pos < this.current && this.current - pos <= C.BACK ? this.current : pos;
      this.lastStatus = "following";
      return { status: "following" };
    }
  }

  /** الآية المعروضة: المواضع المؤكَّدة مع تقدير سرعة القراءة، فتنتقل إلى الآية التالية في وقتها. الوقت بساعة الصوت (م.ث). */
  class Cursor {
    constructor() { this.tracker = new Tracker(); this.reset(); }
    reset() { this.tracker.reset(); this.anchors = []; this.stalled = false; this.shown = -1; this.behind = 0; this.status = "listening"; }
    resume() { this.anchors = []; this.stalled = false; this.behind = 0; }
    get position() { return this.tracker.position; }
    get following() { return this.status === "following"; }
    heard(text, loc, at) {
      const r = this.tracker.accept(text, loc, at); if (!r) return null;
      if (r.status !== "following") { this.anchors = []; this.status = r.status; return { status: r.status }; }
      const word = this.tracker.position, prev = this.anchors[this.anchors.length - 1];
      if (this.tracker.jumped || (prev && word < prev[0])) this.anchors = [];
      this.stalled = !!prev && this.anchors.length > 0 && word === prev[0];
      this.anchors.push([word, at]);
      while (this.anchors.length > 2 && at - this.anchors[0][1] > C.PACE_SPAN_MS) this.anchors.shift();
      const recognized = text.ayahIndexOfWord(word), before = this.shown;
      if (this.shown < 0 || this.tracker.jumped || recognized > this.shown || recognized < this.shown - 1) { this.shown = recognized; this.behind = 0; }
      else if (recognized === this.shown - 1) { if (++this.behind >= C.BEHIND_LIMIT) { this.shown = recognized; this.behind = 0; } }
      else this.behind = 0;
      const changed = this.shown !== before || this.status !== "following";
      this.status = "following";
      return changed ? this.state(text) : null;
    }
    advance(text, now) {
      if (this.status !== "following" || this.shown < 0 || this.stalled || !this.anchors.length) return null;
      const [word, at] = this.anchors[this.anchors.length - 1];
      const elapsed = Math.min(Math.max(now - at, 0), C.MAX_AHEAD_MS);
      const predicted = Math.min(word + Math.floor(this.pace() * elapsed / 1000), text.wordCount - 1);
      const anchored = text.ayahIndexOfWord(word);
      const target = Math.min(text.ayahIndexOfWord(predicted), anchored + 1);
      if (target <= this.shown || text.ayat[target][0] !== text.ayat[anchored][0]) return null;
      this.shown = target; return this.state(text);
    }
    pace() {
      if (!this.anchors.length) return C.DEFAULT_PACE;
      const f = this.anchors[0], l = this.anchors[this.anchors.length - 1];
      const s = (l[1] - f[1]) / 1000, w = l[0] - f[0];
      if (s < C.PACE_MIN_S || w <= 0) return C.DEFAULT_PACE;
      return Math.min(Math.max(w / s, C.MIN_PACE), C.MAX_PACE);
    }
    state(text) { const [s, a] = text.ayat[this.shown]; return { status: "following", ayah: this.shown, sura: s, aya: a, page: text.pageOf(s, a) }; }
  }

  root.AtheerFollow = { QuranText, Tracker, Cursor, normalize, PAGES, C };
  if (typeof module !== "undefined") module.exports = root.AtheerFollow;
})(typeof self !== "undefined" ? self : globalThis);
