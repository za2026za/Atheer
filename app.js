/* أثير القرآن والسنة — النسخة الإلكترونية (تطابق تطبيق أندرويد 2.18، بلا المصحف). */
"use strict";
const VERSION = "2.19";

const STATIONS = [
  { id: "quran", title: "قناة القرآن الكريم", tile: "قناة القرآن الكريم", origin: "من المسجد الحرام بمكة", icon: "kaaba",
    urls: [
      "https://cdn-globecast.akamaized.net/live/eds/saudi_quran/hls_roku/index.m3u8",
      "https://aloula-redirect.vercel.app/7/playlist.m3u8",
      "https://rtmp.moe.gov.sa/live/quran/playlist.m3u8",
      "https://cdnamd-hls-globecast.akamaized.net/live/ramdisk/saudi_quran/hls1/saudi_quran.m3u8",
    ] },
  { id: "saudiRadio", title: "إذاعة القرآن الكريم السعودية", tile: "إذاعة القرآن الكريم", origin: "الإذاعة السعودية الرسمية", icon: "radio",
    urls: ["https://live.kwikmotion.com/sbrksaquranradiolive/srpksaquranradio/playlist.m3u8"] },
  { id: "sunnah", quran: false, title: "قناة السنة النبوية", tile: "قناة السنة النبوية", origin: "من المسجد النبوي بالمدينة", icon: "dome",
    urls: [
      "https://cdn-globecast.akamaized.net/live/eds/saudi_sunnah/hls_roku/index.m3u8",
      "https://sbc-prod-dub-enc.edgenextcdn.net/out/v1/b09bbb8d9b684763be4211b088168de7/index.m3u8",
      "https://aloula-redirect.vercel.app/6/playlist.m3u8",
    ] },
];

/* ===== الإعدادات المحفوظة ===== */
const store = {
  get(k, d) { try { const v = localStorage.getItem("atheer." + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem("atheer." + k, JSON.stringify(v)); } catch (e) {} },
};
const $ = (id) => document.getElementById(id);
const S = {
  station: Math.min(Math.max(store.get("station", 0), 0), STATIONS.length - 1),
  volume: store.get("volume", 1),
  boost: store.get("boost", false),
  warm: store.get("warm", false),
  warmLvl: store.get("warmLvl", 2),
  echo: store.get("echo", false),
  keepAwake: store.get("keepAwake", true),
  font: store.get("font", 100),
  want: false,            // المستمع يريد التشغيل
  kind: "stopped",        // stopped | connecting | playing | error
  text: "متوقف",
  urlIndex: 0,
  sleepAt: 0, sleepMin: 0,
  recording: false, recStart: 0, lastRec: null,
};

/* ===== المشغّل ===== */
const el = new Audio();
el.crossOrigin = "anonymous";
el.preload = "none";
let hls = null, connectTimer = 0, stallTimer = 0;
const HLS_OK = window.Hls && Hls.isSupported();

function setStatus(kind, text) {
  const changed = kind !== S.kind; S.kind = kind; S.text = text; render();
  if (changed && typeof updateActive === "function") updateActive();
}

function stopEngine() {
  clearTimeout(connectTimer); clearTimeout(stallTimer);
  if (hls) { try { hls.destroy(); } catch (e) {} hls = null; }
  el.pause(); el.removeAttribute("src"); try { el.load(); } catch (e) {}
}

function connect(urlIndex) {
  const st = STATIONS[S.station];
  if (urlIndex >= st.urls.length) {
    S.want = false; stopEngine(); updateWake();
    setStatus("error", navigator.onLine ? "تعذّر الاتصال بالبث، جرّب إعادة الاتصال" : "لا يوجد اتصال بالإنترنت");
    return;
  }
  S.urlIndex = urlIndex;
  stopEngine();
  setStatus("connecting", urlIndex === 0 ? "جاري الاتصال…" : "تعذّر الاتصال، تجربة مصدر بديل");
  const url = st.urls[urlIndex];
  const next = () => { if (S.want && S.urlIndex === urlIndex) connect(urlIndex + 1); };
  connectTimer = setTimeout(next, 15000);
  if (HLS_OK) {
    hls = new Hls({ maxBufferLength: 30, backBufferLength: 30, liveDurationInfinity: true });
    hls.on(Hls.Events.ERROR, (_, d) => { if (d.fatal) next(); });
    hls.on(Hls.Events.MANIFEST_PARSED, () => { if (S.want) playEl(next); });
    hls.loadSource(url);
    hls.attachMedia(el);
  } else if (el.canPlayType("application/vnd.apple.mpegurl")) {
    el.src = url; el.load(); playEl(next);
  } else {
    setStatus("error", "هذا المتصفح لا يدعم البث المباشر"); S.want = false;
  }
}

function playEl(onFail) {
  const p = el.play();
  if (p) p.catch((e) => { if (e && e.name === "NotAllowedError") { S.want = false; setStatus("stopped", "اضغط تشغيل لبدء الاستماع"); } else onFail(); });
}

el.addEventListener("playing", () => {
  clearTimeout(connectTimer); clearTimeout(stallTimer);
  setStatus("playing", "البث يعمل الآن"); updateWake(); updateSession();
});
el.addEventListener("waiting", () => {
  if (!S.want) return;
  setStatus("connecting", "ضعف في الاتصال، جاري التحميل…");
  clearTimeout(stallTimer);
  stallTimer = setTimeout(() => { if (S.want && S.kind !== "playing") connect(S.urlIndex); }, 12000);
});
el.addEventListener("error", () => { if (S.want && !HLS_OK) connect(S.urlIndex + 1); });

function play() {
  if (!navigator.onLine) { toast("لا يوجد اتصال بالإنترنت"); setStatus("error", "لا يوجد اتصال بالإنترنت"); return; }
  S.want = true; resumeCtx(); connect(0);
}
function pause() { S.want = false; stopEngine(); setStatus("stopped", "متوقف مؤقتًا"); updateWake(); updateSession(); }
function stop() { S.want = false; stopEngine(); stopRecording(); setStatus("stopped", "متوقف"); updateWake(); updateSession(); }
function togglePlay() { S.want ? pause() : play(); }
function selectStation(i) {
  if (S.recording) stopRecording();
  S.station = i; store.set("station", i);
  if (S.want || S.kind !== "stopped") { S.want = true; resumeCtx(); connect(0); } else render();
  updateSession();
  if (typeof mushafStationChanged === "function") mushafStationChanged();
}

/* ===== المؤثرات (Web Audio) =====
   التفخيم منقول من «المصحف المعلّم» 1.92: رف منخفض 180 هرتز، ذروة 2800، رف عالٍ 9000، ضاغط هادئ، ثم كسب الخرج.
   الصدى رنين قاعة صناعي، والتعزيز كسب ×2.5 مع محدِّد. لا تُنشأ الشبكة إلا عند أول تفعيل، فيبقى الصوت الأصلي كما هو قبلها. */
const WARM_LV = { 1: { low: 4, mid: 1.5, hi: -1.5, out: 0.95 }, 2: { low: 7, mid: 2.5, hi: -2.5, out: 0.9 }, 3: { low: 10, mid: 3.5, hi: -3.5, out: 0.82 } };
const FX = { ctx: null, g: null, broken: false };
const canFx = HLS_OK && !!(window.AudioContext || window.webkitAudioContext);

function resumeCtx() { if (FX.ctx && FX.ctx.state !== "running") FX.ctx.resume().catch(() => {}); }

function ensureGraph() {
  if (FX.g) return true;
  if (!canFx || FX.broken) return false;
  try {
    const C = window.AudioContext || window.webkitAudioContext;
    const c = FX.ctx = new C();
    const src = FX.src = c.createMediaElementSource(el);
    const bq = (type, f, q) => { const n = c.createBiquadFilter(); n.type = type; n.frequency.value = f; if (q) n.Q.value = q; return n; };
    const gain = (v) => { const n = c.createGain(); n.gain.value = v; return n; };
    // التفخيم
    const low = bq("lowshelf", 180), mid = bq("peaking", 2800, 1), hi = bq("highshelf", 9000), cmp = c.createDynamicsCompressor();
    cmp.threshold.value = -20; cmp.knee.value = 12; cmp.ratio.value = 3; cmp.attack.value = 0.01; cmp.release.value = 0.25;
    const dryW = gain(1), wetW = gain(0), post = gain(1);
    src.connect(dryW); dryW.connect(post);
    src.connect(low); low.connect(mid); mid.connect(hi); hi.connect(cmp); cmp.connect(wetW); wetW.connect(post);
    // الصدى
    const conv = c.createConvolver(); conv.buffer = impulse(c, 2.2);
    const dryE = gain(1), wetE = gain(0), bus = gain(1);
    post.connect(dryE); dryE.connect(bus);
    post.connect(conv); conv.connect(wetE); wetE.connect(bus);
    // التعزيز ومحدِّد الذروة
    const boost = gain(1), lim = c.createDynamicsCompressor();
    lim.threshold.value = -1.5; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.25;
    bus.connect(boost); boost.connect(lim); lim.connect(c.destination);
    // للتسجيل: الصوت الأصلي قبل المؤثرات
    const rec = c.createMediaStreamDestination(); src.connect(rec);
    FX.g = { low, mid, hi, dryW, wetW, dryE, wetE, boost, rec };
    applyFx(true);
    c.addEventListener("statechange", () => { if (c.state !== "running" && S.want) c.resume().catch(() => {}); });
    return true;
  } catch (e) { FX.broken = true; return false; }
}

/** رنين قاعة نحو ثانيتين: ضوضاء تخفت، أعلاها يخفت أسرع (كالمساجد)، مع تأخير أولي 25 م.ث. */
function impulse(c, seconds) {
  const rate = c.sampleRate, len = Math.floor(rate * seconds), pre = Math.floor(rate * 0.025);
  const buf = c.createBuffer(2, len, rate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch); let lp = 0;
    for (let i = pre; i < len; i++) {
      const t = (i - pre) / rate;
      const damp = Math.min(0.92, 0.25 + t * 0.45);          // يزداد التنعيم مع الوقت
      lp = lp * damp + (Math.random() * 2 - 1) * (1 - damp);
      d[i] = lp * Math.exp(-t * 3.2) * (1 + damp);
    }
  }
  return buf;
}

function applyFx(now) {
  const g = FX.g; if (!g) return;
  const t = FX.ctx.currentTime, k = now ? 0.001 : 0.03;
  const set = (p, v) => p.setTargetAtTime(v, t, k);
  const v = WARM_LV[S.warmLvl] || WARM_LV[2];
  set(g.low.gain, v.low); set(g.mid.gain, v.mid); set(g.hi.gain, v.hi);
  set(g.dryW.gain, S.warm ? 0 : 1); set(g.wetW.gain, S.warm ? v.out : 0);
  set(g.dryE.gain, S.echo ? 0.88 : 1); set(g.wetE.gain, S.echo ? 0.75 : 0);
  set(g.boost.gain, S.boost ? 2.5 : 1);
}

function setFx(key, on) {
  if (on && !ensureGraph()) { toast("المؤثرات لا تعمل في هذا المتصفح"); render(); return false; }
  S[key] = on; store.set(key, on); applyFx(); resumeCtx(); render(); return true;
}

/* ===== التسجيل ===== */
let recorder = null, chunks = [], recTimer = 0;
function startRecording() {
  if (S.kind !== "playing") { toast("شغّل إحدى المحطات أولًا"); return; }
  if (!window.MediaRecorder || !ensureGraph()) { toast("التسجيل لا يعمل في هذا المتصفح"); return; }
  resumeCtx();
  const types = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4", "audio/webm"];
  const type = types.find((t) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || "";
  try { recorder = new MediaRecorder(FX.g.rec.stream, type ? { mimeType: type, audioBitsPerSecond: 96000 } : undefined); }
  catch (e) { toast("تعذّر بدء التسجيل"); return; }
  chunks = [];
  const st = STATIONS[S.station];
  recorder.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  recorder.onstop = () => {
    const mime = recorder.mimeType || type || "audio/webm";
    const ext = mime.includes("mp4") ? "m4a" : mime.includes("ogg") ? "ogg" : "webm";
    if (S.lastRec) URL.revokeObjectURL(S.lastRec.url);
    const d = new Date(), p = (n) => String(n).padStart(2, "0");
    S.lastRec = { url: URL.createObjectURL(new Blob(chunks, { type: mime })),
      name: `أثير-${st.tile}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.${ext}` };
    recorder = null; render(); toast("انتهى التسجيل، احفظه من «الأدوات»");
  };
  recorder.start(1000);
  S.recording = true; S.recStart = Date.now();
  recTimer = setInterval(render, 1000);
  toast("بدأ تسجيل الصوت"); render();
}
function stopRecording() {
  if (!S.recording) return;
  S.recording = false; clearInterval(recTimer);
  try { recorder && recorder.state !== "inactive" && recorder.stop(); } catch (e) {}
  render();
}
function saveRecording() {
  if (!S.lastRec) return;
  const a = document.createElement("a"); a.href = S.lastRec.url; a.download = S.lastRec.name;
  document.body.appendChild(a); a.click(); a.remove();
}
const mmss = (ms) => { const s = Math.floor(ms / 1000); return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0"); };

/* ===== مؤقت النوم ===== */
let sleepTick = 0;
function setSleep(min) {
  clearInterval(sleepTick); S.sleepMin = min; S.sleepAt = min ? Date.now() + min * 60000 : 0; el.volume = S.volume;
  if (min) { sleepTick = setInterval(sleepStep, 1000); toast(`سيتوقف البث بعد ${min === 60 ? "ساعة" : min + " دقيقة"}`); }
  render();
}
function sleepStep() {
  const left = S.sleepAt - Date.now();
  if (left <= 0) { setSleep(0); stop(); toast("انتهى مؤقت النوم"); return; }
  if (left < 15000) el.volume = S.volume * (left / 15000);   // خفوت تدريجي في آخر 15 ثانية
  render();
}

/* ===== الشاشة ===== */
let wakeLock = null;
async function updateWake() {
  const want = S.keepAwake && S.want && document.visibilityState === "visible";
  try {
    if (want && !wakeLock && navigator.wakeLock) { wakeLock = await navigator.wakeLock.request("screen"); wakeLock.addEventListener("release", () => { wakeLock = null; }); }
    else if (!want && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch (e) { wakeLock = null; }
}
document.addEventListener("visibilitychange", () => { updateWake(); if (document.visibilityState === "visible") resumeCtx(); });

function setTheme() {
  const dark = document.documentElement.dataset.theme === "dark";
  const next = dark ? "light" : "dark";
  store.set("theme", next); localStorage.setItem("atheer.theme", next);
  if (next === "dark") document.documentElement.dataset.theme = "dark"; else delete document.documentElement.dataset.theme;
  render();
}
function setFont(v) {
  S.font = Math.min(140, Math.max(80, Math.round(v / 5) * 5)); store.set("font", S.font);
  localStorage.setItem("atheer.font", S.font);
  document.documentElement.style.setProperty("--fs", S.font / 100); render();
}

/* ===== شاشة القفل وأزرار السماعة ===== */
function updateSession() {
  if (!("mediaSession" in navigator)) return;
  const st = STATIONS[S.station];
  navigator.mediaSession.metadata = new MediaMetadata({ title: st.title, artist: "أثير القرآن والسنة", album: st.origin,
    artwork: [{ src: "icons/icon-512.png", sizes: "512x512", type: "image/png" }] });
  navigator.mediaSession.playbackState = S.want ? "playing" : "paused";
}
if ("mediaSession" in navigator) {
  const ms = navigator.mediaSession, h = (a, f) => { try { ms.setActionHandler(a, f); } catch (e) {} };
  h("play", play); h("pause", pause); h("stop", stop);
  h("nexttrack", () => selectStation((S.station + 1) % STATIONS.length));
  h("previoustrack", () => selectStation((S.station + STATIONS.length - 1) % STATIONS.length));
}

/* ===== الواجهة ===== */
let toastTimer = 0;
function toast(msg) { const t = $("toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 2200); }
const tint = (i) => `var(--t${i})`;
const soft = (i, pct) => `color-mix(in srgb, var(--t${i}) ${pct}%, var(--surface))`;

function buildStations() {
  const box = $("stations");
  STATIONS.forEach((st, i) => {
    const b = document.createElement("button");
    b.className = "tile"; b.setAttribute("role", "radio"); b.dataset.i = i;
    b.innerHTML = `<span class="circ"><svg><use href="#i-${st.icon}"/></svg><span class="live"><i></i></span></span><b>${st.tile}</b><small>${st.origin}</small>`;
    b.onclick = () => selectStation(i);
    box.appendChild(b);
  });
}

function render() {
  const st = STATIONS[S.station], dark = document.documentElement.dataset.theme === "dark";
  // البطاقة
  $("nowTitle").textContent = st.title;
  const ic = $("nowIc"); ic.style.background = soft(S.station, dark ? 22 : 12); ic.style.color = tint(S.station);
  ic.querySelector("use").setAttribute("href", "#i-" + st.icon);
  const status = $("status");
  status.classList.toggle("playing", S.kind === "playing");
  status.style.color = S.kind === "playing" ? tint(S.station) : S.kind === "error" ? "var(--danger)" : "var(--muted)";
  $("bars").classList.toggle("hidden", !(S.kind === "playing" || S.kind === "connecting"));
  $("statusTxt").textContent = S.text;
  const pb = $("play"); pb.querySelector("use").setAttribute("href", S.want ? "#i-pause" : "#i-play"); pb.setAttribute("aria-label", S.want ? "إيقاف مؤقت" : "تشغيل");
  $("stop").disabled = S.kind === "stopped" && !S.want; $("retry").disabled = !S.want;
  $("vol").value = Math.round(S.volume * 100);
  const bo = $("boost"); bo.classList.toggle("on", S.boost); bo.setAttribute("aria-checked", S.boost);
  $("boostPct").textContent = Math.round(S.volume * 100 * (S.boost ? 2.5 : 1)) + "%";
  $("boostLbl").classList.toggle("hidden", S.boost);
  // المحطات
  document.querySelectorAll(".tile").forEach((b) => {
    const i = +b.dataset.i, sel = i === S.station, circ = b.querySelector(".circ");
    b.setAttribute("aria-checked", sel); b.style.borderColor = sel ? tint(i) : "";
    b.classList.toggle("playing", sel && S.kind === "playing");
    circ.style.background = sel ? tint(i) : soft(i, dark ? 20 : 10); circ.style.color = sel ? "var(--surface)" : tint(i);
  });
  // الرموز العلوية
  const setOn = (id, on) => { const e = $(id); e.classList.toggle("on", on); e.setAttribute("aria-pressed", on); };
  setOn("qWarm", S.warm); setOn("qEcho", S.echo);
  $("qWarm").setAttribute("aria-label", S.warm ? "إيقاف التفخيم" : "تشغيل التفخيم");
  $("qEcho").setAttribute("aria-label", S.echo ? "إيقاف الصدى" : "تشغيل الصدى");
  $("qTheme").querySelector("use").setAttribute("href", dark ? "#i-sun" : "#i-moon");
  $("qTheme").setAttribute("aria-label", dark ? "المظهر الفاتح" : "الوضع الليلي");
  $("qRec").classList.toggle("hidden", S.recording); $("qRecOn").classList.toggle("hidden", !S.recording);
  $("qRec").style.opacity = S.kind === "playing" ? 1 : 0.4;
  const recT = S.recording ? mmss(Date.now() - S.recStart) : "";
  $("recTime").textContent = recT;
  // الأدوات
  const left = S.sleepAt ? Math.max(0, S.sleepAt - Date.now()) : 0;
  $("sleepLeft").classList.toggle("hidden", !S.sleepAt); $("sleepLeft").textContent = mmss(left);
  $("sleepSub").textContent = S.sleepAt ? "سيتوقف البث تلقائيًا عند انتهاء المؤقت" : "إيقاف البث تلقائيًا بعد مدة تختارها";
  $("sleepSeg").classList.toggle("active", !!S.sleepAt);
  document.querySelectorAll("#sleepSeg button").forEach((b) => b.setAttribute("aria-checked", (+b.dataset.m) === (S.sleepAt ? S.sleepMin : 0)));
  $("warmSw").setAttribute("aria-checked", S.warm); $("warmIc").classList.toggle("on", S.warm);
  $("warmSeg").classList.toggle("active", S.warm);
  document.querySelectorAll("#warmSeg button").forEach((b) => b.setAttribute("aria-checked", +b.dataset.l === S.warmLvl));
  $("echoSw").setAttribute("aria-checked", S.echo); $("echoIc").classList.toggle("on", S.echo);
  $("recIc").classList.toggle("red", S.recording);
  $("recLeft").classList.toggle("hidden", !S.recording); $("recLeft").textContent = recT;
  $("recSub").textContent = S.recording ? "جاري التسجيل، اضغط الشارة الحمراء في الأعلى للحفظ" : S.lastRec ? "آخر تسجيل جاهز للحفظ على جهازك" : "سجّل من زر التسجيل في أعلى الصفحة";
  $("saveRec").disabled = !S.lastRec || S.recording;
  $("wake").setAttribute("aria-pressed", S.keepAwake); $("wakeLbl").textContent = S.keepAwake ? "نشطة" : "تنطفئ";
  $("fsBtn").setAttribute("aria-pressed", !!document.fullscreenElement);
  $("fontPct").textContent = S.font + "%"; $("font").value = S.font;
  $("toolsBadge").classList.toggle("hidden", !(S.sleepAt || S.recording) || !$("tabTools").classList.contains("hidden"));
  // الاتصال
  $("net").classList.toggle("off", !navigator.onLine);
  $("netTxt").textContent = navigator.onLine ? "القرآن والسنة" : "غير متصل بالإنترنت";
  document.title = (S.kind === "playing" ? "▶ " : "") + st.title + " | أثير";
  if (typeof mushafRender === "function") mushafRender();
}

function showTab(tab) {
  const names = ["Stations", "Mushaf", "Tools"];
  names.forEach((n) => { $("tab" + n).classList.toggle("hidden", n !== tab); $("nav" + n).setAttribute("aria-selected", n === tab); });
  document.body.classList.toggle("tab-mushaf", tab === "Mushaf");
  document.body.classList.remove("reading");
  document.querySelector("main").scrollTop = 0; render();
  if (tab === "Mushaf") showMushaf(); else if (typeof updateActive === "function") updateActive();
}

/* ===== ربط الأزرار ===== */
buildStations();
$("ver").textContent = VERSION;
$("play").onclick = togglePlay;
$("stop").onclick = stop;
$("retry").onclick = () => { if (S.want) { resumeCtx(); connect(0); } };
$("vol").oninput = (e) => { S.volume = e.target.value / 100; el.volume = S.volume; store.set("volume", S.volume); render(); };
$("boost").onclick = () => { if (setFx("boost", !S.boost)) toast(S.boost ? "تعزيز الصوت مفعّل" : "أُطفئ تعزيز الصوت"); };
const lvName = () => ["خفيف", "متوسط", "قوي"][S.warmLvl - 1];
$("qWarm").onclick = $("warmSw").onclick = () => { if (setFx("warm", !S.warm)) toast(S.warm ? `التفخيم مفعّل (${lvName()})` : "أُطفئ التفخيم"); };
$("qEcho").onclick = $("echoSw").onclick = () => { if (setFx("echo", !S.echo)) toast(S.echo ? "الصدى مفعّل" : "أُطفئ الصدى"); };
document.querySelectorAll("#warmSeg button").forEach((b) => b.onclick = () => {
  S.warmLvl = +b.dataset.l; store.set("warmLvl", S.warmLvl);
  if (!S.warm ? setFx("warm", true) : (applyFx(), true)) toast("درجة التفخيم: " + lvName());
  render();
});
$("qRec").onclick = startRecording;
$("qRecOn").onclick = stopRecording;
$("saveRec").onclick = saveRecording;
$("qTheme").onclick = setTheme;
document.querySelectorAll("#sleepSeg button").forEach((b) => b.onclick = () => setSleep(+b.dataset.m));
$("wake").onclick = () => { S.keepAwake = !S.keepAwake; store.set("keepAwake", S.keepAwake); updateWake(); render();
  if (S.keepAwake && !navigator.wakeLock) toast("هذا المتصفح لا يسمح بإبقاء الشاشة نشطة"); };
$("dimBtn").onclick = () => $("dim").classList.remove("hidden");
$("dimOff").onclick = () => $("dim").classList.add("hidden");
$("fsBtn").onclick = () => { if (document.fullscreenElement) document.exitFullscreen(); else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => toast("ملء الشاشة غير متاح هنا")); else toast("ملء الشاشة غير متاح هنا"); };
document.addEventListener("fullscreenchange", render);
$("reset").onclick = () => {
  if (!confirm("إعادة كل الإعدادات إلى الأصل؟")) return;
  stop(); setSleep(0);
  try { Object.keys(localStorage).filter((k) => k.startsWith("atheer.")).forEach((k) => localStorage.removeItem(k)); } catch (e) {}
  location.reload();
};
$("font").oninput = (e) => setFont(+e.target.value);
$("fontDn").onclick = () => setFont(S.font - 5);
$("fontUp").onclick = () => setFont(S.font + 5);
$("navStations").onclick = () => showTab("Stations");
$("navMushaf").onclick = () => showTab("Mushaf");
$("navTools").onclick = () => showTab("Tools");
$("goMushaf").onclick = () => showTab("Mushaf");
document.addEventListener("keydown", (e) => { if (e.key === "Escape") document.body.classList.remove("reading"); });
window.addEventListener("online", () => { render(); if (S.want && S.kind !== "playing") connect(0); });
window.addEventListener("offline", render);
document.addEventListener("keydown", (e) => { if (e.code === "Space" && e.target === document.body) { e.preventDefault(); togglePlay(); } });

el.volume = S.volume;
// كانت مؤثرات مفعّلة: تُجهَّز الشبكة عند أول ضغطة (المتصفح لا يسمح بالصوت قبلها)
if (S.warm || S.echo || S.boost) {
  const arm = () => { if (!ensureGraph()) { S.warm = S.echo = S.boost = false; } resumeCtx(); render(); };
  document.addEventListener("pointerdown", arm, { once: true, capture: true });
  document.addEventListener("keydown", arm, { once: true, capture: true });
}
render(); updateSession();
