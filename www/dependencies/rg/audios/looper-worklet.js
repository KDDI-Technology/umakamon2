// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/audios/looper-worklet.js) for umakamon2. Unmodified below this header.

// looper-worklet.js
//
// 2026版looperのAudioWorkletProcessor。WASMコア(looper.wasm、2026/wasm/looper.cpp)を
// インスタンス化し、a-rateのrateパラメータ(負値=逆再生)で駆動する。
// メインスレッド側のラッパーは looper2.mjs。
//
// portメッセージ:
//   {type:"load", chL:Float32Array, chR:Float32Array|null, frames} … PCMを渡す(transfer推奨)
//   {type:"position", frame} … 再生ヘッドをジャンプ(スクラッチ。WASM側でデクリック)
//   {type:"positionAt", frame, time} … 指定時刻(AudioContextの時計)でジャンプ(28章のスクラッチ)
//   {type:"loop", start, end} … ループ範囲(フレーム)
//   {type:"query"} … {type:"position", frame} を返信
//
// 注意: WebAssembly.Memoryはgrowするとbufferが差し替わるため、ビューは毎回張り直す。

const BLOCK = 128;

class LooperProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{
      name: "rate",
      defaultValue: 0,
      minValue: -16,
      maxValue: 16,
      automationRate: "a-rate"
    }];
  }
  constructor(options) {
    super();
    this.ready = false;
    this.exports = null;
    this.outLPtr = 0;
    this.outRPtr = 0;
    this.ratesPtr = 0;
    this.disposing = false; // plan4 §5.5 P1-1: 破棄要求を受けた
    this.pending = []; // WASM初期化前に届いたメッセージ
    this.jumps = [];   // 時刻指定のシーク要求(time昇順)
    this.port.onmessage = (e) => { this.handleMessage(e.data); };
    const bytes = options.processorOptions && options.processorOptions.wasmBytes;
    if (bytes) {
      WebAssembly.instantiate(bytes, {}).then((result) => {
        this.exports = result.instance.exports;
        this.outLPtr = this.exports.lp_alloc(BLOCK * 4);
        this.outRPtr = this.exports.lp_alloc(BLOCK * 4);
        this.ratesPtr = this.exports.lp_alloc(BLOCK * 4);
        this.ready = true;
        const q = this.pending;
        this.pending = [];
        for (const m of q) this.handleMessage(m);
        this.port.postMessage({ type: "ready" });
      }).catch((err) => {
        this.port.postMessage({ type: "error", message: String(err) });
      });
    }
  }
  handleMessage(m) {
    // plan4 §5.5 P1-1: 破棄要求。準備前に来ても pending へ積まずに即座に立てる
    // (積むと ready にならないまま永遠に生き残る)
    if (m.type === "dispose") {
      this.disposing = true;
      return;
    }
    if (!this.ready) {
      this.pending.push(m);
      return;
    }
    const ex = this.exports;
    if (m.type === "load") {
      const frames = m.frames;
      const ptrL = ex.lp_alloc(frames * 4);
      let ptrR = 0;
      if (ptrL === 0) {
        this.port.postMessage({ type: "error", message: "wasm out of memory" });
        return;
      }
      new Float32Array(ex.memory.buffer, ptrL, frames).set(m.chL);
      if (m.chR) {
        ptrR = ex.lp_alloc(frames * 4);
        if (ptrR !== 0) {
          new Float32Array(ex.memory.buffer, ptrR, frames).set(m.chR);
        }
      }
      ex.lp_set_buffer(ptrL, ptrR, frames);
      this.port.postMessage({ type: "loaded", frames: frames });
    } else if (m.type === "position") {
      ex.lp_set_position(m.frame);
    } else if (m.type === "positionAt") {
      // 先読みスケジューラから届く「未来の時刻でのジャンプ」。process()で時刻が来たら適用する
      this.jumps.push({ frame: m.frame, time: m.time });
      this.jumps.sort((a, b) => a.time - b.time);
    } else if (m.type === "loop") {
      ex.lp_set_loop(m.start, m.end);
    } else if (m.type === "query") {
      this.port.postMessage({ type: "position", frame: ex.lp_get_position() });
    }
  }
  process(inputs, outputs, parameters) {
    const out = outputs[0];
    if (this.disposing && (!this.ready || out.length === 0)) return false;
    if (!this.ready || out.length === 0) {
      return true;
    }
    const n = out[0].length; // 通常128
    const ex = this.exports;
    if (this.jumps.length > 0) {
      // このレンダークォンタムに入る要求を適用する(粒度128フレーム=約2.9ms)。
      // メインスレッドの遅れで時刻を過ぎていた要求も、0.5秒以内なら即適用する(取りこぼすと無音のスクラッチになる)。
      const blockEnd = currentTime + (n / sampleRate);
      while ((this.jumps.length > 0) && (this.jumps[0].time <= blockEnd)) {
        const j = this.jumps.shift();
        if (j.time >= (currentTime - 0.5)) ex.lp_set_position(j.frame);
      }
    }
    const mem = ex.memory.buffer;
    const rates = new Float32Array(mem, this.ratesPtr, n);
    const p = parameters.rate;
    if (p.length === 1) {
      rates.fill(p[0]);
    } else {
      rates.set(p.subarray(0, n));
    }
    ex.lp_process(this.outLPtr, this.outRPtr, this.ratesPtr, n);
    // lp_process内でmemoryはgrowしない(バッファ確保はload時のみ)ため、ビューはmem基準でよい
    out[0].set(new Float32Array(mem, this.outLPtr, n));
    if (out.length > 1) {
      out[1].set(new Float32Array(mem, this.outRPtr, n));
    }
    if (this.disposing) return this._finishBlock(out, n);
    return true;
  }

  // plan4 §5.5 P1-1: 破棄。process()がtrueを返し続ける間はノードがGCされず、
  // 素材PCMを載せたwasmメモリ(20秒/48kHz/stereoで約7.7MB)を掴んだままになる。
  // 最後の1ブロックだけ0へフェードして(切り口のプチッ防止)、falseを返して終わる。
  _finishBlock(chans, frames) {
    for (let ch = 0; ch < chans.length; ch++) {
      const o = chans[ch];
      if (o == null) continue;
      for (let i = 0; i < frames; i++) o[i] *= 1 - ((i + 1) / frames);
    }
    this.exports = null;
    this.ready = false;
    this.jumps.length = 0;
    return false;
  }
}

registerProcessor("looper-processor", LooperProcessor);
