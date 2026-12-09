// bgm-bassfx.mjs
// umakamon2 center app : resonant filter work on the bass of the BGM (acid-like squelch and bubbling)
// (C)2026 by KDDI Technology
// Programmed by Claude Code
//
// ベースの音のあと(player の bass.gain の後ろ)に入れる。
//   input → 歪み(倍音を足す。三角波のベースはそのままだとフィルターが効かない) → レゾナンスのあるローパス → ローパス → output
// フィルターの開き具合は、曲ごとに決めた 16ステップの型(pattern)で動かす。
//   ・音の頭: その step の値まで開いてから、すぐ閉じる(ビョン)。型によっては逆に、閉じたところから開く(ミョン)
//   ・伸ばす音: 16分ごとに型の値へ飛ばす(ボコボコ)
// 時刻はすべて player の AudioContext の時刻。

const DEB = false;

const F_MIN = 110;          // フィルターの一番閉じたところ(Hz)
const F_MAX = 3600;         // 一番開いたところ(Hz)
const Q_MAIN = 11;          // レゾナンス(1段目)
const Q_SUB = 0.9;          // 2段目(傾きを急にするだけ)
const DRIVE = 2.6;          // 歪みの前の増幅
const OUT_GAIN = 0.62;      // 出口の音量(歪みとレゾナンスで大きくなるぶんを戻す)
const ENV_SEC = 0.17;       // ビョンの長さの上限(秒)
const ENV_STEPS = 1.4;      // ビョンの長さ(16分の数)。上の秒数と短いほうを使う
const CLOSE = 0.22;         // ビョンで閉じる先(開き具合に掛ける)
const HOP_TC = 0.008;       // ボコボコの 1段の速さ(時定数、秒)
const RISE_RATE = 0.2;      // 型の中で「開いていく」動きになる step の割合

function freqOf(v){
  let x = Math.min(1, Math.max(0, v));
  return F_MIN * Math.pow(F_MAX / F_MIN, x);
}
// 種から決まる乱数(同じ曲なら同じ型になる)
function rngOf(seed){
  let s = (seed >>> 0) || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}
function driveCurve(){
  let n = 1024;
  let curve = new Float32Array(n);
  for(let cnt=0;cnt<n;cnt++){
    let x = ((cnt / (n - 1)) * 2) - 1;
    curve[cnt] = Math.tanh(x * DRIVE);
  }
  return curve;
}

class BassFx{
  constructor(context){
    this.context = context;
    this.input = context.createGain();
    this.shaper = context.createWaveShaper();
    this.shaper.curve = driveCurve();
    this.shaper.oversample = "2x";
    this.f1 = context.createBiquadFilter();
    this.f1.type = "lowpass";
    this.f1.Q.value = Q_MAIN;
    this.f2 = context.createBiquadFilter();
    this.f2.type = "lowpass";
    this.f2.Q.value = Q_SUB;
    this.output = context.createGain();
    this.output.gain.value = OUT_GAIN;
    this.input.connect(this.shaper);
    this.shaper.connect(this.f1);
    this.f1.connect(this.f2);
    this.f2.connect(this.output);
    this.pattern = null;
    this.rise = null;
    this.setSeed(1);
    this._set(freqOf(0.5), context.currentTime);
  }
  // 曲ごとの型を決める
  setSeed(seed){
    let rnd = rngOf(seed);
    this.pattern = [];
    this.rise = [];
    for(let cnt=0;cnt<16;cnt++){
      // 拍の頭は大きく開きやすく、16分の裏はばらつかせる
      let v = ((cnt % 4) == 0)? (0.55 + (rnd() * 0.45)) : (0.15 + (rnd() * 0.85));
      this.pattern.push(v);
      this.rise.push(rnd() < RISE_RATE);
    }
    if(DEB) console.log("BassFx.setSeed() " + this.pattern.map((v) => v.toFixed(2)).join(" "));
  }
  _set(freq, at){
    this.f1.frequency.setValueAtTime(freq, at);
    this.f2.frequency.setValueAtTime(Math.min(F_MAX * 1.5, freq * 1.6), at);
  }
  _ramp(freq, at){
    this.f1.frequency.exponentialRampToValueAtTime(freq, at);
    this.f2.frequency.exponentialRampToValueAtTime(Math.min(F_MAX * 1.5, freq * 1.6), at);
  }
  _hop(freq, at){
    this.f1.frequency.setTargetAtTime(freq, at, HOP_TC);
    this.f2.frequency.setTargetAtTime(Math.min(F_MAX * 1.5, freq * 1.6), at, HOP_TC);
  }
  // ベースの 1音。at: 鳴り始め / rel: 鳴り終わり(秒)。step: seq の位置。vel: 強さ。iv: 16分の長さ(秒)
  note(at, rel, step, vel, iv){
    if(!(iv > 0)||!(rel > at)) return;
    let now = this.context.currentTime;
    let t = Math.max(at, now);
    let v = this.pattern[((step % 16) + 16) % 16] * Math.min(1.15, Math.max(0.6, (vel != undefined)? vel : 1));
    let open = freqOf(v);
    let closed = freqOf(v * CLOSE);
    let envEnd = Math.min(rel, t + Math.min(ENV_SEC, iv * ENV_STEPS));
    this.f1.frequency.cancelScheduledValues(t);
    this.f2.frequency.cancelScheduledValues(t);
    if(this.rise[((step % 16) + 16) % 16]){
      this._set(closed, t);
      this._ramp(open, envEnd);
    }else{
      this._set(open, t);
      this._ramp(closed, envEnd);
    }
    // 伸ばす音は、16分ごとに型の値へ飛ばす
    let steps = Math.floor(((rel - at) / iv) + 0.05);
    for(let k=2;k<steps;k++){
      let tk = at + (k * iv);
      if(tk <= envEnd) continue;
      this._hop(freqOf(this.pattern[(((step + k) % 16) + 16) % 16]), tk);
    }
  }
  dispose(){
    try{
      this.input.disconnect();
      this.shaper.disconnect();
      this.f1.disconnect();
      this.f2.disconnect();
      this.output.disconnect();
    }catch(e){
      if(DEB) console.log("BassFx.dispose() " + e);
    }
  }
}

export default BassFx;
