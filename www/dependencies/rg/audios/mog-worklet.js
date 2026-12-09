// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/audios/mog-worklet.js) for umakamon2. Unmodified below this header.

// minimoog-worklet.js
//
// 2026版 Mog (Model D) 風 WebAssembly アナログシンセ AudioWorkletProcessor
// サンプル精度・時間精度でのイベントスケジューリング(Sample-Accurate Event Scheduling)対応

const BLOCK = 128;
const DEB = false;

class MogProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.ready = false;
    this.exports = null;
    this.outPtr = 0;
    this.synthPtr = 0;
    this.events = [];
    // 進行中の線形ランプ {paramId, from, to, startTime, endTime}
    this.ramps = [];
    this.disposing = false;   // plan4 §5.5 P1-1: 破棄要求を受けた
    this.sampleRate = (options.processorOptions && options.processorOptions.sampleRate) || 44100;

    this.port.onmessage = (e) => {
      this.scheduleMessage(e.data);
    };

    const bytes = options.processorOptions && options.processorOptions.wasmBytes;

    if (bytes) {
      WebAssembly.instantiate(bytes, {}).then((result) => {
        this.exports = result.instance.exports;
        this.outPtr = this.exports.mog_alloc(BLOCK * 4);
        if (typeof this.exports.mog_create === "function") {
          this.synthPtr = this.exports.mog_create(this.sampleRate);
        } else {
          this.exports.mog_init(this.sampleRate);
          this.synthPtr = 0;
        }
        this.ready = true;
        if (DEB) console.log("[MogWorklet] WASM instance created successfully, synthPtr=" + this.synthPtr + ", sampleRate=" + this.sampleRate);

        this.port.postMessage({ type: "ready" });
      }).catch((err) => {
        console.error("[MogWorklet] WASM instantiate failed:", err);
        this.port.postMessage({ type: "error", message: String(err) });
      });
    }
  }

  scheduleMessage(m) {
    if (!m) return;
    // plan4 §5.5 P1-1: 破棄要求。時刻付きイベントではないのでキューへは入れない
    if (m.type === "dispose") {
      this.disposing = true;
      return;
    }
    // allNotesOff / emergency stop
    if (m.type === "allNotesOff") {
      this.events.length = 0;
      this.ramps.length = 0;
      m.type = "noteOff";
      m.time = 0;
    }
    // 線形ランプ
    if (m.type === "rampParam") {
      const nowTime = (typeof currentTime !== 'undefined') ? currentTime : (currentFrame / this.sampleRate);
      if (typeof m.startTime !== 'number' || m.startTime <= 0) m.startTime = nowTime;
      if (typeof m.endTime !== 'number' || m.endTime <= m.startTime) m.endTime = m.startTime + 0.001;
      this.ramps = this.ramps.filter((r) => r.paramId !== m.paramId);
      this.ramps.push(m);
      return;
    }
    // タイムスタンプが未指定なら現在のサンプル時刻を設定
    if (typeof m.time !== 'number' || m.time <= 0) {
      const nowTime = (typeof currentTime !== 'undefined') ? currentTime : (currentFrame / this.sampleRate);
      m.time = nowTime;
    }
    // 2026-12-05: dropLaterOff 付きのノートオン(リード)は、それより後に予約されている前の音のノートオフを取り消す(単音なので新しい音が切れてしまう)
    if ((m.type === "noteOn") && m.dropLaterOff) {
      this.events = this.events.filter((e) => !((e.type === "noteOff") && (e.time > m.time)));
    }
    this.events.push(m);
    this.events.sort((a, b) => a.time - b.time);
  }

  executeMessage(m) {
    if (!this.ready || !this.exports) return;
    const ex = this.exports;
    const s = this.synthPtr;
    switch (m.type) {
      case "noteOn":
        if (s && typeof ex.mog_inst_note_on === "function") {
          ex.mog_inst_note_on(s, m.note, m.velocity !== undefined ? m.velocity : 1.0);
        } else {
          ex.mog_note_on(m.note, m.velocity !== undefined ? m.velocity : 1.0);
        }
        if (DEB) console.log(`[MogWorklet] >> Executed noteOn: note=${m.note.toFixed(1)} vel=${(m.velocity||1).toFixed(2)} at=${(m.time||0).toFixed(3)}`);
        break;
      case "noteOff":
        if (s && typeof ex.mog_inst_note_off === "function") {
          ex.mog_inst_note_off(s);
        } else {
          ex.mog_note_off();
        }
        if (DEB) console.log(`[MogWorklet] >> Executed noteOff at=${(m.time||0).toFixed(3)}`);
        break;
      case "setParam":
        // 即時設定が来たら、その paramId のランプは打ち切る
        if (this.ramps.length > 0) {
          this.ramps = this.ramps.filter((r) => r.paramId !== m.paramId);
        }
        this.setParamNow(m.paramId, m.value);
        break;
      case "setFilterAdsr":
        if (s && typeof ex.mog_inst_set_filter_adsr === "function") {
          ex.mog_inst_set_filter_adsr(s, m.a, m.d, m.s, m.r);
        } else {
          ex.mog_set_filter_adsr(m.a, m.d, m.s, m.r);
        }
        break;
      case "setAmpAdsr":
        if (s && typeof ex.mog_inst_set_amp_adsr === "function") {
          ex.mog_inst_set_amp_adsr(s, m.a, m.d, m.s, m.r);
        } else {
          ex.mog_set_amp_adsr(m.a, m.d, m.s, m.r);
        }
        break;
      default:
        break;
    }
  }

  setParamNow(paramId, value) {
    const ex = this.exports;
    const s = this.synthPtr;
    if (s && typeof ex.mog_inst_set_param === "function") {
      ex.mog_inst_set_param(s, paramId, value);
    } else {
      ex.mog_set_param(paramId, value);
    }
  }

  applyRamps(now) {
    if (this.ramps.length === 0) return;
    for (let i = this.ramps.length - 1; i >= 0; i--) {
      const r = this.ramps[i];
      if (now < r.startTime) continue;
      if (now >= r.endTime) {
        this.setParamNow(r.paramId, r.to);
        this.ramps.splice(i, 1);
      } else {
        const k = (now - r.startTime) / (r.endTime - r.startTime);
        this.setParamNow(r.paramId, r.from + ((r.to - r.from) * k));
      }
    }
  }

  process(inputs, outputs, parameters) {
    const output = outputs[0];
    if (!output || !output[0]) return true;

    const outL = output[0];
    const outR = output[1] || null;

    if (this.disposing && !this.ready) return false;

    if (!this.ready) {
      outL.fill(0);
      if (outR) outR.fill(0);
      return true;
    }

    const ex = this.exports;
    const s = this.synthPtr;
    const nowTime = (typeof currentTime !== 'undefined') ? currentTime : (currentFrame / this.sampleRate);
    const dt = 1.0 / this.sampleRate;
    let offset = 0;

    while (offset < BLOCK) {
      let currentSampleTime = nowTime + (offset * dt);
      this.applyRamps(currentSampleTime);

      while (this.events.length > 0 && this.events[0].time <= currentSampleTime + (0.5 * dt)) {
        const m = this.events.shift();
        this.executeMessage(m);
      }

      let nextFrames = BLOCK - offset;
      if (this.events.length > 0) {
        let framesToNext = Math.floor((this.events[0].time - currentSampleTime) * this.sampleRate);
        if (framesToNext > 0 && framesToNext < nextFrames) {
          nextFrames = framesToNext;
        }
      }

      if (nextFrames > 0) {
        if (s && typeof ex.mog_inst_process === "function") {
          ex.mog_inst_process(s, this.outPtr, nextFrames);
        } else {
          ex.mog_process(this.outPtr, nextFrames);
        }
        const memBuf = ex.memory.buffer;
        const pcm = new Float32Array(memBuf, this.outPtr, nextFrames);
        outL.set(pcm, offset);
        if (outR) outR.set(pcm, offset);
        offset += nextFrames;
      } else {
        const m = this.events.shift();
        this.executeMessage(m);
      }
    }

    if (this.disposing) return this._finishBlock([outL, outR], outL.length);

    return true;
  }

  // plan4 §5.5 P1-1: 破棄。process()がtrueを返し続ける間はノードがGCされず、
  // wasmインスタンス(初期メモリぶん)を掴んだまま毎ブロック呼ばれ続ける。
  // 最後の1ブロックだけ0へフェードして(切り口のプチッ防止)、falseを返して終わる。
  _finishBlock(chans, frames) {
    for (let ch = 0; ch < chans.length; ch++) {
      const o = chans[ch];
      if (o == null) continue;
      for (let i = 0; i < frames; i++) o[i] *= 1 - ((i + 1) / frames);
    }
    this.exports = null;
    this.synthPtr = 0;
    this.ready = false;
    this.events.length = 0;
    this.ramps.length = 0;
    return false;
  }
}

registerProcessor("mog-processor", MogProcessor);
