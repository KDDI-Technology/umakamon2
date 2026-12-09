// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/audios/droneSynth.mjs) for umakamon2. Unmodified below this header.

// droneSynth.mjs
//
// 2026版(14.5章P2-①): chill専用のコードドローンシンセ。
// chillではコードが補助音ではなく主役の音になるため、chordPlayer(LightAMSynth)とは別に作る。
// 構成(1ボイスあたり):
//   pad層     : デチューンした2オシレータ → ローパスフィルタ(重厚なPad)
//   sparkle層 : リングモジュレーション(基音×非整数比キャリア)+シマー用LFO(キラキラ)
//   → ボイスエンベロープ(長いattack/高いsustain。次のリトリガーまで持続)
// 全ボイス → masterGain → 出力、および ロングディレイ(BPM非依存の秒指定、ピンポン)へセンド。
// プリセットはサーバー(lib2026/timbres.mjs)が master.chordTimbre {type:"drone", pad, sparkle, envelope, delay, gain} で供給。
//
// インターフェースはchordPlayerに合わせる(player.mjsからの差し替えを最小にするため):
//   setPreset(p) / reload() / play(chord, time) / stop() / setGain(val, at) / setOutput(node) / dispose() / loaded

import Delay from "./delay.mjs";

const DEB = false;

const VOICES = 3;
const DEFAULT_GAIN_VALUE = 1.0;

const DEFAULT_PRESET = {
  name: "warmDrone", type: "drone", gain: 0.9,
  pad: { osc: "sawtooth", detune: 8, cutoff: 900 },
  sparkle: { ratio: 3.005, level: 0.12, lfo: 0.08 },
  envelope: { attack: 1.5, decay: 2.0, sustain: 0.6, release: 4.0 },
  delay: { time: 0.75, feedback: 0.45, wet: 0.5 }
};

function midiToFreq(note){
  return 440 * Math.pow(2, (note - 69) / 12);
}

class droneSynth {
  constructor(context){
    this.context = context || null;
    this.loaded = false;
    this.now = null;
    this.preset = structuredClone(DEFAULT_PRESET);
    this.voices = [];
    this.masterGain = null;
    this.delay = null;
    this._output = null;
    this.defaultGain = DEFAULT_GAIN_VALUE;
    this.nowGain = DEFAULT_GAIN_VALUE;
  }
  setPreset(p){
    if(p != null){
      this.preset = p;
    }
  }
  setOutput(node){
    this._output = node;
    if(this.loaded){
      this.masterGain.disconnect();
      this.masterGain.connect(this._output || this.context.destination);
      this.masterGain.connect(this.delay.input);
    }
  }
  // プリセットからノードグラフを構築する(曲切替時に呼ぶ。既存グラフは破棄)
  reload(){
    this.dispose();
    let p = this.preset;
    let dest = this._output || this.context.destination;
    this.defaultGain = (typeof p.gain == "number")? p.gain : DEFAULT_GAIN_VALUE;
    this.nowGain = this.defaultGain;

    this.masterGain = this.context.createGain();
    this.masterGain.gain.value = this.nowGain;
    this.masterGain.connect(dest);

    // ロングディレイ(ピンポン)。BPM非依存の秒指定
    this.delay = new Delay(this.context);
    this.delay.setTimeSec(p.delay.time);
    this.delay.setFeedback(Math.round(Math.min(1, p.delay.feedback / 0.7) * 127)); // Delay.setFeedbackはMIDI 0-127→最大0.7
    this.delay.setWet(p.delay.wet);
    this.delay.connect(dest);
    this.masterGain.connect(this.delay.input);

    this.voices = [];
    for(let cnt=0;cnt<VOICES;cnt++){
      this.voices.push(this._buildVoice(p));
    }
    this.loaded = true;
  }
  _buildVoice(p){
    let ctx = this.context;
    // ボイスエンベロープ(この後段でpad/sparkle共通に開閉する)
    let env = ctx.createGain();
    env.gain.value = 0;
    env.connect(this.masterGain);

    // pad層: デチューンした2オシレータ → LPF → env
    let filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = p.pad.cutoff;
    filter.Q.value = 0.7;
    filter.connect(env);
    let oscA = ctx.createOscillator();
    let oscB = ctx.createOscillator();
    oscA.type = p.pad.osc;
    oscB.type = p.pad.osc;
    oscA.detune.value = p.pad.detune;
    oscB.detune.value = -p.pad.detune;
    let padGain = ctx.createGain();
    padGain.gain.value = 0.22; // 2オシレータ+3ボイス+ディレイの重なりでクリップしない水準に正規化(実測でpeak≒1.0/gain1.0)
    oscA.connect(padGain);
    oscB.connect(padGain);
    padGain.connect(filter);
    oscA.start();
    oscB.start();

    // sparkle層: リングモジュレーション。キャリア(基音×ratio)×モジュレータ(基音)
    // リングモジュレータはgain=0のGainNodeのgainへモジュレータをオーディオレート接続して作る(DSB-SC)
    let ring = ctx.createGain();
    ring.gain.value = 0;
    let carrier = ctx.createOscillator();
    carrier.type = "sine";
    let modulator = ctx.createOscillator();
    modulator.type = "sine";
    carrier.connect(ring);
    modulator.connect(ring.gain);
    // シマー: キャリアのデチューンを低速LFOで揺らす
    let lfo = ctx.createOscillator();
    lfo.type = "sine";
    lfo.frequency.value = p.sparkle.lfo;
    let lfoGain = ctx.createGain();
    lfoGain.gain.value = 12; // ±12セント
    lfo.connect(lfoGain);
    lfoGain.connect(carrier.detune);
    let sparkleGain = ctx.createGain();
    sparkleGain.gain.value = p.sparkle.level;
    ring.connect(sparkleGain);
    sparkleGain.connect(env);
    carrier.start();
    modulator.start();
    lfo.start();

    return { env: env, oscA: oscA, oscB: oscB, filter: filter, padGain: padGain,
      ring: ring, carrier: carrier, modulator: modulator, lfo: lfo, lfoGain: lfoGain, sparkleGain: sparkleGain };
  }
  // コード構成音から3音を選ぶ(低いドローンレジスタへ: ルート低め+上に2音)
  _selectNotes(chord){
    let sorted = Array.from(chord).sort((a,b)=>a-b);
    let root = sorted[0] + 12;
    let mid = (sorted.length > 1)? sorted[Math.floor(sorted.length/2)] + 24 : root + 7;
    let top = sorted[sorted.length-1] + 24;
    if(top <= mid) top = mid + 12;
    return [root, mid, top];
  }
  // リトリガー(chillでは8小節おき)。周波数を切り替えてエンベロープを掛け直す。
  // 前の音は各ボイスのエンベロープ内で自然に繋がる(音程はattack中に滑らかに移行)。
  play(chord, time){
    if(!this.loaded) return;
    let notes = this._selectNotes(chord);
    let p = this.preset;
    let t = (time != undefined)? time : this.context.currentTime;
    for(let cnt=0;cnt<VOICES;cnt++){
      let v = this.voices[cnt];
      let freq = midiToFreq(notes[cnt]);
      try{
        // 音程: 発音中なら短いグライドで移行(ブツ切れ防止)、無音からなら即設定
        v.oscA.frequency.cancelScheduledValues(t);
        v.oscB.frequency.cancelScheduledValues(t);
        v.oscA.frequency.setTargetAtTime(freq, t, 0.08);
        v.oscB.frequency.setTargetAtTime(freq, t, 0.08);
        v.carrier.frequency.cancelScheduledValues(t);
        v.carrier.frequency.setTargetAtTime(freq * p.sparkle.ratio, t, 0.08);
        v.modulator.frequency.cancelScheduledValues(t);
        v.modulator.frequency.setTargetAtTime(freq, t, 0.08);
        // エンベロープ: 現在値から attack かけて立ち上げ→decayでsustainへ
        let g = v.env.gain;
        g.cancelScheduledValues(t);
        g.setValueAtTime(Math.max(g.value, 0.0001), t);
        g.linearRampToValueAtTime(1.0, t + p.envelope.attack);
        g.setTargetAtTime(p.envelope.sustain, t + p.envelope.attack, p.envelope.decay / 3);
      }catch(e){
        if(DEB) console.log("droneSynth.play() ERROR: "+e);
      }
    }
    this.now = chord;
  }
  stop(){
    if(!this.loaded) return;
    let t = this.context.currentTime;
    let rel = this.preset.envelope.release;
    for(let cnt=0;cnt<this.voices.length;cnt++){
      let g = this.voices[cnt].env.gain;
      try{
        g.cancelScheduledValues(t);
        g.setValueAtTime(g.value, t);
        g.setTargetAtTime(0, t, rel / 3);
      }catch(e){
        if(DEB) console.log("droneSynth.stop() ERROR: "+e);
      }
    }
  }
  // chordPlayerと同じ意味論: val(0-1) × defaultGain(プリセットのgain)
  setGain(val, at){
    this.nowGain = this.defaultGain * val;
    if(!this.loaded) return;
    if(at == undefined){
      this.masterGain.gain.cancelScheduledValues(this.context.currentTime);
      this.masterGain.gain.setValueAtTime(this.nowGain, this.context.currentTime);
    }else{
      this.masterGain.gain.linearRampToValueAtTime(this.nowGain, at);
    }
  }
  dispose(){
    if(!this.loaded) return;
    for(let cnt=0;cnt<this.voices.length;cnt++){
      let v = this.voices[cnt];
      try{
        v.oscA.stop(); v.oscB.stop(); v.carrier.stop(); v.modulator.stop(); v.lfo.stop();
      }catch(e){}
      v.oscA.disconnect(); v.oscB.disconnect(); v.padGain.disconnect(); v.filter.disconnect();
      v.carrier.disconnect(); v.modulator.disconnect(); v.lfo.disconnect(); v.lfoGain.disconnect();
      v.ring.disconnect(); v.sparkleGain.disconnect(); v.env.disconnect();
    }
    this.voices = [];
    if(this.masterGain){ this.masterGain.disconnect(); this.masterGain = null; }
    if(this.delay){ this.delay.dispose(); this.delay = null; }
    this.loaded = false;
    this.now = null;
  }
}

export default droneSynth;
