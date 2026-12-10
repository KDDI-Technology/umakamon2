// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/vfx/march.mjs) for umakamon2. Not modified.

// march.mjs
//
// VFX「行進」。ワイヤーフレーム(白い線)の人がたくさん、地面の上を行進する。
// 3次元の地面に人を立たせて、カメラから見た形(透視)で描くので、向こうへ歩く人は背中が、こちらへ来る人は正面が、
// 横切る人は横から見た歩く脚が見える。遠くの人ほど小さく薄い。
//
// 歩く向き(グループ)。ノブ1で人が増えるほど、使うグループが増える(DIRECTIONS の順に足していく):
//   away(こちらから向こう)、toward(向こうからこちら)、rtl(右から左)、circle(中央で円を回る)、
//   ltr(左から右)、diagonal(斜め奥へ)、circleRev(反対回りの円)
// しぐさ。人が増えるほど、使うしぐさが増える(GESTURES の順):
//   walk(ふつうに歩く)、march(腕を大きく振り、膝を高く上げる)、wave(片手を上げて振る)、
//   cheer(両手を上げて弾む)、hop(跳ねながら進む)、sway(両腕を横に広げる)
// 体の大きさのばらつきも、人が増えるほど大きくなる。
//
// ノブ(static knobs で差し替え):
//   ノブ1(番号0) crowd … 人数(0で PEOPLE_MIN 人、127で PEOPLE_MAX 人)と、向き・しぐさ・体の大きさのバリエーション
//   ノブ2(番号1) chaos … 向きの統一感。0でグループごとにぴったりそろい、歩調も合う(行進)。
//                         上げるほど1人ずつの向き・歩調・速さがずれ、127で全員がばらばらの向きに歩く
//   ノブ3(番号2)・ノブ4(番号3) は、ホストの決まった働き(透明度・スピード)のまま
//
// 人は画面の外(奥・手前・左右)へ出たら、歩いてくる向きの反対側の端から入り直す。人数を変えたときは、
// 増えた人・減った人を薄くしながら出し入れする。向きが変わったときは、その場でなめらかに向きを変える。
// 画面全体に出すVFXなので、出る位置は中央(randomPosition は付けない)。
// VFXの書き方は sample.mjs を参照。

import { Container, Graphics } from "../deps/pixi-v8-webworker.min.mjs";

const PEOPLE_MIN = 4;          // ノブ1が0のときの人数
const PEOPLE_MAX = 200;        // ノブ1が127のときの人数
const PEOPLE_CURVE = 1.4;      // 人数の増え方(大きいほど、ノブの前半はゆっくり増える)
const FADE_RATE = 2;           // 人が出る・消えるときの速さ(1秒あたりの透明度の変化)

const H0 = 1.7;                // 体の高さ(地面の単位)
const WALK_V = 1.4;            // 歩く速さ(1秒に進む距離)
const STEP_HZ = 0.95;          // 歩く周期(1秒あたり。左右1歩ずつで1周期)
const TURN = 2.2;              // 向きを変える速さ(ラジアン/秒)
const CAM_Y = 2.1;             // カメラの高さ(人の頭より少し上。遠くの人の頭が地平線のあたりにそろう)
const HORIZON = -0.08;         // 地平線の画面の高さ(画面の高さに対する割合。中央が0、上がマイナス)
const Z_MIN = 3.5;             // 一番手前
const Z_MAX = 32;              // 一番奥
const FOG = 0.3;               // 奥のこの割合(Z_MAX に対する)で、だんだん薄くする
const NEAR_FADE = 2;           // 手前の Z_MIN からこの距離で、だんだん薄くする
const SIDE_PAD = 2;            // 画面の左右の外に、これだけ余裕をとって入れ替える
const CIRCLE_Z = 13;           // 円を回る中心の奥行き
const CIRCLE_R = [3, 9];       // 円の半径(人ごと)
const LINE_W = 0.014;          // 線の太さ(地面の単位。奥ほど細く見える)
const W_MIN = 0.6;             // 細くてもこれより細くしない(ピクセル)
const W_MAX = 4;               // 太くてもこれより太くしない(ピクセル)
const W_STEPS = [0.8, 1.3, 2, 3];   // 太さをこの段階にまとめて描く
const A_STEPS = 4;             // 薄さの段階の数
const LOD_PX = 34;             // 体の高さがこのピクセルより小さい人は、関節を省いた簡単な形で描く

const DIRECTIONS = ["away", "toward", "rtl", "circle", "ltr", "diagonal", "circleRev"];
const GESTURES = ["walk", "march", "wave", "cheer", "hop", "sway"];

const rand = (min, max) => min + (Math.random() * (max - min));
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export default class MarchVfx {
  static knobs = {
    0: {name: "crowd", initial: 64},   // 人数とバリエーション
    1: {name: "chaos", initial: 0}     // 向きの統一感(0でそろう、127でばらばら)
  };
  constructor(ctx){
    this.ctx = ctx;
    this.container = new Container();
    this.g = null;
    this.w = ctx.width;
    this.h = ctx.height;
    this.F = 1;              // 透視の倍率(奥行き1で1の長さが何ピクセルか)
    this.k = 1;              // 画面の左右の端が、奥行き1あたり X でどこまでか
    this.people = [];        // PEOPLE_MAX 人(前から count 人が出ている)
    this.count = 0;
    this.level = 0.5;        // バリエーション(0〜1。ノブ1)
    this.chaos = 0;          // ばらばら具合(0〜1。ノブ2)
    this.t = 0;
    this.buckets = [];
  }
  async init(){
    this.g = new Graphics();
    this.container.addChild(this.g);
    for(let cnt = 0; cnt < W_STEPS.length * A_STEPS; cnt++) this.buckets.push([]);
    this.resize(this.ctx.width, this.ctx.height);
  }
  setKnob(index, value){
    if(index == 0){
      this.level = value / 127;
      this.count = Math.round(PEOPLE_MIN + (Math.pow(this.level, PEOPLE_CURVE) * (PEOPLE_MAX - PEOPLE_MIN)));
    }else if(index == 1){
      this.chaos = value / 127;
    }
  }
  start(){
    this.t = 0;
    this.people = [];
    for(let cnt = 0; cnt < PEOPLE_MAX; cnt++) this.people.push(this._person());
    if(this.count == 0) this.setKnob(0, 64);
    // 出ている人は最初から見えるように
    for(let cnt = 0; cnt < this.count; cnt++) this.people[cnt].alpha = 1;
    this.update(0);
  }
  stop(){
  }
  // 1人を作る。どのグループ・しぐさになるかは、人ごとの乱数(0〜1)と、いまのバリエーションで決まる
  _person(){
    let p = {
      x: 0, z: 0, heading: 0,
      groupR: Math.random(),            // グループを選ぶ乱数
      gestR: Math.random(),             // しぐさを選ぶ乱数
      sizeR: rand(-1, 1),               // 体の大きさのばらつき
      wide: rand(0.9, 1.15),            // 体の幅
      dev: rand(-Math.PI, Math.PI),     // ばらばらのときの向きのずれ
      phaseOff: rand(0, Math.PI * 2),   // ばらばらのときの歩調のずれ
      speedR: rand(-1, 1),              // ばらばらのときの速さのずれ
      radius: rand(CIRCLE_R[0], CIRCLE_R[1]),
      phase: 0,
      alpha: 0
    };
    let pos = this._randomInside();
    p.x = pos.x;
    p.z = pos.z;
    p.heading = this._target(p);
    return p;
  }
  // 画面に見える範囲の中の、ランダムな地面の位置
  _randomInside(){
    let z = Z_MIN + (Math.pow(Math.random(), 1.6) * (Z_MAX - Z_MIN));   // 手前に多め(画面の下の方まで人で埋まるように)
    let xb = this.k * z;
    return {x: rand(-xb, xb), z: z};
  }
  _inField(x, z){
    return (z >= Z_MIN) && (z <= Z_MAX) && (Math.abs(x) <= (this.k * z) + SIDE_PAD);
  }
  // いまのバリエーションで使うグループ・しぐさの数
  _groups(){
    return 1 + Math.min(DIRECTIONS.length - 1, Math.floor(this.level * DIRECTIONS.length));
  }
  _gestures(){
    return 1 + Math.min(GESTURES.length - 1, Math.floor(this.level * GESTURES.length));
  }
  // その人が向かいたい向き(ラジアン。0 = 奥(+z)、π/2 = 右(+x))
  _target(p){
    let dir = DIRECTIONS[Math.floor(p.groupR * this._groups())];
    let a;
    if(dir == "away"){
      a = 0;
    }else if(dir == "toward"){
      a = Math.PI;
    }else if(dir == "rtl"){
      a = -Math.PI / 2;
    }else if(dir == "ltr"){
      a = Math.PI / 2;
    }else if(dir == "diagonal"){
      a = (p.groupR < 0.5)? -Math.PI / 4 : Math.PI / 4;
    }else{
      // 円: 中心のまわりの接線の向き。決めた半径からずれていたら、内・外へ寄せる
      let dx = p.x;
      let dz = p.z - CIRCLE_Z;
      let r = Math.max(0.01, Math.hypot(dx, dz));
      let sign = (dir == "circle")? 1 : -1;
      let tx = (-dz / r) * sign;
      let tz = (dx / r) * sign;
      let pull = Math.max(-1, Math.min(1, (p.radius - r) * 0.4));
      a = Math.atan2(tx + ((dx / r) * pull), tz + ((dz / r) * pull));
    }
    return a + (this.chaos * p.dev);
  }
  // 画面の外へ出た人を、歩いてくる向きの反対側の端から入り直させる
  _reenter(p){
    let pos = this._randomInside();
    let dx = Math.sin(p.heading);
    let dz = Math.cos(p.heading);
    let x = pos.x;
    let z = pos.z;
    for(let cnt = 0; cnt < 200; cnt++){
      if(!this._inField(x - (dx * 0.5), z - (dz * 0.5))) break;
      x -= dx * 0.5;
      z -= dz * 0.5;
    }
    p.x = x;
    p.z = z;
  }
  update(dt){
    this.t += dt;
    let gests = this._gestures();
    let sizeVar = 0.04 + (0.3 * this.level);
    for(let b of this.buckets) b.length = 0;
    for(let cnt = 0; cnt < PEOPLE_MAX; cnt++){
      let p = this.people[cnt];
      let on = (cnt < this.count);
      p.alpha = on? Math.min(1, p.alpha + (FADE_RATE * dt)) : Math.max(0, p.alpha - (FADE_RATE * dt));
      if((p.alpha <= 0) && !on) continue;
      // 向きをなめらかに変える
      let target = this._target(p);
      let diff = wrapAngle(target - p.heading);
      let turn = TURN * dt;
      p.heading = wrapAngle(p.heading + Math.max(-turn, Math.min(turn, diff)));
      // 進む。ばらばらなほど速さもずれる
      let gest = GESTURES[Math.floor(p.gestR * gests)];
      let v = WALK_V * (1 + (this.chaos * 0.35 * p.speedR)) * ((gest == "hop")? 1.15 : 1);
      p.x += Math.sin(p.heading) * v * dt;
      p.z += Math.cos(p.heading) * v * dt;
      if(!this._inField(p.x, p.z)) this._reenter(p);
      // 歩調: そろっているときは全員同じ。ばらばらなほど人ごとにずれる
      p.phase = (this.t * STEP_HZ * Math.PI * 2 * (1 + (this.chaos * 0.2 * p.speedR))) + (this.chaos * p.phaseOff);
      let size = 1 + (sizeVar * p.sizeR);
      this._figure(p, gest, H0 * size);
    }
    this._draw();
  }
  // 1人を3次元の関節で組み立てて、線分として描く
  _figure(p, gest, H){
    let z = p.z;
    // 薄さ: 奥の霧、手前の出入り、人数の出し入れ
    let a = Math.min(1, (Z_MAX - z) / (Z_MAX * FOG)) * Math.min(1, (z - Z_MIN) / NEAR_FADE) * p.alpha;
    if(a <= 0.03) return;
    let fx = Math.sin(p.heading);   // 前の向き(地面の上)
    let fz = Math.cos(p.heading);
    let sx = fz;                    // 右の向き
    let sz = -fx;
    let ph = p.phase;
    let simple = (H * this.F / z) < LOD_PX;
    let swing = 0.45;               // 脚の振り(ラジアン)
    let armSwing = 0.4;
    let bob = 0.02;
    let knee = 0.5;
    if(gest == "march"){
      swing = 0.6;
      armSwing = 0.9;
      knee = 1.1;
    }else if(gest == "hop"){
      swing = 0.3;
      bob = 0.12;
    }
    // 腰の位置(上下に弾む)
    let lift = bob * Math.abs(Math.sin(ph)) * H;
    if(gest == "hop") lift = bob * Math.max(0, Math.sin(ph * 2)) * H;
    if(gest == "cheer") lift = 0.05 * Math.max(0, Math.sin(ph * 2)) * H;
    let legLen = 0.5 * H;
    let hipY = legLen + lift;
    let pt = (lx, ly, lf) => [p.x + (sx * lx) + (fx * lf), ly, p.z + (sz * lx) + (fz * lf)];   // 体の向きの座標(横・高さ・前)から地面の座標へ
    let hw = 0.09 * H * p.wide;
    let sw = 0.13 * H * p.wide;
    let shY = hipY + (0.3 * H);
    let neckY = hipY + (0.34 * H);
    let headY = hipY + (0.42 * H);
    let headR = 0.075 * H;
    let L = this._segL.bind(this, a);
    // 脚
    for(let side of [-1, 1]){
      let s = Math.sin(ph) * side;
      let th = swing * s;                               // 太ももの角度(前がプラス)
      let bend = knee * Math.max(0, Math.cos(ph) * side) * (swing / 0.45);   // 前へ振り出すときに膝を曲げる
      let hip = pt(side * hw, hipY, 0);
      let k = pt(side * hw, hipY - (Math.cos(th) * legLen * 0.5), Math.sin(th) * legLen * 0.5);
      let foot = pt(side * hw, k[1] - (Math.cos(th - bend) * legLen * 0.5), (Math.sin(th) * legLen * 0.5) + (Math.sin(th - bend) * legLen * 0.5));
      if(simple){
        L(hip, foot);
      }else{
        L(hip, k);
        L(k, foot);
      }
    }
    // 胴・肩・腰
    let hipC = pt(0, hipY, 0);
    let neck = pt(0, neckY, 0.02 * H);
    L(hipC, neck);
    if(!simple){
      L(pt(-hw, hipY, 0), pt(hw, hipY, 0));
      L(pt(-sw, shY, 0.01 * H), pt(sw, shY, 0.01 * H));
    }
    // 腕
    let upper = 0.17 * H;
    let lower = 0.16 * H;
    for(let side of [-1, 1]){
      let sh = pt(side * sw, shY, 0.01 * H);
      let elbow;
      let hand;
      let up = (gest == "cheer") || ((gest == "wave") && (side == 1));
      if(up){
        // 手を上げる。wave は手首から先を左右に振る、cheer は弾みに合わせて開く
        let open = (gest == "cheer")? 0.45 + (0.2 * Math.sin(ph * 2)) : 0.25;
        elbow = pt(side * (sw + (Math.sin(open) * upper)), shY + (Math.cos(open) * upper), 0);
        let wv = (gest == "wave")? 0.6 * Math.sin(this.t * 7 + p.phaseOff) : open;
        hand = pt(side * (sw + (Math.sin(open) * upper) + (Math.sin(wv) * lower * side)), shY + (Math.cos(open) * upper) + (Math.cos(wv) * lower), 0);
      }else if(gest == "sway"){
        // 両腕を横に広げ、ゆらゆら上下させる
        let tilt = 0.25 * Math.sin(ph + (side * 0.5));
        elbow = pt(side * (sw + (upper * Math.cos(tilt))), shY + (upper * Math.sin(tilt)), 0);
        hand = pt(side * (sw + ((upper + lower) * Math.cos(tilt))), shY + ((upper + lower) * Math.sin(tilt)) + (0.03 * H), 0);
      }else{
        // 歩く腕の振り(脚と逆)
        let s = -Math.sin(ph) * side;
        let an = armSwing * s;
        elbow = pt(side * sw, shY - (Math.cos(an) * upper), Math.sin(an) * upper);
        let an2 = an + ((gest == "march")? 0.9 : 0.3);
        hand = pt(side * sw, shY - (Math.cos(an) * upper) - (Math.cos(an2) * lower), (Math.sin(an) * upper) + (Math.sin(an2) * lower));
      }
      if(simple){
        L(sh, hand);
      }else{
        L(sh, elbow);
        L(elbow, hand);
      }
    }
    // 頭: 画面に向いたひし形(ワイヤーフレーム)。近い人は十字も入れる
    let hc = pt(0, headY, 0.02 * H);
    let c = this._project(hc);
    let r = headR * this.F / hc[2];
    let wi = this._wIndex(hc[2]);
    let ai = Math.min(A_STEPS - 1, Math.floor(a * A_STEPS));
    let bk = this.buckets[(wi * A_STEPS) + ai];
    bk.push(c[0], c[1] - r, c[0] + r, c[1], c[0] + r, c[1], c[0], c[1] + r, c[0], c[1] + r, c[0] - r, c[1], c[0] - r, c[1], c[0], c[1] - r);
    if(!simple){
      // 顔の向き: 縦の線を、向いている方へずらす(横を向くと端へ、背中は見えない)
      let face = this._project(pt(0, headY, headR + (0.02 * H)));
      if(Math.cos(p.heading) < 0.3) bk.push(face[0], c[1] - (r * 0.7), face[0], c[1] + (r * 0.7));
    }
  }
  _project(q){
    return [q[0] * this.F / q[2], (this.h * HORIZON) + ((CAM_Y - q[1]) * this.F / q[2])];
  }
  _wIndex(z){
    let w = Math.min(W_MAX, Math.max(W_MIN, LINE_W * this.F / z));
    let wi = 0;
    while((wi < W_STEPS.length - 1) && (w > (W_STEPS[wi] + W_STEPS[wi + 1]) / 2)) wi++;
    return wi;
  }
  // 3次元の2点の線分を、太さ・薄さの段階に振り分ける
  _segL(a, q0, q1){
    let p0 = this._project(q0);
    let p1 = this._project(q1);
    let wi = this._wIndex(Math.min(q0[2], q1[2]));
    let ai = Math.min(A_STEPS - 1, Math.floor(a * A_STEPS));
    this.buckets[(wi * A_STEPS) + ai].push(p0[0], p0[1], p1[0], p1[1]);
  }
  _draw(){
    let g = this.g;
    g.clear();
    for(let wi = 0; wi < W_STEPS.length; wi++){
      for(let ai = 0; ai < A_STEPS; ai++){
        let b = this.buckets[(wi * A_STEPS) + ai];
        if(b.length == 0) continue;
        for(let cnt = 0; cnt < b.length; cnt += 4){
          g.moveTo(b[cnt], b[cnt + 1]);
          g.lineTo(b[cnt + 2], b[cnt + 3]);
        }
        g.stroke({width: W_STEPS[wi], color: 0xFFFFFF, alpha: (ai + 1) / A_STEPS, cap: "round"});
      }
    }
  }
  resize(w, h){
    this.w = w;
    this.h = h;
    this.F = Math.min(w, h) * 0.9;
    this.k = (w / 2) / this.F;
  }
}
