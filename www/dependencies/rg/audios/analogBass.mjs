// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/audios/analogBass.mjs) for umakamon2. Unmodified below this header.

// analogBass.mjs
//
// 2026版(14.5章P2-①bass分): dance/techno用のアナログシンセベース。
// LightSynth(現行のtriangleベース)と同じインターフェース(triggerAttack(音名,時刻)/triggerRelease/chain/dispose)で
// 差し替え可能。player.mjsの_applyBassTimbre()がmaster.bassTimbreに応じて切り替える。
//
// 構成(モノフォニック、ノードは常設でトリガー時に周波数/エンベロープを更新):
//   メインosc(saw/square、dual時は±デチューン2枚) ─┐
//   サブosc(1オクターブ下のsine、音圧の土台)       ─┼→ ローパスフィルタ(トリガー毎のフィルタエンベロープ、
//   triangleレイヤー(現行ベースの性格を重ねて音圧を稼ぐ)─┘   Q高めでアシッド系の音作りも可) → ADSR → 出力
//
// プリセットはサーバー(lib2026/timbres.mjs BASS_POOLS)が master.bassTimbre で供給する。

import CHORD_NAMES from "./chordNames.mjs";

const DEB = false;

// 音名→周波数(CHORD_NAMESのindex=MIDIノート番号)
const NAME_TO_MIDI = {};
for(let cnt=0;cnt<CHORD_NAMES.length;cnt++){
  NAME_TO_MIDI[CHORD_NAMES[cnt]] = cnt;
}
function nameToFreq(name){
  let midi = NAME_TO_MIDI[name];
  if(midi == undefined) return null;
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// ゲートタイムの既定値(秒)=バックストップ。主たるノートオフはplayer.mjsがテンポに追従して
// スケジュールする(triggerAttack後に16分×1.5先のtriggerRelease(t)を予約)。
// このゲートは万一スケジュールされなかった場合に持続音が残らないための保険。
// 注意: sustainのある音色はノートオフが無いと鳴りっぱなしになる。長い固定値に戻さないこと。
const DEFAULT_GATE = 0.8;

// サブオシレータの下限周波数(Hz)。1オクターブ下がこれを下回る場合は基音と同じ周波数にする
// (低いベース音で18〜23Hzの超低域を大レベルで出し続けるのを防ぐ。可聴外だが実測で最大ピークになっていた)。
const SUB_MIN_FREQ = 30;

// ミョン(pitchEnv)を持つ音色の先行量の係数。ピッチが目標に落ち着くまで実測41〜58msかかるため
// 音程だけを見ると拍から遅れるが、振幅のアタックは3〜6msと速く、リズムの位置は音の出だしが決める。
// 1.0(スイープ長ぶん前倒し)はコードに対して明確に早く聴こえるため、既定は控えめにしてある。
// 0=前倒しなし。クライアントは ?basslead=<値> で試聴中に変更できる(setPitchLeadRatio)。
let PITCH_LEAD_RATIO = 0.3;

// 基本波形(メインosc)ごとの正規化係数(chordPlayerのSQUARE_GAIN_VALUE等と同じ思想)。
// 出力ゲイン = preset.gain × OSC_NORM[osc.type]。
// 矩形波は奇数次倍音が濃くLPF通過後も聴感音量が大きいため下げる。音作りの基準はここを触る。
const OSC_NORM = {
  sawtooth: 0.7,
  square: 0.18,
  triangle: 1.2,
  sine: 1.6
};

const DEFAULT_PRESET = {
  name: "fatSaw", type: "analog", gain: 1.0,
  osc: { type: "sawtooth", detune: 10, dual: true },
  sub: { level: 0.4 },
  triLayer: { level: 0.3 },
  filter: { cutoff: 750, q: 2, envAmount: 600, envDecay: 0.15 },
  envelope: { attack: 0.005, decay: 0.4, sustain: 0.2, release: 0.12 }
};

class analogBass {
  constructor(context, preset){
    this.context = context;
    this.preset = preset || DEFAULT_PRESET;
    this._dest = null;
    this._build();
  }
  _build(){
    let ctx = this.context;
    let p = this.preset;

    // ADSR(全レイヤー共通の出力エンベロープ)。normGainでプリセットごとの音圧を正規化する
    this.env = ctx.createGain();
    this.env.gain.value = 0;
    this._primed = false;
    this._lastFreq = 0;   // Plan 3: glide(直前音から滑る)の起点
    this.normGain = ctx.createGain();
    // preset.gain(音色ごとの調整) × OSC_NORM(基本波形ごとの正規化)
    let oscNorm = (OSC_NORM[p.osc.type] != undefined)? OSC_NORM[p.osc.type] : 1.0;
    this.normGain.gain.value = ((typeof p.gain == "number")? p.gain : 1.0) * oscNorm;
    this.env.connect(this.normGain);
    // tanhソフトサチュレータ: ピッチ/フィルタエンベロープ(ミョン)でトランジェントが
    // 立つ(peak2.5級)ため、アナログ的な飽和でピークを±1に丸める(RMS=聴感音量は保たれ、
    // triangleベースとの音量整合が取りやすくなる。倍音付加もアナログベースの性格に合う)
    this.shaper = ctx.createWaveShaper();
    let curve = new Float32Array(1024);
    let drive = 1.5;
    let norm = Math.tanh(drive);
    for(let cnt=0;cnt<1024;cnt++){
      let x = (cnt / 511.5) - 1;
      curve[cnt] = Math.tanh(drive * x) / norm;
    }
    this.shaper.curve = curve;
    this.shaper.oversample = "2x";
    this.normGain.connect(this.shaper);

    // ローパスフィルタ(アナログらしさの要。トリガー毎にenvAmount分持ち上げてenvDecayで戻す)
    this.filter = ctx.createBiquadFilter();
    this.filter.type = "lowpass";
    this.filter.frequency.value = p.filter.cutoff;
    this.filter.Q.value = p.filter.q;
    this.filter.connect(this.env);

    // メインosc(dual時は±デチューンで2枚)
    this.mainGain = ctx.createGain();
    this.mainGain.gain.value = (p.osc.dual)? 0.4 : 0.6;
    this.mainGain.connect(this.filter);
    this.oscA = ctx.createOscillator();
    this.oscA.type = p.osc.type;
    this.oscA.detune.value = p.osc.detune || 0;
    this.oscA.connect(this.mainGain);
    this.oscA.start();
    this.oscB = null;
    if(p.osc.dual){
      this.oscB = ctx.createOscillator();
      this.oscB.type = p.osc.type;
      this.oscB.detune.value = -(p.osc.detune || 0);
      this.oscB.connect(this.mainGain);
      this.oscB.start();
    }

    // サブosc(1オクターブ下のsine)
    this.subGain = ctx.createGain();
    this.subGain.gain.value = p.sub.level;
    this.subGain.connect(this.filter);
    this.oscSub = ctx.createOscillator();
    this.oscSub.type = "sine";
    this.oscSub.connect(this.subGain);
    this.oscSub.start();

    // triangleレイヤー(現行LightSynthベースの性格を重ねて音圧を稼ぐ)
    this.triGain = ctx.createGain();
    this.triGain.gain.value = p.triLayer.level;
    this.triGain.connect(this.filter);
    this.oscTri = ctx.createOscillator();
    this.oscTri.type = "triangle";
    this.oscTri.connect(this.triGain);
    this.oscTri.start();
  }
  chain(dest){
    this._dest = dest;
    this.shaper.connect(dest);
  }
  // vel: 0-1のベロシティ(省略時1.0)。アクセント/ゴーストノートの表現に使う
  // cents: 32章。旋法の微分音。glideSec/bend: Plan 3(LightSynth・OdysseySynthと同じ意味論)。
  triggerAttack(noteName, time, vel, cents, glideSec, bend){
    let freq = nameToFreq(noteName);
    if(freq == null) return;
    if(cents) freq *= Math.pow(2, cents / 1200);
    let p = this.preset;
    let t = (time != undefined)? time : this.context.currentTime;
    let peak = (typeof vel == "number" && vel > 0 && vel <= 1)? vel : 1;
    // 周波数(モノ・レガート的に即時切替)。サブは1オクターブ下、ただしSUB_MIN_FREQ未満なら基音に切替
    let subFreq = freq / 2;
    if(subFreq < SUB_MIN_FREQ){
      subFreq = freq;
    }
    // ピッチエンベロープ: preset.pitchEnv={amount(半音),decay(秒)}があると、
    // amount半音上からdecay秒かけて基準音程へ滑り落ちる=アタックの「ミョン」効果。
    let pe = p.pitchEnv;
    let freqs = [
      [this.oscA.frequency, freq],
      [this.oscSub.frequency, subFreq],
      [this.oscTri.frequency, freq]
    ];
    if(this.oscB) freqs.push([this.oscB.frequency, freq]);
    // Plan 3: 音程の入り方。bend(掬い上げ) > pitchEnv(音色の「ミョン」) > glide(直前音から滑る) > 即時。
    // bendとpitchEnvは向きが逆(下から / 上から)なので同時には掛けない。
    let ratio = (this._lastFreq > 0)? (this._lastFreq / freq) : 0;
    for(let cnt=0;cnt<freqs.length;cnt++){
      let fp = freqs[cnt][0];
      let fv = freqs[cnt][1];
      fp.cancelScheduledValues(t);
      if(bend && bend.from){
        fp.setValueAtTime(fv * Math.pow(2, bend.from / 1200), t);
        fp.exponentialRampToValueAtTime(fv, t + Math.max(0.01, bend.time || 0.04));
      }else if(pe != undefined){
        fp.setValueAtTime(fv * Math.pow(2, pe.amount / 12), t);
        fp.exponentialRampToValueAtTime(fv, t + pe.decay);
      }else if((glideSec > 0)&&(ratio > 0)&&(Math.abs(1 - ratio) > 0.005)){
        // サブ/トライも同じ比率で動かす(オクターブ関係を保ったまま滑らせる)
        fp.setValueAtTime(fv * ratio, t);
        fp.exponentialRampToValueAtTime(fv, t + glideSec);
      }else{
        fp.setValueAtTime(fv, t);
      }
    }
    this._lastFreq = freq;
    // フィルタエンベロープ
    let f = this.filter.frequency;
    f.cancelScheduledValues(t);
    f.setValueAtTime(p.filter.cutoff + p.filter.envAmount, t);
    f.setTargetAtTime(p.filter.cutoff, t, p.filter.envDecay);
    // ADSR
    // 必ずcancelAndHoldAtTime(t)を使うこと(tまでの軌道=前音のリリースを保持し、tの保持値からアタック)。
    // cancelScheduledValues+「現在値アンカー」はplayerの呼び出しパターン(即時release→約0.1秒先のattack)で
    // リリースを上書きしてしまい、エンベロープが閉じなくなる。
    let g = this.env.gain;
    g.cancelAndHoldAtTime(t);
    if(this._primed != true){
      // 1音目だけはタイムラインにイベントが無く、linearRampが「直前のイベント=時刻0」から
      // 補間されるため発音前にじわじわ音量が上がる(「ポ」の原因)。tに0を置いて起点を作る。
      // この時点の値は確実に0なので段差(クリック)にはならない。
      g.setValueAtTime(0, t);
      this._primed = true;
    }
    g.linearRampToValueAtTime(peak, t + p.envelope.attack);
    g.setTargetAtTime(p.envelope.sustain * peak, t + p.envelope.attack, p.envelope.decay / 3);
    // ゲート(バックストップ): preset.gate秒後に自前でリリースを始める(冒頭のDEFAULT_GATEコメント参照)
    let gate = (typeof p.gate == "number")? p.gate : DEFAULT_GATE;
    g.setTargetAtTime(0, t + gate, p.envelope.release / 3);
  }
  // 前倒し量の係数(試聴用。0=前倒しなし、1.0=ピッチスイープ長ぶん)
  static setPitchLeadRatio(value){
    if(typeof value != "number" || !isFinite(value) || value < 0) return;
    PITCH_LEAD_RATIO = value;
  }
  static getPitchLeadRatio(){
    return PITCH_LEAD_RATIO;
  }
  // 発音を何秒前倒しすべきか(ミョン無しの音色は0)
  getAttackLead(){
    let pe = this.preset.pitchEnv;
    if(pe == undefined) return 0;
    return pe.decay * PITCH_LEAD_RATIO;
  }
  triggerRelease(time, releaseSec){
    let p = this.preset;
    let t = (time != undefined)? time : this.context.currentTime;
    let rel = (typeof releaseSec == "number" && releaseSec > 0)? releaseSec : p.envelope.release;
    let g = this.env.gain;
    g.cancelAndHoldAtTime(t);
    g.setTargetAtTime(0, t, rel / 3);
  }

  /**
   * 汎用パラメータ制御 (IParamControllable 準拠)
   */
  setControl(paramName, value, time, rampTime = 0.015, rampType = 'linear') {
    let t = (time != undefined) ? time : this.context.currentTime;
    let dur = Math.max(0.008, rampTime);

    if (paramName === 'cutoff' || paramName === 'filter') {
      this.filter.frequency.cancelScheduledValues(t);
      this.filter.frequency.setValueAtTime(this.filter.frequency.value, t);
      this.filter.frequency.exponentialRampToValueAtTime(Math.max(20, value), t + dur);
    } else if (paramName === 'resonance' || paramName === 'q' || paramName === 'reso') {
      this.filter.Q.cancelScheduledValues(t);
      this.filter.Q.setValueAtTime(this.filter.Q.value, t);
      this.filter.Q.linearRampToValueAtTime(Math.max(0, value), t + dur);
    } else if (paramName === 'sub' || paramName === 'subLevel') {
      this.subGain.gain.cancelScheduledValues(t);
      this.subGain.gain.setValueAtTime(this.subGain.gain.value, t);
      this.subGain.gain.linearRampToValueAtTime(Math.max(0, value), t + dur);
    } else if (paramName === 'decay') {
      this.preset.envelope.decay = Math.max(0.01, value);
    }
  }

  dispose(){
    try{
      this.oscA.stop();
      if(this.oscB) this.oscB.stop();
      this.oscSub.stop();
      this.oscTri.stop();
    }catch(e){
      if(DEB) console.log("analogBass.dispose() " + e);
    }
    this.oscA.disconnect();
    if(this.oscB) this.oscB.disconnect();
    this.oscSub.disconnect();
    this.oscTri.disconnect();
    this.mainGain.disconnect();
    this.subGain.disconnect();
    this.triGain.disconnect();
    this.filter.disconnect();
    this.env.disconnect();
    this.normGain.disconnect();
    this.shaper.disconnect();
  }
}

export default analogBass;
