/* محرك التعرّف في خيط مستقل: whisper.cpp مترجم إلى WebAssembly، بالنموذج نفسه المستعمل في تطبيق أثير. */
importScripts("whisper-quran.js");
let M = null, ctx = 0;
self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === "init") {
      M = await createWhisper({ locateFile: (f) => f, print: () => {}, printErr: () => {} });
      M.FS.writeFile("/model.bin", new Uint8Array(m.model));
      ctx = M.ccall("aw_init", "number", ["string"], ["/model.bin"]);
      M.FS.unlink("/model.bin");
      self.postMessage({ type: "ready", ok: !!ctx });
    } else if (m.type === "run") {
      const f = m.samples, n = f.length;
      const p = M._malloc(n * 4);
      M.HEAPF32.set(f, p >> 2);
      // سياق الصوت بقدر طول النافذة (50 إطارًا للثانية) مع هامش، بدل 30 ثانية كاملة
      const ac = Math.min(1500, Math.max(256, Math.floor(n / 320) + 48));
      const t0 = performance.now();
      const text = M.UTF8ToString(M._aw_transcribe(ctx, p, n, ac));
      M._free(p);
      self.postMessage({ type: "text", text, at: m.at, epoch: m.epoch, ms: performance.now() - t0 });
    }
  } catch (err) {
    self.postMessage({ type: "error", message: String(err && err.message || err) });
  }
};
