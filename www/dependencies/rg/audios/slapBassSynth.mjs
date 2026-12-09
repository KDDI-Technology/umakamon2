// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/audios/slapBassSynth.mjs) for umakamon2. Unmodified below this header.

// slapBassSynth.mjs
//
// 2026版(Plan 2): チョッパー/スラップベース専用の打撃・金属アタック音源。
//
// 本物のスラップ奏法の物理音響モデル(Thumb / Pop / Ghost)を忠実に合成:
//   1. Pop (プル): 弦を引っ張り上げて指板に叩きつける高域金属クリック(2.8k-4.5kHz) +
//                  ピッチスイープ(+7半音) + 急峻なレゾナントLPF(5.5k->1.2kHz, Q=6.5)
//   2. Thumb (サムピング): 親指で低音弦をフレットに叩きつける低域インパクト(90-130Hz) +
//                          打撃クラック(1.4k-2.2kHz) + パンチのあるアタック
//   3. Ghost (ミュート): 左手ミュートによるパーカッシブな「ツクッ」という打撃音

import CHORD_NAMES from "./chordNames.mjs";

const NAME_TO_MIDI = {};
for(let cnt=0;cnt<CHORD_NAMES.length;cnt++){
  NAME_TO_MIDI[CHORD_NAMES[cnt]] = cnt;
}
function nameToFreq(name){
  let midi = NAME_TO_MIDI[name];
  if(midi == undefined) return 440;
  return 440 * Math.pow(2, (midi - 69) / 12);
}

class SlapBassSynth {
  constructor(context){
    this.context = context;
    this.output = null;
    this._build();
  }

  _build(){
    let ctx = this.context;

    // メイン出力ゲイン (ベース本体に負けない十分なアタック音圧)
    this.mainGain = ctx.createGain();
    this.mainGain.gain.value = 1.6;

    // 高域サチュレータ (金属倍音のギラつきとアタック輪郭強調)
    this.shaper = ctx.createWaveShaper();
    let curve = new Float32Array(512);
    let drive = 2.2;
    let norm = Math.tanh(drive);
    for(let i=0; i<512; i++){
      let x = (i / 255.5) - 1;
      curve[i] = Math.tanh(drive * x) / norm;
    }
    this.shaper.curve = curve;
    this.shaper.oversample = "2x";
    this.shaper.connect(this.mainGain);

    // --- 1. Pop / Pull (プル) オシレータ & フィルター ---
    this.popOscSaw = ctx.createOscillator();
    this.popOscSaw.type = "sawtooth";
    this.popOscSq = ctx.createOscillator();
    this.popOscSq.type = "square";

    this.popFilter = ctx.createBiquadFilter();
    this.popFilter.type = "lowpass";
    this.popFilter.frequency.value = 1200;
    this.popFilter.Q.value = 6.5; // 強烈な金属レゾナンス

    this.popGain = ctx.createGain();
    this.popGain.gain.value = 0;

    this.popOscSaw.connect(this.popFilter);
    this.popOscSq.connect(this.popFilter);
    this.popFilter.connect(this.popGain);
    this.popGain.connect(this.shaper);

    this.popOscSaw.start();
    this.popOscSq.start();

    // --- 2. Thumb (サムピング) 低域インパクトオシレータ ---
    this.thumbOsc = ctx.createOscillator();
    this.thumbOsc.type = "sine";

    this.thumbFilter = ctx.createBiquadFilter();
    this.thumbFilter.type = "lowpass";
    this.thumbFilter.frequency.value = 600;
    this.thumbFilter.Q.value = 3.0;

    this.thumbGain = ctx.createGain();
    this.thumbGain.gain.value = 0;

    this.thumbOsc.connect(this.thumbFilter);
    this.thumbFilter.connect(this.thumbGain);
    this.thumbGain.connect(this.mainGain); // サムピング低域はサチュレータを通さずダイレクトに出力

    this.thumbOsc.start();

    // --- 3. フレット衝突金属ノイズバッファ (Pop用 & Thumb用) ---
    let bufferSize = Math.floor(ctx.sampleRate * 0.05); // 50ms
    let noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    let outData = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      // 最初の4msに強烈な打撃インパルス、その後急峻に減衰
      let env = Math.exp(-i / (ctx.sampleRate * 0.005));
      outData[i] = (Math.random() * 2 - 1) * env;
    }
    this.noiseBuffer = noiseBuffer;

    // Pop用高域金属フィルター (3.8kHz BPF)
    this.popClickFilter = ctx.createBiquadFilter();
    this.popClickFilter.type = "bandpass";
    this.popClickFilter.frequency.value = 3800;
    this.popClickFilter.Q.value = 4.5;

    this.popClickGain = ctx.createGain();
    this.popClickGain.gain.value = 1.8;
    this.popClickFilter.connect(this.popClickGain);
    this.popClickGain.connect(this.shaper);

    // Thumb用打撃クラックフィルター (1.8kHz BPF)
    this.thumbClickFilter = ctx.createBiquadFilter();
    this.thumbClickFilter.type = "bandpass";
    this.thumbClickFilter.frequency.value = 1800;
    this.thumbClickFilter.Q.value = 3.5;

    this.thumbClickGain = ctx.createGain();
    this.thumbClickGain.gain.value = 1.4;
    this.thumbClickFilter.connect(this.thumbClickGain);
    this.thumbClickGain.connect(this.mainGain);
  }

  chain(node){
    this.output = node;
    this.mainGain.connect(node);
    return this;
  }

  // スラップ音を発音
  // noteName: ベース本体の音名 (オクターブ上の音程がそのまま渡る)
  // time: 発音時刻
  // vel: ベロシティ
  // slapType: "pop" | "thumb" | "ghost" (省略時は "pop")
  triggerAttack(noteName, time, vel, slapType){
    let ctx = this.context;
    let t = (time != null) ? time : ctx.currentTime;
    let freq = nameToFreq(noteName);
    let v = (typeof vel === "number") ? Math.min(1.4, vel) : 1.0;
    let type = (typeof slapType === "string") ? slapType : "pop";

    if (type === "pop") {
      // --- 1. Pop (プル / 高音弦引っ張り) ---
      // (a) ピッチスイープ: +7半音から10msで目標ピッチへ急降下
      let f1 = this.popOscSaw.frequency;
      let f2 = this.popOscSq.frequency;
      f1.cancelScheduledValues(t);
      f2.cancelScheduledValues(t);
      let sweepStart = freq * Math.pow(2, 7 / 12);
      f1.setValueAtTime(sweepStart, t);
      f2.setValueAtTime(sweepStart, t);
      f1.exponentialRampToValueAtTime(freq, t + 0.010);
      f2.exponentialRampToValueAtTime(freq, t + 0.010);

      // (b) フィルターエンベロープ: 5500Hz -> 1200Hz へ25msで急降下(金属エッジ「パキーン」)
      let filt = this.popFilter.frequency;
      filt.cancelScheduledValues(t);
      filt.setValueAtTime(5500, t);
      filt.exponentialRampToValueAtTime(1200, t + 0.025);

      // (c) 振幅エンベロープ: 1ms アタック -> 45ms ディケイ
      let pg = this.popGain.gain;
      pg.cancelScheduledValues(t);
      pg.setValueAtTime(0, t);
      pg.linearRampToValueAtTime(1.3 * v, t + 0.001);
      pg.exponentialRampToValueAtTime(0.0001, t + 0.050);

      // (d) フレットクリックノイズ (3.8kHz 金属衝突)
      let noiseSource = ctx.createBufferSource();
      noiseSource.buffer = this.noiseBuffer;
      noiseSource.connect(this.popClickFilter);
      noiseSource.start(t);

    } else if (type === "thumb") {
      // --- 2. Thumb (サムピング / 親指叩き) ---
      // (a) 低域インパクト: 140Hz -> 85Hz のローエンドパンチ(ドスッ)
      let tf = this.thumbOsc.frequency;
      tf.cancelScheduledValues(t);
      tf.setValueAtTime(140, t);
      tf.exponentialRampToValueAtTime(85, t + 0.015);

      // (b) サム振幅エンベロープ: 1ms アタック -> 35ms ディケイ
      let tg = this.thumbGain.gain;
      tg.cancelScheduledValues(t);
      tg.setValueAtTime(0, t);
      tg.linearRampToValueAtTime(1.4 * v, t + 0.001);
      tg.exponentialRampToValueAtTime(0.0001, t + 0.038);

      // (c) 打撃クラックノイズ (1.8kHz 親指・フレット衝突)
      let noiseSource = ctx.createBufferSource();
      noiseSource.buffer = this.noiseBuffer;
      noiseSource.connect(this.thumbClickFilter);
      noiseSource.start(t);

    } else if (type === "ghost") {
      // --- 3. Ghost (左手ミュート打音) ---
      // ピッチ感の少ないパーカッシブな打音 (ツクッ)
      let noiseSource = ctx.createBufferSource();
      noiseSource.buffer = this.noiseBuffer;
      noiseSource.connect(this.thumbClickFilter);
      noiseSource.start(t);

      let pg = this.popGain.gain;
      pg.cancelScheduledValues(t);
      pg.setValueAtTime(0, t);
      pg.linearRampToValueAtTime(0.6 * v, t + 0.001);
      pg.exponentialRampToValueAtTime(0.0001, t + 0.020);
    }
  }

  dispose(){
    try {
      if (this.popOscSaw) {
        this.popOscSaw.stop();
        this.popOscSaw.disconnect();
      }
      if (this.popOscSq) {
        this.popOscSq.stop();
        this.popOscSq.disconnect();
      }
      if (this.thumbOsc) {
        this.thumbOsc.stop();
        this.thumbOsc.disconnect();
      }
      if (this.mainGain) this.mainGain.disconnect();
    } catch(e) {}
  }
}

export default SlapBassSynth;
