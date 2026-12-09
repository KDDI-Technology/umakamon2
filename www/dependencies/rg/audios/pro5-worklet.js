// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/audios/pro5-worklet.js) for umakamon2. Unmodified below this header.

// pro5-worklet.js
//
// 2026版 Sequential Prophet-5 風 WebAssembly AudioWorklet プロセッサ
//
// サンプル精度タイムスタンプ付きイベントキュー、サブブロック分割、
// ゼロGC・低遅延ポリフォニック・アナログモデリングシンセ プロセッサ。
//
// plan3 §18 準拠: MIDI は扱わない。ボイスは JS が発行する ID で指定し、
// ピッチ / レベルは連続量として動かす (glide / bend / vibrato)。

class Pro5Processor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.sampleRate = (options && options.processorOptions && options.processorOptions.sampleRate) || 44100;
    this.events = [];
    this.ready = false;
    this.disposing = false;   // plan4 §5.5 P1-1: 破棄要求を受けた
    this.synthPtr = 0;
    this.outBufPtr = 0;
    this.outBufFrames = 128;

    const wasmBytes = options && options.processorOptions && options.processorOptions.wasmBytes;
    if (wasmBytes) {
      this.initWasm(wasmBytes);
    }

    this.port.onmessage = (e) => {
      const data = e.data;
      if (!data) return;

      if (data.type === "dispose") {
        // plan4 §5.5 P1-1: 破棄要求。次のブロックで自分から終わる
        this.disposing = true;
        return;
      }

      if (data.type === "init" && data.wasmBytes) {
        this.initWasm(data.wasmBytes);
      } else {
        this.events.push(data);
      }
    };
  }

  async initWasm(wasmBytes) {
    try {
      const module = await WebAssembly.instantiate(wasmBytes, {});
      this.wasm = module.instance.exports;
      this.wasm.pro5_init(this.sampleRate);
      this.synthPtr = this.wasm.pro5_create(this.sampleRate);
      this.outBufPtr = this.wasm.pro5_alloc(this.outBufFrames * 4);
      this.ready = true;
      this.port.postMessage({ type: "ready" });
    } catch(err) {
      console.error("[Pro5Worklet] Wasm init failed:", err);
    }
  }

  process(inputs, outputs, parameters) {
    const output = outputs[0];
    if (!output || output.length === 0) return true;

    const numChannels = output.length;
    const numFrames = output[0].length;

    if (this.disposing && !this.ready) return false;

    if (!this.ready || !this.wasm || !this.synthPtr) {
      for (let ch = 0; ch < numChannels; ch++) {
        output[ch].fill(0);
      }
      return true;
    }

    const blockStartTime = currentTime;
    const blockEndTime = blockStartTime + (numFrames / this.sampleRate);

    // イベントを時刻順にソートする。
    // 同一時刻では解放系 (release / releaseGroup / allNotesOff) を attack より先に処理する。
    this.events.sort((a, b) => {
      const ta = (typeof a.time === "number" && a.time > 0) ? a.time : 0;
      const tb = (typeof b.time === "number" && b.time > 0) ? b.time : 0;
      if (Math.abs(ta - tb) > 0.00001) return ta - tb;
      const prio = (t) => ((t === "allNotesOff" || t === "releaseGroup" || t === "release") ? 0 : 1);
      return prio(a.type) - prio(b.type);
    });

    let currentFrame = 0;

    while (currentFrame < numFrames) {
      let nextEventFrame = numFrames;

      while (this.events.length > 0) {
        const ev = this.events[0];
        const evTime = (typeof ev.time === "number" && ev.time > 0) ? ev.time : blockStartTime;

        if (evTime <= blockStartTime + (currentFrame / this.sampleRate) + 0.00005) {
          this.events.shift();
          this.applyEvent(ev);
        } else if (evTime < blockEndTime) {
          const frameOffset = Math.floor((evTime - blockStartTime) * this.sampleRate);
          if (frameOffset > currentFrame) {
            nextEventFrame = frameOffset;
            break;
          } else {
            this.events.shift();
            this.applyEvent(ev);
          }
        } else {
          break;
        }
      }

      const framesToRender = Math.min(numFrames - currentFrame, nextEventFrame - currentFrame);
      if (framesToRender <= 0) break;

      // WASM による音声合成
      this.wasm.pro5_inst_process(this.synthPtr, this.outBufPtr, framesToRender);

      const mem = new Float32Array(this.wasm.memory.buffer, this.outBufPtr, framesToRender);

      for (let ch = 0; ch < numChannels; ch++) {
        const outCh = output[ch];
        for (let i = 0; i < framesToRender; i++) {
          outCh[currentFrame + i] = mem[i];
        }
      }

      currentFrame += framesToRender;
    }

    if (this.disposing) return this._finishBlock(output, numFrames);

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
    this.wasm = null;
    this.synthPtr = 0;
    this.outBufPtr = 0;
    this.ready = false;
    this.events.length = 0;
    return false;
  }

  applyEvent(ev) {
    if (!this.wasm || !this.synthPtr) return;

    switch (ev.type) {
      case "attack":
        this.wasm.pro5_inst_attack(
          this.synthPtr,
          ev.id >>> 0,
          (ev.group || 0) >>> 0,
          Number(ev.pitch),
          Number(ev.level ?? 1.0),
          Number(ev.vel ?? 0.85)
        );
        break;
      case "release":
        this.wasm.pro5_inst_release(this.synthPtr, ev.id >>> 0);
        break;
      case "releaseGroup":
        this.wasm.pro5_inst_release_group(this.synthPtr, (ev.group || 0) >>> 0);
        break;
      case "allNotesOff":
        this.wasm.pro5_inst_all_notes_off(this.synthPtr);
        break;
      case "pitch":
        this.wasm.pro5_inst_voice_pitch(this.synthPtr, ev.id >>> 0, Number(ev.to), Number(ev.sec ?? 0));
        break;
      case "level":
        this.wasm.pro5_inst_voice_level(this.synthPtr, ev.id >>> 0, Number(ev.to), Number(ev.sec ?? 0));
        break;
      case "bend":
        this.wasm.pro5_inst_voice_bend(this.synthPtr, ev.id >>> 0, Number(ev.from), Number(ev.sec ?? 0.04));
        break;
      case "vib":
        this.wasm.pro5_inst_voice_vib(
          this.synthPtr,
          ev.id >>> 0,
          Number(ev.rateHz ?? 0),
          Number(ev.cents ?? 0),
          Number(ev.delay ?? 0)
        );
        break;
      case "groupPitch":
        this.wasm.pro5_inst_group_pitch(this.synthPtr, (ev.group || 0) >>> 0, Number(ev.semi), Number(ev.sec ?? 0));
        break;
      case "groupLevel":
        this.wasm.pro5_inst_group_level(this.synthPtr, (ev.group || 0) >>> 0, Number(ev.to), Number(ev.sec ?? 0));
        break;
      case "setParam":
        this.wasm.pro5_inst_set_param(this.synthPtr, Number(ev.paramId), Number(ev.value));
        break;
      default:
        break;
    }
  }
}

registerProcessor("pro5-processor", Pro5Processor);
