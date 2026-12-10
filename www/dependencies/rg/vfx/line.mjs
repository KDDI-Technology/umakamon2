// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/vfx/line.mjs) for umakamon2. Not modified.

// line.mjs
//
// VFX「ライン」(レーザービーム)。画面の端から端まで届く細い白い線(ビーム)が、曲の拍ごとに1本ずつ
// 端から端までいっぺんに置かれ(走って引かれる演出はしない)、どんどん増えていく。数が上限(ノブ2で20〜148本)を超えると、古いものから薄くなって消える。
// 引いたビームはそれぞれゆっくり首を振る(角度がゆらぐ)。
// ビームは細い白い線1本で、加算で描く(重なったところが明るくなる)。光のにじみは負荷を考えて付けない。
//
//   ・新しいビームは曲の16分(tick)の4つごと(1拍ごと)に出す。tickが来ない間は SPAWN_SEC 秒ごと(1拍=0.5秒とみなす)
//   ・スピードを上げると、出す数をスピードの SPAWN_POW 乗で増やす(8倍で1拍に約23本。130BPMなら約2秒で100本そろう)
//   ・ビームは「画面の中のランダムな点を通る、ランダムな向きの直線」。両端は画面の外接円まで伸ばすので、
//     回転のノブでどう向けても、画面の端から端まで届く
//   ・画面全体に出すVFXなので、出る位置は中央(randomPosition は付けない)
//
// ノブ(static knobs で差し替え):
//   ノブ1(番号0) wobble   … 線のゆらぎ(ゆらゆら曲がる強さ)。ビームに沿った長い波で、線を横へずらす。0でまっすぐ
//   ノブ2(番号1) rotation … ビーム全体の向き(0〜127で1周)と、ビームの本数の上限(0で BEAM_MIN 本、127で BEAM_TOP 本)を1つのノブで変える。
//                            ホストの決まった働きと違い、ランダムパンはしない。初期値79で上限100本(向きはランダムな線なので、どこでも見た目は同じ)。
//                            上限を下げたときは、超えた分を古いものから薄くして消す
//   ノブ3(番号2) は、ホストの決まった働き(透明度)のまま
//   ノブ4(番号3) speed    … スピード。ホストの決まった働き(127で約3.9倍)より激しくするため差し替え:
//                            64で等速、0で1/8倍、127で約8倍(SPEED_OCTAVES)。VFXの中で update(dt) の dt に掛ける
//                            スピードが上がると、1拍に引くビームも増える(2倍で約2.8本、4倍で8本、8倍で約23本)。1倍より遅くしても1拍に1本
//
// 座標は画面のピクセル(原点が画面の中央)。ビームの通る点は画面の幅・高さに対する割合で持つので、画面の大きさが
// 変わっても同じところを通る。
// VFXの書き方は sample.mjs を参照。

import { Container, Graphics } from "../deps/pixi-v8-webworker.min.mjs";

const BEAM_MIN = 20;          // 同時に出すビームの数の上限の、一番少ないとき(ノブ2が0)。超えたら古いものから消す
const BEAM_TOP = 148;         // 同じく、一番多いとき(ノブ2が127)
const SPAWN_STEPS = 4;        // 新しいビームを出す間隔(曲の16分の数)。4で1拍ごと
const SPAWN_SEC = 0.5;        // tickが来ない間の、新しいビームを出す間隔(秒。スピード等倍のとき)
const SPAWN_POW = 1.5;        // スピードを上げたときに出す数の増え方(1拍の本数 = スピードのこの乗数)
const TICK_LOST_SEC = 1;      // この秒数 tick が来なければ、時間で出す
const FADE_SEC = 1.2;         // 押し出されたビームが消えるまでの時間(秒)
const SWING_MAX = 0.18;       // 首振りの幅(ラジアン、片側)
const SEGMENTS = 48;          // 1本のビームを何個の線分で描くか(ゆらぎのなめらかさ)。ゆらぎが0のときは1本の直線で描く
const WOBBLE_MAX = 0.08;      // ゆらぎの最大の振れ幅(画面の短い辺に対する割合)
const LINE_W = 1.1;           // 線の太さ(画面の短い辺1000pxあたりのピクセル)。細くても0.8ピクセルより細くはしない

const SPEED_OCTAVES = 3;      // スピードのノブ: 64から端まで回したときに、2の何乗倍まで変わるか(3で1/8倍〜8倍)

const rand = (min, max) => min + (Math.random() * (max - min));

export default class LineVfx {
  static knobs = {
    0: {name: "wobble", initial: 32},     // 線のゆらぎ(ゆらゆら曲がる強さ)
    1: {name: "rotation", initial: 79},   // ビーム全体の向きと、本数の上限(79で100本。ランダムパンなし)
    3: {name: "speed", initial: 64}       // スピード(ホストの決まった働きより激しく)
  };
  constructor(ctx){
    this.ctx = ctx;
    this.container = new Container();
    this.g = null;
    this.w = ctx.width;
    this.h = ctx.height;
    this.t = 0;
    this.beams = [];         // 出ているビーム(古いものが先)
    this.wobble = 0;         // ゆらぎの強さ(0〜1)
    this.spawnAcc = 0;       // 出すビームの数のたまり(1以上になったら出す)
    this.tickT = null;       // 最後に tick が来た時刻(VFXの時間)
    this.tickCount = 0;      // tick の数
    this.speed = 1;          // スピードのノブ
    this.beamMax = 100;      // ビームの本数の上限(ノブ2)
  }
  async init(){
    this.g = new Graphics();
    this.g.blendMode = "add";
    this.container.addChild(this.g);
    this.resize(this.ctx.width, this.ctx.height);
  }
  setKnob(index, value){
    if(index == 0){
      this.wobble = value / 127;
    }else if(index == 1){
      this.g.rotation = (value / 127) * Math.PI * 2;
      this.beamMax = BEAM_MIN + Math.round((value / 127) * (BEAM_TOP - BEAM_MIN));
      // 上限を超えた分は、古いものから薄くして消す
      let alive = this.beams.filter((b) => b.outT == null);
      for(let cnt = 0; cnt < alive.length - this.beamMax; cnt++) alive[cnt].outT = this.t;
    }else if(index == 3){
      this.speed = Math.pow(2, ((value - 64) / 64) * SPEED_OCTAVES);
    }
  }
  start(){
    this.t = 0;
    this.beams = [];
    this.tickT = null;
    this.tickCount = 0;
    this.spawnAcc = 0;
    this._spawn();   // 出したらすぐに1本目を置く
    this._draw();
  }
  stop(){
  }
  tick(step, count){
    this.tickT = this.t;
    for(let cnt = 0; cnt < count; cnt++){
      this.tickCount++;
      // スピードが上がるほど間隔を詰める(等速で1拍に1本、8倍で16分ごと)
      this.spawnAcc += this._perBeat() / SPAWN_STEPS;
    }
    this._spawnDue();
  }
  // 1拍に出すビームの数。等倍で1本、スピードを上げると SPAWN_POW 乗で増える(遅くしても1本)
  _perBeat(){
    return Math.pow(Math.max(1, this.speed), SPAWN_POW);
  }
  // たまった数だけ出す(一度に出すのは上限の本数まで)
  _spawnDue(){
    this.spawnAcc = Math.min(this.spawnAcc, this.beamMax);
    while(this.spawnAcc >= 1){
      this._spawn();
      this.spawnAcc -= 1;
    }
  }
  _spawn(){
    // 古いものを押し出す(すぐには消さず、薄くしてから消す)
    let alive = this.beams.filter((b) => b.outT == null);
    if(alive.length >= this.beamMax) alive[0].outT = this.t;
    this.beams.push({
      px: rand(-0.45, 0.45), py: rand(-0.45, 0.45),   // 通る点(画面の幅・高さに対する割合、中央が0)
      angle: rand(0, Math.PI),                        // 向き
      swingF: rand(0.15, 0.45), swingP: rand(0, Math.PI * 2),   // 首振りの速さと位相
      // ゆらぎ: ビームに沿った長い波を2つ足す。波長(画面の対角線に対する割合)・流れる速さ・位相
      waves: [
        {k: rand(0.5, 1.2), f: rand(0.6, 1.4), p: rand(0, Math.PI * 2), a: 0.65},
        {k: rand(1.6, 3.2), f: rand(1.0, 2.2), p: rand(0, Math.PI * 2), a: 0.35}
      ],
      bornT: this.t,
      outT: null              // 押し出された時刻。null = まだ
    });
  }
  _draw(){
    let g = this.g;
    g.clear();
    let unit = Math.min(this.w, this.h);
    let half = Math.hypot(this.w, this.h) / 2;   // 画面の外接円の半径
    let amp = this.wobble * WOBBLE_MAX * unit;
    let width = Math.max(0.8, LINE_W * unit / 1000);
    for(let b of this.beams){
      let fade = (b.outT == null)? 1 : Math.max(0, 1 - ((this.t - b.outT) / FADE_SEC));
      if(fade <= 0) continue;
      // 通る点と向き。向きは首を振る
      let cx = b.px * this.w;
      let cy = b.py * this.h;
      let a = b.angle + (SWING_MAX * Math.sin((b.swingF * this.t) + b.swingP));
      let dx = Math.cos(a);
      let dy = Math.sin(a);
      // 外接円との交点(通る点からの距離 s0〜s1)
      let along = (cx * dx) + (cy * dy);
      let off = Math.sqrt(Math.max(0, (half * half) - ((cx * cx) + (cy * cy)) + (along * along)));
      let s0 = -along - off;
      let s1 = -along + off;
      let from = s0;
      let to = s1;
      let n = (amp > 0)? SEGMENTS : 1;
      let pts = [];
      for(let cnt = 0; cnt <= n; cnt++){
        let s = from + ((to - from) * (cnt / n));
        let u = (s - s0) / (2 * half);   // ビームに沿った位置(対角線に対する割合)
        let side = 0;
        for(let wv of b.waves) side += wv.a * Math.sin((u * wv.k * Math.PI * 2) + (wv.f * this.t) + wv.p);
        side *= amp;
        pts.push(cx + (dx * s) - (dy * side), cy + (dy * s) + (dx * side));
      }
      g.moveTo(pts[0], pts[1]);
      for(let cnt = 2; cnt < pts.length; cnt += 2) g.lineTo(pts[cnt], pts[cnt + 1]);
      g.stroke({width: width, color: 0xFFFFFF, alpha: fade, cap: "round", join: "round"});
    }
    // 消えきったものは捨てる
    this.beams = this.beams.filter((b) => (b.outT == null) || (this.t - b.outT < FADE_SEC));
  }
  update(dt){
    let realDt = dt;   // スピードを掛ける前(時間で出すときは、実時間で1拍=SPAWN_SEC秒とみなす)
    dt *= this.speed;
    this.t += dt;
    // tick が来ていない間は時間で出す
    if((this.tickT == null) || (this.t - this.tickT > TICK_LOST_SEC * this.speed)){
      this.spawnAcc += (realDt / SPAWN_SEC) * this._perBeat();
      this._spawnDue();
    }
    this._draw();
  }
  resize(w, h){
    this.w = w;
    this.h = h;
  }
}
