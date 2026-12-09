// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/audios/lightarp.mjs) for umakamon2. Unmodified below this header.

const DEB = false;

const DEFAULT_GAIN_VALUE = 0.75; // 31章: tinysynth側のARPと音量を揃える(実測で9dB小さかった)

const ARP_MAX_NOTE = 96;      // 30章: オクターブ上げの上限(これを超える音は上げない)

const ZERO_FADE = 0.0015;     // 36章: 再トリガー/スロット再利用時にゼロへ滑らせる時間(クリック防止)
const GAIN_FADE = 0.012;      // 36章: ゲイン即時変更時のマイクロフェード(クリック防止)
const MIN_RELEASE = 0.06;     // 31章: 速いARPでも余韻を残す最短リリース(秒)。次の音に少しかぶる長さ

const GLIDE_TIME = 0.045;     // 29章: アクセントのグライドに掛ける時間(音価が短ければその6割まで)
const GLIDE_INTERVAL = 3.0;   // グライドを入れる最短間隔(秒)。ARPは音数が多いので間隔で頻度を抑える
const GLIDE_MIN_RATIO = 1.49; // 対象とする跳躍の下限(7半音)。狭い動きで滑らせても効果が分からない

// idx: 0=sine 1=square 2=sawtooth 3=triangle
// peak: max level (normalized across voices on apply)
// sustain: fraction of peak (0-1)
// attack/decay/release: seconds  detune: cents
const PRESETS = [
  // 0: Sharp Pluck — saw transient + tri body
  {voices:[
    {idx:2, peak:1.0, attack:0.001, decay:0.05, sustain:0.0,  release:0.02, detune:0},
    {idx:3, peak:0.5, attack:0.003, decay:0.12, sustain:0.07, release:0.04, detune:6}
  ], portamento:0, level:1.42},
  // 1: Soft Pluck — tri warm + sine sustain
  {voices:[
    {idx:3, peak:0.8, attack:0.003, decay:0.09, sustain:0.12, release:0.04, detune:0},
    {idx:0, peak:0.6, attack:0.006, decay:0.16, sustain:0.22, release:0.06, detune:0}
  ], portamento:0, level:0.92},
  // 2: Bell — sine long + tri click
  {voices:[
    {idx:0, peak:0.7, attack:0.004, decay:0.28, sustain:0.1,  release:0.1,  detune:0},
    {idx:3, peak:0.6, attack:0.001, decay:0.07, sustain:0.0,  release:0.04, detune:3}
  ], portamento:0, level:0.99},
  // 3: Organ Stab — square + saw
  {voices:[
    {idx:1, peak:0.7, attack:0.005, decay:0.06, sustain:0.28, release:0.03, detune:0},
    {idx:2, peak:0.5, attack:0.006, decay:0.08, sustain:0.22, release:0.04, detune:0}
  ], portamento:0, level:0.85},
  // 4: Bass Pluck — saw heavy + sine sub
  {voices:[
    {idx:2, peak:1.0, attack:0.001, decay:0.05, sustain:0.0,  release:0.02, detune:0},
    {idx:0, peak:0.35,attack:0.002, decay:0.09, sustain:0.0,  release:0.03, detune:0}
  ], portamento:0, level:1.32},
  // 5: Piano-like — sine click + saw body
  {voices:[
    {idx:0, peak:0.6, attack:0.001, decay:0.03, sustain:0.0,  release:0.02, detune:0},
    {idx:2, peak:0.8, attack:0.003, decay:0.13, sustain:0.04, release:0.05, detune:3}
  ], portamento:0, level:1.36},
  // 6: Mallet — sine body + tri shimmer
  {voices:[
    {idx:0, peak:0.8, attack:0.005, decay:0.2,  sustain:0.15, release:0.07, detune:0},
    {idx:3, peak:0.4, attack:0.002, decay:0.08, sustain:0.0,  release:0.04, detune:0}
  ], portamento:0, level:0.91},
  // 7: Brass Stab — square punch + saw body
  {voices:[
    {idx:1, peak:0.9, attack:0.005, decay:0.05, sustain:0.32, release:0.03, detune:0},
    {idx:2, peak:0.5, attack:0.006, decay:0.07, sustain:0.26, release:0.04, detune:0}
  ], portamento:0, level:0.81},
  // 8: Synth Lead — saw + tri detuned
  {voices:[
    {idx:2, peak:0.8, attack:0.004, decay:0.09, sustain:0.16, release:0.05, detune:0},
    {idx:3, peak:0.55,attack:0.005, decay:0.12, sustain:0.13, release:0.06, detune:7}
  ], portamento:0, level:1.27},
  // 9: Glassy — sine sustained + square transient
  {voices:[
    {idx:0, peak:0.65,attack:0.006, decay:0.3,  sustain:0.15, release:0.1,  detune:0},
    {idx:1, peak:0.65,attack:0.002, decay:0.04, sustain:0.0,  release:0.02, detune:2}
  ], portamento:0, level:0.9},
  // 10: Fuzzy — square + saw detuned
  {voices:[
    {idx:1, peak:0.65,attack:0.002, decay:0.07, sustain:0.14, release:0.03, detune:8},
    {idx:2, peak:0.8, attack:0.002, decay:0.06, sustain:0.12, release:0.03, detune:0}
  ], portamento:0, level:1.14},
  // 11: Warm — tri sustained + sine fundamental
  {voices:[
    {idx:3, peak:0.7, attack:0.006, decay:0.15, sustain:0.28, release:0.07, detune:3},
    {idx:0, peak:0.55,attack:0.005, decay:0.22, sustain:0.32, release:0.08, detune:0}
  ], portamento:0, level:0.86},
  // 12: Punchy — saw only, no sustain
  {voices:[
    {idx:2, peak:1.0, attack:0.001, decay:0.038,sustain:0.0,  release:0.018,detune:0}
  ], portamento:0, level:1.55},
  // 13: Hollow — tri + tiny sine
  {voices:[
    {idx:3, peak:0.9, attack:0.003, decay:0.1,  sustain:0.08, release:0.04, detune:0},
    {idx:0, peak:0.2, attack:0.006, decay:0.22, sustain:0.18, release:0.07, detune:0}
  ], portamento:0, level:1},
  // 14: Crystal — pure sine long tail
  {voices:[
    {idx:0, peak:1.0, attack:0.005, decay:0.38, sustain:0.06, release:0.12, detune:0}
  ], portamento:0, level:0.87},
  // 15: Chiptune — square only
  {voices:[
    {idx:1, peak:1.0, attack:0.001, decay:0.07, sustain:0.1,  release:0.025,detune:0}
  ], portamento:0, level:0.75},
  // 16: Fat — saw + tri wide detuned
  {voices:[
    {idx:2, peak:0.8, attack:0.002, decay:0.1,  sustain:0.07, release:0.04, detune:-7},
    {idx:3, peak:0.7, attack:0.003, decay:0.11, sustain:0.08, release:0.05, detune:7}
  ], portamento:0, level:1.58},
  // 17: Dreamy — sine + tri, portamento
  {voices:[
    {idx:0, peak:0.65,attack:0.006, decay:0.16, sustain:0.32, release:0.09, detune:0},
    {idx:3, peak:0.75,attack:0.007, decay:0.19, sustain:0.3,  release:0.1,  detune:0}
  ], portamento:0.04, level:0.84},
  // 18: Electric — square transient + saw sustain
  {voices:[
    {idx:1, peak:0.75,attack:0.001, decay:0.04, sustain:0.0,  release:0.02, detune:5},
    {idx:2, peak:0.7, attack:0.003, decay:0.09, sustain:0.16, release:0.04, detune:0}
  ], portamento:0, level:1.15},
  // 19: Smooth Glide — sine + saw, portamento
  {voices:[
    {idx:0, peak:0.7, attack:0.005, decay:0.13, sustain:0.22, release:0.07, detune:0},
    {idx:2, peak:0.65,attack:0.006, decay:0.15, sustain:0.2,  release:0.07, detune:2}
  ], portamento:0.03, level:1},
  // 20: Plinky — tri + sine ultra-fast
  {voices:[
    {idx:3, peak:0.9, attack:0.001, decay:0.032,sustain:0.0,  release:0.015,detune:0},
    {idx:0, peak:0.55,attack:0.001, decay:0.025,sustain:0.0,  release:0.012,detune:0}
  ], portamento:0, level:1.39},
  // 21: Octave Double — saw + tri octave up
  {voices:[
    {idx:2, peak:0.8, attack:0.002, decay:0.09, sustain:0.06, release:0.035,detune:0},
    {idx:3, peak:0.55,attack:0.003, decay:0.11, sustain:0.08, release:0.04, detune:1200}
  ], portamento:0, level:2},
  // 22: Flute — sine slow attack + tri breath
  {voices:[
    {idx:0, peak:0.8, attack:0.008, decay:0.12, sustain:0.45, release:0.07, detune:0},
    {idx:3, peak:0.35,attack:0.005, decay:0.07, sustain:0.12, release:0.05, detune:0}
  ], portamento:0.015, level:0.79},
  // 23: Clave — saw transient + sine snap
  {voices:[
    {idx:2, peak:0.8, attack:0.001, decay:0.022,sustain:0.0,  release:0.01, detune:0},
    {idx:0, peak:0.65,attack:0.001, decay:0.018,sustain:0.0,  release:0.008,detune:0}
  ], portamento:0, level:1.86},
  // 24: Wide Saw — saw + tri wide detuned
  {voices:[
    {idx:2, peak:0.8, attack:0.002, decay:0.11, sustain:0.09, release:0.04, detune:-10},
    {idx:3, peak:0.7, attack:0.002, decay:0.12, sustain:0.1,  release:0.05, detune:10}
  ], portamento:0, level:2}
];

const TYPES = ["sine", "square", "sawtooth", "triangle"];
// Pool size per voice lane. Safe for div≤2: slot reuse interval ≥246ms >> note duration ~57ms.
// div is capped at 2 in player.mjs getArpDiv() to match this constraint.
const POOL_SIZE = 6;

function noteToFreq(note) {
  return 440 * Math.pow(2, (note - 69) / 12);
}

class lightArpPlayer {
  constructor(context) {
    this.nowGain = DEFAULT_GAIN_VALUE;
    this.context = context;
    this.bpm = 120;
    this.intvTime = 60 / this.bpm / 4;
    this.cnt = 0;
    this.preset = PRESETS[0];
    this.lastFreq = 440;
    this._peakScale = 1;
    // 20章: サーバーから来る固定フレーズ。arp.mjs と同じ意味で扱う。
    this.phrase = null;
    this.chordCore = 0;
    this.rotate = 0;
    this.bars = 0;
    this.program = null;
    // 29章: グライド(ポルタメント)をアクセントとしてたまに差し込む確率。0で無効。
    this.glideProb = 0;
    this._lastGlideAt = -100;
    this.lastGlide = 0;
    this.mughajamCents = null;
    this._buildGraph();
    this._applyPreset(this.preset);
  }

  _buildGraph() {
    const ctx = this.context;

    this.gain = ctx.createGain();
    this.gain.gain.value = this.nowGain;
    this.gain.connect(ctx.destination);

    // Pre-allocate 2 voice lanes × POOL_SIZE oscillator+gain pairs.
    // Slots are reused in round-robin order; by the time a slot is reused,
    // its previous note has finished and its AudioParam queue is safe to clear.
    this._pool = [[], []];
    this._poolIdx = [0, 0];
    for(let lane = 0; lane < 2; lane++) {
      for(let i = 0; i < POOL_SIZE; i++) {
        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.value = 440;
        const eg = ctx.createGain();
        eg.gain.value = 0;
        osc.connect(eg);
        eg.connect(this.gain);
        osc.start();
        this._pool[lane].push({osc, eg});
      }
    }
  }

  _applyPreset(p) {
    // 31章: level は音色ごとの音量補正(1.0が従来値)。減衰の速いプラック系やデチューンで
    // 打ち消し合う音色は同じピークでも体感が小さく、速いARPだとほとんど聞こえなかったため、
    // 1ステップぶんの窓で測ったRMSが揃うように実測から決めた値を掛ける。
    let total = 0;
    for(let v of p.voices) total += v.peak;
    let level = (p.level != undefined)? p.level : 1;
    this._peakScale = (total > 0)? (level / total) : level;
  }

  // plan4 §5.5 P0-3: エンジン差し替え(player._applyArpEngine)で捨てられるときの後始末。
  // オシレータは start() 済みで走り続けるので、明示的に止めないと鳴らないまま生き残る。
  dispose() {
    this._stopGraph();
    this.gain = null;
    this._pool = [[], []];
  }
  _stopGraph() {
    if(this._pool == null) return;
    for(let lane of this._pool) {
      for(let slot of lane) {
        try { slot.osc.stop(); } catch(e) {}
        slot.osc.disconnect();
        slot.eg.disconnect();
      }
    }
    if(this.gain != null) this.gain.disconnect();
  }

  setContext(context) {
    for(let lane of this._pool) {
      for(let slot of lane) {
        try { slot.osc.stop(); } catch(e) {}
        slot.osc.disconnect();
        slot.eg.disconnect();
      }
    }
    this.gain.disconnect();
    this.context = context;
    this._buildGraph();
    this._applyPreset(this.preset);
  }

  setBPM(bpm) {
    this.bpm = bpm;
    this.intvTime = 60 / this.bpm / 4;
  }

  setReverb(lv) {
    // no-op
  }

  setGain(gain, at) {
    this.nowGain = DEFAULT_GAIN_VALUE * gain;
    if(at == undefined) {
      let now = this.context.currentTime;
      this.gain.gain.cancelScheduledValues(now);
      this.gain.gain.setValueAtTime(this.gain.gain.value, now);
      this.gain.gain.linearRampToValueAtTime(this.nowGain, now + GAIN_FADE); // 36章: クリック防止
    } else {
      this.gain.gain.linearRampToValueAtTime(this.nowGain, at);
    }
  }

  resetParam() {
    let idx = Math.floor(Math.random() * PRESETS.length);
    if(DEB) console.log("lightArp.resetParam idx=" + idx);
    this.program = idx;
    this.preset = PRESETS[idx];
    this._applyPreset(this.preset);
  }

  setProgram(program) {
    if(program == null) return;
    this.program = program % PRESETS.length;
    this.preset = PRESETS[this.program];
    this._applyPreset(this.preset);
  }

  getTimbreName() {
    return (this.program != null) ? `lightarp preset ${this.program}` : "lightarp preset 0";
  }

  resetPos() {
    this.cnt = 0;
  }

  // 以下4つは arp.mjs と同じAPI(どちらのエンジンでも同じフレーズが鳴るようにする)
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
  setChordCore(core){
    this.chordCore = (core != undefined)? core : 0;
  }
  advanceBar(){
    this.bars ++;
    if((this.phrase != null)&&(this.phrase.rotateBars > 0)&&((this.bars % this.phrase.rotateBars) == 0)){
      this.rotate = (this.rotate + 1) % this.phrase.steps.length;
    }
  }
  // 29章: グライドの発生確率(0で無効)。曲頭に設定する。
  setGlide(prob){
    this.glideProb = (prob > 0)? prob : 0;
  }
  // 32章: 旋法の微分音。ピッチクラスごとのセント表(絶対ピッチクラス基準)。
  setMughajam(cents){
    this.mughajamCents = (cents != null)? cents : null;
  }
  _centsFor(note){
    if(this.mughajamCents == null) return 0;
    return this.mughajamCents[((note % 12) + 12) % 12] || 0;
  }
  // このエンジンはプリセットで音色を選ぶ。番号を受けてもプリセット番号として扱う。
  setProgram(program){
    if((program == null)||(program == this.program)) return;
    this.program = program;
    this.preset = PRESETS[program % PRESETS.length];
    this._applyPreset(this.preset);
  }

  // vel: 0-127(省略時127相当)。arp.mjsと同様に強弱を受け取る。
  play(chord, _div, nextTime, vel) {
    if(!chord || chord.length === 0) return; // 曲の切り替わり直後などコードが未設定のことがある
    let div = (_div > 4) ? 4 : _div;
    if(!(div >= 1)) return;
    const intv = this.intvTime / div;
    const velScale = (vel != undefined) ? (vel / 127) : 1;

    for(let cnt = 0; cnt < div; cnt++) {
      let t = nextTime + intv * cnt;
      let note = this.selectNote(chord);
      this.cnt++;
      this._scheduleNote(noteToFreq(note), t, intv * 0.85, intv, velScale, this._centsFor(note));
    }
  }

  // plan6: 主題を持つ ARP(サーバーの seq[].arpMel)。主題の音(1音)をそのまま鳴らす。
  // 2026-12-04: arp.mjs にしか無く、Light の ARP で主題を持つ曲を鳴らすと player.playNote が毎ステップ例外を出して曲が進まなくなっていた
  playMel(note, nextTime, vel) {
    if((note == undefined)||(note == null)||isNaN(note)) return;
    let n = note;
    while(n > ARP_MAX_NOTE) n -= 12;
    const intv = this.intvTime; // 16分1つ分(play の div=1 と同じ)
    const velScale = (vel != undefined) ? (vel / 127) : 1;
    this._scheduleNote(noteToFreq(n), nextTime, intv * 0.85, intv, velScale, this._centsFor(n));
  }

  _scheduleNote(freq, t, dur, intv, velScale, cents) {
    if(velScale == undefined) velScale = 1;
    const p = this.preset;
    let portamento = Math.min(p.portamento, dur * 0.8);
    // 29章: プリセット固有のポルタメントが無い音色でも、跳躍したときだけ たまに滑らせる。
    // 音の構造が単純なぶん、アナログシンセらしい表情のアクセントになる。
    // ARPは音数が多いので、7半音以上の跳躍に限り、さらに前回から一定時間空ける。
    if((portamento <= 0)&&(this.glideProb > 0)&&(this.lastFreq > 0)&&((t - this._lastGlideAt) > GLIDE_INTERVAL)){
      let ratio = (freq > this.lastFreq)? (freq / this.lastFreq) : (this.lastFreq / freq);
      if((ratio >= GLIDE_MIN_RATIO)&&(Math.random() < this.glideProb)){
        portamento = Math.min(GLIDE_TIME, dur * 0.6);
        this._lastGlideAt = t;
      }
    }
    this.lastGlide = portamento;
    const ctx = this.context;
    const now = ctx.currentTime;

    for(let laneIdx = 0; laneIdx < p.voices.length; laneIdx++) {
      const v = p.voices[laneIdx];
      const slot = this._pool[laneIdx][this._poolIdx[laneIdx]];
      this._poolIdx[laneIdx] = (this._poolIdx[laneIdx] + 1) % POOL_SIZE;

      const peak = v.peak * this._peakScale * velScale;
      // 31章: 速いARP(32分)では音価が40ms前後しかない。立ち上がりが音価の2割を超えると
      // 山が立つ前に減衰へ入ってしまい「ほとんど聞こえない」音になるので、音価に応じて詰める。
      const atk = Math.min(v.attack, dur * 0.2);
      // 余韻も同じ理由。従来は音価の14%(最短5ms)まで刈っていたため、速いパターンほど痩せて
      // tinysynth側のARP(ノートオフまで0.2秒鳴る)より7.7dB小さかった。次の音に少しかぶらせる。
      const effRel = Math.min(Math.max(v.release, MIN_RELEASE), intv * 2);
      const decayEndT = Math.min(t + atk + v.decay, t + dur);

      // The slot's previous note ended long ago (POOL_SIZE slots of spacing).
      // Clear its entire event history and re-anchor at 0 before the new note.
      const eg = slot.eg;
      // 36章: スロットを使い回すとき、前の音の余韻が残っていると0への跳びがプチッと鳴る。
      // 現在値を保持してから1.5msで滑らせる(前の音が既に0なら何も起きない)。
      eg.gain.cancelAndHoldAtTime(now);
      eg.gain.linearRampToValueAtTime(0, now + ZERO_FADE);

      // Waveform and detune may change per preset; safe to set while gain=0
      slot.osc.type = TYPES[v.idx];
      slot.osc.detune.cancelScheduledValues(0);
      slot.osc.detune.setValueAtTime(v.detune + (cents || 0), now); // 32章: 旋法の微分音

      slot.osc.frequency.cancelScheduledValues(0);
      if(portamento > 0) {
        slot.osc.frequency.setValueAtTime(this.lastFreq, t);
        slot.osc.frequency.linearRampToValueAtTime(freq, t + portamento);
      } else {
        slot.osc.frequency.setValueAtTime(freq, t);
      }

      eg.gain.linearRampToValueAtTime(0, Math.max(t - ZERO_FADE, now + ZERO_FADE));
      eg.gain.linearRampToValueAtTime(peak, t + atk);
      eg.gain.linearRampToValueAtTime(peak * v.sustain, decayEndT);
      eg.gain.linearRampToValueAtTime(peak * v.sustain, t + dur);
      eg.gain.linearRampToValueAtTime(0, t + dur + effRel);
    }

    this.lastFreq = freq;
  }

  selectNote(chord) {
    if(this.phrase != null){
      return this.selectFromPhrase(chord);
    }
    let rand = Math.random();
    let shift;
    if(rand > 0.95) {
      shift = 48;
    } else if(rand > 0.6) {
      shift = 36;
    } else {
      shift = 24;
    }
    let idx = (chord.length - 1) - (this.cnt % chord.length);
    return chord[idx] + shift;
  }

  // 20章: 固定フレーズに従って音を選ぶ(arp.mjs と同じ規則)
  selectFromPhrase(chord) {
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

export default lightArpPlayer;
