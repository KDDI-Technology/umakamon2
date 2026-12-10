// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/vfx/drive.mjs) for umakamon2. Not modified.

// drive.mjs
//
// VFX「ドライブ」。道路を走っているような疾走感。線(道路の白線・壁の枠)とパーティクル(街灯・車の灯り・光の粒)が、
// 画面の中央(消失点)から斜めに広がりながら手前へ流れてくる。白い線で、加算で描く。音とは連動しない。
//
// しくみ: 3次元の空間をカメラが前(+z)へ走る。点 (X, Y, z) は画面の (X×F/z, Y×F/z) に映る(原点が画面の中央、F は画面の大きさ)。
// 物はカメラへ近づいて(zが減って)、Z_NEAR より手前へ来たら奥(Z_FAR)へ戻す。
// 速く走るほど、粒と白線を奥へ長く伸ばして描く(動きのぶれ)。猛スピードでは白線の破線がつながって1本の線に見える。
//
// パターン(ノブ1。0〜127 を PATTERNS の数で等分):
//   0 road     … 一本道。両端の線と中央の破線、道の両側を流れる街灯の粒
//   1 highway  … 何車線もある高速道路。車線の破線と、前を走る車のテールランプ(2つ並んだ粒)
//   2 corridor … トンネル。四角い枠が次々と手前へ来て、壁・床・天井を光の粒が流れる
//   3 warp     … 光の筋が全方向から飛んでくる(ワープ)
//   4 city     … 街の中の道。両側にビルの輪郭(縦の線・屋上の線)と窓の明かりが流れる
//   5 grid     … 床と天井の方眼(シンセウェーブ風)。縦の線は消失点へ、横の線が手前へ流れる
//   6 vortex   … 光の粒が渦を巻きながら飛んでくる(ねじれたワープ)
//   7 trails   … 夜の対面通行。対向車のヘッドライトが速く、前の車のテールランプがゆっくり、長い光の尾を引く
//
// ノブ(static knobs で差し替え):
//   ノブ1(番号0) pattern  … パターンの切り替え
//   ノブ2(番号1) rotation … 全体の向き(0〜127で1周)。消失点は画面の中央のまま(このVFXは位置を動かさない。ランダムパンもしない)
//   ノブ3(番号2) は、ホストの決まった働き(透明度)のまま
//   ノブ4(番号3) speed    … 走る速さ。64で等速、0で1/4倍、127で SPEED_TOP 倍(猛スピード)
//
// 出る位置は画面の中央(randomPosition は付けない)。
// VFXの書き方は sample.mjs を参照。

import { Container, Graphics } from "../deps/pixi-v8-webworker.min.mjs";

const PATTERNS = ["road", "highway", "corridor", "warp", "city", "grid", "vortex", "trails"];
const Z_NEAR = 0.6;            // これより手前へ来たものは奥へ戻す
const Z_FAR = 70;              // 一番奥
const FOG = 0.55;              // 奥のこの割合(Z_FAR に対する)から先は、だんだん薄くする
const V_BASE = 14;             // 等速のときの走る速さ(1秒に進む距離)
const BLUR = 0.045;            // 動きのぶれ: 走る速さ × これ だけ奥へ伸ばして描く(秒)
const SPEED_TOP = 16;          // スピードのノブを127にしたときの倍率
const SPEED_LOW_OCT = 2;       // スピードのノブを0にしたときに、2の何乗分の1にするか(2で1/4倍)
const LINE_W = 2.2;            // 線の太さ(z=1 のとき、画面の短い辺1000pxあたりのピクセル)。奥ほど細い
const DOT_W = 5;               // 粒の太さ(同上)
const W_MIN = 0.6;             // 細くてもこれより細くしない(ピクセル)
const W_MAX = 18;              // 太くてもこれより太くしない(ピクセル)
const W_STEPS = [0.8, 1.4, 2.5, 4.5, 8, 14];   // 太さをこの段階にまとめて描く(線の数だけ stroke しないように)
const A_STEPS = 4;             // 薄さの段階の数
const LONG_PARTS = 10;         // 奥へ長く伸びる線を、何本に分けて描くか

// road
const ROAD_W = 3;              // 道の半分の幅
const CAM_H = 1;               // カメラの高さ(地面は Y=+CAM_H。画面の下が +Y)
const DASH = 2.2;              // 破線の1本の長さ
const DASH_GAP = 4;            // 破線の間隔(1本+すき間)の残り
// highway
const LANES = [-7.5, -4.5, -1.5, 1.5, 4.5, 7.5];   // 車線の境目のX(両端は実線)
const CARS = 26;
// corridor
const TUN_W = 2.6;             // トンネルの半分の幅
const TUN_H = 1.6;             // トンネルの半分の高さ
const FRAME_GAP = 5;           // 枠の間隔
// city
const BLD_X = 4.5;             // ビルの、道側の面のX(道の中心から)
const BLD_NUM = 22;            // ビルの数(両側で)
// grid
const GRID_X = 2.5;            // 方眼の縦の線の間隔
const GRID_N = 8;              // 中央から片側に何本
const GRID_GAP = 4;            // 方眼の横の線の間隔
const GRID_CEIL = 2.2;         // 天井の高さ(カメラから上へ)
// vortex
const TWIST = 0.09;            // 奥へ1進むごとにねじれる角度(ラジアン)
const SPIN = 0.6;              // 渦がまわる速さ(ラジアン/秒。走る速さに合わせて速くなる)
// trails
const TRAIL_BLUR = 6;          // 光の尾の長さ(ふつうのぶれの何倍)
const TRAIL_BASE = 1.2;        // 光の尾の、止まっていても出る長さ
const TRAIL_MAX = 30;          // 光の尾の長さの上限
const TRAIL_CARS = 72;
const TRAIL_W = 1.6;           // 灯りの太さ(粒の何倍)
// 粒の数
const DOTS = {road: 70, highway: 0, corridor: 90, warp: 240, city: 30, grid: 40, vortex: 220, trails: 0};

const rand = (min, max) => min + (Math.random() * (max - min));

export default class DriveVfx {
  static knobs = {
    0: {name: "pattern", initial: 0},     // パターン
    1: {name: "rotation", initial: 0},    // 全体の向き(消失点は中央のまま)
    3: {name: "speed", initial: 64}       // 走る速さ
  };
  constructor(ctx){
    this.ctx = ctx;
    this.container = new Container();
    this.g = null;
    this.F = 1;              // 画面の大きさ(z=1 で1の長さが何ピクセルか)
    this.unit = 1;           // 画面の短い辺 / 1000
    this.pattern = 0;
    this.speed = 1;
    this.t = 0;
    this.dist = 0;           // 走った距離
    this.dots = [];          // 粒 [{x, y, z, rel}]
    this.cars = [];          // 車 [{x, y, z, rel}]
    this.blds = [];          // ビル [{side, x, h, d, z, wins}]
    this.buckets = [];       // 描く線分を太さ・薄さの段階ごとにまとめる [[x0, y0, x1, y1, ...], ...]
  }
  async init(){
    this.g = new Graphics();
    this.g.blendMode = "add";
    this.container.addChild(this.g);
    for(let cnt = 0; cnt < W_STEPS.length * A_STEPS; cnt++) this.buckets.push([]);
    this.resize(this.ctx.width, this.ctx.height);
  }
  setKnob(index, value){
    if(index == 0){
      let p = Math.min(PATTERNS.length - 1, Math.floor((value / 128) * PATTERNS.length));
      if(p != this.pattern){
        this.pattern = p;
        this._fill();
      }
    }else if(index == 1){
      this.container.rotation = (value / 127) * Math.PI * 2;
    }else if(index == 3){
      // 64で等速。上は SPEED_TOP 倍まで、下は 1/2^SPEED_LOW_OCT 倍まで
      this.speed = (value >= 64)? Math.pow(SPEED_TOP, (value - 64) / 63) : Math.pow(2, ((value - 64) / 64) * SPEED_LOW_OCT);
    }
  }
  start(){
    this.t = 0;
    this.dist = 0;
    this._fill();
    this.update(0);
  }
  stop(){
  }
  // いまのパターンの粒・車を、奥行きいっぱいにばらまく(すぐに画面が埋まるように)
  _fill(){
    let pat = PATTERNS[this.pattern];
    this.dots = [];
    for(let cnt = 0; cnt < DOTS[pat]; cnt++) this.dots.push(this._dot(rand(Z_NEAR, Z_FAR)));
    this.cars = [];
    if(pat == "highway"){
      for(let cnt = 0; cnt < CARS; cnt++) this.cars.push(this._car(rand(Z_NEAR * 4, Z_FAR)));
    }else if(pat == "trails"){
      for(let cnt = 0; cnt < TRAIL_CARS; cnt++) this.cars.push(this._trailCar(rand(Z_NEAR * 4, Z_FAR), cnt % 2 == 0));
    }
    this.blds = [];
    if(pat == "city"){
      for(let cnt = 0; cnt < BLD_NUM; cnt++) this.blds.push(this._bld(rand(Z_NEAR, Z_FAR), (cnt % 2 == 0)? -1 : 1));
    }
  }
  // ビルを1つ作る(side=-1 左、1 右)。道側の面の輪郭と窓を描く
  _bld(z, side){
    let h = rand(2.5, 9);
    let d = rand(2.5, 7);
    let wins = [];
    let n = Math.floor(rand(2, 7));
    for(let cnt = 0; cnt < n; cnt++) wins.push({u: rand(0.15, 0.85), v: rand(0.15, 0.9)});
    return {side: side, x: side * (BLD_X + rand(0, 2.5)), h: h, d: d, z: z, wins: wins};
  }
  // 対面通行の車。左の車線は対向車(ヘッドライト、速く近づく)、右の車線は前の車(テールランプ、ゆっくり)
  // oncoming は台数が偏らないよう、入れ替えるときも同じ側のまま(速い対向車がすぐいなくならないように)
  _trailCar(z, oncoming){
    let lane = rand(0.8, 2.6);
    return {x: (oncoming? -1 : 1) * lane, y: CAM_H - 0.4, z: z, rel: oncoming? rand(1.6, 2.4) : rand(0.3, 0.7)};
  }
  // 粒を1つ作る(z=奥行き)
  _dot(z){
    let pat = PATTERNS[this.pattern];
    let side = (Math.random() < 0.5)? -1 : 1;
    if(pat == "road"){
      // 道の両側: 街灯(高いところ)と、路肩の反射板(低いところ)
      if(Math.random() < 0.5) return {x: side * rand(ROAD_W + 1.2, ROAD_W + 2.5), y: rand(-2.2, -1.4), z: z, rel: 1};
      return {x: side * rand(ROAD_W + 0.3, ROAD_W + 0.8), y: CAM_H - 0.15, z: z, rel: 1};
    }
    if(pat == "city"){
      // 窓の外の遠い明かり・街灯
      return {x: side * rand(ROAD_W + 0.4, ROAD_W + 1), y: rand(-2.5, -1.2), z: z, rel: 1};
    }
    if(pat == "grid"){
      // 床と天井の間を漂う光の粒
      return {x: rand(-GRID_X * GRID_N, GRID_X * GRID_N), y: rand(-GRID_CEIL, CAM_H), z: z, rel: 1};
    }
    if(pat == "vortex"){
      // 角度と距離で持つ(描くときに、奥行きと時間でねじる)
      return {a: rand(0, Math.PI * 2), r: 0.5 + (Math.pow(Math.random(), 0.6) * 4.5), z: z, rel: rand(0.8, 1.4)};
    }
    if(pat == "corridor"){
      // 壁・床・天井のどこか
      let u = rand(-1, 1);
      let face = Math.floor(Math.random() * 4);
      if(face == 0) return {x: -TUN_W, y: u * TUN_H, z: z, rel: 1};
      if(face == 1) return {x: TUN_W, y: u * TUN_H, z: z, rel: 1};
      if(face == 2) return {x: u * TUN_W, y: -TUN_H, z: z, rel: 1};
      return {x: u * TUN_W, y: TUN_H, z: z, rel: 1};
    }
    // warp: 進む向きの軸のまわりの、いろいろな向き・距離
    let a = rand(0, Math.PI * 2);
    let r = 0.4 + (Math.pow(Math.random(), 0.7) * 5);
    return {x: Math.cos(a) * r, y: Math.sin(a) * r, z: z, rel: rand(0.8, 1.6)};
  }
  // 前を走る車を1台作る(車線の真ん中、テールランプの高さ)。rel = こちらとの速さの差(大きいほど早く近づく)
  _car(z){
    let lane = Math.floor(Math.random() * (LANES.length - 1));
    return {x: (LANES[lane] + LANES[lane + 1]) / 2, y: CAM_H - 0.45, z: z, rel: rand(0.15, 0.6)};
  }
  // 線分(3次元の2点)を、太さ base で描く線として段階に振り分ける。z が手前ほど太く、奥ほど薄い
  _seg(x0, y0, z0, x1, y1, z1, base){
    // 手前で切る(カメラの後ろへは描かない)
    if((z0 < Z_NEAR) && (z1 < Z_NEAR)) return;
    if(z0 < Z_NEAR){
      let k = (Z_NEAR - z0) / (z1 - z0);
      x0 += (x1 - x0) * k;
      y0 += (y1 - y0) * k;
      z0 = Z_NEAR;
    }else if(z1 < Z_NEAR){
      let k = (Z_NEAR - z1) / (z0 - z1);
      x1 += (x0 - x1) * k;
      y1 += (y0 - y1) * k;
      z1 = Z_NEAR;
    }
    let zn = Math.min(z0, z1);
    if(zn > Z_FAR) return;
    let a = Math.min(1, (Z_FAR - zn) / (Z_FAR * (1 - FOG)));
    if(a <= 0.02) return;
    let w = Math.min(W_MAX, Math.max(W_MIN, base * this.unit / zn));
    let wi = 0;
    while((wi < W_STEPS.length - 1) && (w > (W_STEPS[wi] + W_STEPS[wi + 1]) / 2)) wi++;
    let ai = Math.min(A_STEPS - 1, Math.floor(a * A_STEPS));
    let F = this.F;
    this.buckets[(wi * A_STEPS) + ai].push(x0 * F / z0, y0 * F / z0, x1 * F / z1, y1 * F / z1);
  }
  // 奥へ長く伸びる線(道の端など)。手前ほど太く描けるよう、奥行きを等比に区切って何本かに分ける
  _long(x, y){
    let n = LONG_PARTS;
    let prev = Z_NEAR;
    for(let cnt = 1; cnt <= n; cnt++){
      let z = Z_NEAR * Math.pow(Z_FAR / Z_NEAR, cnt / n);
      this._seg(x, y, prev, x, y, z, LINE_W);
      prev = z;
    }
  }
  // 道に沿った破線(X, Y の直線上。走った距離に合わせて流れる)
  _dashes(x, y, blur){
    let period = DASH + DASH_GAP;
    let len = Math.min(period, DASH + blur);   // ぶれで伸ばす。速いとつながる
    let z = Z_NEAR - (this.dist % period);
    for(; z < Z_FAR; z += period) this._seg(x, y, z, x, y, z + len, LINE_W);
  }
  update(dt){
    this.t += dt;
    let v = V_BASE * this.speed;
    let step = v * dt;
    this.dist += step;
    let blur = v * BLUR;
    let pat = PATTERNS[this.pattern];
    for(let b of this.buckets) b.length = 0;
    // 粒: 近づけて、手前を過ぎたら奥へ戻す
    let spin = this.dist * (SPIN / V_BASE);   // 渦の回り具合(走った距離に合わせる)
    for(let cnt = 0; cnt < this.dots.length; cnt++){
      let d = this.dots[cnt];
      d.z -= step * d.rel;
      if(d.z < Z_NEAR) this.dots[cnt] = d = this._dot(Z_FAR + rand(0, 8));
      let len = 0.05 + (blur * d.rel);
      if(pat == "vortex"){
        // 奥行きでねじれた位置。尾は奥(ねじれの手前の角度)へ伸びる
        let a0 = d.a + (d.z * TWIST) + spin;
        let a1 = d.a + ((d.z + len) * TWIST) + spin;
        this._seg(Math.cos(a0) * d.r, Math.sin(a0) * d.r, d.z, Math.cos(a1) * d.r, Math.sin(a1) * d.r, d.z + len, DOT_W);
      }else{
        this._seg(d.x, d.y, d.z, d.x, d.y, d.z + len, DOT_W);
      }
    }
    if(pat == "road"){
      for(let side of [-1, 1]) this._long(side * ROAD_W, CAM_H);
      this._dashes(0, CAM_H, blur);
    }else if(pat == "highway"){
      for(let cnt = 0; cnt < LANES.length; cnt++){
        let x = LANES[cnt];
        if((cnt == 0) || (cnt == LANES.length - 1)){
          this._long(x, CAM_H);
        }else{
          this._dashes(x, CAM_H, blur);
        }
      }
      for(let cnt = 0; cnt < this.cars.length; cnt++){
        let c = this.cars[cnt];
        c.z -= step * c.rel;
        if(c.z < Z_NEAR) this.cars[cnt] = c = this._car(Z_FAR + rand(0, 10));
        let len = 0.05 + (blur * c.rel);
        for(let s of [-0.35, 0.35]) this._seg(c.x + s, c.y, c.z, c.x + s, c.y, c.z + len, DOT_W);
      }
    }else if(pat == "corridor"){
      // 四隅の線
      for(let sx of [-1, 1]){
        for(let sy of [-1, 1]) this._long(sx * TUN_W, sy * TUN_H);
      }
      // 枠: 走った距離に合わせて手前へ来る
      for(let z = Z_NEAR - (this.dist % FRAME_GAP); z < Z_FAR; z += FRAME_GAP){
        if(z < Z_NEAR) continue;
        let w = TUN_W;
        let h = TUN_H;
        this._seg(-w, -h, z, w, -h, z, LINE_W);
        this._seg(w, -h, z, w, h, z, LINE_W);
        this._seg(w, h, z, -w, h, z, LINE_W);
        this._seg(-w, h, z, -w, -h, z, LINE_W);
      }
    }
    if(pat == "city"){
      for(let side of [-1, 1]) this._long(side * ROAD_W, CAM_H);
      this._dashes(0, CAM_H, blur);
      for(let cnt = 0; cnt < this.blds.length; cnt++){
        let b = this.blds[cnt];
        b.z -= step;
        if(b.z + b.d < Z_NEAR) this.blds[cnt] = b = this._bld(Z_FAR + rand(0, 6), b.side);
        let top = CAM_H - b.h;
        let z0 = b.z;
        let z1 = b.z + b.d;
        this._seg(b.x, CAM_H, z0, b.x, top, z0, LINE_W);       // 手前の角
        this._seg(b.x, CAM_H, z1, b.x, top, z1, LINE_W);       // 奥の角
        this._seg(b.x, top, z0, b.x, top, z1, LINE_W);         // 屋上の線
        this._seg(b.x, top, z0, b.x + (b.side * 3), top, z0, LINE_W);   // 屋上の、外へ向かう線
        for(let w of b.wins){
          let wz = z0 + (w.u * b.d);
          let wy = CAM_H - (w.v * b.h);
          this._seg(b.x, wy, wz, b.x, wy, wz + 0.05 + (blur * 0.5), DOT_W * 0.8);
        }
      }
    }else if(pat == "grid"){
      for(let y of [CAM_H, -GRID_CEIL]){
        for(let cnt = -GRID_N; cnt <= GRID_N; cnt++) this._long(cnt * GRID_X, y);
        let half = GRID_X * GRID_N;
        for(let z = Z_NEAR - (this.dist % GRID_GAP); z < Z_FAR; z += GRID_GAP){
          if(z < Z_NEAR) continue;
          this._seg(-half, y, z, half, y, z, LINE_W);
        }
      }
    }else if(pat == "trails"){
      this._long(0, CAM_H);   // 中央線
      for(let side of [-1, 1]) this._long(side * (ROAD_W + 0.5), CAM_H);
      for(let cnt = 0; cnt < this.cars.length; cnt++){
        let c = this.cars[cnt];
        c.z -= step * c.rel;
        if(c.z < Z_NEAR) this.cars[cnt] = c = this._trailCar(Z_FAR + rand(0, 10), c.x < 0);
        let len = Math.min(TRAIL_MAX, TRAIL_BASE + (blur * TRAIL_BLUR * c.rel));
        for(let s of [-0.4, 0.4]) this._seg(c.x + s, c.y, c.z, c.x + s, c.y, c.z + len, DOT_W * TRAIL_W);
      }
    }
    this._draw();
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
    this.F = Math.min(w, h) * 0.5;
    this.unit = Math.min(w, h) / 1000;
  }
}
