// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/vfx/castle.mjs) for umakamon2. Not modified.

// castle.mjs
//
// VFX「天守閣」。大垣城の天守閣のワイヤーフレーム(線の3Dデータ)を、画面の中央に立体で描く。
// 最初は真横から見た姿(側面View)で出て、Y軸(縦の軸)のまわりに自動で回り続ける(その場でくるくる回る)。
// 傾き(X軸=画面の横の軸のまわり)はノブ1で変える。Z軸(画面の奥への軸)のまわりには回さない。
//
// データ: data/ohgaki-tenshu.json(2026/tools/obj2wire.mjs で Ohgaki.obj から作ったもの。線2853本)。
//   {v: [x, y, z, ...](m、y が上), e: [a, b, ...](線の両端の頂点の番号), groups: [{name, start, count}], bbox}
//   作り直したときは、2026/Ohgaki/ohgaki-wire.json をここへコピーする。
//
// ノブ(static knobs で差し替え):
//   ノブ1(番号0) tilt   … X軸のまわりの傾き。64で真横(側面View)、127で真上から(+90度)、0で真下から(-90度)。なめらかに付いていく
//   ノブ2(番号1) color  … 色。PALETTES の8種類(白・ネオンのシアン・マゼンタ・グリーン・高さで2色のグラデーション2種・
//                          白にネオンの差し色・部材ごとの虹色)。ネオンのものは、太くて淡い光の線を下に重ねてにじませる
//   ノブ3(番号2) は、ホストの決まった働き(透明度)のまま
//   ノブ4(番号3) speed  … Y軸のまわりの自動回転の速さ。64で SPIN_SEC 秒に1回転、127で約4倍、1で約1/8倍、0で止まる
//
// 大きさ: 天守閣の中心からいちばん遠い点が画面の短い辺の SIZE 倍に収まる(どの向きに回っても画面からはみ出さない)。
// 線は奥ほど暗く(DEPTH_LV 段)、加算で重ねる(重なる所ほど明るい)。線は色×奥行きでまとめて描く(stroke の回数を減らす)。
// VFXの書き方は sample.mjs を参照。

import { Container, Graphics } from "../deps/pixi-v8-webworker.min.mjs";

const DATA_URL = new URL("./data/ohgaki-tenshu.json", import.meta.url).href;
const SIZE = 0.42;           // 中心からいちばん遠い点までの長さ(画面の短い辺に対する割合)
const CAM_DIST = 3.2;        // カメラまでの距離(いちばん遠い点までの長さを1とした単位)。小さいほど遠近が強い
const SPIN_SEC = 16;         // スピード64のとき、Y軸のまわりに1回転する秒数
const SPEED_OCTAVES = 2;     // スピードのノブ: 64から127まで回したときに、2の何乗倍になるか
const TILT_FOLLOW = 8;       // 傾きのノブに付いていく速さ(1秒あたり e^-x の割合で寄せる)
const DEPTH_LV = 3;          // 奥行きの明るさの段数
const DEPTH_ALPHA = [0.35, 0.65, 1.0];   // 奥 → 手前の明るさ
const CORE_W = 1.1;          // 線の太さ(画面の短い辺1000pxあたりのピクセル。0.8ピクセルより細くはしない)
const GLOW_W = 5;            // ネオンのにじみの線の太さ(同上)
const GLOW_ALPHA = 0.16;     // ネオンのにじみの線の濃さ

// 色(ノブ2)。colors=使う色(8色まで)、pick(高さ0〜1, 部材の番号)=その線の色の番号、glow=にじませるか
const PALETTES = [
  {name: "white", glow: false, colors: [0xFFFFFF], pick: () => 0},
  {name: "cyan", glow: true, colors: [0x00E5FF], pick: () => 0},
  {name: "magenta", glow: true, colors: [0xFF2BD6], pick: () => 0},
  {name: "green", glow: true, colors: [0x39FF14], pick: () => 0},
  {name: "cyanMagenta", glow: true, colors: gradient(0x00E5FF, 0xFF2BD6, 6), pick: (t) => Math.min(5, Math.floor(t * 6))},
  {name: "sunset", glow: true, colors: gradient(0xFF6A00, 0xFF2B8A, 6), pick: (t) => Math.min(5, Math.floor(t * 6))},
  {name: "whiteNeon", glow: true, colors: [0xFFFFFF, 0x00E5FF, 0xFF2BD6], pick: (t, g) => ((g % 5) == 0)? 1 : (((g % 7) == 0)? 2 : 0)},
  {name: "rainbow", glow: true, colors: [0xFF2B2B, 0xFF9A00, 0xFFF200, 0x39FF14, 0x00E5FF, 0x3D5CFF, 0xB04DFF, 0xFF2BD6], pick: (t, g) => g % 8}
];

function gradient(c0, c1, n){
  let out = [];
  for(let cnt = 0; cnt < n; cnt++){
    let k = cnt / (n - 1);
    let ch = (s) => Math.round((((c0 >> s) & 255) * (1 - k)) + (((c1 >> s) & 255) * k));
    out.push((ch(16) << 16) | (ch(8) << 8) | ch(0));
  }
  return out;
}

// データはインスタンスで共有する(読むのは1回だけ)
let dataPromise = null;
function loadData(){
  if(dataPromise == null){
    dataPromise = fetch(DATA_URL).then((res) => res.ok? res.json() : null).catch(() => null);
  }
  return dataPromise;
}

export default class CastleVfx {
  static singleton = true;   // 重ねない(もう一度出すと、前のものはすぐに消える。vfxHost.mjs を参照)
  static knobs = {
    0: {name: "tilt", initial: 64},     // X軸のまわりの傾き
    1: {name: "color", initial: 0},     // 色
    3: {name: "speed", initial: 64}     // Y軸のまわりの自動回転の速さ
  };
  constructor(ctx){
    this.ctx = ctx;
    this.container = new Container();
    this.g = new Graphics();
    this.g.blendMode = "add";
    this.container.addChild(this.g);
    this.w = ctx.width;
    this.h = ctx.height;
    this.pts = null;         // 頂点(中心を0、いちばん遠い点までを1にした座標。Float32Array x,y,z の並び)
    this.edges = null;       // 線(Uint16Array a,b の並び)
    this.lineT = null;       // 線ごとの高さ(0=下、1=上)
    this.lineG = null;       // 線ごとの部材の番号
    this.lineC = null;       // 線ごとの色の番号(いまの色の組で)
    this.proj = null;        // 画面の座標と奥行き(頂点ごと。x, y, 奥行きの段)
    this.buckets = [];       // [色 × 奥行き] → [x0, y0, x1, y1, ...]
    this.palette = 0;
    this.yaw = 0;            // Y軸のまわりの角度(ラジアン。自動で回る)
    this.pitch = 0;          // X軸のまわりの傾き(ラジアン。ノブ1)
    this.pitchTarget = 0;
    this.speed = 1;
  }
  async init(){
    let d = await loadData();
    if(d == null) return;   // 読めなかったときは何も描かない
    let n = d.v.length / 3;
    let min = d.bbox.min;
    let max = d.bbox.max;
    let c = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
    let r = 0;
    for(let cnt = 0; cnt < n; cnt++){
      let dx = d.v[cnt * 3] - c[0];
      let dy = d.v[(cnt * 3) + 1] - c[1];
      let dz = d.v[(cnt * 3) + 2] - c[2];
      r = Math.max(r, Math.sqrt((dx * dx) + (dy * dy) + (dz * dz)));
    }
    this.pts = new Float32Array(n * 3);
    for(let cnt = 0; cnt < n * 3; cnt++) this.pts[cnt] = (d.v[cnt] - c[cnt % 3]) / r;
    this.edges = Uint16Array.from(d.e);
    let lines = d.e.length / 2;
    this.lineT = new Float32Array(lines);
    this.lineG = new Uint16Array(lines);
    this.lineC = new Uint8Array(lines);
    let hy = max[1] - min[1];
    for(let cnt = 0; cnt < lines; cnt++){
      let y = (d.v[(d.e[cnt * 2] * 3) + 1] + d.v[(d.e[(cnt * 2) + 1] * 3) + 1]) / 2;
      this.lineT[cnt] = (hy > 0)? (y - min[1]) / hy : 0;
    }
    d.groups.forEach((g, gi) => {
      for(let cnt = g.start; cnt < g.start + g.count; cnt++) this.lineG[cnt] = gi;
    });
    this.proj = new Float32Array(n * 3);
    for(let cnt = 0; cnt < 8 * DEPTH_LV; cnt++) this.buckets.push([]);
    this._colorize();
  }
  setKnob(index, value){
    if(index == 0){
      this.pitchTarget = Math.max(-1, Math.min(1, (value - 64) / ((value >= 64)? 63 : 64))) * (Math.PI / 2);
    }else if(index == 1){
      let p = Math.min(PALETTES.length - 1, Math.floor((value / 128) * PALETTES.length));
      if(p != this.palette){
        this.palette = p;
        this._colorize();
      }
    }else if(index == 3){
      this.speed = (value == 0)? 0 : Math.pow(2, ((value - 64) / 63) * SPEED_OCTAVES);
    }
  }
  _colorize(){
    if(this.lineC == null) return;
    let p = PALETTES[this.palette];
    for(let cnt = 0; cnt < this.lineC.length; cnt++) this.lineC[cnt] = p.pick(this.lineT[cnt], this.lineG[cnt]);
  }
  start(){
    this.yaw = 0;                 // 最初は側面View(正面から)
    this.pitch = this.pitchTarget;
    this.update(0);
  }
  stop(){
  }
  resize(w, h){
    this.w = w;
    this.h = h;
  }
  update(dt){
    if(this.pts == null) return;
    let k = (dt == 0)? 1 : 1 - Math.exp(-TILT_FOLLOW * dt);
    this.pitch += (this.pitchTarget - this.pitch) * k;
    this.yaw = (this.yaw + ((Math.PI * 2 * this.speed * dt) / SPIN_SEC)) % (Math.PI * 2);
    this._project();
    this._draw();
  }
  // 頂点を回して画面へ写す: まずY軸(縦)のまわりに yaw(自動回転)、次にX軸(横)のまわりに pitch(傾き。正で上から見る)。カメラは手前(-z)から見る
  _project(){
    let s = Math.min(this.w, this.h) * SIZE * CAM_DIST;
    let cy = Math.cos(this.yaw);
    let sy = Math.sin(this.yaw);
    let cp = Math.cos(this.pitch);
    let sp = Math.sin(this.pitch);
    let pts = this.pts;
    let pr = this.proj;
    let n = pts.length / 3;
    for(let cnt = 0; cnt < n; cnt++){
      let x = pts[cnt * 3];
      let y = pts[(cnt * 3) + 1];
      let z = pts[(cnt * 3) + 2];
      let x1 = (x * cy) + (z * sy);
      let z1 = (z * cy) - (x * sy);
      let y2 = (y * cp) - (z1 * sp);
      let z2 = (y * sp) + (z1 * cp);
      let f = s / (CAM_DIST + z2);
      pr[cnt * 3] = x1 * f;
      pr[(cnt * 3) + 1] = -y2 * f;
      pr[(cnt * 3) + 2] = z2;   // -1(手前)〜1(奥)
    }
  }
  _draw(){
    for(let b of this.buckets) b.length = 0;
    let pr = this.proj;
    let e = this.edges;
    let lc = this.lineC;
    for(let cnt = 0; cnt < lc.length; cnt++){
      let a = e[cnt * 2] * 3;
      let b = e[(cnt * 2) + 1] * 3;
      let z = (pr[a + 2] + pr[b + 2]) / 2;
      let di = Math.min(DEPTH_LV - 1, Math.max(0, Math.floor(((1 - z) / 2) * DEPTH_LV)));   // 0=奥、DEPTH_LV-1=手前
      this.buckets[(lc[cnt] * DEPTH_LV) + di].push(pr[a], pr[a + 1], pr[b], pr[b + 1]);
    }
    let p = PALETTES[this.palette];
    let unit = Math.min(this.w, this.h) / 1000;
    let core = Math.max(0.8, CORE_W * unit);
    let glow = GLOW_W * unit;
    let g = this.g;
    g.clear();
    let passes = p.glow? [{width: glow, alpha: GLOW_ALPHA}, {width: core, alpha: 1}] : [{width: core, alpha: 1}];
    for(let pass of passes){
      for(let ci = 0; ci < p.colors.length; ci++){
        for(let di = 0; di < DEPTH_LV; di++){
          let bk = this.buckets[(ci * DEPTH_LV) + di];
          if(bk.length == 0) continue;
          for(let cnt = 0; cnt < bk.length; cnt += 4){
            g.moveTo(bk[cnt], bk[cnt + 1]);
            g.lineTo(bk[cnt + 2], bk[cnt + 3]);
          }
          g.stroke({width: pass.width, color: p.colors[ci], alpha: pass.alpha * DEPTH_ALPHA[di], cap: "round"});
        }
      }
    }
  }
}
