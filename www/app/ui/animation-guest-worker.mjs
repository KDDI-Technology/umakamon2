// animation-guest-worker.mjs
// umakamon2 guest app : drawing on a Web Worker (OffscreenCanvas + Pixi.js v8)
// (C)2026 by KDDI Technology
// Programmed by Claude Code
//
// メインスレッドの animation-guest.mjs から postMessage で指示を受けて、集中線と顔を描く。
// 動きの量は「20fps の1コマ(STEP_MS)」あたりで書いてある(もとは 20fps で毎コマ進めていた)。
// 実際は経過時間で進めるので、フレームレートが変わっても速さは同じ。

import {
  Application, Container, Graphics, Sprite, Texture
} from "/dependencies/pixi-v8-webworker.min.mjs";

const DEB = false;

const STEP_MS = 50;
const MAX_FPS = 20;   // スマホは発熱を抑えるため 20fps のままにする

const FACES = [
  "/img/nagasaki/1.png",
  "/img/nagasaki/2.png",
  "/img/nagasaki/3.png",
  "/img/nagasaki/4.png",
  "/img/nagasaki/5.png",
  "/img/nagasaki/6.png",
  "/img/nagasaki/7.png",
  "/img/nagasaki/8.png",
  "/img/nagasaki/9.png"
];

const BG_LINES = 48;
const BG_REDRAW_MS = 120 * STEP_MS;   // 集中線を描き直すまで
const BG_ROTATION_SPEED = 0.1;
const LINE_COLORS = [
  0xFF0080,
  0xFFBA00,
  0x1CDB1C,
  0xFF3A00,
  0x4768E6,
  0x00B3FF,
  0xAE0BBF
];

let app = null;
let W = 0;
let H = 0;
let resizeTimer = null;

let grpContainer = null;
let linesOn = false;
let linesMs = 0;
let rotateCnt = 0;

let faceContainer = null;
let faceSpr = [];
let nowFaceIdx = null;

// 失敗したら空のテクスチャ(例外は投げない)
async function loadTexture(url){
  try{
    let resp = await fetch(url);
    if(!resp.ok) return Texture.EMPTY;
    let blob = await resp.blob();
    return Texture.from(await createImageBitmap(blob));
  }catch(e){
    console.error("animation-guest-worker: image load failed: " + url + " " + e);
    return Texture.EMPTY;
  }
}

async function init(data){
  W = data.width;
  H = data.height;
  app = new Application();
  await app.init({
    canvas: data.canvas,
    width: W,
    height: H,
    backgroundAlpha: 0,
    antialias: true,
    resolution: data.renderScale || 1,
    preference: "webgl"
  });

  let bg = new Container();
  app.stage.addChild(bg);
  grpContainer = new Container();
  bg.addChild(grpContainer);
  layoutBgLines();

  faceContainer = new Container();
  faceContainer.position.set(W / 2, H / 2);
  app.stage.addChild(faceContainer);
  let texs = await Promise.all(FACES.map((u) => loadTexture(u)));
  faceSpr = [];
  for(let cnt=0;cnt<texs.length;cnt++){
    let spr = new Sprite(texs[cnt]);
    spr.anchor.set(0.5);
    spr.scale.set(0.5);
    spr.speed = 0;
    faceSpr.push(spr);
  }

  app.ticker.maxFPS = MAX_FPS;
  app.ticker.add((ticker) => {
    // 止まっていた後(タブの復帰など)に一度に進めすぎない
    let ms = Math.min(Math.max(ticker.elapsedMS, 0), STEP_MS * 4);
    let k = ms / STEP_MS;
    updateBgLines(ms, k);
    updateFaces(k);
  });

  self.postMessage({type: "ready"});
}

///////////////////////////////////////////////////////////////////////
// 集中線

function layoutBgLines(){
  grpContainer.position.set(W / 2, H / 2);
  grpContainer.pivot.set(W / 2, H / 2);
}

function clearBgLines(){
  let old = grpContainer.removeChildren();
  for(let cnt=0;cnt<old.length;cnt++){
    old[cnt].destroy();
  }
}

function drawBgLine(){
  rotateCnt += 1;
  let size = Math.max(W, H) * 1.5;
  let color = LINE_COLORS[Math.floor(Math.random() * LINE_COLORS.length)];
  let line = new Graphics();
  line.poly([0, 0, size, -150, size, 150]).fill(color);
  line.position.set(W / 2, H / 2);
  line.rotation = rotateCnt;
  grpContainer.addChild(line);
}

function startBgLines(){
  linesOn = true;
  linesMs = 0;
  clearBgLines();
  for(let cnt=0;cnt<BG_LINES;cnt++){
    drawBgLine();
  }
}

function stopBgLines(){
  clearBgLines();
  linesOn = false;
  linesMs = 0;
}

function updateBgLines(ms, k){
  if(!linesOn) return;
  linesMs += ms;
  if(linesMs > BG_REDRAW_MS){
    startBgLines();
  }else{
    grpContainer.rotation += BG_ROTATION_SPEED * k;
  }
}

///////////////////////////////////////////////////////////////////////
// 顔

function addFace(index){
  if((index == undefined) || (index < 0) || (index >= faceSpr.length)) return;
  removeFace();
  nowFaceIdx = index;
  faceSpr[index].speed = (Math.random() * 2) - 1;
  faceContainer.addChild(faceSpr[index]);
}

function removeFace(){
  if(nowFaceIdx == null) return;
  faceSpr[nowFaceIdx].rotation = 0;
  faceSpr[nowFaceIdx].scale.set(0.5);
  faceContainer.removeChildren();
  nowFaceIdx = null;
}

function updateFaces(k){
  if(nowFaceIdx == null) return;
  let spr = faceSpr[nowFaceIdx];
  spr.rotation += spr.speed * k;
  spr.scale.set(spr.scale.x + (0.1 * k));
}

///////////////////////////////////////////////////////////////////////
// Resize

function resize(w, h){
  W = w;
  H = h;
  if(resizeTimer != null){
    clearTimeout(resizeTimer);
    resizeTimer = null;
  }
  resizeTimer = setTimeout(() => {
    resizeTimer = null;
    if(DEB) console.log("animation-guest-worker resize: " + W + "x" + H);
    app.renderer.resize(W, H);
    layoutBgLines();
    faceContainer.position.set(W / 2, H / 2);
  }, 50);
}

///////////////////////////////////////////////////////////////////////
// Message handler
// init が済む前に届いた指示は取っておき、済んでから順に処理する

let ready = false;
let pending = [];

function handle(data){
  switch(data.type){
  case "resize": resize(data.width, data.height); break;
  case "startBgLines": startBgLines(); break;
  case "stopBgLines": stopBgLines(); break;
  case "addFace": addFace(data.index); break;
  case "removeFace": removeFace(); break;
  default: break;
  }
}

self.onmessage = async (e) => {
  let data = e.data;
  if(data.type == "init"){
    try{
      await init(data);
    }catch(err){
      self.postMessage({type: "error", message: String(err)});
      return;
    }
    ready = true;
    for(let cnt=0;cnt<pending.length;cnt++){
      handle(pending[cnt]);
    }
    pending = [];
    return;
  }
  if(!ready){
    pending.push(data);
    return;
  }
  handle(data);
};
