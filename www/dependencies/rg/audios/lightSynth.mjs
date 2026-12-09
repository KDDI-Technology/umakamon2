// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/audios/lightSynth.mjs) for umakamon2. Unmodified below this header.

// lightSynth.mjs
// Lightweight replacement for Tone.Synth using native Web Audio API
// Supports: single oscillator + ADSR amplitude envelope
//
// Usage:
//   const synth = new LightSynth(audioContext, {
//     oscillator: { type: "triangle" },
//     envelope: { attack: 0.01, decay: 2.8, sustain: 0.001, release: 0.2 }
//   });
//   synth.chain(gainNode);
//   synth.triggerAttack("C3", time);
//   synth.triggerRelease();
//   synth.dispose();

const DEB = false;

const NOTE_SEMI = {
  "C": 0, "C#": 1, "D": 2, "D#": 3, "E": 4, "F": 5,
  "F#": 6, "G": 7, "G#": 8, "A": 9, "A#": 10, "B": 11
};
const NOTE_RE = /^([A-G]#?)(-?\d+)$/;
const EXPO_DENOM = Math.log(200);

function noteToFreq(name) {
  let m = NOTE_RE.exec(name);
  if (!m) return 440;
  let midi = (parseInt(m[2]) + 1) * 12 + NOTE_SEMI[m[1]];
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// Attempt to match Tone.js exponentialApproachValueAtTime algorithm:
//   tau = ln(rampTime + 1) / ln(200)
//   setTargetAtTime for 90% of ramp, then linear finish to exact target
function expoApproach(param, target, startTime, rampTime) {
  let tau = Math.log(rampTime + 1) / EXPO_DENOM;
  param.setTargetAtTime(target, startTime, tau);
  // 36章: 以前はここで cancelAndHoldAtTime(0.9*ramp) + linearRamp で「ちょうど着地」させていたが、
  // 予約済みのcancelAndHoldが次の音のcancelAndHoldAtTime()で消えないことがあり、
  // アタック直後に振幅が0へ跳んでプチッと鳴っていた(実測: 特定の音間隔で1サンプル0.39の段差)。
  // setTargetAtTimeだけにすると漸近して着地しないが、残るのはピークの1%未満で聴感上の差は無い。
}

class LightSynth {
  constructor(context, param) {
    this.context = context;
    this.oscType = param.oscillator.type;
    this.env = {
      attack: param.envelope.attack ?? 0.01,
      decay: param.envelope.decay ?? 0.3,
      sustain: param.envelope.sustain ?? 0.5,
      release: param.envelope.release ?? 0.5
    };
    this.osc = null;
    this.envGain = null;
    this.output = null;
    // 36章: エンベロープの状態をJS側で持ち、任意の時刻の値を計算できるようにする。
    // cancelAndHoldAtTime に頼ると、直前が setTargetAtTime のときアタックの途中(実測6ms後)で
    // 値が0へ落ちてプチッと鳴ることがあったため(Chromeの自動化の癖)。
    this._envAttackAt = null;
    this._envStart = 0;
    this._envPeak = 0;
    this._envReleaseAt = null;
    this._envRelTau = 0;
    this._initNodes();
  }

  _initNodes() {
    this.envGain = this.context.createGain();
    this.envGain.gain.value = 0;
    this._primed = false;
    this._lastFreq = 0;   // Plan 3: glide(直前音から滑る)の起点
    this.osc = this.context.createOscillator();
    this.osc.type = this.oscType;
    this.osc.connect(this.envGain);
    this.osc.start();
    if (DEB) console.log("LightSynth._initNodes() type=" + this.oscType);
  }

  chain(node) {
    this.output = node;
    this.envGain.connect(node);
    return this;
  }

  // 36章: 予約したエンベロープの、時刻t における値を計算する(発音・リリースの引き継ぎ点に使う)
  _envValueAt(t) {
    if (this._envAttackAt == null) return 0;
    let atkEnd = this._envAttackAt + this.env.attack;
    let v;
    if (t <= this._envAttackAt) {
      v = this._envStart;
    } else if (t < atkEnd) {
      let r = (t - this._envAttackAt) / Math.max(this.env.attack, 0.0001);
      v = this._envStart + ((this._envPeak - this._envStart) * r);
    } else {
      let sus = Math.max(this.env.sustain * this._envPeak, 0.0001);
      let tau = Math.log(this.env.decay + 1) / EXPO_DENOM;
      v = sus + ((this._envPeak - sus) * Math.exp(-(t - atkEnd) / Math.max(tau, 0.0001)));
    }
    if ((this._envReleaseAt != null) && (t > this._envReleaseAt)) {
      let rv = this._envValueBeforeRelease();
      v = rv * Math.exp(-(t - this._envReleaseAt) / Math.max(this._envRelTau, 0.0001));
    }
    return (v > 0)? v : 0;
  }
  _envValueBeforeRelease() {
    let t = this._envReleaseAt;
    let atkEnd = this._envAttackAt + this.env.attack;
    if (t < atkEnd) {
      let r = (t - this._envAttackAt) / Math.max(this.env.attack, 0.0001);
      return this._envStart + ((this._envPeak - this._envStart) * r);
    }
    let sus = Math.max(this.env.sustain * this._envPeak, 0.0001);
    let tau = Math.log(this.env.decay + 1) / EXPO_DENOM;
    return sus + ((this._envPeak - sus) * Math.exp(-(t - atkEnd) / Math.max(tau, 0.0001)));
  }

  // vel: 0-1のベロシティ(省略時1.0)。アクセント/ゴーストノートの表現に使う
  // cents: 32章。旋法の微分音(そのピッチクラスのセント補正)。
  // glideSec: Plan 3。直前の音程から滑り込む秒数(0/省略=滑らない)。
  // bend: Plan 3。{from:セント(負=下から), time:秒} 下から掬い上げる。glideSecより優先する。
  triggerAttack(noteName, time, vel, cents, glideSec, bend) {
    if (!this.envGain) return;
    let freq = noteToFreq(noteName);
    if (cents) freq *= Math.pow(2, cents / 1200);
    let t = (time != null) ? time : this.context.currentTime;
    let peak = (typeof vel == "number" && vel > 0 && vel <= 1) ? vel : 1;
    let env = this.env;

    // Plan 3: 音程の入り方。bend(掬い上げ) > glide(直前音から滑る) > 即時 の優先順。
    // exponentialRampは0を跨げないが、周波数は常に正なので問題ない。
    let fp = this.osc.frequency;
    fp.cancelScheduledValues(t);
    if (bend && bend.from) {
      fp.setValueAtTime(freq * Math.pow(2, bend.from / 1200), t);
      fp.exponentialRampToValueAtTime(freq, t + Math.max(0.01, bend.time || 0.04));
    } else if ((glideSec > 0) && (this._lastFreq > 0) && (Math.abs(this._lastFreq - freq) > 0.5)) {
      fp.setValueAtTime(this._lastFreq, t);
      fp.exponentialRampToValueAtTime(freq, t + glideSec);
    } else {
      fp.setValueAtTime(freq, t);
    }
    this._lastFreq = freq;

    let g = this.envGain.gain;
    // 36章: 前の音の値を「計算した値」で引き継ぐ。ゼロへの強制リセットはクリックの原因になるため
    // 行わず、cancelAndHoldAtTime にも頼らない(直前がsetTargetAtTimeだとアタックの途中で
    // 値が0へ落ちる癖があり、実測でΔ0.39のプチッが出ていた)。
    let startVal = this._envValueAt(t);
    g.cancelScheduledValues(t);
    g.setValueAtTime(startVal, t);

    // Attack: linear ramp (引き継いだ値) -> peak
    let atkEnd = t + env.attack;
    g.linearRampToValueAtTime(peak, atkEnd);

    // Decay: exponential approach to sustain (Tone.js algorithm)
    let sustainVal = Math.max(env.sustain * peak, 0.0001);
    expoApproach(g, sustainVal, atkEnd, env.decay);

    this._envAttackAt = t;
    this._envStart = startVal;
    this._envPeak = peak;
    this._envReleaseAt = null;
    this._primed = true;

    if (DEB) console.log("LightSynth.triggerAttack() " + noteName + " freq=" + freq.toFixed(2) + " t=" + t.toFixed(3));
  }

  // releaseSec: リリース時間の上書き(省略時は音色のrelease)。曲の境界で素早く消すときに使う
  triggerRelease(time, releaseSec) {
    if (!this.envGain) return;
    let t = (time != null) ? time : this.context.currentTime;
    let rel = (typeof releaseSec == "number" && releaseSec > 0) ? releaseSec : this.env.release;

    let g = this.envGain.gain;
    // 36章: リリースも計算した値から始める(cancelAndHoldAtTimeを使わない)
    let v = this._envValueAt(t);
    g.cancelScheduledValues(t);
    g.setValueAtTime(v, t);

    // Release: exponential approach to 0 (Tone.js algorithm)
    expoApproach(g, 0, t, rel);
    this._envReleaseAt = t;
    this._envRelTau = Math.log(rel + 1) / EXPO_DENOM;
  }

  /**
   * 汎用パラメータ制御 (IParamControllable 準拠)
   */
  setControl(paramName, value, time, rampTime = 0.015, rampType = 'linear') {
    if (paramName === 'attack') {
      this.env.attack = Math.max(0.005, value);
    } else if (paramName === 'decay') {
      this.env.decay = Math.max(0.01, value);
    } else if (paramName === 'sustain') {
      this.env.sustain = Math.max(0.0, Math.min(1.0, value));
    } else if (paramName === 'release') {
      this.env.release = Math.max(0.01, value);
    }
  }

  dispose() {
    if (this.osc) {
      try { this.osc.stop(); } catch (e) {}
      this.osc.disconnect();
      this.osc = null;
    }
    if (this.envGain) {
      this.envGain.disconnect();
      this.envGain = null;
    }
    this.output = null;
    if (DEB) console.log("LightSynth.dispose()");
  }
}

export default LightSynth;
