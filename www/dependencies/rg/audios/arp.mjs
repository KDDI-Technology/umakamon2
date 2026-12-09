// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/audios/arp.mjs) for umakamon2. Unmodified below this header.

import CHORD_NAMES from "./chordNames.mjs";
import Fm7Synth, { FM7_PRESETS as FM7_PRESET_DEFS } from "./fm7Synth.mjs";
import Pro5Synth, { PRO5_PRESETS as PRO5_PRESET_DEFS } from "./pro5Synth.mjs";

const DEB = false;

const DEFAULT_GAIN_VALUE = 0.3;
const DEFAULT_MASTER_GAIN = 0.6;

const GAIN_FADE = 0.012; // 36章: ゲイン即時変更時のマイクロフェード(クリック防止)

const ARP_MAX_NOTE = 96; // 30章: オクターブ上げの上限(これを超える音は上げない)

const NOTE_GATE = 0.2; // 1音のゲート長(秒)。ボイスはIDで管理するので同じ音の連打でも食い合わない

// 2026-08-25 ユーザー指摘: 「ARP(鳴る回数の多いパート)にclav/bassの音を当てるのは悪目立ちする。
// 柔らかい音・丸みのあるシンセ・ソフトなマリンバ系にすること」。
// 従来はfm7Synth.mjs/pro5Synth.mjs側のcategory("chord"/"lead"/"bass"/"arp")を無視して
// 番号を直接並べていたため、category:"lead"の"CLAV 1 (Funk Clavinet)"やcategory:"bass"の
// "RES BASS"・アタックの強い"PLUCK/CLAV (Tight Percussive Clav)"がARPに混入していた。
// 実際に category:"arp"(かつ名前からも柔らかい/丸い/マレット系と分かる)ものだけに絞る。
// plan6 §11.7: ユーザー指摘「FM7が金属音ばかり」。5つのうち4つ(TUB BELLS / KOTO / SITAR / CRYSTAL FX)はアタックの
// スペクトル重心が 3.4〜9.2kHz の金属的な音だったので、柔らかい Soft Mallet (22) / Nylon Pluck (23) / Soft E.Piano (20) を
// 重みを付けて加えた(約6割が柔らかい音になる)
const FM7_PRESETS = [3, 4, 12, 13, 14, 22, 23, 20, 1];   // 2026-12-04: 各音色1回ずつの均等(柔らかい音色の重複をやめた)   // TUB BELLS / MARIMBA / KOTO / SITAR / CRYSTAL FX / SOFT MALLET / NYLON PLUCK / SOFT E.PIANO
// 2026-12-04 ユーザー指摘「コードで金属音はやめる。ARPで音量抑えめで使うのはよさそう」:
// コードから外した E.Piano 1/2 (0/1)・Perc Organ (17)・House Organ (18) を ARP に回し、
// 金属的な音色(ベル/琴/シタール/クリスタル含む)はプリセットごとに音量を下げる(下の METAL_TRIM)
FM7_PRESETS.push(0, 17, 18);
// 2026-12-04 ユーザー要望「柔らかい音色を追加」: Felt Piano (25) / Soft Vibes (26) / Muted Pluck (30) / Sine Pluck (31)
FM7_PRESETS.push(25, 26, 30, 31);
// 金属的な音色の音量の割合(載っていない音色は 1.0)
const METAL_TRIM = { 0: 0.6, 1: 0.6, 3: 0.55, 12: 0.7, 13: 0.6, 14: 0.55, 17: 0.6, 18: 0.65 };
// 2026-12-04 ユーザー指摘「立ち上がりが遅いと使いにくい」「Pro5 は FM より大きそう」:
// WARM PAD (3) は 90%まで 260ms かかり ARP の刻みに追いつかないので外し、立ち上がり 5ms の ELECTRIC PIANO (9) を入れた。
// 聴感の音量(K特性)は FM7 の柔らかい ARP の音色(約 -11.5dB)より BELL 5.6dB / SCI-FI 7.4dB 大きかったので、
// クリップの前(master_gain)で揃える(PRO5_TRIM)
const PRO5_PRESETS = [6, 7, 9];
const PRO5_TRIM = { 6: 0.52, 7: 0.43, 9: 1.0 };   // BELL・METALLIC / SCI-FI FX / ELECTRIC PIANO(PLUCK/CLAVは除外)

class arpPlayer{
  constructor(context, options = {}) {
    this.nowGain = DEFAULT_GAIN_VALUE;
    this.context = context;
    this.engine = options.engine || "fm7";
    if (this.engine === "pro5" || this.engine === "prophet5") {
      this.synth = new Pro5Synth(this.context, { role: "arp" });
      this.presetList = PRO5_PRESETS;
    } else {
      this.synth = new Fm7Synth(this.context, { role: "arp" });
      this.presetList = FM7_PRESETS;
    }
    this.gain = this.context.createGain();
    this.gain.connect(this.context.destination);
    this.gain.gain.value = this.nowGain;
    this.synth.connect(this.gain);
    this.ready = false;
    this.synth.init(0).then(() => {
      this.ready = true;
    });
    this.cnt = 0;
    this.bpm = 120;
    this.intvTime = 60 / this.bpm / 4;
    this.vel = 100;
    // 20章: サーバー(lib2026/arpgen.mjs)から来る固定フレーズ。nullなら従来の降順巡回+ランダムオクターブ。
    this.phrase = null;
    this.chordCore = 0;   // コード配列の先頭何音がコアトーンか(残りはテンション)
    this.rotate = 0;      // 転回量(フレーズの開始位置をずらす)
    this.bars = 0;        // 曲頭からの小節数(転回の周期判定用)
    this.program = null;  // 現在のプリセット番号(A/B切り替え用)
    this.mughajamCents = null; // 32章: ピッチクラスごとの微分音(セント)
  }
  // plan4 §5.5 P0-3: エンジン差し替え(player._applyArpEngine)で捨てられるときの後始末。
  // これが無いと wasm 音源(Fm7/Pro5)の worklet が鳴らないまま残る。
  dispose(){
    this.ready = false;
    if(this.synth != null){
      try{ this.synth.dispose(); }catch(e){}
      this.synth = null;
    }
    if(this.gain != null){
      try{ this.gain.disconnect(); }catch(e){}
      this.gain = null;
    }
  }
  // AudioContextごと作り直す(ノードは元のcontextに属するので音源も作り直す)
  async setContext(context){
    this.ready = false;
    try{ this.synth.dispose(); }catch(e){}
    if(this.gain != null){
      try{ this.gain.disconnect(); }catch(e){}
    }
    this.context = context;
    this.gain = this.context.createGain();
    this.gain.gain.value = this.nowGain;
    this.gain.connect(this.context.destination);
    this.synth = (this.engine === "pro5" || this.engine === "prophet5")
      ? new Pro5Synth(this.context, { role: "arp" })
      : new Fm7Synth(this.context, { role: "arp" });
    await this.synth.init((this.program != null)? this.program : 0);
    this.synth.setGain(DEFAULT_MASTER_GAIN * ((this.program != null)? this._trim(this.program) : 1.0)); // 作り直しで音源側の基準音量が既定へ戻るので入れ直す(2026-12-04: 音色ごとの割合も)
    if(this.program != null) this._applyPro5Trim(this.program);
    this.synth.connect(this.gain);
    this.ready = true;
  }
  setBPM(bpm){
    this.bpm = bpm;
    this.intvTime = 60 / this.bpm / 4;
  }
  setReverb(lv){
    this.synth.setReverb({ wet: lv });
  }
  setGain(gain,at){ // gain= 0-2
    this.nowGain = DEFAULT_GAIN_VALUE*gain;
    if(at == undefined){
      // 36章: 即時代入は鳴っている音の振幅が1サンプルで跳んでプチッと鳴る。12msで滑らせる。
      let now = this.context.currentTime;
      this.gain.gain.cancelScheduledValues(now);
      this.gain.gain.setValueAtTime(this.gain.gain.value,now);
      this.gain.gain.linearRampToValueAtTime(this.nowGain,now+GAIN_FADE);
    }else{
      this.gain.gain.linearRampToValueAtTime(this.nowGain,at);
    }
  }
  resetParam(){
    const list = this.presetList || FM7_PRESETS;
    let idx = Math.floor(Math.random() * list.length);
    if(DEB) console.log("resetProgram idx="+idx+" preset="+list[idx]);
    this.program = list[idx];
    this.synth.loadPreset(list[idx]);
    this.synth.setGain(DEFAULT_MASTER_GAIN * this._trim(list[idx]));
    this._applyPro5Trim(list[idx]);
  }
  resetPos(){
    this.cnt = 0;
  }
  // 32章: 旋法の微分音。ピッチは連続量なので、発音時に半音のfloatへ足し込む。
  // ボイスはIDで管理していて音程では照合しないため、微分音でも解放が取りこぼされない。
  setMughajam(cents){
    this.mughajamCents = (cents != null)? cents : null;
  }
  _centsFor(note){
    if(this.mughajamCents == null) return 0;
    return this.mughajamCents[((note % 12) + 12) % 12] || 0;
  }
  // 曲ごとのフレーズを設定する(master.arp)。nullで従来動作へ戻る。
  // Plan 2 §11: plan.altSteps があればBセクション用のフレーズとして保持する。
  setPhrase(plan){
    this.phrase = (plan != null && plan.steps != undefined && plan.steps.length > 0)? plan : null;
    this.phraseA = (this.phrase != null)? this.phrase.steps : null;
    this.phraseB = ((plan != null)&&(plan.altSteps != undefined)&&(plan.altSteps.length > 0))? plan.altSteps : null;
    // §11: true なら小節頭でフレーズの位置を戻さず走らせ続ける(小節ごとに始まりの音がずれる)
    this.freeRun = ((plan != null)&&(plan.freeRun == true));
    this.rotate = 0;
    this.bars = 0;
  }
  // Plan 2 §11: セクションが変わったときにフレーズを差し替える(A=原型 / B=変形)。
  useVariant(useB){
    if(this.phrase == null) return;
    let want = (useB && (this.phraseB != null))? this.phraseB : this.phraseA;
    if((want == null)||(this.phrase.steps === want)) return;
    this.phrase.steps = want;
    this.rotate = 0;
  }
  // コードが変わるたびに呼ぶ。coreはコアトーン数(テンションと区別するため)。
  setChordCore(core){
    this.chordCore = (core != undefined)? core : 0;
  }
  // 小節が進むたびに呼ぶ。rotateBars小節ごとにフレーズの開始位置を1つ回す=転回。
  advanceBar(){
    this.bars ++;
    if((this.phrase != null)&&(this.phrase.rotateBars > 0)&&((this.bars % this.phrase.rotateBars) == 0)){
      this.rotate = (this.rotate + 1) % this.phrase.steps.length;
    }
  }
  // プリセットを差し替える(A/Bの音色切り替え)。同じ番号なら何もしない。
  setProgram(program){
    if((program == null)||(program == this.program)) return;
    // 2026-12-04: B 音色の番号(arpgen の ALT_PROGRAMS)は FM7 の表の長さの剰余で読まれていたので、プリセットを足すと
    // 番号の対応がずれてベース/リードの音色が混ざる。ARP の候補の中から選び直す(Pro5 も同じ)
    if((this.presetList != null) && (this.presetList.indexOf(program) < 0)){
      program = this.presetList[((program % this.presetList.length) + this.presetList.length) % this.presetList.length];
      if(program == this.program) return;
    }
    this.program = program;
    this.synth.loadPreset(program);
    this.synth.setGain(DEFAULT_MASTER_GAIN * this._trim(program));
    this._applyPro5Trim(program);
  }
  // 2026-12-04: Pro5 の音量を FM7 に揃える(WASM の master_gain = クリップの前で下げる)
  _applyPro5Trim(program){
    if((this.engine !== "pro5") && (this.engine !== "prophet5")) return;
    let n = PRO5_PRESET_DEFS.length;
    let idx = ((program % n) + n) % n;
    let p = PRO5_PRESET_DEFS[idx];
    if((p == undefined)||(p.gain == undefined)) return;
    let trim = (PRO5_TRIM[idx] != undefined)? PRO5_TRIM[idx] : 1.0;
    this.synth.setParam("master_gain", p.gain * trim);
  }
  // 2026-12-04: 金属的な音色の音量を下げる割合(FM7 のみ)
  _trim(program){
    if((this.engine === "pro5") || (this.engine === "prophet5")) return 1.0;
    let n = FM7_PRESET_DEFS.length;
    let idx = ((program % n) + n) % n; // B 音色の番号は表の長さを超えることがある(loadPreset と同じく剰余で読む)
    return (METAL_TRIM[idx] != undefined)? METAL_TRIM[idx] : 1.0;
  }
  getTimbreName(){
    if(this.program == null) return "(default)";
    if(this.engine === "pro5" || this.engine === "prophet5"){
      return PRO5_PRESET_DEFS[this.program]?.name || `Pro5 Preset ${this.program}`;
    }
    return FM7_PRESET_DEFS[this.program]?.name || `FM7 Preset ${this.program}`;
  }
  // vel: このトリガーのベロシティ(0-127)。省略時は従来の固定値(this.vel)。
  // 強弱(アクセント)は呼び出し側で計算して渡す。
  play(chord,_div,nextTime,vel){
    if(DEB) console.log("arp.play() Called");
    if(chord == null) return; // 曲の切り替わり直後などコードが未設定のことがある
    let div = (_div > 4)? 4 : _div;
    let intv = this.intvTime / div;
    let v = (vel != undefined)? vel : this.vel;
    for(let cnt=0;cnt<div;cnt++){
      let timeAdd = intv * cnt;
      let note = this.selectNote(chord);
//      console.log("arp note="+note);
      let at = nextTime + timeAdd;
      let id = this.synth.attack({ pitch: note + (this._centsFor(note) / 100), vel: v / 127, at: at });
      this.synth.release(id, { at: at + NOTE_GATE });
      this.cnt ++;
    }
  }
  // plan6: 主題を持つ ARP。サーバーが決めた主題の音(1音)をそのまま鳴らす(フレーズの音選びは使わない)
  playMel(note,nextTime,vel){
    if((note == undefined)||(note == null)) return;
    let n = note;
    while(n > ARP_MAX_NOTE) n -= 12;
    let v = (vel != undefined)? vel : this.vel;
    let id = this.synth.attack({ pitch: n + (this._centsFor(n) / 100), vel: v / 127, at: nextTime });
    this.synth.release(id, { at: nextTime + NOTE_GATE });
  }
  selectNote(chord){
    if(this.phrase != null){
      return this.selectFromPhrase(chord);
    }
    // 音域は低め(+48廃止、+24中心)。リード(コード+12〜+36相当)との
    // 高音域での衝突を減らすため。
    let rand = Math.random();
    let shift;
    if(rand > 0.9){
      shift = 36;
    }else if(rand > 0.45){
      shift = 24;
    }else{
      shift = 12;
    }
    let idx = (chord.length-1) - (this.cnt % chord.length);
    return chord[idx]+shift;
  }
  // 20章: 固定フレーズに従って音を選ぶ。
  // step.d はコアトーンの度数インデックス、step.t はテンション枠。
  // テンションが無いコードではコアトーンで代替する(音が抜けないように)。
  selectFromPhrase(chord){
    let steps = this.phrase.steps;
    let step = steps[(this.cnt + this.rotate) % steps.length];
    let core = (this.chordCore > 0 && this.chordCore <= chord.length)? this.chordCore : chord.length;
    let idx;
    if((step.t == true)&&(core < chord.length)){
      let tenNum = chord.length - core;
      idx = core + (this.cnt % tenNum);
    }else{
      idx = step.d % core;
    }
    let note = chord[idx] + step.o;
    if(this._liftOctave()) note += 12;
    return (note > ARP_MAX_NOTE)? (note - 12) : note;
  }
  // 30章: 高音側へのジャンプ。固定フレーズは音の高さの起伏が毎小節同じで退屈になるので、
  // サイクル最後の小節はまるごと、それ以外は1音ごとに低確率で1オクターブ上げる。
  _liftOctave(){
    let p = this.phrase;
    if(p == null) return false;
    if((p.liftEvery > 0)&&((this.bars % p.liftEvery) == (p.liftEvery - 1))) return true;
    return (p.liftProb > 0)&&(Math.random() < p.liftProb);
  }
}

export default arpPlayer;
