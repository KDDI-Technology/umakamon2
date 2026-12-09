// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/audios/chordPlayer.mjs) for umakamon2. Unmodified below this header.

import CHORD_NAMES from "./chordNames.mjs";
import Fm7Synth, { FM7_PRESETS } from "./fm7Synth.mjs";
import Pro5Synth, { PRO5_PRESETS } from "./pro5Synth.mjs";

const DEB = false;

const DEFAULT_GAIN_VALUE = 0.2; // tinySynth=1.0 FM7=0.2 Pro5=0.2
const GAIN_FADE = 0.012; // 36章: ゲイン即時変更時のマイクロフェード(クリック防止)

// 次の刻みが来たとき、直前の和音をどれだけ重ねてから離すか(秒)。
// 0だと切れ目が聞こえ、長いと和音が濁る。
const CHORD_OVERLAP = 0.03;

// 2026-12-04 ユーザー指摘「Pro5 は FM より大きそう。悪目立ちしないよう音量に気をつけて」:
// 同じ「単音の RMS 0.10」で校正していても、Pro5 はノコギリ波で高域が多く持続も長いので、コードの刻み(4声)の
// 聴感の音量(K特性)が FM7 の柔らかい音色(中央 -13.9dB)より 1〜5dB 大きかった。
// プリセットごとに、クリップの前(WASM の master_gain)で FM7 に揃える割合
const PRO5_CHORD_TRIM = { 0: 0.79, 2: 0.91, 3: 0.82, 5: 0.58, 8: 0.59, 9: 0.79, 11: 0.60 };
// このパートのボイスグループ番号(和音まるごとの操作用)
const CHORD_GROUP = 1;
// §19: アクセントが最弱のときの音量比。0だと弱い刻みが消えてしまうので下限を持たせる。
const VEL_FLOOR = 0.55;
// 2026-12-05 ユーザー指摘「立ち上がりの遅い音をコードで使うとリズムと合わない」: 前倒し(bass の getAttackLead と同じ考え方)。
// 聞こえ始める時刻(音色の getAttackLead = 音量が最大の半分に届くまで)と、下から滑り込む音程が落ち着くまでの一部を、拍より先に鳴らす。
// 離す時刻は拍のまま(前の和音を離す時刻・ゲートの長さは変えない)。
const ONSET_LEAD_MAX = 0.1;        // 前倒しの上限(秒)。player の先読み(0.15秒)の内に収める
const PITCH_APPROACH_RATIO = 0.3;  // 滑り込み(glide / slide / bend)の長さに掛ける係数。bass のミョン(PITCH_LEAD_RATIO)と同じ値

class chordPlayer{
  constructor(context) {
    this.loaded = false;
    this.now = null;
    this.nowGain = DEFAULT_GAIN_VALUE;
    this.context = context || null;
    this.defaultGain = this.nowGain;
    this._output = null;
    this.gain = null;
    this.synth = null;
    this.ready = false;
    this.synType = "FM7";
    this._synthIsPro5 = null; // 今持っている音源のエンジン(reload()で作り直しが要るかの判定用)
    this._activeVoices = []; // 直前の和音のボイスIDリスト(その和音だけを確実に離すため)
    this._prevVoiced = null;  // 直前に鳴らした音程(グライドの出発点)

    // trueのとき短エンベロープ(スタブ)で音作りする(master.chordStab)。
    this.stabMode = false;
    // trueのときサステインの残るドローン用エンベロープにする(chill)。
    this.droneMode = false;
    // サーバー供給のプリセット
    this.preset = null;
    this.fixedParam = null;
    this.glideProb = 0;
    this._lastChordKey = null;
    this._lastGlideAt = -100;
    // 32章: 旋法の微分音
    this.mughajamCents = null;
    this.mughajamMode = "avoid";
    this.mughajamVoice = 1;
    this.currentPresetIdx = 0;
  }
  // 29章: グライドの発生確率(0で無効)。曲頭に設定する。
  setGlide(prob){
    this.glideProb = (prob > 0)? prob : 0;
  }
  // 32章: 旋法の微分音。
  setMughajam(cents, mode, voice){
    this.mughajamCents = (cents != null)? cents : null;
    this.mughajamMode = (mode != null)? mode : "avoid";
    this.mughajamVoice = (voice != undefined)? voice : 1;
    // 微分音は発音時にピッチ(半音のfloat)へ足し込む。音源側に音律テーブルを持たせると
    // 和音の全声部が下がってしまい、「色付けは上声1つだけ」という意図と食い違う。
  }
  _centsFor(note, voiceIdx){
    if(this.mughajamCents == null) return 0;
    if(this.mughajamMode != "colour") return 0;      // 既定は和音を平均律に保つ
    if(voiceIdx != this.mughajamVoice) return 0;     // 色付けは上声1つだけ
    return this.mughajamCents[((note % 12) + 12) % 12] || 0;
  }
  setPreset(p){
    this.preset = p;
  }
  setFixedParam(p){
    this.fixedParam = p;
  }
  getFixedParam(){
    return { presetIdx: this.currentPresetIdx, gain: this.nowGain };
  }
  async setContext(context){
    this.dispose();
    this.context = context;
    this.gain = this.context.createGain();
    this.gain.gain.value = this.nowGain;
    this.gain.connect(this._output || this.context.destination);
    await this.load();
  }
  async init(synType){
    if(DEB) console.log("chordPlayer.init() with FM7");
    await this.reload();
  }
  // 音色の入れ替え。曲頭(_applySongChordSetup)とA/B区間の切り替え(_applySection)から呼ばれる。
  // plan4 §5.5 P0-2: **同じエンジンなら音源を作り直さない**。
  // 作り直すと AudioWorkletNode と wasm インスタンス(初期メモリぶん)が増え、しかも旧プロセッサは
  // process() が true を返し続けるので破棄されない(plan4 §5.2/§5.3-A)。
  // loadPreset() はアルゴリズム/6op/エンベロープ/リバーブIRまでメッセージで差し替えられるので、
  // FM7↔Pro5 のエンジン変更以外はインスタンスの作り直しが要らない。
  // 副作用として、区間頭で「worklet生成とwasm取得が終わるまで無音 → 復帰時にまとめて発音」も無くなる
  // (reload()は呼び出し側でawaitされていない)。
  async reload(){
    if(DEB) console.log("chordPlayer.reload()");
    if(this._canReuseSynth()){
      if(DEB) console.log("chordPlayer.reload() reuse synth (preset change only)");
      this.synth.allSoundOff();   // 鳴っていた和音は切る(作り直していた頃と同じ挙動)
      this._activeVoices = [];
      this._prevVoiced = null;
      this.currentPresetIdx = this._choosePresetIndex();
      this.synth.loadPreset(this.currentPresetIdx);
      this._applyPro5Trim();
      this.ready = true;
      return;
    }
    this.dispose();
    this.gain = this.context.createGain();
    this.gain.gain.value = this.nowGain;
    this.gain.connect(this._output || this.context.destination);
    await this.load();
  }
  // 2026-12-04: Pro5 の音量を FM7 に揃える(クリップの前で下げるので内部の歪みも減る)
  _applyPro5Trim(){
    if(!this._synthIsPro5 || (this.synth == null) || (typeof this.synth.setParam != "function")) return;
    const p = PRO5_PRESETS[this.currentPresetIdx];
    if((p == undefined)||(p.gain == undefined)) return;
    const trim = (PRO5_CHORD_TRIM[this.currentPresetIdx] != undefined)? PRO5_CHORD_TRIM[this.currentPresetIdx] : 1.0;
    this.synth.setParam("master_gain", p.gain * trim);
  }
  // 今持っている音源をそのまま使えるか(エンジンが同じで、繋がっていて、準備が済んでいる)
  _canReuseSynth(){
    if(!this.loaded || (this.synth == null) || (this.gain == null)) return false;
    if(typeof this.synth.loadPreset != "function") return false;
    return (this._synthIsPro5 === this._wantPro5());
  }
  _wantPro5(){
    return (this.synType === "Pro5" || this.synType === "pro5" || this.synType === "Prophet5");
  }
  setOutput(node){
    this._output = node;
    if(this.gain){
      this.gain.disconnect();
      this.gain.connect(this._output || this.context.destination);
    }
  }
  dispose(){
    if(this.loaded){
      if(this.synth != null){
        this.synth.allSoundOff();
        this.synth.dispose();
        this.synth = null;
      }
      if(this.gain != null){
        this.gain.disconnect();
        this.gain = null;
      }
      this.loaded = false;
      this.ready = false;
      this._synthIsPro5 = null;
    }
    // 音源を作り直すとIDは1から振り直されるので、古いIDは必ず捨てる
    this._activeVoices = [];
    this._prevVoiced = null;
  }
  _choosePresetIndex(){
    const isPro5 = (this.synType === "Pro5" || this.synType === "pro5" || this.synType === "Prophet5");
    if(this.fixedParam != null && typeof this.fixedParam.presetIdx === 'number'){
      return this.fixedParam.presetIdx;
    }
    if(this.preset != null){
      if(typeof this.preset.presetIdx === 'number') return this.preset.presetIdx;
      if(typeof this.preset.program === 'number') return this.preset.program;
    }
    if(isPro5){
      if(this.droneMode){
        // ドローン(Pro5): Warm Pad (3), Analog Strings (2), Organ (8)
        const droneCandidates = [3, 2, 8];
        return droneCandidates[Math.floor(Math.random() * droneCandidates.length)];
      }
      if(this.stabMode){
        // スタブ(Pro5 dance/techno): Poly Synth 5 (11), Pluck/Clav (5), Prophet Brass (0), Organ (8)
        const stabCandidates = [11, 5, 0, 11, 5, 8];
        return stabCandidates[Math.floor(Math.random() * stabCandidates.length)];
      }
      // 通常コード(Pro5):
      // 2026-12-04 ユーザー指摘「立ち上がりが遅いと使いにくい」: Analog Strings (2) は 90%まで 185ms かかるので外した(ドローンだけで使う)
      const candidates = [0, 11, 9, 8, 11];
      return candidates[Math.floor(Math.random() * candidates.length)];
    }
    if(this.droneMode){
      // ドローン(chill/ambient): Jazz Organ (16), Church Organ (19), Warm Pad (9), Full Strings (8)
      // plan6 §11.7: Soft Pad (24) を追加
      // 2026-12-04: 柔らかい音色 Hollow Choir (27) / Soft Strings (28) を追加
      const droneCandidates = [16, 19, 9, 8, 24, 27, 28];
      return droneCandidates[Math.floor(Math.random() * droneCandidates.length)];
    }
    if(this.stabMode){
      // スタブ(dance/techno/latin/funk): House Organ (18), Perc Organ (17), Clavinet (2), E.Piano 1 (0)
      // plan6 §11.7: ユーザー指摘「FM7が金属音ばかりでうるさい」。従来の4つはどれも打撃音(Click)層か高倍率の変調を持つので、
      // 柔らかい Soft E.Piano (20) / Warm Keys (21) を半分強の比率で混ぜる
      // 2026-12-04 ユーザー指摘「曲と曲の違いが減った」: 柔らかい音色を重複させて偏らせたのが一因。各音色1回ずつの均等にする
      // 2026-12-04 ユーザー指摘「コードで金属音を使うのはやめる。うるさすぎる」: 高い倍率の変調/搬送波を持つ
      // House Organ (18) / Perc Organ (17) / Clavinet (2) / E.Piano 1 (0, 14倍の tine) / E.Piano 2 (1, 14倍のベル) を外した。
      // これらは ARP で音量を抑えて使う(arp.mjs)。整数倍の加算合成のオルガン(16/19)と柔らかい音色だけにする
      // 2026-12-04 ユーザー要望「柔らかい音色を追加」: Felt Piano (25) / Flute Organ (29) / Mellow Brass Pad (32) を追加
      const stabCandidates = [16, 20, 21, 19, 25, 29, 32];
      return stabCandidates[Math.floor(Math.random() * stabCandidates.length)];
    }
    // 通常コード(jazz/latin/pop/neutral):
    // 立ち上がりの早いオルガン系(Jazz Organ 16, Perc Organ 17, House Organ 18)を高比率で配分
    // plan6 §11.7: 柔らかい Soft E.Piano (20) / Warm Keys (21) / Soft Pad (24) を追加
    // 2026-12-04: 各音色1回ずつの均等(柔らかい音色だけを重複させない)
    // 2026-12-04: 金属的な音色(0/1/17/18)を外した(スタブと同じ理由)
    // 2026-12-04: 柔らかい音色 25/27/28/29/32 を追加
    // 2026-12-04 ユーザー指摘「柔らかくても立ち上がりが遅いと使いにくい」: 90%に達するまでの実測で、
    // Full Strings (8) 615ms / Warm Pad (9) 265ms / Soft Pad (24) 125ms は刻みに遅れるので通常から外し、ドローンだけで使う。
    // 残りはどれも 25ms 以内
    const candidates = [16, 19, 20, 21, 25, 27, 28, 29, 32];
    return candidates[Math.floor(Math.random() * candidates.length)];
  }
  setGain(val,at){ // val = 0 - 1
    if(DEB) console.log("setGain() default="+this.defaultGain+" val="+val+" at="+at);
    this.nowGain = this.defaultGain * val;
    if(at == undefined){
      let now = this.context.currentTime;
      this.gain.gain.cancelScheduledValues(now);
      this.gain.gain.setValueAtTime(this.gain.gain.value,now);
      this.gain.gain.linearRampToValueAtTime(this.nowGain,now+GAIN_FADE); // 36章: クリック防止
    }else{
      this.gain.gain.linearRampToValueAtTime(this.nowGain,at);
    }
  }
  getTimbreName(){
    // currentPresetIdx は「今持っている音源」の表のindexなので、synTypeではなく実インスタンスで見る
    const isPro5 = (this._synthIsPro5 != null)? this._synthIsPro5 : this._wantPro5();
    if(isPro5){
      return PRO5_PRESETS[this.currentPresetIdx]?.name || `Pro5 Preset ${this.currentPresetIdx}`;
    }
    if(this.preset && this.preset.name){
      return this.preset.name;
    }
    return FM7_PRESETS[this.currentPresetIdx]?.name || `FM7 Preset ${this.currentPresetIdx}`;
  }
  async load(){
    const isPro5 = this._wantPro5();
    if(DEB) console.log("chordPlayer.load() " + (isPro5 ? "Pro5" : "FM7"));
    this.currentPresetIdx = this._choosePresetIndex();
    this.synth = isPro5
      ? new Pro5Synth(this.context, { role: "chord" })
      : new Fm7Synth(this.context, { role: "chord" });
    this._synthIsPro5 = isPro5;   // reload()で作り直しが要るかの判定に使う
    await this.synth.init(this.currentPresetIdx);
    this._applyPro5Trim();
    this.synth.connect(this.gain);
    this.ready = true;
    this.loaded = true;
  }
  // ex = サーバー供給の刻みの情報(seq[].chord)。
  //   vel   … アクセント(0〜1)。§19: 音数を減らした上で強弱を付けてグルーヴを作る
  //   expr  … { voices, glide, bend, vib } の表情。抽選はサーバー側で済んでいる(§7の教訓)
  play(chord,nextTime,ex){
    if (!this.synth) return;
    // plan6: 主題を最上音に持つコード(サーバーの chord.top)は、決めたボイシングをそのまま鳴らす(組み直すと主題の音が最上音でなくなる)
    let selected = ((ex != undefined)&&(ex.top != undefined)&&(ex.top != null))? Array.from(chord).sort((a, b) => a - b) : this.selectChordNote(chord);
    if(DEB) console.log("play FM7 chord: "+selected);

    let accent = ((ex != undefined)&&(ex.vel != undefined))? ex.vel : 1.0;
    let expr = ((ex != undefined)&&(ex.expr != undefined))? ex.expr : null;

    // §19: 弱い刻みは上声だけにして軽くする(低音を抜くと濁りが取れて刻みが前に出る)。
    // 間引いても声部の役割(配列のindex)は変えない。微分音の色付け声部(mughajamVoice)と
    // グライドの出発点は index で対応させているため、詰めると別の声部に当たってしまう。
    let keepFrom = 0;
    if((expr != null)&&(expr.voices != undefined)&&(selected.length > expr.voices)){
      keepFrom = selected.length - expr.voices;
    }

    this._lastChordKey = chord.join(",");

    // 直前のトリガの和音を、この和音の少し後に離す。
    // ボイスはIDで管理しているので「その和音だけ」を確実に離せる(§17.8-1 の当初の意図)。
    // 刻みが細かいときは自然に短く、フレーズ最後の和音は gateTime いっぱい鳴る。
    for(let cnt=0;cnt<this._activeVoices.length;cnt++){
      this.synth.release(this._activeVoices[cnt], { at: nextTime + CHORD_OVERLAP });
    }

    const newActive = [];
    const voiced = [];
    // ゲート長の上限(次のトリガが来なかったときに鳴り続けないための保険)
    // スタブ: 180ms, 通常: 1.2s, ドローン: 3.5s
    const gateTime = this.stabMode ? 0.18 : (this.droneMode ? 3.5 : 1.2);
    // §19: アクセントで音量を変える。accent=1.0 で従来値、弱い刻みは 55% まで落ちる。
    const velBase = (this.stabMode) ? 1.0 : (this.droneMode ? 0.75 : 0.88);
    const vel = velBase * (VEL_FLOOR + (1.0 - VEL_FLOOR) * accent);
    // グライド: コードが変わる瞬間に、前の和音の音程から滑って入る(§19)
    const glide = ((expr != null)&&(expr.glide > 0)&&(this._prevVoiced != null))? expr.glide : 0;
    // §23: スライド。半音〜全音下から目標の和音へ滑り込む。
    // グライドは「前の和音との差」なので同じ和音の連打では効かない。こちらは常に効く。
    const slide = ((expr != null)&&(expr.slide != undefined)&&(glide == 0))? expr.slide : null;
    // 前倒し: 音色の立ち上がり + 滑り込みの長さ×係数。予約の時刻(先読み)より前にはできないので今の時刻で頭打ち
    let approach = (glide > 0)? glide : ((slide != null)? (slide.sec || 0) : 0);
    if((expr != null)&&(expr.bend != undefined)) approach = Math.max(approach, expr.bend.time || 0);
    let early = ((typeof this.synth.getAttackLead == "function")? this.synth.getAttackLead() : 0) + approach * PITCH_APPROACH_RATIO;
    early = Math.min(ONSET_LEAD_MAX, early);
    const on = (early > 0)? Math.max(this.context.currentTime, nextTime - early) : nextTime;

    for(let cnt=0;cnt<selected.length;cnt++){
      try{
        let note = selected[cnt];
        let cents = this._centsFor(note, cnt);
        // ピッチは半音のfloat。微分音はここへ足し込む(丸めないので解放を取りこぼさない)
        let target = note + (cents / 100.0);
        voiced.push(target); // 間引いた声部も次のグライドの出発点として覚える
        if(cnt < keepFrom) continue;
        let from = target;
        let moveSec = glide;
        if((glide > 0)&&(this._prevVoiced[cnt] != undefined)){
          from = this._prevVoiced[cnt];
        }else if(slide != null){
          from = target + slide.semi;
          moveSec = slide.sec;
        }
        let id = this.synth.attack({ pitch: from, vel: vel, at: on, group: CHORD_GROUP });
        if(from != target) this.synth.pitch(id, { to: target, sec: moveSec, at: on });
        if((expr != null)&&(expr.bend != undefined)){
          this.synth.bend(id, { from: expr.bend.from, sec: expr.bend.time, at: on });
        }
        if((expr != null)&&(expr.vib != undefined)){
          this.synth.vib(id, { rateHz: expr.vib.rateHz, cents: expr.vib.cents, delay: expr.vib.delay, at: on });
        }
        this.synth.release(id, { at: nextTime + gateTime });
        newActive.push(id);
      }catch(e){
        if(DEB) console.log("ERROR CATCHED: "+e);
      }
    }
    this._activeVoices = newActive;
    if(voiced.length > 0) this._prevVoiced = voiced;
  }
  stop(){
    if (this.synth) {
      this.synth.allSoundOff();
    }
    this._activeVoices = [];
    this._prevVoiced = null; // 曲が変わったら前の和音からは滑らせない
  }
  selectChordNote(chord){
    if(!chord || chord.length === 0) return [60, 64, 67];

    // ソートしてユニークな音高を抽出
    let raw = Array.from(new Set(chord)).sort((a, b) => a - b);
    if(raw.length < 3){
      raw.push(raw[0] + 12);
      raw.push(raw[1] ? raw[1] + 12 : raw[0] + 19);
    }

    // 和音の音の展開を広くする(Open / Spread Voicing):
    // 密集した同一オクターブへのまとめ込みをやめ、
    // ・下声(ルート/5th): MIDI 48〜55 (C3〜G3)
    // ・中声(3rd/7thガイドトーン): MIDI 60〜67 (C4〜G4)
    // ・上声(テンション 9th/11th/13th/トップノート): MIDI 67〜76 (G4〜E5)
    // へと音域を広げる。
    let voiced = [];

    // 1. 低域の基礎音 (ルートまたは第5音)
    let bassTone = raw[0];
    while(bassTone > 55) bassTone -= 12;
    while(bassTone < 45) bassTone += 12;
    voiced.push(bassTone);

    // 2. 中域の内声 (3rd / 7th)
    if(raw.length >= 2){
      let midTone = raw[1];
      while(midTone < 57) midTone += 12;
      while(midTone > 69) midTone -= 12;
      voiced.push(midTone);
    }

    // 3. 中高域の色彩音 (テンションまたは5th/7th)
    if(raw.length >= 3){
      let highTone = raw[2];
      while(highTone < 64) highTone += 12;
      while(highTone > 76) highTone -= 12;
      voiced.push(highTone);
    }

    // 4. 上声のトップノート (4音コードまたはテンション)
    if(raw.length >= 4){
      let topTone = raw[3];
      while(topTone < 67) topTone += 12;
      while(topTone > 79) topTone -= 12;
      voiced.push(topTone);
    } else {
      // 3音の場合はルートか第5音をオクターブ上でトップに重ねて豊かな広がりを作る
      let topTone = (raw[0] % 12) + 72; // C5付近
      if(!voiced.includes(topTone)) voiced.push(topTone);
    }

    voiced.sort((a, b) => a - b);
    return voiced;
  }

  /**
   * 汎用パラメータ制御 (IParamControllable 準拠)
   */
  setControl(paramName, value, time, rampTime = 0.015, rampType = 'linear') {
    if (paramName === 'gain' || paramName === 'volume') {
      this.setGain(value, time);
    } else if (paramName === 'filter' || paramName === 'cutoff') {
      if (this.effect && this.effect.frequency) {
        let t = (time != null) ? time : this.context.currentTime;
        this.effect.frequency.cancelScheduledValues(t);
        this.effect.frequency.setValueAtTime(this.effect.frequency.value, t);
        this.effect.frequency.exponentialRampToValueAtTime(Math.max(50, value), t + Math.max(0.008, rampTime));
      }
    }
  }
}

export default chordPlayer;
