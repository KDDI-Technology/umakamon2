// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/vfx/rings.mjs) for umakamon2. Not modified.

// rings.mjs
//
// VFX「リング」。中心を共有する何重ものサークルが、それぞれの速さ・向きで回る。
// サークルは1本ごとにデザインがランダムに違う(一部が切れた円弧・点線・丸い点・目盛り・二重線)。線の太さもまちまち。
// ドラムに合わせて拡大縮小する(ドクドク脈打つ)。キックで大きく、スネアで小さく。内側から外側へ少し遅れて伝わる。
// ドラムが届かないとき(DRUM_HOLD_SEC 秒 hit が来ないとき)は、拍をキックとして脈打つ。
//
// 中心: start のたびにランダムに選ぶ(ノブ2の道筋の上のランダムな所)。
//
// ノブ(static knobs で差し替え):
//   ノブ1(番号0) size     … 大きさとデザイン。サークルの本数を増減して大きさを表す(0で内側の1本だけ=小さい、127で RING_MAX 本=一番大きい)。
//                            新しく出てくるサークルは、そのたびにデザインをランダムに決め直す。
//                            本数が変わるたびに、出ているサークルのどれか1本もデザインを決め直す(固定のデザインにしない)
//   ノブ2(番号1) position … 位置。回すと中心が画面の中を動く(ノブの値に対応した道筋。端から POS_MARGIN だけ内側)。
//                            道筋はstartのたびにランダムにずらすので、出る位置はランダム。ホストの回転・パンはしない
//   ノブ3(番号2) は、ホストの決まった働き(透明度)のまま
//   ノブ4(番号3) speed    … 回る速さ。64で等速、0で1/4倍、127で4倍(SPEED_OCTAVES)。ホストの決まった働き(127で約3.9倍)と
//                            ほぼ同じ幅だが、回転だけに掛ける(脈打ち・出入りのフェード・位置の追従はドラムと実時間のまま)
//
// 座標は画面のピクセル(原点が画面の中央)。サークルの半径は画面の短い辺に対する割合で持つ。
// VFXの書き方は sample.mjs を参照。

import { Container, Graphics } from "../deps/pixi-v8-webworker.min.mjs";

const RING_MAX = 20;           // サークルの最大の本数(ノブ1が127のとき)
const R_FIRST = 0.04;          // 一番内側のサークルの半径(画面の短い辺に対する割合)
const R_LAST = 1.0;            // 一番外側のサークルの半径(同上)
const FADE_RATE = 6;           // 本数を変えたときに、サークルが出る・消える速さ(1秒あたりの透明度の変化)
const ROT_MIN = 0.08;          // 回る速さ(ラジアン/秒)。向きはサークルごとにランダム
const ROT_MAX = 0.9;
const POS_MARGIN = 0.1;        // 位置のノブで動く範囲の、画面の端からの余白(幅・高さに対する割合)
const POS_FOLLOW = 8;          // 位置のノブに中心が付いていく速さ(1秒あたり e^-x の割合で寄せる)
const PULSE_SCALE = 0.14;      // 脈打つ大きさ(キック最大で 1+これ 倍)
const PULSE_ATTACK = 0.03;     // 脈打って大きくなりきるまでの秒数
const PULSE_DECAY = 7;         // 元の大きさへ戻る速さ(1秒あたり e^-x 倍)
const PULSE_RIPPLE = 0.012;    // 1本外側へ行くごとに遅れる秒数(内から外へ伝わる)
const PULSE_KICK = 0.6;        // キックの強さ = これ + 残り×強さ(0〜1)
const PULSE_SNARE = 0.3;       // スネアの強さ = これ + 0.3×強さ
const HIT_KEEP = 6;            // 脈打ちの計算に使う、直近のドラムの数
const BEAT_VEL = 0.7;          // ドラムが届かないとき、拍をこの強さのキックとして扱う
const BEAT_STEPS = 4;          // ドラムが届かないときに脈打つ間隔(曲の16分の数)。4で1拍ごと
const DRUM_HOLD_SEC = 2;       // この秒数 hit が来なければ、ドラムが届いていないとみなす
const WIDTHS = [1, 1.5, 2, 3, 5, 8, 14];   // 線の太さの候補(画面の短い辺1000pxあたりのピクセル)。細くても0.8ピクセルより細くはしない
const SPEED_OCTAVES = 2;       // スピードのノブ: 64から端まで回したときに、2の何乗倍まで変わるか(2で1/4倍〜4倍)
const DESIGNS = ["arc", "arc", "dash", "dots", "ticks", "double"];   // デザインの候補(重複は出やすさ)

const rand = (min, max) => min + (Math.random() * (max - min));
const pick = (list) => list[Math.floor(Math.random() * list.length)];

export default class RingsVfx {
  static knobs = {
    0: {name: "size", initial: 64},       // 大きさ(サークルの本数)とデザイン
    1: {name: "position", initial: 64},   // 位置
    3: {name: "speed", initial: 64}       // 回る速さ(回転だけに掛ける)
  };
  constructor(ctx){
    this.ctx = ctx;
    this.container = new Container();
    this.w = ctx.width;
    this.h = ctx.height;
    this.unit = 1;
    this.rings = [];         // [{g, r, style, rot, alpha}](RING_MAX 本。内側から)
    this.count = 1;          // 出すサークルの本数
    this.t = 0;
    this.hits = [];          // 直近のドラム [{t, amount}]
    this.drumT = null;       // 最後にドラムの hit が来た時刻(実時間の秒)
    this.tickCount = 0;
    this.phase = {x: 0, y: 0};   // 位置の道筋のずれ(startのたびにランダム)
    this.posV = 0.5;         // 位置のノブ(0〜1)
    this.pos = {x: 0, y: 0}; // いまの中心(ピクセル、画面の中央が0)
    this.speed = 1;          // スピードのノブ(回転の倍率)
  }
  async init(){
    for(let cnt = 0; cnt < RING_MAX; cnt++){
      let g = new Graphics();
      g.visible = false;
      this.container.addChild(g);
      this.rings.push({g: g, r: 0, style: null, rot: 0, alpha: 0});
    }
    this.resize(this.ctx.width, this.ctx.height);
  }
  setKnob(index, value){
    if(index == 0){
      let n = 1 + Math.round((value / 127) * (RING_MAX - 1));
      if(n != this.count){
        this.count = n;
        // 出ているサークルのどれか1本のデザインを決め直す
        let shown = this.rings.filter((ring, cnt) => (cnt < n) && (ring.alpha > 0));
        if(shown.length > 0) this._restyle(pick(shown));
      }
    }else if(index == 1){
      this.posV = value / 127;
    }else if(index == 3){
      this.speed = Math.pow(2, ((value - 64) / ((value >= 64)? 63 : 64)) * SPEED_OCTAVES);   // 127でちょうど4倍
    }
  }
  start(){
    this.t = 0;
    this.hits = [];
    this.drumT = null;
    this.tickCount = 0;
    this.phase = {x: Math.random(), y: Math.random()};
    // 半径: 内側から外側へ、間隔をランダムにばらつかせて R_FIRST〜R_LAST に並べる
    let gaps = [];
    for(let cnt = 1; cnt < RING_MAX; cnt++) gaps.push(rand(0.6, 1.4));
    let total = gaps.reduce((a, b) => a + b, 0);
    let r = R_FIRST;
    for(let cnt = 0; cnt < RING_MAX; cnt++){
      let ring = this.rings[cnt];
      if(cnt > 0) r += (gaps[cnt - 1] / total) * (R_LAST - R_FIRST);
      ring.r = r;
      ring.alpha = (cnt < this.count)? 1 : 0;
      ring.g.rotation = rand(0, Math.PI * 2);
      this._restyle(ring);
    }
    let p = this._target();
    this.pos = {x: p.x, y: p.y};
    this.update(0);
  }
  stop(){
  }
  tick(step, count){
    for(let cnt = 0; cnt < count; cnt++){
      this.tickCount++;
      if((this.tickCount % BEAT_STEPS == 0) && !this._drums()) this._pulse(PULSE_KICK + ((1 - PULSE_KICK) * BEAT_VEL));
    }
  }
  // ドラムが鳴ったとき(ホストが update の直前に呼ぶ)
  hit(name, vel, count){
    if((name != "kick") && (name != "snare")) return;
    this.drumT = performance.now() / 1000;
    let v = Math.min(1, Math.max(0, vel));
    this._pulse((name == "kick")? PULSE_KICK + ((1 - PULSE_KICK) * v) : PULSE_SNARE + (0.3 * v));
  }
  _drums(){
    return (this.drumT != null) && ((performance.now() / 1000) - this.drumT < DRUM_HOLD_SEC);
  }
  _pulse(amount){
    this.hits.push({t: this.t, amount: amount});
    if(this.hits.length > HIT_KEEP) this.hits.shift();
  }
  // 位置のノブの値に対応した中心(ピクセル)。x と y で周期を変えた道筋(リサジュー)にして、回すと画面の中を広く動く
  _target(){
    let ax = (0.5 - POS_MARGIN) * this.w;
    let ay = (0.5 - POS_MARGIN) * this.h;
    return {
      x: ax * Math.sin(Math.PI * 2 * (this.posV + this.phase.x)),
      y: ay * Math.sin(Math.PI * 2 * ((this.posV * 2) + this.phase.y))
    };
  }
  // サークル1本のデザインをランダムに決めて描き直す
  _restyle(ring){
    let design = pick(DESIGNS);
    let style = {design: design, width: pick(WIDTHS), alpha: rand(0.55, 1)};
    if(design == "arc"){
      // 1〜4か所が切れた円。切れ目の大きさもまちまち
      let k = 1 + Math.floor(Math.random() * 4);
      let segs = [];
      let cuts = [];
      for(let cnt = 0; cnt < k; cnt++) cuts.push(Math.random());
      cuts.sort((a, b) => a - b);
      for(let cnt = 0; cnt < k; cnt++){
        let a0 = cuts[cnt];
        let a1 = (cnt + 1 < k)? cuts[cnt + 1] : cuts[0] + 1;
        let gap = Math.min((a1 - a0) * 0.6, rand(0.02, 0.15));
        segs.push([a0 + gap, a1]);
      }
      style.segs = segs;
    }else if(design == "dash"){
      style.n = 12 + Math.floor(Math.random() * 60);
      style.duty = rand(0.25, 0.7);
      style.width = Math.min(style.width, 5);
    }else if(design == "dots"){
      style.n = 16 + Math.floor(Math.random() * 64);
      style.width = Math.min(style.width, 5);
    }else if(design == "ticks"){
      style.n = 24 + Math.floor(Math.random() * 96);
      style.len = rand(0.008, 0.035);
      style.long = (Math.random() < 0.5)? 0 : 4 + Math.floor(Math.random() * 6);   // 何本ごとに長い目盛りにするか(0=なし)
      style.width = Math.min(style.width, 3);
      style.cover = (Math.random() < 0.5)? 1 : rand(0.3, 0.8);                      // 一周のうち目盛りのある割合
    }else{
      // double: 細い線2本を寄せて並べ、ところどころ切る
      style.sep = rand(0.006, 0.02);
      style.width = Math.min(style.width, 2);
      style.segs = [[0, rand(0.3, 0.6)], [rand(0.65, 0.75), rand(0.85, 0.98)]];
    }
    let speed = rand(ROT_MIN, ROT_MAX) * ((Math.random() < 0.5)? -1 : 1);
    ring.rot = speed;
    ring.style = style;
    this._draw(ring);
  }
  _draw(ring){
    let g = ring.g;
    let s = ring.style;
    g.clear();
    if(s == null) return;
    let u = this.unit;
    let r = ring.r * u;
    let width = Math.max(0.8, s.width * u / 1000);
    let color = 0xFFFFFF;
    let TAU = Math.PI * 2;
    let arcs = (rad, segs) => {
      for(let [a0, a1] of segs){
        g.moveTo(rad * Math.cos(a0 * TAU), rad * Math.sin(a0 * TAU));
        g.arc(0, 0, rad, a0 * TAU, a1 * TAU);
      }
    };
    if(s.design == "arc"){
      arcs(r, s.segs);
      g.stroke({width: width, color: color, alpha: s.alpha, cap: "butt"});
    }else if(s.design == "dash"){
      let segs = [];
      for(let cnt = 0; cnt < s.n; cnt++) segs.push([cnt / s.n, (cnt + s.duty) / s.n]);
      arcs(r, segs);
      g.stroke({width: width, color: color, alpha: s.alpha, cap: "butt"});
    }else if(s.design == "dots"){
      for(let cnt = 0; cnt < s.n; cnt++){
        let a = (cnt / s.n) * TAU;
        g.circle(r * Math.cos(a), r * Math.sin(a), width);
      }
      g.fill({color: color, alpha: s.alpha});
    }else if(s.design == "ticks"){
      let n = Math.max(1, Math.round(s.n * s.cover));
      for(let cnt = 0; cnt < n; cnt++){
        let a = (cnt / s.n) * TAU;
        let len = s.len * u * (((s.long > 0) && (cnt % s.long == 0))? 2.2 : 1);
        g.moveTo(r * Math.cos(a), r * Math.sin(a));
        g.lineTo((r + len) * Math.cos(a), (r + len) * Math.sin(a));
      }
      g.stroke({width: width, color: color, alpha: s.alpha, cap: "butt"});
    }else{
      arcs(r, s.segs);
      arcs(r + (s.sep * u), s.segs);
      g.stroke({width: width, color: color, alpha: s.alpha, cap: "butt"});
    }
  }
  // 脈打ちの大きさ(0〜)。delay 秒遅れで見たときの、直近のドラムの和
  _beat(delay){
    let sum = 0;
    for(let h of this.hits){
      let x = this.t - h.t - delay;
      if(x < 0) continue;
      sum += h.amount * ((x < PULSE_ATTACK)? x / PULSE_ATTACK : Math.exp(-PULSE_DECAY * (x - PULSE_ATTACK)));
    }
    return Math.min(1.5, sum);
  }
  update(dt){
    this.t += dt;
    // 中心を位置のノブへ寄せる
    let p = this._target();
    let k = 1 - Math.exp(-POS_FOLLOW * dt);
    if(dt == 0) k = 1;
    this.pos.x += (p.x - this.pos.x) * k;
    this.pos.y += (p.y - this.pos.y) * k;
    for(let cnt = 0; cnt < RING_MAX; cnt++){
      let ring = this.rings[cnt];
      let show = (cnt < this.count);
      if(show && (ring.alpha == 0)) this._restyle(ring);   // 新しく出てくるサークルはデザインを決め直す
      ring.alpha = show? Math.min(1, ring.alpha + (FADE_RATE * dt)) : Math.max(0, ring.alpha - (FADE_RATE * dt));
      if(show && (dt == 0)) ring.alpha = Math.max(ring.alpha, 0.001);
      let g = ring.g;
      g.visible = (ring.alpha > 0);
      if(!g.visible) continue;
      g.alpha = ring.alpha;
      g.rotation += ring.rot * this.speed * dt;
      g.position.set(this.pos.x, this.pos.y);
      g.scale.set(1 + (PULSE_SCALE * this._beat(cnt * PULSE_RIPPLE)));
    }
    // 古いドラムは捨てる(十分に戻ったもの)
    this.hits = this.hits.filter((h) => this.t - h.t < 2);
  }
  resize(w, h){
    this.w = w;
    this.h = h;
    this.unit = Math.min(w, h);
    for(let ring of this.rings) this._draw(ring);
  }
}
