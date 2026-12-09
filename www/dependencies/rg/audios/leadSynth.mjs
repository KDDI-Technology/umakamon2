// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/audios/leadSynth.mjs) for umakamon2. Unmodified below this header.

// leadSynth.mjs
//
// 2026版リード専用シンセ。lightSynth.mjs をベースにした変種。
// 相違点1: triggerAttack()でエンベロープを0にリセットしない(現在値から滑らかにアタックする)。
//   LightSynthはリトリガーのたびに g.setValueAtTime(0,t) で強制的に無音へ落とすため、
//   前の音のリリース中に次の音が来ると「ブツッ」というクリックが出る。リードはフレーズ内で
//   音が連続するためこれが顕著だったので、レガート的なリトリガーに変更した。
// 相違点2: ビブラート(LFO→detune)とグライド(周波数ランプ)対応(plan.md 7.4章)。
// bass等が使うlightSynth.mjsとは挙動が異なるため、リード専用クラスとして分離を維持する。
//
// API は LightSynth と互換: constructor(context,param) / chain(node) / triggerAttack(noteName,time) /
// triggerRelease(time) / dispose()

const DEB = false;

const NOTE_SEMI = {
  "C": 0, "C#": 1, "D": 2, "D#": 3, "E": 4, "F": 5,
  "F#": 6, "G": 7, "G#": 8, "A": 9, "A#": 10, "B": 11
};
const NOTE_RE = /^([A-G]#?)(-?\d+)$/;
const MIN_ATTACK = 0.008; // アタック下限8ms。これ未満は倍音の多い波形(square/saw)でクリックが乗る

function noteToFreq(name) {
  let m = NOTE_RE.exec(name);
  if (!m) return 440;
  let midi = (parseInt(m[2]) + 1) * 12 + NOTE_SEMI[m[1]];
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// 注意: setTarget+cancelAndHold+linearRampの3段重ねにしないこと。16分のランで
// 前の音のリリース予約を次の音のcancelAndHoldが次々打ち消す形になり、タイムライン処理の
// グリッチ(プチプチ音)の原因になり得たため、setTargetAtTime単独の指数減衰に簡素化した。
// setTargetAtTimeは厳密には目標値に到達しないが、聴感上は自然な減衰で問題ない。
function expoApproach(param, target, startTime, rampTime) {
  param.setTargetAtTime(target, startTime, rampTime / 4);
}

class LeadSynth {
  constructor(context, param) {
    this.context = context;
    this.oscType = param.oscillator.type;
    this.env = {
      attack: param.envelope.attack ?? 0.02,
      decay: param.envelope.decay ?? 0.3,
      sustain: param.envelope.sustain ?? 0.7,
      release: param.envelope.release ?? 0.6
    };
    this.osc = null;
    this.envGain = null;
    // 36章: エンベロープの値をJS側で持ち、任意の時刻の値を計算して引き継ぐ。
    // cancelAndHoldAtTime は直前が setTargetAtTime のときアタックの途中で値が0へ落ちる癖があり、
    // 音量の小さいリードでは相対的に大きな段差(プチッ)になっていた。
    this._envAttackAt = null;
    this._envStart = 0;
    this._envAtk = 0.02;
    this._envReleaseAt = null;
    this._envRelTau = 0.1;
    this.output = null;
    this.lfo = null;
    this.lfoGain = null;
    this.lastFreq = 0;
    this._initNodes();
  }

  _initNodes() {
    this.envGain = this.context.createGain();
    this.envGain.gain.value = 0;
    this._primed = false;
    this.osc = this.context.createOscillator();
    this.osc.type = this.oscType;
    this.osc.connect(this.envGain);
    this.osc.start();
    // ビブラート用LFO: lfo → lfoGain(深さ=セント) → osc.detune。
    // 深さ0で常時走らせておき、triggerAttackでノートごとにon/offする。
    this.lfo = this.context.createOscillator();
    this.lfo.type = "sine";
    this.lfo.frequency.value = 5;
    this.lfoGain = this.context.createGain();
    this.lfoGain.gain.value = 0;
    this.lfo.connect(this.lfoGain);
    this.lfoGain.connect(this.osc.detune);
    this.lfo.start();
    if (DEB) console.log("LeadSynth._initNodes() type=" + this.oscType);
  }

  // 36章: 予約したエンベロープの時刻tにおける値(発音・リリースの引き継ぎ点に使う)
  _envValueAt(t) {
    if (this._envAttackAt == null) return 0;
    let atkEnd = this._envAttackAt + this._envAtk;
    let sus = Math.max(this.env.sustain, 0.0001);
    let at = (tt) => {
      if (tt <= this._envAttackAt) return this._envStart;
      if (tt < atkEnd) return this._envStart + ((1 - this._envStart) * ((tt - this._envAttackAt) / Math.max(this._envAtk, 0.0001)));
      return sus + ((1 - sus) * Math.exp(-(tt - atkEnd) / Math.max(this.env.decay / 4, 0.0001)));
    };
    let v;
    if ((this._envReleaseAt != null) && (t > this._envReleaseAt)) {
      v = at(this._envReleaseAt) * Math.exp(-(t - this._envReleaseAt) / Math.max(this._envRelTau, 0.0001));
    } else {
      v = at(t);
    }
    return (v > 0)? v : 0;
  }

  chain(node) {
    this.output = node;
    this.envGain.connect(node);
    return this;
  }

  // maxAttackSec: このノートで許すattackの上限(秒)。短い音では音色のattackが遅くても
  // 立ち上がり切るようにクランプする(呼び出し側がノート長の半分を渡す想定)。省略時は音色のまま。
  // glideSec: 直前の音からこの音へピッチを滑らせる時間(秒、0/省略=即時)。
  // vib: {rateHz, depthCents, delaySec} ビブラート指定(null/省略=なし)。delaySec後に深さがランプインする。
  // cents: 32章。旋法の微分音(そのピッチクラスのセント補正)。
  // bend: {from(セント), time(秒)} = 下から掬い上げる装飾(ムガムの scoop)。
  // vel: ノートベロシティ(0.0〜1.0、省略時1.0)
  triggerAttack(noteName, time, maxAttackSec, glideSec, vib, cents, bend, vel) {
    if (!this.envGain) return;
    let freq = noteToFreq(noteName);
    if (cents) freq *= Math.pow(2, cents / 1200);
    let t = (time != null) ? time : this.context.currentTime;
    let env = this.env;
    let atk = env.attack;
    if ((maxAttackSec != null) && (atk > maxAttackSec)) {
      atk = Math.max(MIN_ATTACK, maxAttackSec);
    }
    let targetPeak = (typeof vel === "number" && vel > 0) ? Math.min(1.0, vel) : 1.0;

    let f = this.osc.frequency;
    f.cancelAndHoldAtTime(t);
    if (bend && bend.from) {
      // 32章: 掬い上げ(scoop)。指定セントぶん下から目標音へ滑り込む
      f.setValueAtTime(freq * Math.pow(2, bend.from / 1200), t);
      f.exponentialRampToValueAtTime(freq, t + Math.max(0.02, bend.time || 0.08));
    } else if ((glideSec != null) && (glideSec >= 0.01) && (this.lastFreq > 0)) {
      // グライド: 直前の音程からexponentialで滑らかに移行(ポルタメント)
      f.setValueAtTime(this.lastFreq, t);
      f.exponentialRampToValueAtTime(freq, t + glideSec);
    } else {
      f.setValueAtTime(freq, t);
    }
    this.lastFreq = freq;

    // ビブラート: 指定があればdelay後に深さをランプイン(歌のような遅がけ)、なければ深さ0へ
    let vg = this.lfoGain.gain;
    vg.cancelScheduledValues(t);
    if (vib && vib.depthCents > 0) {
      this.lfo.frequency.setValueAtTime(vib.rateHz, t);
      let delay = vib.delaySec || 0;
      vg.setValueAtTime(0, t);
      vg.setValueAtTime(0, t + delay);
      vg.linearRampToValueAtTime(vib.depthCents, t + delay + 0.15);
    } else {
      vg.setValueAtTime(0, t);
    }

    let g = this.envGain.gain;
    // 36章: tの時点の値を計算して引き継ぎ、そこからtargetPeakへランプする(レガート的リトリガー、クリック防止)。
    let startVal = this._envValueAt(t);
    g.cancelScheduledValues(t);
    g.setValueAtTime(startVal, t);
    let atkEnd = t + atk;
    g.linearRampToValueAtTime(targetPeak, atkEnd);

    let sustainVal = Math.max(env.sustain * targetPeak, 0.0001);
    expoApproach(g, sustainVal, atkEnd, env.decay);

    this._envAttackAt = t;
    this._envStart = startVal;
    this._envAtk = atk;
    this._envReleaseAt = null;
    this._primed = true;

    if (DEB) console.log("LeadSynth.triggerAttack() " + noteName + " t=" + t.toFixed(3) + " atk=" + atk.toFixed(3));
  }

  // releaseSec: リリース時間の上書き(省略時は音色のrelease)。曲の境界で素早く消すときに使う
  // fall: {to(セント), time(秒)} = 語尾を落とす装飾(ムガムの fall)。32章。
  releaseFall(time, fall) {
    if (!this.osc || !fall || !fall.to) return;
    let t = (time != null) ? time : this.context.currentTime;
    let f = this.osc.frequency;
    f.cancelAndHoldAtTime(t);
    f.exponentialRampToValueAtTime(this.lastFreq * Math.pow(2, fall.to / 1200), t + Math.max(0.03, fall.time || 0.12));
  }
  triggerRelease(time, releaseSec) {
    if (!this.envGain) return;
    let t = (time != null) ? time : this.context.currentTime;
    let rel = (typeof releaseSec == "number" && releaseSec > 0) ? releaseSec : this.env.release;
    let g = this.envGain.gain;
    let v = this._envValueAt(t);
    g.cancelScheduledValues(t);
    g.setValueAtTime(v, t);
    expoApproach(g, 0, t, rel);
    this._envReleaseAt = t;
    this._envRelTau = rel / 4;
  }

  /**
   * 汎用パラメータ制御 (IParamControllable 準拠)
   */
  setControl(paramName, value, time, rampTime = 0.015, rampType = 'linear') {
    let t = (time != null) ? time : this.context.currentTime;
    let dur = Math.max(0.008, rampTime);

    if (paramName === 'vibratoDepth' || paramName === 'lfo_depth' || paramName === 'vib') {
      if (this.lfoGain) {
        this.lfoGain.gain.cancelScheduledValues(t);
        this.lfoGain.gain.setValueAtTime(this.lfoGain.gain.value, t);
        this.lfoGain.gain.linearRampToValueAtTime(value * 50, t + dur); // depth in cents
      }
    } else if (paramName === 'vibratoRate' || paramName === 'lfo_freq' || paramName === 'speed') {
      if (this.lfo) {
        this.lfo.frequency.cancelScheduledValues(t);
        this.lfo.frequency.setValueAtTime(this.lfo.frequency.value, t);
        this.lfo.frequency.linearRampToValueAtTime(value, t + dur);
      }
    } else if (paramName === 'attack') {
      this.env.attack = Math.max(MIN_ATTACK, value);
    } else if (paramName === 'decay') {
      this.env.decay = Math.max(0.01, value);
    } else if (paramName === 'sustain') {
      this.env.sustain = Math.max(0.0, Math.min(1.0, value));
    } else if (paramName === 'release') {
      this.env.release = Math.max(0.01, value);
    }
  }

  // 2026-12-05: 音が聞こえ始めるまでの時間(秒)。呼び出し側はこの分だけ早く鳴らす。
  // triggerAttack のアタックは直線なので、最大の半分に届くのはアタックの半分。maxAttackSec は triggerAttack と同じ頭打ち
  getAttackLead(maxAttackSec) {
    let atk = this.env.attack;
    if ((maxAttackSec != null) && (atk > maxAttackSec)) atk = Math.max(MIN_ATTACK, maxAttackSec);
    return atk * 0.5;
  }

  dispose() {
    if (this.lfo) {
      try { this.lfo.stop(); } catch (e) {}
      this.lfo.disconnect();
      this.lfo = null;
    }
    if (this.lfoGain) {
      this.lfoGain.disconnect();
      this.lfoGain = null;
    }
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
  }
}

export default LeadSynth;
