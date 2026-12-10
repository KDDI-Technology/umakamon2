// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/vfx/bars.mjs) for umakamon2. Not modified.

// bars.mjs
//
// VFX「バー」。グラフィックイコライザーのような棒のアニメーション。パターンをノブ1で切り替える。
// 周波数には対応させず、音の大きさ(ctx.level())とドラム(hit())・曲の16分(tick())に合わせて動く。
//
// パターン(ノブ1。0〜127 を PATTERNS の数で等分):
//   0 classic … 前の testBars.mjs の表現(ピンクと白の太い棒8本が波のように伸び縮みする)。伸びる幅が音の大きさに合う
//   1 fine    … 細い棒がたくさん並び、上下に伸び縮みする(棒ごとにまちまち。すぐ伸び、ゆっくり落ちる)
//   2 wave    … wavプレイヤーの波形のように、音の大きさの縦線が左から右へ流れていく
//   3 radial  … 円の周りに細い棒が放射状に並び、外へ伸び縮みする。ゆっくり回る
//   4 meter   … LEDのレベルメーター。四角いブロックが積み上がり、上にピークの印が残って落ちる
//   5 steps   … 16本の棒が、曲の16分ごとに左から順に跳ねる(リズムが見える)。キックで全体が跳ねる
//
// 音への反応:
//   音の大きさ … ctx.level()(直近のピーク、だいたい0〜0.5)を LEVEL_SCALE 倍して0〜1にする。すぐ上がり、ゆっくり下がる。
//                分からないとき(null)は、拍で上げて下げる
//   ドラム     … キック・スネアで一瞬強くなる。DRUM_HOLD_SEC 秒 hit が来なければ、拍をキックとして扱う
//
// ノブ(static knobs で差し替え):
//   ノブ1(番号0) pattern … パターンの切り替え(ホストの「大きさ」の代わり)
//   ノブ2(番号1) は、ホストの決まった働き(回転とランダムパン = 位置と回転)のまま
//   ノブ3(番号2) は、ホストの決まった働き(透明度)のまま
//   ノブ4(番号3) scale   … 大きさ(ホストの「スピード」の代わり)。ホストの大きさと同じ: 64で等倍、32回すごとに2倍(0で1/4倍、127で約3.9倍)
//
// 出る位置: start のたびに画面内のランダムな位置(randomPosition)。
// 座標は 600×600 の箱(原点が中央)で描き、画面の短い辺に合わせて拡大する(前の testBars.mjs と同じ)。
// VFXの書き方は sample.mjs を参照。

import { Container, Graphics } from "../deps/pixi-v8-webworker.min.mjs";

const PATTERNS = ["classic", "fine", "wave", "radial", "meter", "steps"];
const BOX = 600;               // 描く箱の大きさ(画面の短い辺がこの大きさになる)
const PINK = 0xFF4FA3;
const WHITE = 0xFFFFFF;

const LEVEL_SCALE = 2;         // 出力レベルに掛ける倍率(0.5で目一杯)
const LEVEL_RELEASE = 1.5;     // 音が小さくなったときに下がる速さ(1秒あたりに下がる量)
const BEAT_LV = 0.8;           // 音の大きさが分からないとき、拍で上げる量
const KICK_DECAY = 9;          // ドラムで強くなった分が戻る速さ(1秒あたり e^-x 倍)
const DRUM_HOLD_SEC = 2;       // この秒数 hit が来なければ、ドラムが届いていないとみなす
const BEAT_VEL = 0.7;          // ドラムが届かないとき、拍をこの強さのキックとして扱う
const TICK_LOST_SEC = 1;       // この秒数 tick が来なければ、steps は時間で進む
const STEP_SEC = 0.125;        // そのときの steps の進む間隔(秒)

const BANDS_MAX = 64;          // fine / radial / meter の棒の数の最大
const RISE = 18;               // 棒が伸びる速さ(1秒あたり e^-x の割合で目標へ寄せる)
const FALL = 1.6;              // 棒が落ちる速さ(1秒あたりに落ちる量。1で棒の高さいっぱい)

// classic(前の testBars.mjs と同じ寸法)
const CLASSIC_BARS = 8;
const CLASSIC_W = 36;
const CLASSIC_GAP = 16;
const CLASSIC_H = 320;
// fine
const FINE_BARS = 48;
const FINE_W = 5;
const FINE_GAP = 4;
const FINE_H = 340;
// wave
const WAVE_COLS = 160;         // 縦線の数
const WAVE_WIDTH = 560;        // 全体の幅
const WAVE_H = 320;            // 一番大きい音のときの縦線の長さ
const WAVE_SEC = 1 / 50;       // 縦線を1本足す間隔(秒)。WAVE_COLS × これ が画面を流れきる時間(3.2秒)
// radial
const RADIAL_BARS = 64;
const RADIAL_R = 90;           // 内側の半径
const RADIAL_LEN = 170;        // 一番伸びたときの長さ
const RADIAL_ROT = 0.15;       // 回る速さ(ラジアン/秒)
// meter
const METER_COLS = 12;
const METER_SEGS = 16;
const METER_W = 28;
const METER_SEG_H = 14;
const METER_GAP = 5;
const METER_TOP = 3;           // 上から何個のブロックをピンクにするか
const PEAK_HOLD = 0.35;        // ピークの印が止まっている秒数
const PEAK_FALL = 0.8;         // そのあと落ちる速さ(1秒あたり)
// steps
const STEPS = 16;
const STEP_W = 22;
const STEP_GAP = 9;
const STEP_H = 300;
const STEP_DECAY = 5;          // 跳ねた棒が戻る速さ(1秒あたり e^-x 倍)

const rand = (min, max) => min + (Math.random() * (max - min));

export default class BarsVfx {
  static randomPosition = true;   // start のたびに画面内のランダムな位置に出す
  static knobs = {
    0: {name: "pattern", initial: 0},   // パターン(0 = 前の testBars の表現)
    3: {name: "scale", initial: 64}     // 大きさ
  };
  constructor(ctx){
    this.ctx = ctx;
    this.container = new Container();
    this.g = null;
    this.pattern = 0;
    this.fit = 1;            // 画面に合わせる倍率
    this.scale = 1;          // 大きさのノブ
    this.t = 0;
    this.env = 0;            // 音の大きさ(0〜1)
    this.kick = 0;           // ドラムで強くなっている量(0〜1)
    this.drumT = null;       // 最後にドラムの hit が来た時刻(実時間の秒)
    this.tickT = null;       // 最後に tick が来た時刻(VFXの時間)
    this.tickCount = 0;
    this.stepT = 0;          // tick が来ないときに steps を進める時刻
    this.cur = -1;           // steps のいまの位置
    this.bands = [];         // fine / radial / meter の棒 [{h, peak, holdT, f1, f2, p1, p2}]
    this.steps = [];         // steps の棒の跳ね具合(0〜1)
    this.wave = [];          // wave の縦線の長さ(新しいものが先 = 左)
    this.waveT = 0;
  }
  async init(){
    this.g = new Graphics();
    this.container.addChild(this.g);
    this.resize(this.ctx.width, this.ctx.height);
  }
  setKnob(index, value){
    if(index == 0){
      this.pattern = Math.min(PATTERNS.length - 1, Math.floor((value / 128) * PATTERNS.length));
    }else if(index == 3){
      this.scale = Math.pow(2, (value - 64) / 32);
      this._applyScale();
    }
  }
  start(){
    this.t = 0;
    this.env = 0;
    this.kick = 0;
    this.drumT = null;
    this.tickT = null;
    this.tickCount = 0;
    this.stepT = 0;
    this.cur = -1;
    this.bands = [];
    for(let cnt = 0; cnt < BANDS_MAX; cnt++){
      this.bands.push({h: 0, peak: 0, holdT: 0, f1: rand(1.5, 5), f2: rand(5, 11), p1: rand(0, Math.PI * 2), p2: rand(0, Math.PI * 2)});
    }
    this.steps = new Array(STEPS).fill(0);
    this.wave = [];
    this.waveT = 0;
    this.update(0);
  }
  stop(){
  }
  tick(step, count){
    this.tickT = this.t;
    for(let cnt = 0; cnt < count; cnt++){
      this.tickCount++;
      this._step(this.tickCount % STEPS);
      if(this.tickCount % 4 == 0){
        if(!this._drums()) this._drum(BEAT_VEL);                 // ドラムが届かないときは拍をキックに
        if(this._level() == null) this.env = Math.max(this.env, BEAT_LV);   // 音の大きさが分からないときは拍で上げる
      }
    }
  }
  // ドラムが鳴ったとき(ホストが update の直前に呼ぶ)
  hit(name, vel, count){
    if((name != "kick") && (name != "snare")) return;
    this.drumT = performance.now() / 1000;
    let v = Math.min(1, Math.max(0, vel));
    this._drum((name == "kick")? 0.6 + (0.4 * v) : 0.3 + (0.3 * v), name == "kick");
  }
  _drums(){
    return (this.drumT != null) && ((performance.now() / 1000) - this.drumT < DRUM_HOLD_SEC);
  }
  // ドラムへの反応(amount=0〜1)
  _drum(amount, kick = true){
    this.kick = Math.max(this.kick, amount);
    // 棒をいくつか跳ね上げる(キックは多め)
    for(let b of this.bands){
      if(Math.random() < (kick? 0.6 : 0.3)) b.h = Math.max(b.h, Math.min(1, amount * rand(0.6, 1.1)));
    }
    if(kick) for(let cnt = 0; cnt < STEPS; cnt++) this.steps[cnt] = Math.max(this.steps[cnt], 0.35 * amount);
  }
  // steps を1つ進めて、その棒を跳ねさせる(強さは音の大きさで変える)
  _step(index){
    this.cur = index;
    let accent = (index % 4 == 0)? 1 : 0.7;
    this.steps[index] = Math.max(this.steps[index], accent * (0.45 + (0.55 * this._drive())));
  }
  _level(){
    let lv = (this.ctx.level != undefined)? this.ctx.level() : null;
    return Number.isFinite(lv)? Math.min(1, Math.max(0, lv * LEVEL_SCALE)) : null;
  }
  // 棒を動かす強さ(0〜1)。音の大きさにドラムを足す
  _drive(){
    return Math.min(1, this.env + (0.5 * this.kick));
  }
  update(dt){
    this.t += dt;
    // 音の大きさ: すぐ上がり、ゆっくり下がる
    let lv = this._level();
    this.env = Math.max(0, this.env - (LEVEL_RELEASE * dt));
    if(lv != null) this.env = Math.max(this.env, lv);
    this.kick *= Math.exp(-KICK_DECAY * dt);
    let drive = this._drive();
    // tick が来ていない間は、steps を時間で進める
    if((this.tickT == null) || (this.t - this.tickT > TICK_LOST_SEC)){
      if(this.t >= this.stepT){
        this._step((this.cur + 1) % STEPS);
        this.stepT = this.t + STEP_SEC;
      }
    }
    for(let cnt = 0; cnt < STEPS; cnt++) this.steps[cnt] *= Math.exp(-STEP_DECAY * dt);
    // 棒(fine / radial / meter で共通)。目標まですぐ伸び、ゆっくり落ちる
    let rise = 1 - Math.exp(-RISE * dt);
    for(let b of this.bands){
      let shape = 0.5 + (0.3 * Math.sin((b.f1 * this.t) + b.p1)) + (0.2 * Math.sin((b.f2 * this.t) + b.p2));
      let target = drive * shape;
      b.h = (target > b.h)? b.h + ((target - b.h) * rise) : Math.max(target, b.h - (FALL * dt));
      if(b.h >= b.peak){
        b.peak = b.h;
        b.holdT = this.t;
      }else if(this.t - b.holdT > PEAK_HOLD){
        b.peak = Math.max(b.h, b.peak - (PEAK_FALL * dt));
      }
    }
    // wave: 一定の間隔で縦線を左に足し、右へ流す
    this.waveT += dt;
    let add = Math.min(WAVE_COLS, Math.floor(this.waveT / WAVE_SEC));
    this.waveT -= add * WAVE_SEC;
    if(this.waveT > WAVE_SEC) this.waveT = 0;
    for(let cnt = 0; cnt < add; cnt++){
      // 波形らしく、1本ごとに少しばらつかせる
      this.wave.unshift(Math.min(1, drive * rand(0.55, 1.05)));
    }
    if(this.wave.length > WAVE_COLS) this.wave.length = WAVE_COLS;
    this._draw();
  }
  _draw(){
    let g = this.g;
    g.clear();
    let pat = PATTERNS[this.pattern];
    if(pat == "classic"){
      // 前の testBars.mjs と同じ(中央を軸に上下へ伸びる)。伸びる幅を音の大きさに合わせる
      let total = (CLASSIC_BARS * CLASSIC_W) + ((CLASSIC_BARS - 1) * CLASSIC_GAP);
      let amp = 0.35 + (0.65 * this._drive());
      for(let cnt = 0; cnt < CLASSIC_BARS; cnt++){
        let s = (0.2 + (0.8 * Math.abs(Math.sin((this.t * Math.PI) + (cnt * 0.45))))) * amp;
        let h = CLASSIC_H * s;
        let x = (-total / 2) + (cnt * (CLASSIC_W + CLASSIC_GAP));
        g.rect(x, -h / 2, CLASSIC_W, h).fill({color: (cnt % 2 == 0)? PINK : WHITE});
      }
    }else if(pat == "fine"){
      let total = (FINE_BARS * FINE_W) + ((FINE_BARS - 1) * FINE_GAP);
      for(let cnt = 0; cnt < FINE_BARS; cnt++){
        let h = Math.max(2, FINE_H * this.bands[cnt].h);
        let x = (-total / 2) + (cnt * (FINE_W + FINE_GAP));
        g.rect(x, -h / 2, FINE_W, h);
      }
      g.fill({color: WHITE});
    }else if(pat == "wave"){
      let step = WAVE_WIDTH / WAVE_COLS;
      let left = -WAVE_WIDTH / 2;
      for(let cnt = 0; cnt < this.wave.length; cnt++){
        let h = Math.max(1.5, WAVE_H * this.wave[cnt]);
        g.rect(left + (cnt * step), -h / 2, step * 0.55, h);
      }
      g.fill({color: WHITE});
      // 真ん中の基準線
      g.rect(left, -0.5, WAVE_WIDTH, 1).fill({color: WHITE, alpha: 0.35});
    }else if(pat == "radial"){
      let rot = this.t * RADIAL_ROT;
      for(let cnt = 0; cnt < RADIAL_BARS; cnt++){
        let a = rot + ((cnt / RADIAL_BARS) * Math.PI * 2);
        let len = 6 + (RADIAL_LEN * this.bands[cnt].h);
        let c = Math.cos(a);
        let s = Math.sin(a);
        g.moveTo(RADIAL_R * c, RADIAL_R * s);
        g.lineTo((RADIAL_R + len) * c, (RADIAL_R + len) * s);
      }
      g.stroke({width: 3, color: WHITE, cap: "butt"});
      g.circle(0, 0, RADIAL_R - 8).stroke({width: 1.5, color: WHITE, alpha: 0.5});
    }else if(pat == "meter"){
      let total = (METER_COLS * METER_W) + ((METER_COLS - 1) * METER_GAP);
      let height = (METER_SEGS * METER_SEG_H) + ((METER_SEGS - 1) * METER_GAP);
      let bottom = height / 2;
      let seg = (row) => bottom - ((row + 1) * METER_SEG_H) - (row * METER_GAP);   // 下から row 番目のブロックの上端
      // 消えているブロック(うっすら)
      for(let col = 0; col < METER_COLS; col++){
        let x = (-total / 2) + (col * (METER_W + METER_GAP));
        for(let row = 0; row < METER_SEGS; row++) g.rect(x, seg(row), METER_W, METER_SEG_H);
      }
      g.fill({color: WHITE, alpha: 0.1});
      // 点いているブロック(上の METER_TOP 個はピンク)
      for(let pink = 0; pink < 2; pink++){
        for(let col = 0; col < METER_COLS; col++){
          let b = this.bands[col];
          let lit = Math.round(b.h * METER_SEGS);
          let x = (-total / 2) + (col * (METER_W + METER_GAP));
          for(let row = 0; row < lit; row++){
            if((row >= METER_SEGS - METER_TOP) == (pink == 1)) g.rect(x, seg(row), METER_W, METER_SEG_H);
          }
        }
        g.fill({color: (pink == 1)? PINK : WHITE});
      }
      // ピークの印
      for(let col = 0; col < METER_COLS; col++){
        let row = Math.min(METER_SEGS - 1, Math.round(this.bands[col].peak * METER_SEGS) - 1);
        if(row < 0) continue;
        let x = (-total / 2) + (col * (METER_W + METER_GAP));
        g.rect(x, seg(row), METER_W, 3);
      }
      g.fill({color: WHITE});
    }else{
      // steps: 下をそろえて上へ伸びる。いまの位置の棒は白、ほかはピンク
      let total = (STEPS * STEP_W) + ((STEPS - 1) * STEP_GAP);
      let bottom = STEP_H / 2;
      for(let white = 0; white < 2; white++){
        for(let cnt = 0; cnt < STEPS; cnt++){
          if((cnt == this.cur) != (white == 1)) continue;
          let h = 8 + ((STEP_H - 8) * Math.min(1, this.steps[cnt]));
          let x = (-total / 2) + (cnt * (STEP_W + STEP_GAP));
          g.rect(x, bottom - h, STEP_W, h);
        }
        g.fill({color: (white == 1)? WHITE : PINK});
      }
    }
  }
  _applyScale(){
    this.container.scale.set(this.fit * this.scale);
  }
  resize(w, h){
    this.fit = Math.min(w, h) / BOX;
    this._applyScale();
  }
}
