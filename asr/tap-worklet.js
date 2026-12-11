/* يأخذ نسخة من صوت البث (قبل المؤثرات) ويرسلها مجمّعة أحادية القناة إلى الصفحة. */
class Tap extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(4096); this.n = 0; this.on = true; this.port.onmessage = (e) => { this.on = !!e.data.on; }; }
  process(inputs) {
    const inp = inputs[0];
    if (this.on && inp && inp.length) {
      const a = inp[0], b = inp[1] || inp[0];
      for (let i = 0; i < a.length; i++) {
        this.buf[this.n++] = (a[i] + b[i]) * 0.5;
        if (this.n === this.buf.length) { this.port.postMessage(this.buf.slice(0)); this.n = 0; }
      }
    }
    return true;
  }
}
registerProcessor("atheer-tap", Tap);
