/* تبويب المصحف: صفحات مصحف المدينة (خطوط مجمّع الملك فهد QPC V2 من quran.foundation)،
   وتتبّع الآية المتلوّة بمحرك التعرّف داخل المتصفح. */
"use strict";

const MODEL_URL = "https://huggingface.co/Deviocorp/taib-quran-ggml/resolve/main/ggml-tiny-quran-q5_1.bin";
const MODEL_SHA256 = "af8dfdd73c60b32e4e6d72e98e095e33fbeb04b9d39508580d051aa28202c646";
const MODEL_MB = 32;
const PAGE_FONT = (p) => `https://verses.quran.foundation/fonts/quran/hafs/v2/woff2/p${p}.woff2`;
const RATE16 = 16000;
const FOLLOW_WINDOW_S = 8, SEARCH_WINDOW_S = 12, MIN_WINDOW_S = 6, FOLLOW_STEP_S = 2, SEARCH_STEP_S = 3;
const ar = (n) => String(n).replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[d]);

const M = {
  text: null, layout: null, loading: null,
  page: Math.min(Math.max(store.get("mushafPage", 1), 1), 604),
  auto: true,
  status: "off",           // off | nomodel | download | engine | idle | listening | following | not | unsupported | error
  progress: 0,
  hl: -1,                  // فهرس الآية المظلّلة
  hlPage: 0,
  worker: null, workerReady: false, busy: false, epoch: 0,
  tap: null, ring: new Float32Array(RATE16 * 20), ringPos: 0, ringFill: 0, fresh: 0, audioMs: 0, resAcc: 0, resSum: 0, resCnt: 0,
  cursor: null, active: false, rendered: new Set(), fonts: new Map(), width: 0,
};
const canFollow = canFx && typeof WebAssembly === "object" && !!(window.AudioWorkletNode) && !!(window.crypto && crypto.subtle);

/* ===== البيانات ===== */
function loadData() {
  if (M.loading) return M.loading;
  M.loading = Promise.all([
    fetch("quran/simple-clean.txt").then((r) => r.text()),
    fetch("quran/meta.json").then((r) => r.json()),
    fetch("quran/layout_v2.json").then((r) => r.json()),
  ]).then(([clean, meta, layout]) => {
    M.text = new AtheerFollow.QuranText(clean, meta);
    M.layout = layout;
    M.cursor = new AtheerFollow.Cursor();
    buildPages();
    mushafRender();
  }).catch(() => { M.loading = null; $("mStatus").textContent = "تعذّر تحميل بيانات المصحف، تأكد من الاتصال"; });
  return M.loading;
}

/* ===== النموذج: يُنزَّل مرة ويُحفظ في المتصفح ===== */
async function cachedModel() {
  try { const c = await caches.open("atheer-model"); const r = await c.match(MODEL_URL); return r ? await r.arrayBuffer() : null; } catch (e) { return null; }
}
async function hasModel() { try { const c = await caches.open("atheer-model"); return !!(await c.match(MODEL_URL)); } catch (e) { return false; } }
async function sha256(buf) { const h = await crypto.subtle.digest("SHA-256", buf); return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join(""); }

async function downloadModel() {
  if (M.status === "download") return;
  M.status = "download"; M.progress = 0; mushafRender();
  try {
    const r = await fetch(MODEL_URL);
    if (!r.ok) throw new Error("http " + r.status);
    const total = +r.headers.get("content-length") || MODEL_MB * 1e6;
    const reader = r.body.getReader(); const parts = []; let got = 0;
    for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; M.progress = got / total; mushafRender(); }
    const buf = new Uint8Array(got); let o = 0; for (const p of parts) { buf.set(p, o); o += p.length; }
    if ((await sha256(buf)) !== MODEL_SHA256) throw new Error("sha");
    try { const c = await caches.open("atheer-model"); await c.put(MODEL_URL, new Response(buf, { headers: { "content-type": "application/octet-stream" } })); } catch (e) {}
    toast("نُزّل محرك التعرّف");
    M.status = "idle"; await startEngine(buf.buffer); updateActive();
  } catch (e) {
    M.status = "nomodel"; toast("تعذّر تنزيل المحرك، تأكد من الاتصال ثم أعد المحاولة"); mushafRender();
  }
}

async function deleteModel() {
  try { await caches.delete("atheer-model"); } catch (e) {}
  if (M.worker) { M.worker.terminate(); M.worker = null; M.workerReady = false; }
  M.status = "nomodel"; mushafRender(); toast("حُذف محرك التعرّف من المتصفح");
}

function startEngine(buf) {
  return new Promise((resolve) => {
    if (M.workerReady) return resolve(true);
    M.status = "engine"; mushafRender();
    const w = new Worker("asr/asr-worker.js");
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === "ready") { M.worker = w; M.workerReady = m.ok; M.status = m.ok ? "idle" : "error"; mushafRender(); resolve(m.ok); }
      else if (m.type === "text") onText(m);
      else if (m.type === "error") { M.busy = false; if (!M.workerReady) { M.status = "error"; mushafRender(); resolve(false); } }
    };
    w.onerror = () => { M.status = "error"; mushafRender(); resolve(false); };
    w.postMessage({ type: "init", model: buf }, [buf]);
  });
}

async function ensureEngine() {
  if (M.workerReady || M.status === "engine" || M.status === "download") return;
  const buf = await cachedModel();
  if (!buf) { M.status = "nomodel"; mushafRender(); return; }
  await startEngine(buf);
}

/* ===== التقاط الصوت (قبل المؤثرات) وتحويله إلى 16 كيلوهرتز ===== */
async function ensureTap() {
  if (M.tap) return true;
  if (!ensureGraph()) return false;
  try {
    await FX.ctx.audioWorklet.addModule("asr/tap-worklet.js");
    const node = new AudioWorkletNode(FX.ctx, "atheer-tap", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    const mute = FX.ctx.createGain(); mute.gain.value = 0;
    FX.src.connect(node); node.connect(mute); mute.connect(FX.ctx.destination);
    node.port.onmessage = (e) => onPcm(e.data);
    M.tap = node; return true;
  } catch (e) { return false; }
}
function onPcm(block) {
  if (!M.active) return;
  const step = FX.ctx.sampleRate / RATE16;
  for (let i = 0; i < block.length; i++) {
    M.resSum += block[i]; M.resCnt++; M.resAcc += 1;
    if (M.resAcc >= step) {
      M.resAcc -= step;
      M.ring[M.ringPos] = M.resSum / M.resCnt; M.resSum = 0; M.resCnt = 0;
      M.ringPos = (M.ringPos + 1) % M.ring.length;
      if (M.ringFill < M.ring.length) M.ringFill++;
      M.fresh++;
    }
  }
  M.audioMs += block.length / FX.ctx.sampleRate * 1000;
  pump();
}
function clearAudio() { M.ringFill = 0; M.fresh = 0; M.epoch++; M.resAcc = M.resSum = M.resCnt = 0; }

function pump() {
  if (!M.workerReady || M.busy || !M.active) return;
  const following = M.cursor && M.cursor.following;
  const step = (following ? FOLLOW_STEP_S : SEARCH_STEP_S) * RATE16;
  if (M.ringFill < MIN_WINDOW_S * RATE16 || M.fresh < step) return;
  const n = Math.min(M.ringFill, (following ? FOLLOW_WINDOW_S : SEARCH_WINDOW_S) * RATE16);
  const out = new Float32Array(n), L = M.ring.length;
  for (let i = 0; i < n; i++) out[i] = M.ring[(M.ringPos - n + i + L) % L];
  M.fresh = 0; M.busy = true;
  M.worker.postMessage({ type: "run", samples: out, at: M.audioMs, epoch: M.epoch }, [out.buffer]);
}

function onText(m) {
  M.busy = false;
  if (m.epoch === M.epoch && M.active && M.cursor) {
    const loc = M.text.locate(m.text, M.cursor.position);
    const r = M.cursor.heard(M.text, loc, m.at);
    if (r) applyFollow(r);
  }
  pump();
}

function applyFollow(r) {
  if (r.status === "not") { M.status = "not"; mushafRender(); return; }
  M.status = "following";
  setHighlight(r.ayah, r.page);
  if (M.auto) goToHighlight();
  mushafRender();
}

setInterval(() => {
  if (!M.active || !M.cursor) return;
  const r = M.cursor.advance(M.text, M.audioMs);
  if (r) applyFollow(r);
}, 200);

/* المتابعة تعمل فقط والمصحف ظاهر، والبث يعمل على محطة قرآن */
async function updateActive() {
  const visible = !$("tabMushaf").classList.contains("hidden");
  const quran = STATIONS[S.station].quran !== false;
  const want = visible && quran && S.kind === "playing" && canFollow && !!M.text;
  if (!visible || !quran || !canFollow) { setActive(false); mushafRender(); return; }
  if (!want) { setActive(false); if (M.workerReady || M.status === "idle") M.status = "idle"; mushafRender(); return; }
  await ensureEngine();
  if (!M.workerReady) { setActive(false); return; }
  if (!(await ensureTap())) { M.status = "unsupported"; setActive(false); mushafRender(); return; }
  if (!M.active) {
    M.cursor.resume(); clearAudio();
    M.status = M.cursor.following ? "following" : "listening";
  }
  setActive(true); mushafRender();
}
function setActive(on) { M.active = on; if (M.tap) M.tap.port.postMessage({ on }); }

function mushafStationChanged() {
  if (M.cursor) M.cursor.reset();
  clearAudio(); setHighlight(-1, 0);
  if (M.status === "following" || M.status === "not") M.status = "listening";
  M.auto = true;
  updateActive();
}

/* ===== الصفحات ===== */
let io = null;
function buildPages() {
  const box = $("pages"); box.innerHTML = "";
  M.rendered.clear();
  M.width = box.clientWidth || 360;
  const est = Math.round(M.width * 1.62);
  for (let p = 1; p <= 604; p++) {
    const d = document.createElement("div");
    d.className = "pg"; d.dataset.p = p; d.style.minHeight = est + "px";
    d.setAttribute("aria-label", "صفحة " + ar(p));
    box.appendChild(d);
  }
  if (io) io.disconnect();
  io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) renderPage(+e.target.dataset.p); }), { root: document.querySelector("main"), rootMargin: "1500px 0px" });
  box.querySelectorAll(".pg").forEach((d) => io.observe(d));
  scrollToPage(M.page, false);
}

function loadFont(p) {
  if (M.fonts.has(p)) return M.fonts.get(p);
  const f = new FontFace("qpc" + p, `url(${PAGE_FONT(p)}) format("woff2")`, { display: "block" });
  const pr = f.load().then((ff) => { document.fonts.add(ff); return true; }).catch(() => { M.fonts.delete(p); return false; });
  M.fonts.set(p, pr); return pr;
}

const measureCtx = document.createElement("canvas").getContext("2d");
async function renderPage(p) {
  if (M.rendered.has(p) || !M.layout) return;
  M.rendered.add(p);
  const el = document.querySelector(`.pg[data-p="${p}"]`); if (!el) return;
  el.innerHTML = `<div class="pg-wait">جاري تحميل الصفحة ${ar(p)}…</div>`;
  const ok = await loadFont(p);
  if (!ok) { M.rendered.delete(p); el.innerHTML = `<div class="pg-wait">تعذّر تحميل الصفحة، تأكد من الاتصال</div>`; return; }
  const lines = M.layout[p - 1];
  const W = el.clientWidth, pad = Math.max(10, W * 0.03), inner = W - 2 * pad;
  measureCtx.font = `100px qpc${p}`;
  const widths = lines.map((l) => (l && l.w ? l.w.reduce((s, w) => s + measureCtx.measureText(w[0]).width, 0) : 0));
  const widest = Math.max(...widths, 1);
  const fontPx = 100 * inner * 0.97 / widest;
  const lineH = fontPx * 1.7;
  const html = [];
  lines.forEach((l, i) => {
    if (!l) { html.push(`<div class="ln" style="height:${lineH}px"></div>`); return; }
    if (l.h) { html.push(`<div class="ln hd" style="height:${lineH}px"><span style="font-size:${Math.min(fontPx * 0.72, lineH * 0.42)}px">سورة ${M.text.suraNames[l.h - 1]}</span></div>`); return; }
    if (l.b) { html.push(`<div class="ln bs" style="height:${lineH}px;font-size:${Math.min(fontPx * 0.8, lineH * 0.46)}px">بِسْمِ ٱللَّهِ ٱلرَّحْمَـٰنِ ٱلرَّحِيمِ</div>`); return; }
    const short = widths[i] < widest * 0.86 || l.w.length < 2;
    const words = l.w.map((w) => `<span class="w" data-a="${w[1]}">${w[0]}</span>`).join("");
    html.push(`<div class="ln wl${short ? " short" : ""}" style="height:${lineH}px;font-family:qpc${p};font-size:${fontPx}px;--gap:${fontPx * 0.12}px"><i class="band"></i>${words}</div>`);
  });
  el.style.minHeight = "";
  el.style.setProperty("--pad", pad + "px");
  el.innerHTML = html.join("") + `<div class="pg-no">${ar(p)}</div>`;
  if (M.hlPage === p) paintHighlight();
}

function setHighlight(ayah, page) {
  const old = M.hlPage;
  M.hl = ayah; M.hlPage = page;
  if (old && old !== page) clearHighlight(old);
  paintHighlight();
}
function clearHighlight(p) {
  const el = document.querySelector(`.pg[data-p="${p}"]`); if (!el) return;
  el.querySelectorAll(".w.hl").forEach((s) => s.classList.remove("hl"));
  el.querySelectorAll(".band").forEach((b) => (b.style.width = "0"));
}
/** شريط تظليل متصل في كل سطر من أول كلمة في الآية إلى آخرها. */
function paintHighlight() {
  if (!M.hlPage) return;
  const el = document.querySelector(`.pg[data-p="${M.hlPage}"]`); if (!el) return;
  el.querySelectorAll(".wl").forEach((ln) => {
    const band = ln.querySelector(".band"); let lo = Infinity, hi = -Infinity;
    ln.querySelectorAll(".w").forEach((s) => {
      const on = +s.dataset.a === M.hl; s.classList.toggle("hl", on);
      if (on) { lo = Math.min(lo, s.offsetLeft); hi = Math.max(hi, s.offsetLeft + s.offsetWidth); }
    });
    if (hi > lo) { band.style.left = lo - 4 + "px"; band.style.width = hi - lo + 8 + "px"; } else band.style.width = "0";
  });
}

const mainEl = () => document.querySelector("main");
function scrollToPage(p, smooth) {
  const el = document.querySelector(`.pg[data-p="${p}"]`); if (!el) return;
  programmatic(); mainEl().scrollTo({ top: el.offsetTop - $("followBar").offsetHeight - 8, behavior: smooth ? "smooth" : "auto" });
}
function goToHighlight() {
  const el = document.querySelector(`.pg[data-p="${M.hlPage}"]`); if (!el) return;
  const line = el.querySelector(".w.hl");
  const top = line ? line.parentElement.offsetTop + el.offsetTop : el.offsetTop;
  const m = mainEl();
  if (!line) { renderPage(M.hlPage).then(() => { if (M.auto) goToHighlight(); }); }
  programmatic(); m.scrollTo({ top: Math.max(0, top - m.clientHeight * 0.3), behavior: Math.abs(m.scrollTop - top) < m.clientHeight * 2 ? "smooth" : "auto" });
}
let progUntil = 0;
function programmatic() { progUntil = Date.now() + 900; }

/* المستمع يمرّر بنفسه: تتوقف المتابعة التلقائية حتى يضغط «العودة إلى التلاوة» */
["wheel", "touchmove", "keydown"].forEach((t) => document.addEventListener(t, (e) => {
  if ($("tabMushaf").classList.contains("hidden")) return;
  if (t === "keydown" && !["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(e.key)) return;
  if (M.auto && M.status === "following") { M.auto = false; mushafRender(); }
}, { passive: true }));

function currentPageFromScroll() {
  const m = mainEl(), mid = m.scrollTop + m.clientHeight * 0.45;
  const pages = $("pages").children; let lo = 0, hi = pages.length - 1;
  while (lo < hi) { const k = (lo + hi + 1) >> 1; if (pages[k].offsetTop <= mid) lo = k; else hi = k - 1; }
  return lo + 1;
}
let scrollRaf = 0;
document.querySelector("main").addEventListener("scroll", () => {
  if ($("tabMushaf").classList.contains("hidden") || !M.layout) return;
  cancelAnimationFrame(scrollRaf);
  scrollRaf = requestAnimationFrame(() => {
    const p = currentPageFromScroll();
    if (p !== M.page) { M.page = p; store.set("mushafPage", p); mushafRender(); }
  });
});
window.addEventListener("resize", () => {
  if (!M.layout) return;
  const w = $("pages").clientWidth; if (Math.abs(w - M.width) < 8) return;
  const keep = M.page; buildPages(); scrollToPage(keep, false);
});

/* ===== شريط المتابعة ===== */
function mushafRender() {
  const tab = $("tabMushaf"); if (!tab) return;
  const quran = STATIONS[S.station].quran !== false;
  $("mNotQuran").classList.toggle("hidden", quran);
  $("mBody").classList.toggle("hidden", !quran);
  if (!quran) return;
  let msg, dot = "muted", btn = null;
  if (!canFollow) msg = "متصفحك لا يدعم تتبّع الآية، ويمكنك تصفّح المصحف";
  else switch (M.status) {
    case "nomodel": msg = `لتتبّع الآية نزّل محرك التعرّف مرة واحدة (${ar(MODEL_MB)} م.ب)`; btn = ["تنزيل المحرك", downloadModel]; break;
    case "download": msg = `جاري تنزيل محرك التعرّف ${ar(Math.round(M.progress * 100))}٪`; break;
    case "engine": msg = "جاري تجهيز محرك التعرّف…"; break;
    case "error": msg = "تعذّر تشغيل محرك التعرّف في هذا المتصفح"; dot = "danger"; break;
    case "unsupported": msg = "متصفحك لا يسمح بتحليل صوت البث"; dot = "danger"; break;
    case "following": msg = M.auto ? "يتابع التلاوة" : "تتصفّح بنفسك"; dot = "brand"; if (!M.auto) btn = ["العودة إلى التلاوة", () => { M.auto = true; goToHighlight(); mushafRender(); }]; break;
    case "not": msg = "البث الآن ليس تلاوة"; break;
    case "listening": msg = "يستمع ليتعرّف على موضع التلاوة…"; dot = "brand"; break;
    default: msg = S.kind === "playing" ? "يستمع ليتعرّف على موضع التلاوة…" : "شغّل محطة لتتبُّع التلاوة في الصفحة";
  }
  $("mStatus").textContent = msg;
  $("mDot").dataset.c = dot;
  $("mDot").classList.toggle("pulse", M.active && M.status === "listening");
  const b = $("mAction"); b.classList.toggle("hidden", !btn);
  if (btn) { b.textContent = btn[0]; b.onclick = btn[1]; }
  if (M.text) {
    const ai = M.hlPage === M.page && M.hl >= 0 ? M.hl : M.text.pageStartAyah(M.page);
    const [s, a] = M.text.ayat[ai];
    $("mWhere").textContent = `صفحة ${ar(M.page)} · ${M.text.suraNames[s - 1]} · الجزء ${ar(M.text.juzOf(s, a))}`;
  } else $("mWhere").textContent = "جاري تحميل المصحف…";
  renderEngineCard();
}

let modelKnown = null;
async function refreshModelKnown() { modelKnown = canFollow ? await hasModel() : false; renderEngineCard(); }
function renderEngineCard() {
  const b = $("engBtn"), sub = $("engSub"); if (!b) return;
  if (!canFollow) { sub.textContent = "متصفحك لا يدعم تتبّع الآية، ويمكنك تصفّح المصحف"; b.classList.add("hidden"); return; }
  b.classList.remove("hidden");
  if (M.status === "download") { sub.textContent = `جاري التنزيل ${ar(Math.round(M.progress * 100))}٪`; b.disabled = true; b.textContent = "جاري التنزيل…"; return; }
  b.disabled = false;
  const have = M.workerReady || modelKnown;
  sub.textContent = have ? "محرك التعرّف محفوظ في هذا المتصفح" : "محرك التعرّف يُنزَّل مرة واحدة (٣٢ م.ب) ويُحفظ في المتصفح";
  b.textContent = have ? "حذف محرك التعرّف" : "تنزيل محرك التعرّف";
  b.onclick = have ? () => { if (confirm("حذف محرك التعرّف من المتصفح؟ يمكنك تنزيله لاحقًا.")) deleteModel().then(refreshModelKnown); }
                   : () => downloadModel().then(refreshModelKnown);
}
refreshModelKnown();

function showMushaf() {
  if (!M.text) loadData().then(() => { scrollToPage(M.page, false); updateActive(); });
  else updateActive();
  if (canFollow && M.status === "off") hasModel().then((h) => { if (!h) { M.status = "nomodel"; mushafRender(); } else ensureEngine().then(updateActive); });
  mushafRender();
}

/* ===== ربط ===== */
$("mPrev").onclick = () => { M.auto = false; scrollToPage(Math.max(1, M.page - 1), true); mushafRender(); };
$("mNext").onclick = () => { M.auto = false; scrollToPage(Math.min(604, M.page + 1), true); mushafRender(); };
$("pages").addEventListener("click", () => {
  document.body.classList.toggle("reading");
  if (document.body.classList.contains("reading")) toast("اضغط على الصفحة للرجوع");
  if (M.hlPage) setTimeout(paintHighlight, 50);
});
document.querySelectorAll("#mNotQuran [data-st]").forEach((b) => b.onclick = () => selectStation(+b.dataset.st));
