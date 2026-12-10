// animation-center-worker.mjs
// umakamon2 center app : drawing on a Web Worker (OffscreenCanvas + Pixi.js v8)
// (C)2026 by KDDI Technology
// Programmed by Claude Code
//
// メインスレッドの animation-center.mjs から postMessage で指示を受けて描く。
// ここには状態(ゲームの進行・得点・音)を持たない。持つのは「いま何を描いているか」だけ。
//
// 動きの量は「60fps の1コマ(STEP_MS)」あたりで書いてある(もとは 60fps で毎コマ進めていた)。
// 実際は経過時間で進めるので、フレームレートが変わっても速さは同じ。

import {
  Application, Container, Graphics, Sprite, Text, Texture
} from "/dependencies/pixi-v8-webworker.min.mjs";
import BgVfx from "./bg-vfx.mjs";

const DEB = false;

const STEP_MS = 1000 / 60;
const MAX_FPS = 60;

const FONT_FAMILY = "KTEGAKI";
const FONT_URL = "/libs/font.spicy-sweet.com/KTEGAKI.ttf";

// 食べものの絵。セット(nagasaki / sushi)ごとに「当たり」(faces)と「はずれ」(misses)を持つ。
// どの入力がどのセットを出すかは controller-map.mjs で決める。
const TITLE_SIZE = 0.24;  // タイトル画像の一辺(画面の短い辺に対する割合)
const FACE_PX = 200;   // 出し始めの幅(画像の大きさが違っても同じ大きさで出す。もとの 400px × 0.5)
const SETS = {
  nagasaki: {
    faces: [
      "/img/nagasaki/1.png",
      "/img/nagasaki/2.png",
      "/img/nagasaki/3.png",
      "/img/nagasaki/4.png",
      "/img/nagasaki/5.png",
      "/img/nagasaki/6.png",
      "/img/nagasaki/7.png",
      "/img/nagasaki/8.png",
      "/img/nagasaki/9.png"
    ],
    misses: [
      "/img/kuso/kuso1.png",
      "/img/kuso/kuso2.png",
      "/img/kuso/kuso3.png"
    ]
  },
  sushi: {
    faces: [
      "/img/sushi/nizi.png",
      "/img/sushi/00.png",
      "/img/sushi/01.png",
      "/img/sushi/02.png",
      "/img/sushi/03.png",
      "/img/sushi/04.png",
      "/img/sushi/05.png",
      "/img/sushi/06.png",
      "/img/sushi/07.png"
    ],
    misses: [
      "/img/sushi/08.png"
    ]
  }
};
const DEFAULT_SET = "nagasaki";

// ゲスト(スマホ)の顔。サーバーから届く番号(0〜8)で選ぶ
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

const CHICKEN_IMAGE = "/img/chicken.png";

const BG_LINES_MIN = 4;                  // 集中線の本数(出すたびに、この範囲から乱数で決める。もとは 48本)
const BG_LINES_MAX = 8;
const BG_LINES_MANY_MIN = 16;            // リズムにちょうど合ったときの本数
const BG_LINES_MANY_MAX = 24;
const BG_LINES_FULL = 48;                // 続けて合ったときの本数(透けない線で画面を埋める。間引く前のもとの出し方)
const JUST_PX = 256;                     // リズムにちょうど合ったときに出す、丸い画像の大きさ(テクスチャの一辺)
const BG_LINES_ALPHA = 0.7;              // 集中線の濃さ(1 = 透けない)
const BG_REDRAW_MS = 120 * STEP_MS;      // 集中線を描き直すまで
const BG_ROTATION_SPEED = 0.05;
const LINE_COLORS = [
  0xFF0080,
  0xFFBA00,
  0x1CDB1C,
  0xFF3A00,
  0x4768E6,
  0x00B3FF,
  0xAE0BBF
];

const CHICKEN_MS = 3000;                 // チキンを出している時間
const COUNTDOWN_POP_MS = 20 * STEP_MS;   // カウントダウンの文字が縮んで落ち着くまで
const ADDSCORE_MS = 24 * STEP_MS;        // 加点の文字を出している時間
const USER_CYCLE = 16;                   // ゲストの顔・得点が脈打つ周期(コマ)

let app = null;
let W = 0;
let H = 0;
let resizeTimer = null;

// FPS
let fpsCnt = 0;
let fpsPrev = 0;

// 背景画像
let bgContainer = null;
let bgSprite = null;
let bgTex = null;
let bgBmp = null;
let bgSeq = -1;
let bgVfx = null;      // 曲が鳴っている間の VFX(bg-vfx.mjs)
// RG の VFX(/dependencies/rg/vfx/)。RG と同じホスト(vfxHost.mjs)を載せ、RG で作った VFX をそのまま動かす。
// VFX は sceneRoot(背景と、その上の VFX のレイヤー)の中に描く。集中線・顔・得点・ランキングは、その上に重なる
const RG_VFX_HOST = "/dependencies/rg/vfx/vfxHost.mjs";
let sceneRoot = null;
let vfxHost = null;

// 集中線
let grpContainer = null;
let linesOn = false;
let linesMs = 0;
let linesLevel = 0;

// 顔・うんち
let faceContainer = null;
let kusoContainer = null;
let setSpr = {};      // セット名 -> {faces: [Sprite], misses: [Sprite]}
let justSpr = null;   // リズムにちょうど合ったときに出す、丸く切り抜いた画像
let nowFace = null;   // いま出している当たりの Sprite
let nowKuso = null;   // いま出しているはずれの Sprite
let faceTex = [];     // ゲスト用

// チキン
let chickenSpr = null;
let chickenMs = 0;

// ゲスト
let usersContainer = null;
let users = [];
let userTick = 0;

// ゲームの表示
let countdownContainer = null;
let titleContainer = null;   // 曲のもとにした画像(動画の頭に出す)
let titleSpr = null;
let titleArmed = false;
let countdownText = null;
let countdownPopMs = 0;
let playingContainer = null;
let scoreText = null;
let ptimeText = null;
let addScoreText = null;
let addScoreMs = 0;
let scoreValue = 0;
let scoreDirty = false;
let resultContainer = null;
let resScoreText = null;
let resRankText = null;
let resRNumText = null;
let resRankTail = null;
let resRankRow = null;
const RES_RANK_GAP = 24;      // 「あなたの順位は」と順位、順位と「位です。」の間(px)

// ランキング(もとは DOM。録画に入るように canvas の中で描く)
let rankContainer = null;
let rankCenterPanel = null;
let rankGuestPanel = null;
let rankGuestHeight = 0;
let rankIcons = [];   // ゲストのアイコン(ImageBitmap)。描き直すときに閉じる

///////////////////////////////////////////////////////////////////////
// 読み込み

// 失敗したら null(例外は投げない)
async function loadBitmap(url){
  try{
    let resp = await fetch(url);
    if(!resp.ok) return null;
    let blob = await resp.blob();
    return await createImageBitmap(blob);
  }catch(e){
    console.error("animation-center-worker: image load failed: " + url + " " + e);
    return null;
  }
}

async function loadTexture(url){
  let bmp = await loadBitmap(url);
  if(bmp == null) return Texture.EMPTY;
  return Texture.from(bmp);
}

// Worker の中では CSS の @font-face が効かないので、FontFace で読み込む。失敗しても先へ進む(標準のフォントになる)
async function loadFont(){
  try{
    if((typeof FontFace == "undefined") || (self.fonts == undefined)) return;
    let face = new FontFace(FONT_FAMILY, "url(" + FONT_URL + ")");
    await face.load();
    self.fonts.add(face);
  }catch(e){
    console.error("animation-center-worker: font load failed: " + e);
  }
}

function makeText(str, size, fill, strokeWidth){
  return new Text({
    text: str,
    style: {
      fontFamily: FONT_FAMILY,
      fontSize: size,
      fill: fill,
      stroke: {color: 0xffffff, width: strokeWidth, join: "round"}
    }
  });
}

///////////////////////////////////////////////////////////////////////
// Init

async function init(data){
  W = data.width;
  H = data.height;

  await loadFont();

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

  // 重ねる順(下から): 背景画像 / 集中線 / 顔 / うんち / チキン / ゲスト / ゲームの表示 / ランキング
  initBg();
  await initRgVfx();
  initBgLines();
  await initFaces();
  await initKusos();
  await initChicken();
  initUsers();
  initCountDown();
  initPlaying();
  initResult();
  initBeat();
  initRanking();

  fpsPrev = performance.now();
  app.ticker.maxFPS = MAX_FPS;
  app.ticker.add((ticker) => {
    let now = performance.now();
    fpsCnt ++;
    if((fpsPrev + 1000) < now){
      fpsPrev += 1000;
      if((fpsPrev + 1000) < now) fpsPrev = now;   // 止まっていた後に溜まったぶんは捨てる
      self.postMessage({type: "fps", value: fpsCnt});
      fpsCnt = 0;
    }
    // 止まっていた後(タブの復帰など)に一度に進めすぎない
    let ms = Math.min(Math.max(ticker.elapsedMS, 0), 200);
    let k = ms / STEP_MS;
    bgVfx.update();
    updateRgVfx();
    updateBgLines(ms, k);
    updateFaces(k);
    updateKusos(k);
    updateChicken(ms, k);
    updateUsers(k);
    updateCountDown(ms);
    updatePlaying(ms, k);
    updateBeat();
  });

  self.postMessage({type: "ready"});
}

///////////////////////////////////////////////////////////////////////
// 背景画像(もとは #pixi_wrapper の CSS background。録画に入るように canvas の中で描く)

function initBg(){
  sceneRoot = new Container();
  app.stage.addChild(sceneRoot);
  bgContainer = new Container();
  sceneRoot.addChild(bgContainer);
  bgVfx = new BgVfx(bgContainer);
  bgVfx.resize(W, H);
}

// RG の VFX のホスト。RG の worker(animation-v8-worker.mjs)と同じ呼び方をする。
// ホストは渡した app の stage を「シーン」として扱う(中身を root へ移し、その上に VFX のレイヤーを足す)ので、
// stage だけを sceneRoot に差し替えた app を渡す。こうすると VFX は背景のすぐ上に出て、ゲームの表示の下になる。
// layers.main は背景(RG の scene.mjs のような static layer = "main" の VFX が操作する相手)
// ホストは RG から取ってきたものを読むので(サーバーが配る)、読めなかったり作れなかったりしても、ゲームは動くようにする
// (そのときは RG の VFX が出ないだけ)
async function initRgVfx(){
  try{
    let VfxHost = (await import(RG_VFX_HOST)).default;
    let sceneApp = Object.create(app, {stage: {value: sceneRoot}});
    vfxHost = new VfxHost(sceneApp, {
      width: W,
      height: H,
      baseURL: self.location.origin + "/center/",
      post: (m) => self.postMessage(m),
      layers: {main: {container: bgContainer, fade: "revert", shade: true}}
    });
  }catch(err){
    console.error("animation-center-worker: RG の VFX のホストを用意できない: " + err);
    vfxHost = null;
  }
}

// 毎フレーム。曲の16分カウンタ(拍の表示と同じ時計)を渡す。曲が鳴っていなければ null。
// 出力レベルとドラムの回数(RG では拍時計の SharedArrayBuffer から読む)は、ここでは渡せない(level() は null、hit() は呼ばれない)
function updateRgVfx(){
  if(vfxHost == null) return;
  let step = null;
  if(beatSync != null){
    step = Math.floor(beatSync.step + (((performance.timeOrigin + performance.now()) - beatSync.at) / beatSync.stepMs));
    if(step < 0) step = 0;
  }
  try{
    vfxHost.update(step, null, null);
    vfxHost.applyStageFilters(sceneRoot, []);
  }catch(err){
    // VFX の中で失敗しても、ゲームの描画は止めない。以後、RG の VFX は出さない
    console.error("animation-center-worker: RG の VFX を止める: " + err);
    try{ vfxHost.clear(); }catch(e){}
    vfxHost = null;
  }
}

// CSS の background-size: cover / background-position: center と同じ置き方
function layoutBg(){
  if((bgSprite == null) || (bgTex == null)) return;
  let s = Math.max(W / bgTex.width, H / bgTex.height);
  bgSprite.scale.set(s);
  bgSprite.position.set(W / 2, H / 2);
}

// 取得は非同期なので、通し番号で新しい要求だけを採用する
async function setBg(url, seq){
  if(seq < bgSeq) return;
  bgSeq = seq;
  let bmp = await loadBitmap(url);
  if(bmp == null){
    self.postMessage({type: "bgApplied", url: url, seq: seq, ok: false});
    return;
  }
  if(seq < bgSeq){
    bmp.close();
    return;
  }
  let oldSpr = bgSprite;
  let oldTex = bgTex;
  let oldBmp = bgBmp;
  bgBmp = bmp;
  bgTex = Texture.from(bmp);
  bgSprite = new Sprite(bgTex);
  bgSprite.anchor.set(0.5);
  layoutBg();
  bgContainer.addChildAt(bgSprite, 0);
  if(bgVfx.on){
    bgSprite.visible = false;
    bgVfx.setTexture(bgTex);
  }
  if(oldSpr != null){
    bgContainer.removeChild(oldSpr);
    oldSpr.destroy();
  }
  if(oldTex != null) oldTex.destroy(true);
  // pixi v8 は ImageBitmap を閉じないので、テクスチャを破棄したここで閉じる
  if(oldBmp != null){
    try{ oldBmp.close(); }catch(e){}
  }
  self.postMessage({type: "bgApplied", url: url, seq: seq, ok: true});
}

///////////////////////////////////////////////////////////////////////
// 集中線

function initBgLines(){
  let c = new Container();
  app.stage.addChild(c);
  grpContainer = new Container();
  grpContainer.alpha = BG_LINES_ALPHA;
  c.addChild(grpContainer);
  layoutBgLines();
}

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

// angle: 向き(ラジアン)。省くと乱数
function drawBgLine(angle){
  let size = Math.max(W, H) * 1.5;
  let color = LINE_COLORS[Math.floor(Math.random() * LINE_COLORS.length)];
  let line = new Graphics();
  line.poly([0, 0, size, -150, size, 150]).fill(color);
  line.position.set(W / 2, H / 2);
  line.rotation = (angle != undefined)? angle : (Math.random() * Math.PI * 2);   // 向きは乱数(等間隔にしない)
  grpContainer.addChild(line);
}

// level: 0 = 少なく(ふつう) / 1 = 多く(リズムにちょうど合ったとき) / 2 = 透けない線で画面を埋める(続けて合ったとき)
function startBgLines(level){
  linesOn = true;
  linesMs = 0;
  linesLevel = (level > 0)? level : 0;
  clearBgLines();
  grpContainer.alpha = (linesLevel >= 2)? 1 : BG_LINES_ALPHA;
  if(linesLevel >= 2){
    // もとの出し方: 1ラジアンずつ向きをずらして 48本
    for(let cnt=1;cnt<=BG_LINES_FULL;cnt++){
      drawBgLine(cnt);
    }
    return;
  }
  let min = (linesLevel == 1)? BG_LINES_MANY_MIN : BG_LINES_MIN;
  let max = (linesLevel == 1)? BG_LINES_MANY_MAX : BG_LINES_MAX;
  let n = min + Math.floor(Math.random() * (max - min + 1));
  for(let cnt=0;cnt<n;cnt++){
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
    startBgLines(linesLevel);
  }else{
    grpContainer.rotation += BG_ROTATION_SPEED * k;
  }
}

///////////////////////////////////////////////////////////////////////
// 顔 / うんち(画面の中央で回りながら大きくなる)

// 出し始めの大きさ(base)は、幅が FACE_PX になる倍率。回りながら、1コマに base の 0.1 倍ずつ大きくなる
async function makeSprites(urls){
  let sprs = [];
  let texs = await Promise.all(urls.map((u) => loadTexture(u)));
  for(let cnt=0;cnt<texs.length;cnt++){
    let spr = new Sprite(texs[cnt]);
    spr.anchor.set(0.5);
    spr.base = (texs[cnt].width > 1)? (FACE_PX / texs[cnt].width) : 0.5;
    spr.scale.set(spr.base);
    spr.speed = 0;
    sprs.push(spr);
  }
  return sprs;
}

async function initFaces(){
  faceContainer = new Container();
  faceContainer.position.set(W / 2, H / 2);
  app.stage.addChild(faceContainer);
  setSpr = {};
  for(let name in SETS){
    setSpr[name] = {faces: await makeSprites(SETS[name].faces), misses: []};
  }
  faceTex = await Promise.all(FACES.map((u) => loadTexture(u)));
}

function pickSet(name){
  return (name in setSpr)? setSpr[name] : setSpr[DEFAULT_SET];
}

function resetSpin(spr){
  spr.rotation = 0;
  spr.scale.set(spr.base);
}

function spin(spr, k){
  spr.rotation += spr.speed * k;
  spr.scale.set(spr.scale.x + (spr.base * 0.1 * k));
}

// 曲のもとにした 64x64 の画像を丸く切り抜いて、リズムにちょうど合ったときに出す絵にする
function makeJust(rgba){
  if(nowFace === justSpr) removeFace();
  if(justSpr != null){
    justSpr.destroy({texture: true, textureSource: true});
    justSpr = null;
  }
  if(rgba == null) return;
  let src = new OffscreenCanvas(64, 64);
  src.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(rgba), 64, 64), 0, 0);
  let cv = new OffscreenCanvas(JUST_PX, JUST_PX);
  let g = cv.getContext("2d");
  let r = JUST_PX / 2;
  g.imageSmoothingEnabled = false;
  g.save();
  g.beginPath();
  g.arc(r, r, r - 2, 0, Math.PI * 2);
  g.clip();
  g.drawImage(src, 0, 0, JUST_PX, JUST_PX);
  g.restore();
  // 白いふち
  g.lineWidth = 12;
  g.strokeStyle = "#fff";
  g.beginPath();
  g.arc(r, r, r - 7, 0, Math.PI * 2);
  g.stroke();
  justSpr = new Sprite(Texture.from(cv));
  justSpr.anchor.set(0.5);
  justSpr.base = FACE_PX / JUST_PX;
  justSpr.scale.set(justSpr.base);
  justSpr.speed = 0;
}

// just: 食べものの絵の代わりに、丸く切り抜いた画像を出す(まだ作っていなければ、食べものの絵のまま)
function addFace(index, setName, just){
  let list = pickSet(setName).faces;
  if((index == undefined) || (index < 0) || (index >= list.length)) return;
  removeFace();
  nowFace = ((just === true) && (justSpr != null))? justSpr : list[index];
  nowFace.speed = Math.random() * 0.2;
  faceContainer.addChild(nowFace);
}

function removeFace(){
  if(nowFace == null) return;
  resetSpin(nowFace);
  faceContainer.removeChildren();
  nowFace = null;
}

function updateFaces(k){
  if(nowFace != null) spin(nowFace, k);
}

async function initKusos(){
  kusoContainer = new Container();
  kusoContainer.position.set(W / 2, H / 2);
  app.stage.addChild(kusoContainer);
  for(let name in SETS){
    setSpr[name].misses = await makeSprites(SETS[name].misses);
  }
}

function addKuso(index, setName){
  let list = pickSet(setName).misses;
  if((index == undefined) || (list.length == 0)) return;
  removeKuso();
  index = ((index % list.length) + list.length) % list.length;   // 負の数でも 0〜 に収める
  nowKuso = list[index];
  nowKuso.speed = Math.random() * 0.2;
  kusoContainer.addChild(nowKuso);
}

function removeKuso(){
  if(nowKuso == null) return;
  resetSpin(nowKuso);
  kusoContainer.removeChildren();
  nowKuso = null;
}

function updateKusos(k){
  if(nowKuso != null) spin(nowKuso, k);
}

///////////////////////////////////////////////////////////////////////
// チキン

async function initChicken(){
  let c = new Container();
  app.stage.addChild(c);
  chickenSpr = new Sprite(await loadTexture(CHICKEN_IMAGE));
  chickenSpr.anchor.set(0.5, 0.1);
  chickenSpr.scale.set(0.1);
  chickenSpr.visible = false;
  layoutChicken();
  c.addChild(chickenSpr);
}

function layoutChicken(){
  chickenSpr.position.set(W / 2, (H / 2) - 6);
}

function startChicken(){
  chickenMs = CHICKEN_MS;
  chickenSpr.visible = true;
}

function stopChicken(){
  chickenMs = 0;
  chickenSpr.scale.set(0.1);
  chickenSpr.rotation = 0;
  chickenSpr.visible = false;
}

function updateChicken(ms, k){
  if(chickenMs <= 0) return;
  chickenSpr.rotation += 0.2 * k;
  chickenSpr.scale.set(chickenSpr.scale.x + (0.03 * k));
  chickenMs -= ms;
  if(chickenMs <= 0) stopChicken();
}

///////////////////////////////////////////////////////////////////////
// ゲスト(スマホから押した人の名前・顔・得点が左から右へ流れる)

function initUsers(){
  usersContainer = new Container();
  app.stage.addChild(usersContainer);
}

// ud = {name, icon, index(顔の番号), score}
function addUser(ud){
  if((ud == null) || (faceTex.length == 0)) return;
  let idx = Number.isInteger(ud.index)? (((ud.index % faceTex.length) + faceTex.length) % faceTex.length) : 0;
  let tex = faceTex[idx];

  let face = new Sprite(tex);
  let base = (tex.width > 0)? (40 / tex.width) : 1;
  face.scale.set(base);
  face.pivot.set(0, (tex.height * base) / 2);
  face.position.set(60, 0);

  let name = makeText(String((ud.name != undefined)? ud.name : ""), 16, 0x000000, 4);
  name.pivot.set(0, name.height / 2);
  name.position.set(20, 0);

  let score = makeText("+" + ud.score, 14, 0xFF0000, 3);
  score.pivot.set(0, score.height / 2);
  score.position.set(60, 0);

  let c = new Container();
  c.addChild(face);
  c.addChild(name);
  c.addChild(score);
  c.position.set(-100, Math.floor(Math.random() * (H / 3)));
  usersContainer.addChild(c);
  users.push({c: c, face: face, score: score, base: base, speed: Math.floor(Math.random() * 6) + 2});
}

function updateUsers(k){
  userTick += k;
  if(userTick > 60000) userTick -= 60000;
  if(users.length == 0) return;
  // 周期の中の位置(0〜16)。得点は 1 → 0.2 → 1 と伸び縮み、顔は 1〜9 の間だけ2倍
  let p = userTick % USER_CYCLE;
  let half = USER_CYCLE / 2;
  let scoreScale = 0.2 + (0.8 * (Math.abs(p - half) / half));
  let big = ((p >= 1) && (p < (half + 1)));
  for(let cnt=users.length-1;cnt>=0;cnt--){
    let u = users[cnt];
    u.c.position.x += u.speed * k;
    u.score.scale.set(scoreScale);
    u.face.scale.set(big? (u.base * 2) : u.base);
    u.face.rotation += 0.01 * k;
    if(u.c.position.x >= (W + 100)){
      usersContainer.removeChild(u.c);
      u.c.destroy({children: true});
      users.splice(cnt, 1);
    }
  }
}

///////////////////////////////////////////////////////////////////////
// ゲームの表示: カウントダウン(チャレンジ開始！ / 3 / 2 / 1 / スタート！)

function initCountDown(){
  countdownText = makeText("チャレンジ開始！", 180, 0xFF0000, 8);
  countdownText.anchor.set(0.5);
  countdownContainer = new Container();
  countdownContainer.addChild(countdownText);
  countdownContainer.position.set(W / 2, H / 2);
  countdownContainer.visible = false;
  app.stage.addChild(countdownContainer);

  titleContainer = new Container();
  titleContainer.visible = false;
  app.stage.addChild(titleContainer);
}

// 曲のもとにした 64x64 の画像を、「チャレンジ開始！」の上に出す(動画の頭の絵になる)。
// 次に文字が替わるとき(3)に消える。
function showTitle(rgba){
  hideTitle();
  makeJust(rgba);
  let size = 64;
  let cv = new OffscreenCanvas(size, size);
  cv.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(rgba), size, size), 0, 0);
  let tex = Texture.from(cv);
  tex.source.scaleMode = "nearest";
  let px = Math.round(Math.min(W, H) * TITLE_SIZE);
  let frame = new Graphics();
  frame.roundRect(-(px / 2) - 8, -(px / 2) - 8, px + 16, px + 16, 12).fill(0xFFFFFF);
  titleSpr = new Sprite(tex);
  titleSpr.anchor.set(0.5);
  titleSpr.width = px;
  titleSpr.height = px;
  titleContainer.addChild(frame);
  titleContainer.addChild(titleSpr);
  titleContainer.position.set(W / 2, Math.max((px / 2) + 24, (H / 2) - (px / 2) - 120));
  titleContainer.visible = true;
  titleArmed = true;
}

function hideTitle(){
  titleArmed = false;
  if(titleContainer == null) return;
  titleContainer.visible = false;
  let old = titleContainer.removeChildren();
  for(let c of old) c.destroy((c === titleSpr)? {texture: true, textureSource: true} : undefined);
  titleSpr = null;
}

// 文字を替えるたびに、大きいところから縮んで落ち着く
function showCountDown(text){
  if(titleArmed) hideTitle();
  countdownText.text = String(text);
  countdownPopMs = COUNTDOWN_POP_MS;
  countdownText.scale.set(1 + ((countdownPopMs / STEP_MS) * 0.1));
  countdownContainer.visible = true;
}

function hideCountDown(){
  hideTitle();
  countdownContainer.visible = false;
  countdownPopMs = 0;
}

function updateCountDown(ms){
  if(countdownPopMs <= 0) return;
  countdownPopMs = Math.max(0, countdownPopMs - ms);
  countdownText.scale.set(1 + ((countdownPopMs / STEP_MS) * 0.1));
}

///////////////////////////////////////////////////////////////////////
// ゲームの表示: プレイ中(得点・残り時間・加点)

function initPlaying(){
  scoreText = makeText("得点 0 pt", 60, 0x8800FF, 6);
  scoreText.anchor.set(0.5, 0);
  ptimeText = makeText("残り 30 秒", 60, 0x0000FF, 4);
  ptimeText.anchor.set(0.5, 0);
  addScoreText = makeText("+", 240, 0x30FFA0, 8);
  addScoreText.anchor.set(0.5);
  addScoreText.scale.set(0.2);
  addScoreText.visible = false;
  playingContainer = new Container();
  playingContainer.addChild(scoreText);
  playingContainer.addChild(ptimeText);
  playingContainer.addChild(addScoreText);
  playingContainer.visible = false;
  app.stage.addChild(playingContainer);
  layoutPlaying();
}

function layoutPlaying(){
  scoreText.position.set((W / 4) * 3, 20);
  ptimeText.position.set(W / 4, 20);
  addScoreText.position.set(W / 2, H / 2);
}

function showPlaying(sec){
  scoreValue = 0;
  scoreDirty = false;
  scoreText.text = "得点 0 pt";
  ptimeText.text = "残り " + sec + " 秒";
  addScoreMs = 0;
  addScoreText.visible = false;
  addScoreText.scale.set(0.2);
  playingContainer.visible = true;
}

function hidePlaying(){
  playingContainer.visible = false;
  addScoreMs = 0;
  addScoreText.visible = false;
  addScoreText.scale.set(0.2);
}

function setPlayTime(sec){
  ptimeText.text = "残り " + sec + " 秒";
}

// 得点は続けて届くことがあるので、文字の作り直しは1フレームに1回までにする
function setScore(score){
  scoreValue = score;
  scoreDirty = true;
}

// big: リズムにちょうど合ったときの倍率(score はもう掛けてある値。ふつうは 0)。
// 文字の大きさは、掛ける前の点数で決めた大きさの 2倍にする(画面の幅には収める)。combo(続けて合った)なら、さらに 2倍
function showAddScore(score, big, combo){
  if(score >= 0){
    addScoreText.text = "+" + score;
    addScoreText.style.fill = 0x30FFA0;
  }else{
    addScoreText.text = String(score);
    addScoreText.style.fill = 0xFF0000;
  }
  let check = Math.abs(score) / ((big > 0)? big : 1);
  let scale = 0.3;
  if(check >= 1000){
    scale = 2;
  }else if(check >= 300){
    scale = 1.5;
  }else if(check >= 100){
    scale = 1;
  }else if(check >= 50){
    scale = 0.6;
  }
  if(big > 0) scale *= 2;
  if(combo === true) scale *= 2;
  addScoreText.scale.set(1);
  let fit = (W * 0.9) / Math.max(1, addScoreText.width);   // 画面の幅の 9割に収まる倍率
  addScoreText.scale.set(Math.min(scale, fit));
  addScoreText.visible = true;
  addScoreMs = ADDSCORE_MS;
}

function updatePlaying(ms, k){
  if(scoreDirty){
    scoreDirty = false;
    scoreText.text = "得点 " + scoreValue + " pt";
  }
  if(addScoreMs <= 0) return;
  addScoreText.scale.set(addScoreText.scale.x * Math.pow(1.02, k));
  addScoreText.rotation += 0.03 * k;
  addScoreMs -= ms;
  if(addScoreMs <= 0){
    addScoreMs = 0;
    addScoreText.visible = false;
  }
}

///////////////////////////////////////////////////////////////////////
// ゲームの表示: 結果(得点と順位)

function initResult(){
  resScoreText = makeText(" pt", 180, 0xFF0000, 8);
  resScoreText.anchor.set(0.5);
  // 「あなたの順位は」「(順位)」「位です。」を横に並べる。順位の桁数に合わせて、並べ直す(layoutRank)
  resRankText = makeText("あなたの順位は", 80, 0x003366, 6);
  resRankText.anchor.set(0, 0.5);
  resRNumText = makeText("0", 140, 0x0000FF, 8);
  resRNumText.anchor.set(0, 0.5);
  resRankTail = makeText("位です。", 80, 0x003366, 6);
  resRankTail.anchor.set(0, 0.5);
  resRankRow = new Container();
  resRankRow.addChild(resRankText);
  resRankRow.addChild(resRNumText);
  resRankRow.addChild(resRankTail);
  resultContainer = new Container();
  resultContainer.addChild(resScoreText);
  resultContainer.addChild(resRankRow);
  resultContainer.visible = false;
  app.stage.addChild(resultContainer);
  layoutResult();
}

function layoutResult(){
  resultContainer.position.set(W / 2, H / 2);
  layoutRank();
}

// 順位の行を、文字の幅を測って左から並べ、全体を画面の中央に置く。画面の幅に収まらなければ縮める
function layoutRank(){
  resRankRow.scale.set(1);
  let x = 0;
  resRankText.position.set(x, 0);
  x += resRankText.width + RES_RANK_GAP;
  resRNumText.position.set(x, 0);
  x += resRNumText.width + RES_RANK_GAP;
  resRankTail.position.set(x, 0);
  x += resRankTail.width;
  let scale = Math.min(1, (W * 0.94) / Math.max(1, x));
  resRankRow.scale.set(scale);
  resRankRow.position.set(-(x * scale) / 2, H / 4);
}

// rank が無い(サーバーから順位を取れなかった)ときは、得点だけ出す
function showResult(score, rank){
  resScoreText.text = score + " pt";
  let hasRank = (rank != null);
  if(hasRank){
    resRNumText.text = String(rank);
    layoutRank();
  }
  resRankRow.visible = hasRank;
  resultContainer.visible = true;
}

function hideResult(){
  resultContainer.visible = false;
}

///////////////////////////////////////////////////////////////////////
// ランキング(画面の右。上に「得点トップ10」、下に「ゲスト過去30分トップ3」)
// 大きさと色は、もとの DOM の表示(ui-ranking-center.mjs)に合わせてある

const RANK_W = 300;          // パネルの幅
const RANK_MARGIN = 10;      // 画面の右端からの余白
const RANK_HEADER_H = 40;
const RANK_ROW_H = 30;
const RANK_BOTTOM_H = 20;
const RANK_RADIUS = 20;
const RANK_CENTER_TOP = 110;
const RANK_GUEST_BOTTOM = 20;

function makePlainText(str, size){
  return new Text({
    text: str,
    style: {fontFamily: FONT_FAMILY, fontSize: size, fill: 0xffffff}
  });
}

function initRanking(){
  rankContainer = new Container();
  rankContainer.visible = false;
  rankCenterPanel = new Container();
  rankGuestPanel = new Container();
  rankContainer.addChild(rankCenterPanel);
  rankContainer.addChild(rankGuestPanel);
  app.stage.addChild(rankContainer);
  buildRankPanel(rankCenterPanel, "得点トップ10", 0);
  rankGuestHeight = buildRankPanel(rankGuestPanel, "ゲスト過去30分トップ3", 0);
  layoutRanking();
}

function layoutRanking(){
  let x = W - RANK_W - RANK_MARGIN;
  rankCenterPanel.position.set(x, RANK_CENTER_TOP);
  rankGuestPanel.position.set(x, H - RANK_GUEST_BOTTOM - rankGuestHeight);
}

function clearPanel(panel){
  let old = panel.removeChildren();
  for(let cnt=0;cnt<old.length;cnt++){
    old[cnt].destroy({children: true});
  }
}

// 見出し・行の地・下端を描く。行の中身は呼び出し側で足す。戻り値はパネルの高さ
function buildRankPanel(panel, title, rows){
  clearPanel(panel);
  let g = new Graphics();
  let r = RANK_RADIUS;
  // 見出し(上の角だけ丸い)
  g.moveTo(0, RANK_HEADER_H).lineTo(0, r).arc(r, r, r, Math.PI, Math.PI * 1.5)
    .lineTo(RANK_W - r, 0).arc(RANK_W - r, r, r, Math.PI * 1.5, Math.PI * 2)
    .lineTo(RANK_W, RANK_HEADER_H).closePath().fill({color: 0x000000, alpha: 0.5});
  // 行
  let bodyH = rows * RANK_ROW_H;
  if(bodyH > 0){
    g.rect(0, RANK_HEADER_H, RANK_W, bodyH).fill({color: 0x000080, alpha: 0.5});
  }
  // 下端(下の角だけ丸い)
  let by = RANK_HEADER_H + bodyH;
  g.moveTo(0, by).lineTo(RANK_W, by).arc(RANK_W - r, by, r, 0, Math.PI / 2)
    .lineTo(r, by + r).arc(r, by, r, Math.PI / 2, Math.PI)
    .closePath().fill({color: 0x000000, alpha: 0.5});
  panel.addChild(g);
  let t = makePlainText(title, 16);
  t.anchor.set(0, 0.5);
  t.position.set(10, RANK_HEADER_H / 2);
  panel.addChild(t);
  return RANK_HEADER_H + bodyH + RANK_BOTTOM_H;
}

function addRankCell(panel, str, x, row, alignRight){
  let t = makePlainText(String(str), 16);
  t.anchor.set(alignRight? 1 : 0, 0.5);
  t.position.set(x, RANK_HEADER_H + (row * RANK_ROW_H) + (RANK_ROW_H / 2));
  panel.addChild(t);
  return t;
}

// rows = [{rank, time(表示用の文字列), score}]
function setRankCenter(rows){
  let list = rows || [];
  buildRankPanel(rankCenterPanel, "得点トップ10", list.length);
  for(let cnt=0;cnt<list.length;cnt++){
    addRankCell(rankCenterPanel, list[cnt].rank, 10, cnt, false);
    addRankCell(rankCenterPanel, list[cnt].time, 35, cnt, false);
    addRankCell(rankCenterPanel, list[cnt].score, RANK_W - 10, cnt, true);
  }
}

// rows = [{rank, name, score, icon(ImageBitmap か null)}]
function setRankGuest(rows){
  let list = rows || [];
  rankGuestHeight = buildRankPanel(rankGuestPanel, "ゲスト過去30分トップ3", list.length);
  let oldIcons = rankIcons;
  rankIcons = [];
  for(let cnt=0;cnt<list.length;cnt++){
    let y = RANK_HEADER_H + (cnt * RANK_ROW_H) + (RANK_ROW_H / 2);
    addRankCell(rankGuestPanel, list[cnt].rank, 10, cnt, false);
    if(list[cnt].icon != null){
      rankIcons.push(list[cnt].icon);
      let spr = new Sprite(Texture.from(list[cnt].icon));
      spr.anchor.set(0, 0.5);
      spr.width = 20;
      spr.height = 20;
      spr.position.set(35, y);
      rankGuestPanel.addChild(spr);
    }
    let name = addRankCell(rankGuestPanel, list[cnt].name, 60, cnt, false);
    // 長い名前は得点に重ならないように縮める
    let maxW = 160;
    if(name.width > maxW) name.scale.set(maxW / name.width);
    addRankCell(rankGuestPanel, list[cnt].score, RANK_W - 10, cnt, true);
  }
  for(let cnt=0;cnt<oldIcons.length;cnt++){
    try{ oldIcons[cnt].close(); }catch(e){}
  }
  layoutRanking();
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
    if(DEB) console.log("animation-center-worker resize: " + W + "x" + H);
    app.renderer.resize(W, H);
    layoutBg();
    bgVfx.resize(W, H);
    if(vfxHost != null) vfxHost.resize(W, H);
    layoutBgLines();
    faceContainer.position.set(W / 2, H / 2);
    kusoContainer.position.set(W / 2, H / 2);
    layoutChicken();
    countdownContainer.position.set(W / 2, H / 2);
    layoutPlaying();
    layoutResult();
    layoutBeat();
    layoutRanking();
  }, 50);
}

///////////////////////////////////////////////////////////////////////
// 拍の表示(画面の下の中央): 曲の BPM と、4つの丸。拍(4分音符)ごとに、光る丸が左から右へ進む
// 拍の位置は、背景の VFX と同じ知らせ(vfxSync)で受け取る

const BEAT_DOT_R = 14;        // 丸の半径(px)
const BEAT_DOT_GAP = 56;      // 丸の間隔(px)
const BEAT_BOTTOM = 44;       // 画面の下の端から、丸の中心まで(px)
const BEAT_ON = 0xFFE000;     // いまの拍の丸の色
const BEAT_OFF = 0xFFFFFF;
const BEAT_OFF_ALPHA = 0.45;
const BEAT_KICK = 0.6;        // 拍の頭で、いまの丸を一瞬大きくする量

let beatContainer = null;
let beatText = null;
let beatDots = [];
let beatSync = null;          // {step, at, stepMs}

function initBeat(){
  beatContainer = new Container();
  beatContainer.visible = false;
  app.stage.addChild(beatContainer);
  beatText = makeText("BPM", 34, 0x202020, 6);
  beatText.anchor.set(0.5);
  beatText.position.set(0, -(BEAT_DOT_R + 30));
  beatContainer.addChild(beatText);
  beatDots = [];
  for(let cnt=0;cnt<4;cnt++){
    let dot = new Graphics();
    dot.circle(0, 0, BEAT_DOT_R).fill(0xFFFFFF).stroke({color: 0x202020, width: 3});
    dot.position.set((cnt - 1.5) * BEAT_DOT_GAP, 0);
    beatContainer.addChild(dot);
    beatDots.push(dot);
  }
  layoutBeat();
}

function layoutBeat(){
  if(beatContainer != null) beatContainer.position.set(W / 2, H - BEAT_BOTTOM);
}

function setBeat(data){
  if(!(data.stepMs > 0)) return;
  beatSync = {step: data.step, at: data.at, stepMs: data.stepMs};
  let str = "BPM " + Math.round(15000 / data.stepMs);
  if(beatText.text != str) beatText.text = str;
  beatContainer.visible = true;
}

function stopBeat(){
  beatSync = null;
  beatContainer.visible = false;
}

function updateBeat(){
  if(beatSync == null) return;
  let s = beatSync.step + (((performance.timeOrigin + performance.now()) - beatSync.at) / beatSync.stepMs);
  if(s < 0) s = 0;
  let beat = Math.floor(s / 4);
  let bp = (s / 4) - beat;
  let now = beat % 4;
  for(let cnt=0;cnt<4;cnt++){
    let dot = beatDots[cnt];
    if(cnt == now){
      dot.tint = BEAT_ON;
      dot.alpha = 1;
      dot.scale.set(1 + (BEAT_KICK * Math.exp(-bp * 5)));
    }else{
      dot.tint = BEAT_OFF;
      dot.alpha = BEAT_OFF_ALPHA;
      dot.scale.set(1);
    }
  }
}

///////////////////////////////////////////////////////////////////////
// Message handler
// init が済む前に届いた指示は取っておき、済んでから順に処理する

let ready = false;
let pending = [];

function handle(data){
  switch(data.type){
  case "resize": resize(data.width, data.height); break;
  case "setBg": setBg(data.url, data.seq); break;
  case "vfxSync":
    if(data.force != "0") bgVfx.sync(data, bgTex, bgSprite);
    setBeat(data);
    break;
  case "vfxStop":
    bgVfx.stop(bgSprite);
    stopBeat();
    break;
  case "vfx":
    if(vfxHost != null){
      try{ vfxHost.handle(data); }catch(err){ console.error("animation-center-worker: RG の VFX への指示に失敗: " + err); }
    }else if(data.cmd == "load"){
      // ホストが無い。読み込みを待っている側を待たせない
      self.postMessage({type: "vfx", event: "loaded", loaded: [], errors: [{error: "no host"}], knobs: {}});
    }
    break;
  case "startBgLines": startBgLines(data.level); break;
  case "stopBgLines": stopBgLines(); break;
  case "addFace": addFace(data.index, data.set, data.just); break;
  case "removeFace": removeFace(); break;
  case "addKuso": addKuso(data.index, data.set); break;
  case "removeKuso": removeKuso(); break;
  case "startChicken": startChicken(); break;
  case "addUser": addUser(data.user); break;
  case "countdown": showCountDown(data.text); break;
  case "countdownEnd": hideCountDown(); break;
  case "title": showTitle(data.rgba); break;
  case "playStart": showPlaying(data.sec); break;
  case "playTime": setPlayTime(data.sec); break;
  case "score": setScore(data.score); break;
  case "addScore": showAddScore(data.score, data.big, data.combo); break;
  case "playEnd": hidePlaying(); break;
  case "result": showResult(data.score, data.rank); break;
  case "resultEnd": hideResult(); break;
  case "rankCenter": setRankCenter(data.rows); break;
  case "rankGuest": setRankGuest(data.rows); break;
  case "rankShow": rankContainer.visible = true; break;
  case "rankHide": rankContainer.visible = false; break;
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
