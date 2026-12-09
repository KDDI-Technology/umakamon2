// facemask.mjs
// umakamon2 center app : face detection and animal-avatar masking
// (C)2026 by KDDI Technology
// Programmed by Claude Code
//
// 写真に写った顔(複数人)を見つけて、動物の顔(ゲストアプリのユーザー登録と同じジェネレータ)で隠す。
// 顔の検出は2通りを同じ形で使えるようにしてある(評価して選ぶため):
//   ChromeFaceDetector    : Chrome の Shape Detection API(FaceDetector)。
//                           chrome://flags/#enable-experimental-web-platform-features を有効にした Chrome で使える
//   MediaPipeFaceDetector : MediaPipe Tasks Vision の FaceDetector(BlazeFace short range)。wasm とモデルはこのサーバーから読む
// どちらも detect(source) が [{x, y, w, h, score}] を返す(source の画素の座標。score が無いものは null)。
// 画像はすべてブラウザの中で処理し、外へは送らない。

import avatar from "/libs/animal-avatar-generator.esm.js";

const DEB = false;

const MP_BUNDLE = "/dependencies/mediapipe/vision_bundle.mjs";
const MP_WASM = "/dependencies/mediapipe/wasm";
const MP_MODEL = "/dependencies/mediapipe-models/blaze_face_short_range.tflite";

///////////////////////////////////////////////////////////////////////
// 共通の道具

function sourceSize(source){
  let w = source.videoWidth || source.naturalWidth || source.width || 0;
  let h = source.videoHeight || source.naturalHeight || source.height || 0;
  return {w: w, h: h};
}

function iou(a, b){
  let x1 = Math.max(a.x, b.x);
  let y1 = Math.max(a.y, b.y);
  let x2 = Math.min(a.x + a.w, b.x + b.w);
  let y2 = Math.min(a.y + a.h, b.y + b.h);
  let inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  let uni = (a.w * a.h) + (b.w * b.h) - inter;
  return (uni > 0)? (inter / uni) : 0;
}

// 小さいほうの箱がどれだけ重なっているか(分割して検出したとき、同じ顔が大小2つの箱で出るのをまとめるため)
function overlapMin(a, b){
  let x1 = Math.max(a.x, b.x);
  let y1 = Math.max(a.y, b.y);
  let x2 = Math.min(a.x + a.w, b.x + b.w);
  let y2 = Math.min(a.y + a.h, b.y + b.h);
  let inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  let min = Math.min(a.w * a.h, b.w * b.h);
  return (min > 0)? (inter / min) : 0;
}

// 重なった箱をまとめる(score の高いものを残す)
function mergeFaces(faces){
  let sorted = faces.slice().sort((a, b) => ((b.score || 0) - (a.score || 0)));
  let out = [];
  for(let cnt=0;cnt<sorted.length;cnt++){
    let f = sorted[cnt];
    let dup = false;
    for(let i=0;i<out.length;i++){
      if((iou(f, out[i]) > 0.3) || (overlapMin(f, out[i]) > 0.6)){
        dup = true;
        break;
      }
    }
    if(!dup) out.push(f);
  }
  return out;
}

// 分割して検出するときの領域。全体 + n×n のタイル(隣と overlap ぶん重ねる。境目の顔を落とさないため)
function tileRegions(w, h, n, overlap){
  let regions = [{x: 0, y: 0, w: w, h: h}];
  if(n <= 1) return regions;
  let tw = w / (n - ((n - 1) * overlap));
  let th = h / (n - ((n - 1) * overlap));
  for(let iy=0;iy<n;iy++){
    for(let ix=0;ix<n;ix++){
      let x = Math.round(ix * tw * (1 - overlap));
      let y = Math.round(iy * th * (1 - overlap));
      regions.push({x: x, y: y, w: Math.min(Math.round(tw), w - x), h: Math.min(Math.round(th), h - y)});
    }
  }
  return regions;
}

///////////////////////////////////////////////////////////////////////
// Chrome の FaceDetector(Shape Detection API)

export class ChromeFaceDetector{
  // options: {maxFaces(既定20), fastMode(既定false)}
  constructor(options){
    let o = options || {};
    this.name = "chrome";
    this.maxFaces = o.maxFaces || 20;
    this.fastMode = !!o.fastMode;
    this.detector = null;
  }
  static isSupported(){
    return (typeof window.FaceDetector == "function");
  }
  // 使えないときは null
  async init(){
    if(!ChromeFaceDetector.isSupported()) return null;
    try{
      this.detector = new window.FaceDetector({maxDetectedFaces: this.maxFaces, fastMode: this.fastMode});
    }catch(e){
      console.error("ChromeFaceDetector.init() failed: " + e);
      return null;
    }
    return this;
  }
  // 失敗したら null
  async detect(source){
    if(this.detector == null) return null;
    try{
      let res = await this.detector.detect(source);
      let faces = [];
      for(let cnt=0;cnt<res.length;cnt++){
        let b = res[cnt].boundingBox;
        faces.push({x: b.x, y: b.y, w: b.width, h: b.height, score: null});
      }
      return faces;
    }catch(e){
      if(DEB) console.log("ChromeFaceDetector.detect() failed: " + e);
      return null;
    }
  }
  close(){
    this.detector = null;
  }
}

///////////////////////////////////////////////////////////////////////
// MediaPipe の FaceDetector

export class MediaPipeFaceDetector{
  // options: {delegate("GPU"(既定) | "CPU"), minConfidence(既定0.5), tiles(既定1。2以上で全体 + tiles×tiles に分割して検出)}
  // このモデル(short range)は入力を 128x128 に縮めて見るので、遠くの小さい顔は全体だけだと見つからない。
  // 分割すると小さい顔を拾えるが、領域の数だけ時間がかかる。
  constructor(options){
    let o = options || {};
    this.name = "mediapipe";
    this.delegate = (o.delegate == "CPU")? "CPU" : "GPU";
    this.minConfidence = (o.minConfidence != undefined)? o.minConfidence : 0.5;
    this.tiles = o.tiles || 1;
    this.detector = null;
    this.work = null;   // 分割用の作業 canvas
  }
  // 使えないときは null
  async init(){
    try{
      let mp = await import(MP_BUNDLE);
      let fileset = await mp.FilesetResolver.forVisionTasks(MP_WASM);
      this.detector = await mp.FaceDetector.createFromOptions(fileset, {
        baseOptions: {modelAssetPath: MP_MODEL, delegate: this.delegate},
        runningMode: "IMAGE",
        minDetectionConfidence: this.minConfidence
      });
    }catch(e){
      console.error("MediaPipeFaceDetector.init() failed: " + e);
      this.detector = null;
      return null;
    }
    return this;
  }
  _detectOne(source, offX, offY){
    let res = this.detector.detect(source);
    let faces = [];
    let ds = (res && res.detections)? res.detections : [];
    for(let cnt=0;cnt<ds.length;cnt++){
      let b = ds[cnt].boundingBox;
      if(b == undefined) continue;
      let score = (ds[cnt].categories && ds[cnt].categories.length > 0)? ds[cnt].categories[0].score : null;
      faces.push({x: b.originX + offX, y: b.originY + offY, w: b.width, h: b.height, score: score});
    }
    return faces;
  }
  // 失敗したら null
  async detect(source){
    if(this.detector == null) return null;
    try{
      if(this.tiles <= 1){
        return this._detectOne(source, 0, 0);
      }
      let size = sourceSize(source);
      let regions = tileRegions(size.w, size.h, this.tiles, 0.25);
      if(this.work == null) this.work = document.createElement("canvas");
      let ctx = this.work.getContext("2d", {willReadFrequently: true});
      let all = [];
      for(let cnt=0;cnt<regions.length;cnt++){
        let r = regions[cnt];
        if(cnt == 0){
          all = all.concat(this._detectOne(source, 0, 0));
          continue;
        }
        this.work.width = r.w;
        this.work.height = r.h;
        ctx.drawImage(source, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
        all = all.concat(this._detectOne(this.work, r.x, r.y));
      }
      return mergeFaces(all);
    }catch(e){
      if(DEB) console.log("MediaPipeFaceDetector.detect() failed: " + e);
      return null;
    }
  }
  close(){
    if(this.detector != null){
      try{ this.detector.close(); }catch(e){}
      this.detector = null;
    }
  }
}

///////////////////////////////////////////////////////////////////////
// 動物の顔で隠す

function randomSeed(){
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

// 動物の顔(SVG)を画像にする。失敗したら null
async function makeAvatarImage(seed, size){
  let svg = avatar(seed, {size: size, blackout: false});
  let url = URL.createObjectURL(new Blob([svg], {type: "image/svg+xml"}));
  try{
    let img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = url;
    });
    return await createImageBitmap(img, {resizeWidth: size, resizeHeight: size});
  }catch(e){
    console.error("facemask: avatar rasterize failed: " + e);
    return null;
  }finally{
    URL.revokeObjectURL(url);
  }
}

export class FaceMasker{
  // options: {scale(顔の箱に対する動物の顔の大きさ。既定1.6), holdMs(見失っても隠し続ける時間。既定600), avatarSize(既定256), pool(用意しておく顔の数。既定12)}
  // カメラの映像では同じ人に同じ動物を出し続ける(箱の位置が近いものを同じ人とみなす)。
  // 検出は1コマ抜けることがあるので、見失っても holdMs の間は最後の位置で隠し続ける(素顔が一瞬見えるのを防ぐ)。
  constructor(options){
    let o = options || {};
    this.scale = o.scale || 1.6;
    this.holdMs = (o.holdMs != undefined)? o.holdMs : 600;
    this.avatarSize = o.avatarSize || 256;
    this.poolSize = o.pool || 12;
    this.pool = [];      // 用意した動物の顔(ImageBitmap)
    this.nextIdx = 0;
    this.tracks = [];    // {x, y, w, h, img, seen}
  }
  // 動物の顔をまとめて作っておく(検出のたびに作ると間に合わないため)
  async init(){
    await this.shuffle();
    return this;
  }
  // 動物の顔を作り直す(次の人たちには別の顔を出す)
  async shuffle(){
    let made = await Promise.all(Array.from({length: this.poolSize}, () => makeAvatarImage(randomSeed(), this.avatarSize)));
    let old = this.pool;
    this.pool = made.filter((b) => (b != null));
    this.nextIdx = 0;
    this.tracks = [];
    for(let cnt=0;cnt<old.length;cnt++){
      try{ old[cnt].close(); }catch(e){}
    }
  }
  reset(){
    this.tracks = [];
  }
  _nextAvatar(){
    if(this.pool.length == 0) return null;
    let img = this.pool[this.nextIdx % this.pool.length];
    this.nextIdx ++;
    return img;
  }
  // 検出結果を反映して、いま隠すべき箱の一覧(同じ人には同じ動物)を返す。faces が null(検出失敗)なら前のものを保つ
  update(faces, now){
    let t = (now != undefined)? now : performance.now();
    let used = new Set();
    if(faces != null){
      for(let cnt=0;cnt<faces.length;cnt++){
        let f = faces[cnt];
        let cx = f.x + (f.w / 2);
        let cy = f.y + (f.h / 2);
        let best = -1;
        let bestD = Infinity;
        for(let i=0;i<this.tracks.length;i++){
          if(used.has(i)) continue;
          let tr = this.tracks[i];
          let d = Math.hypot(cx - (tr.x + (tr.w / 2)), cy - (tr.y + (tr.h / 2)));
          if((d < (Math.max(tr.w, f.w) * 0.8)) && (d < bestD)){
            best = i;
            bestD = d;
          }
        }
        if(best >= 0){
          let tr = this.tracks[best];
          tr.x = f.x; tr.y = f.y; tr.w = f.w; tr.h = f.h; tr.seen = t;
          used.add(best);
        }else{
          this.tracks.push({x: f.x, y: f.y, w: f.w, h: f.h, img: this._nextAvatar(), seen: t});
          used.add(this.tracks.length - 1);
        }
      }
    }
    this.tracks = this.tracks.filter((tr) => ((t - tr.seen) <= this.holdMs));
    return this.tracks;
  }
  // ctx に動物の顔を描く。箱の中心に、箱の長い辺 × scale の大きさで置く
  draw(ctx, tracks){
    let list = tracks || this.tracks;
    for(let cnt=0;cnt<list.length;cnt++){
      let tr = list[cnt];
      let size = Math.max(tr.w, tr.h) * this.scale;
      let x = tr.x + (tr.w / 2) - (size / 2);
      let y = tr.y + (tr.h / 2) - (size / 2);
      if(tr.img != null){
        ctx.drawImage(tr.img, x, y, size, size);
      }else{
        // 動物の顔を用意できなかったときも、素顔は出さない
        ctx.fillStyle = "#FFCC00";
        ctx.beginPath();
        ctx.arc(x + (size / 2), y + (size / 2), size / 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}
