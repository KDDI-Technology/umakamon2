// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/vfx/news.mjs) for umakamon2. Not modified.

// news.mjs
//
// VFX「ニュース」。ピンクの帯が画面の外から反対側へ流れ込み、その上にニュースの見出し(ひらがな)を
// 1文字ずつ並べていく。帯は1本ごとに大きさ・傾き・奥行きが違い、奥から手前へ、手前から奥へと
// 遠近をつけて流れる。帯も文字も、四隅を透視投影して台形に変形して描く。
//
//   ・ニュースはアプリが曲ごとに1件渡してくる(setData)。{kana: 見出し, descKana: 本文の出だし}。
//     語の切れ目は空白。届くまでは仮の文を出す
//   ・文字は曲の16分(tick)に合わせて1つずつ出す。tickが来ない間は時間で出す
//   ・ノブ1(大きさ)は、帯の太さと文字の大きさを変える(帯の道筋は変えない)。ノブ2〜4はホストの決まった働き
//   ・フォントは Cherry Bomb One。Google Fonts から、使う文字だけのものを実行時に読む。
//     読めなかったときは標準のフォントで出す
//
// 座標: カメラは原点から +z を見る。画面上の位置は (x/z, y/z)。z=1 のとき1単位=設計上の1ピクセル
// (画面の短い辺が600)。帯は3次元の直線で、両端のzを変えることで遠近がつく。
// VFXの書き方は sample.mjs を参照。

import { Container, PerspectiveMesh, Texture } from "../deps/pixi-v8-webworker.min.mjs";

const FONT_FAMILY = "Cherry Bomb One";
const FONT_CSS = "https://fonts.googleapis.com/css2?family=Cherry+Bomb+One&text=";
const FONT_FALLBACK = "'Hiragino Maru Gothic ProN', 'Hiragino Sans', sans-serif";
const GLYPH_PX = 128;          // 文字のテクスチャの1辺(ピクセル)

const LINE_MAX = 4;            // 同時に出す帯の数
const CHARS_MAX = 12;          // 帯1本に載せる文字数の上限
const SPAWN_SEC = 0.9;         // 次の帯を出すまでの最短の間隔(秒)
const IN_SEC = 0.7;            // 帯が流れ込む時間(秒)
const OUT_SEC = 0.6;           // 帯が流れ去る時間(秒)
const HOLD_SEC = 1.6;          // 文字が出そろってから流れ去るまで(秒)
const POP_SEC = 0.18;          // 文字が出るときの弾み(秒)
const CHAR_SEC = 0.12;         // tickが来ないときの、1文字あたりの時間(秒)
const TICK_WAIT_SEC = 0.4;     // これだけtickが来なければ、時間で進める
const Z_NEAR = 0.6;            // 帯の端の奥行きの範囲(小さいほど手前で大きい)
const Z_FAR = 2.6;
const PITCH = 0.92;            // 文字の間隔(帯の太さに対する割合)
const TEXT_FROM = 0.18;        // 文字を置く範囲(帯の道筋の、画面上での割合。道筋は画面の幅の1.25倍ある)
const TEXT_TO = 0.82;
const PINKS = [0xFF4FA3, 0xFF7AB8, 0xFF2D8E, 0xFF5FC0];
const WAITING = {kana: "にゅーすを よみこみちゅう", descKana: "しばらく おまちください"};

// ---- フォントと文字のテクスチャ(workerの中で共有する) ----

let fontWait = null;
let fontName = FONT_FALLBACK;
const glyphs = new Map();      // 文字 → Texture

function fontChars(){
  let s = "ー.";
  for(let c = 0x3041; c <= 0x3096; c++) s += String.fromCharCode(c);
  for(let c = 0x30; c <= 0x39; c++) s += String.fromCharCode(c);
  for(let c = 0x41; c <= 0x5A; c++) s += String.fromCharCode(c) + String.fromCharCode(c + 0x20);
  return s;
}

// Cherry Bomb One を読み込む。失敗しても先へ進む(標準のフォントになる)
function loadFont(){
  if(fontWait == null){
    fontWait = (async () => {
      try{
        if((typeof FontFace == "undefined") || (self.fonts == undefined)) return;
        let res = await fetch(FONT_CSS + encodeURIComponent(fontChars()));
        if(!res.ok) throw new Error("HTTP " + res.status);
        let m = (await res.text()).match(/url\((https:\/\/[^)]+)\)/);
        if(m == null) throw new Error("フォントのURLが無い");
        let face = new FontFace(FONT_FAMILY, "url(" + m[1] + ")");
        await face.load();
        self.fonts.add(face);
        fontName = "'" + FONT_FAMILY + "', " + FONT_FALLBACK;
      }catch(e){
        console.error("news.mjs: フォント " + FONT_FAMILY + " を読めなかった(標準のフォントで出す): " + e);
      }
    })();
  }
  return fontWait;
}

// 1文字のテクスチャ(白)。初めての文字はここで描く
function glyph(ch){
  let tex = glyphs.get(ch);
  if(tex != undefined) return tex;
  if(typeof OffscreenCanvas == "undefined"){
    tex = Texture.WHITE;
  }else{
    let canvas = new OffscreenCanvas(GLYPH_PX, GLYPH_PX);
    let c = canvas.getContext("2d");
    c.font = Math.round(GLYPH_PX * 0.8) + "px " + fontName;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillStyle = "#FFFFFF";
    c.fillText(ch, GLYPH_PX / 2, GLYPH_PX * 0.52);
    tex = Texture.from(canvas);
  }
  glyphs.set(ch, tex);
  return tex;
}

// ---- 文の切り分け ----

// 語(空白区切り)をつないで、1本の帯に載る長さ(CHARS_MAX文字まで)のかたまりにする。
// かたまりの中の語の切れ目は空白1つで残す(帯の上では半文字ぶんの空きになる)
export function chunksOf(text){
  let out = [];
  let cur = "";
  for(let word of String(text || "").split(/\s+/)){
    while(word.length > 0){
      let part = word.slice(0, CHARS_MAX);
      word = word.slice(CHARS_MAX);
      let len = cur.replace(/ /g, "").length;
      if((cur != "") && (len + part.length > CHARS_MAX)){
        out.push(cur);
        cur = "";
      }
      cur = (cur == "")? part : cur + " " + part;
    }
  }
  if(cur != "") out.push(cur);
  return out;
}

const rand = (lo, hi) => lo + (Math.random() * (hi - lo));
const easeOut = (k) => 1 - Math.pow(1 - Math.min(1, Math.max(0, k)), 3);
const easeIn = (k) => Math.pow(Math.min(1, Math.max(0, k)), 3);

export default class NewsVfx {
  // ノブ1(番号0)の「大きさ」は自分で受ける。ホストに任せると画面ごと縮むので、小さくしたときに帯の端が
  // 画面の内側に見えてしまう。ここでは帯の太さと文字だけを変え、帯の道筋は画面の外から外までのままにする
  static knobs = {0: {name: "size", initial: 64}};
  static singleton = true;   // 重ねない(もう一度出すと、前のニュースはすぐに消える。vfxHost.mjs を参照)
  constructor(ctx){
    this.ctx = ctx;
    this.container = new Container();
    this.container.sortableChildren = true;
    this.lines = [];           // 帯。{box, band, cells: [mesh...], ...}。使っていないものは active=false
    this.chunks = chunksOf(WAITING.kana).concat(chunksOf(WAITING.descKana));
    this.chunkAt = 0;
    this.halfW = 500;          // 画面の半分の大きさ(設計上のピクセル)
    this.halfH = 300;
    this.spawnWait = 0;
    this.sinceTick = 999;      // 最後のtickからの秒数
    this.sizeMul = 1;          // 帯の太さと文字の大きさの倍率(ノブ1)
  }
  // ノブ1: 64で等倍、32回すごとに2倍(0で1/4倍、127で約3.9倍)。出ている帯もその場で変える
  setKnob(index, value){
    if(index != 0) return;
    this.sizeMul = Math.pow(2, (value - 64) / 32);
    for(let line of this.lines){
      if(!line.active) continue;
      this._layout(line);
      this._draw(line);
    }
  }
  async init(){
    await loadFont();
    for(let cnt = 0; cnt < LINE_MAX; cnt++){
      let box = new Container();
      box.visible = false;
      let band = new PerspectiveMesh({texture: Texture.WHITE, verticesX: 6, verticesY: 2});
      box.addChild(band);
      let cells = [];
      for(let k = 0; k < CHARS_MAX; k++){
        let mesh = new PerspectiveMesh({texture: Texture.WHITE, verticesX: 3, verticesY: 3});
        mesh.visible = false;
        box.addChild(mesh);
        cells.push(mesh);
      }
      this.container.addChild(box);
      this.lines.push({box: box, band: band, cells: cells, active: false});
    }
    this.resize(this.ctx.width, this.ctx.height);
  }
  // アプリから曲ごとに届くニュース。次に出す帯から使う
  setData(data){
    if((data == null) || (typeof data.kana != "string")) return;
    let chunks = chunksOf(data.kana).concat(chunksOf(data.descKana));
    if(chunks.length == 0) return;
    this.chunks = chunks;
    this.chunkAt = 0;
  }
  start(){
    for(let line of this.lines){
      line.active = false;
      line.box.visible = false;
    }
    this.chunkAt = 0;
    this.spawnWait = 0;
    this.sinceTick = 999;
    this._spawn();
  }
  stop(){
    for(let line of this.lines){
      line.active = false;
      line.box.visible = false;
    }
  }
  // 曲の16分ごとに呼ばれる。count=前回から進んだ数(フレームが遅れると2以上)
  tick(step, count){
    this.sinceTick = 0;
    for(let line of this.lines){
      if(line.active) this._reveal(line, Math.min(count, 2));
    }
    if((step % 2) == 0) this._spawnIfDue();   // 帯は8分の頭で出す
  }
  update(dt){
    this.sinceTick += dt;
    this.spawnWait -= dt;
    let byTime = (this.sinceTick > TICK_WAIT_SEC);
    if(byTime) this._spawnIfDue();
    for(let line of this.lines){
      if(!line.active) continue;
      line.t += dt;
      if(byTime && (line.t >= IN_SEC * 0.5)){
        line.charWait -= dt;
        if(line.charWait <= 0){
          line.charWait += CHAR_SEC;
          this._reveal(line, 1);
        }
      }
      if(line.shown >= line.count){
        line.hold += dt;
        if(line.hold >= HOLD_SEC) line.out += dt;
      }
      if(line.out >= OUT_SEC + 0.05){
        line.active = false;
        line.box.visible = false;
        continue;
      }
      this._draw(line);
    }
  }
  resize(w, h){
    let unit = Math.min(w, h) / 600;
    this.container.scale.set(unit);
    this.halfW = (w / 2) / unit;
    this.halfH = (h / 2) / unit;
    // 出ている帯を、新しい画面の大きさに合わせて置き直す(端が画面の外に届くように)
    for(let line of this.lines){
      if(!line.active) continue;
      this._layout(line);
      this._draw(line);
    }
  }
  _spawnIfDue(){
    if(this.spawnWait > 0) return;
    this._spawn();
  }
  // 次の文字を出す(帯が半分ほど流れ込んでから)
  _reveal(line, n){
    if(line.t < IN_SEC * 0.5) return;
    for(let cnt = 0; (cnt < n) && (line.shown < line.count); cnt++){
      line.born[line.shown] = line.t;
      line.shown++;
    }
  }
  // 空いている帯に、次のかたまりを載せて流し始める
  _spawn(){
    let line = this.lines.find((l) => !l.active);
    if((line == undefined) || (this.chunks.length == 0)) return;
    this.spawnWait = SPAWN_SEC;
    let text = this.chunks[this.chunkAt % this.chunks.length];
    this.chunkAt++;

    // 帯の大きさ(z=1での太さ)と、両端。左右どちらかの外から、反対側の外へ。
    // 位置は画面の半分に対する割合で持つ(画面の大きさが変わったら _layout() で置き直す)
    let mode = Math.random();   // 奥→手前 / 手前→奥 / ほぼ同じ奥行き
    let z0 = (mode < 0.4)? rand(1.7, Z_FAR) : (mode < 0.8)? rand(Z_NEAR, 0.95) : rand(0.9, 1.5);
    let z1 = (mode < 0.4)? rand(Z_NEAR, 0.95) : (mode < 0.8)? rand(1.7, Z_FAR) : z0 + rand(-0.25, 0.25);
    let y0 = rand(-0.85, 0.85);
    line.fromLeft = (Math.random() < 0.5);
    line.z0 = z0;
    line.z1 = z1;
    line.y0 = y0;
    line.y1 = Math.max(-0.9, Math.min(0.9, y0 + rand(-0.7, 0.7)));
    line.size = rand(46, 120);
    line.center = rand(0.42, 0.58);   // 文字の並びの中心(画面上で、帯の道筋のどのあたりか)

    // 文字の並び(読む向きの位置。帯の太さを1とした単位)。空白は半文字ぶん空ける
    let cells = [];
    let pos = 0;
    for(let ch of text){
      if(ch == " "){
        pos += PITCH * 0.5;
        continue;
      }
      if(cells.length >= CHARS_MAX) break;
      cells.push({ch: ch, at: pos + (PITCH / 2)});
      pos += PITCH;
    }
    line.count = cells.length;
    line.at = cells.map((c) => c.at - (pos / 2));   // 中心からの距離(読む向きが正)
    line.span = pos;
    for(let k = 0; k < cells.length; k++) line.cells[k].texture = glyph(cells[k].ch);
    line.flip = !line.fromLeft;   // 直線の向きと読む向きが逆
    line.u = new Array(cells.length).fill(0);
    line.born = new Array(cells.length).fill(-1);
    line.shown = 0;
    line.t = 0;
    line.hold = 0;
    line.out = 0;
    line.charWait = 0;
    line.active = true;
    line.band.tint = PINKS[Math.floor(Math.random() * PINKS.length)];
    line.band.alpha = 0.92;
    line.box.zIndex = -(z0 + z1);   // 奥の帯を先に描く
    line.box.visible = true;
    for(let mesh of line.cells) mesh.visible = false;
    this._layout(line);
    this._draw(line);
  }
  // 帯の両端と文字の位置を、いまの画面の大きさから決める(出すときと、画面の大きさが変わったとき)
  _layout(line){
    let over = 1.25;            // 画面の端よりこれだけ外(画面の半分に対する倍率)
    let sx = line.fromLeft? -1 : 1;
    // 画面上の位置 (sx, sy) と奥行き z から、3次元の点 (sx*z, sy*z, z)
    line.p0 = {x: sx * this.halfW * over * line.z0, y: line.y0 * this.halfH * line.z0, z: line.z0};
    line.p1 = {x: -sx * this.halfW * over * line.z1, y: line.y1 * this.halfH * line.z1, z: line.z1};
    let dx = line.p1.x - line.p0.x;
    let dy = line.p1.y - line.p0.y;
    let dz = line.p1.z - line.p0.z;
    line.len = Math.sqrt((dx * dx) + (dy * dy) + (dz * dz));
    // 帯の幅の向き(奥行きは持たせない)。画面の上が負なので、上向きになるほうを選ぶ
    let nl = Math.sqrt((dx * dx) + (dy * dy));
    line.n = {x: -dy / nl, y: dx / nl};
    if(line.n.y > 0) line.n = {x: -line.n.x, y: -line.n.y};
    // 文字は画面の中ほどに置く。画面上での割合 t を、直線上の割合 u へ直して考える
    // (遠近があると、直線の真ん中は画面では奥の端に寄って見え、手前側の文字ほど大きく広がる)
    let toU = (t) => (t * line.z0) / ((t * line.z0) + ((1 - t) * line.z1));
    let uA = toU(TEXT_FROM);    // 文字を置いてよい範囲(画面の幅の8割)
    let uB = toU(TEXT_TO);
    let size = line.size * this.sizeMul;
    let full = (line.span * size) / line.len;        // 詰めないときの文字の並びの長さ(直線上の割合)
    let squeeze = Math.min(1, (uB - uA) / Math.max(0.0001, full));
    let hl = (full * squeeze) / 2;
    let uc = Math.min(Math.max(toU(line.center), uA + hl), uB - hl);
    let pitch = size * squeeze;
    line.half = (PITCH * pitch * 0.5) / line.len;         // 文字の幅の半分(直線上の割合)
    for(let k = 0; k < line.count; k++){
      let d = (line.at[k] * pitch) / line.len;
      line.u[k] = uc + (line.fromLeft? d : -d);
    }
  }
  // 直線上の割合 u、幅方向のずれ off(z=1での単位)の点を画面へ投影する
  _project(line, u, off, out, at){
    let z = line.p0.z + ((line.p1.z - line.p0.z) * u);
    out[at] = (line.p0.x + ((line.p1.x - line.p0.x) * u) + (line.n.x * off)) / z;
    out[at + 1] = (line.p0.y + ((line.p1.y - line.p0.y) * u) + (line.n.y * off)) / z;
  }
  _draw(line){
    let q = this._q || (this._q = new Array(8));
    // 帯: 頭が流れ込み、最後に尾が追いかけて流れ去る
    let head = easeOut(line.t / IN_SEC);
    let tail = easeIn(line.out / OUT_SEC);
    let h = (line.size * this.sizeMul) / 2;
    if(head - tail < 0.001){
      line.band.visible = false;
    }else{
      line.band.visible = true;
      // 四隅は 左上→右上→右下→左下。直線の向きと読む向きが逆なら左右を入れ替える
      let a = line.flip? head : tail;
      let b = line.flip? tail : head;
      this._project(line, a, h, q, 0);
      this._project(line, b, h, q, 2);
      this._project(line, b, -h, q, 4);
      this._project(line, a, -h, q, 6);
      line.band.setCorners(q[0], q[1], q[2], q[3], q[4], q[5], q[6], q[7]);
    }
    // 文字: 出るときに弾み、尾が通り過ぎたら消える
    for(let k = 0; k < line.count; k++){
      let mesh = line.cells[k];
      let u = line.u[k];
      if((line.born[k] < 0) || (u <= tail)){
        mesh.visible = false;
        continue;
      }
      let age = (line.t - line.born[k]) / POP_SEC;
      let pop = (age >= 1)? 1 : 1 + (0.45 * Math.sin(age * Math.PI)) - (0.6 * Math.pow(1 - age, 2));
      let w = line.half * pop * (line.flip? -1 : 1);
      let g = h * 0.86 * pop;
      this._project(line, u - w, g, q, 0);
      this._project(line, u + w, g, q, 2);
      this._project(line, u + w, -g, q, 4);
      this._project(line, u - w, -g, q, 6);
      mesh.setCorners(q[0], q[1], q[2], q[3], q[4], q[5], q[6], q[7]);
      mesh.visible = true;
    }
  }
}
