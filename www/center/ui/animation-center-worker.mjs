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
  Application, Container, Graphics, GraphicsContext, Sprite, Text, Texture
} from "/dependencies/pixi-v8-webworker.min.mjs";
import BgVfx from "./bg-vfx.mjs";

const DEB = false;

const STEP_MS = 1000 / 60;
const MAX_FPS = 60;

const FONT_FAMILY = "KTEGAKI";
const FONT_URL = "/libs/font.spicy-sweet.com/KTEGAKI.ttf";

// 食べものの絵。セット(nagasaki / sushi / taiko)ごとに「当たり」(faces)と「はずれ」(misses)を持つ。
// fly: true のセット(太鼓)は、押した場所ではなく、画面の外から回りながら出てきて、反対側の画面の外へ横切る(FLY_*)。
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
    // はずれ(マイナス)。0番はお茶(すしアプリのはずれ)、1〜3番は長崎の食べものと同じうんち。
    // マイナスが小さいときはお茶、大きいときはうんち(どれを出すかは index.html の missIndex で決める)
    misses: [
      "/img/sushi/08.png",
      "/img/kuso/kuso1.png",
      "/img/kuso/kuso2.png",
      "/img/kuso/kuso3.png"
    ]
  },
  taiko: {
    fly: true,
    faces: [
      "/img/illustya-taiko/animal_hitsuji_kodomo.png",
      "/img/illustya-taiko/dragon_cloud.png",
      "/img/illustya-taiko/dragon_good.png",
      "/img/illustya-taiko/eto_hitsuji_dance.png",
      "/img/illustya-taiko/eto_hitsuji_fukubukuro.png",
      "/img/illustya-taiko/eto_hitsuji_jump.png",
      "/img/illustya-taiko/eto_hitsuji_sleep.png",
      "/img/illustya-taiko/eto_remake_hitsuji.png",
      "/img/illustya-taiko/fantasy_kouryu_dragon.png",
      "/img/illustya-taiko/fantasy_ryu_doragon_asia.png",
      "/img/illustya-taiko/landmark_glover_garden.png",
      "/img/illustya-taiko/money_kinbut_texta.png",
      "/img/illustya-taiko/nagasaki_heiwakinenzou_war.png",
      "/img/illustya-taiko/nagasaki_rantan_lantern.png",
      "/img/illustya-taiko/uchidenokoduchi_eto05_ryuu.png",
      "/img/illustya-taiko/uchidenokoduchi_eto08_hitsuji.png"
    ],
    misses: [
      "/img/kuso/kuso1.png",
      "/img/kuso/kuso2.png",
      "/img/kuso/kuso3.png"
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
const BG_ROTATION_SPEED = 0.05;
const LINES_MS = 1000;                   // 集中線を出している時間(押すたびに、その場所に出す)
const HIT_MS = 1000;                     // 食べもの・はずれの絵を出している時間
const HIT_MAX = 48;
// 横切る絵(太鼓)。向きは 360度から乱数。画面の外(中心から対角線の半分 + 絵の大きさの所)から、中心の近くを通って反対側の外へ。
// 通り道は、中心から横へ FLY_OFFSET(画面の短い辺に対する割合)まで乱数でずらす。集中線も絵と一緒に動く
const FLY_MS_MIN = 1200;                 // 横切るのにかかる時間(乱数。短いほど速い)
const FLY_MS_MAX = 1800;
const FLY_OFFSET = 0.3;
const FLY_SCALE = 1.3;                   // 絵の大きさ(ふつうの絵の何倍か。横切る間は大きくしない)
const FLY_SPIN_MIN = 0.08;               // 回る速さ(ラジアン/フレーム。向きは乱数)
const FLY_SPIN_MAX = 0.2;                      // 同時に出しておく数の上限(超えたら古いものから消す)
// 押したときに絵を出す場所。コントローラーごとに、左から 4つの場所(zone 0〜3)を持つ。
// 場所の中では乱数で位置を決め、となりの場所とは重なるようにしてある(きっちり分けない)。
// どのコントローラーがどの場所かは controller-map.mjs で決める
const ZONE_COUNT = 4;                    // いちばん多く分けるときの数(ばらつきの幅は、この 1つ分をもとにする)
const ZONE_RANGE = 0.6;                  // 4つの場所を並べる幅(画面の幅に対する割合)。小さいほど中央に寄る(1 = 画面いっぱい)
const ZONE_SPREAD_X = 0.8;               // 横のばらつき(場所の幅に対する割合。前後それぞれ。0.5 を超えると、となりと重なる)
const ZONE_SPREAD_Y = 0.2;               // 縦のばらつき(画面の高さに対する割合。前後それぞれ)
const ZONE_MARGIN = 0.05;                // 画面の左右の端から、これより内側に出す(画面の幅に対する割合)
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
const BG_ZOOM = 1.5;                     // 背景の画像の大きさ(画面を覆う大きさの何倍か)
const BG_DRIFT_X = 0.15;                 // 背景が動く速さ(1コマ = 1/60秒に動く px。横)。1秒に 9px
const BG_DRIFT_Y = 0.1;                  // 同じく縦(横と変えて、斜めに動くようにする)。1秒に 6px
const RAINBOW_MS = 3000;                 // チキンの大当たりで、レインボーの集中線を出している時間
const RAINBOW_FADE_MS = 500;             // そのうち、最後に薄くしていく時間
const RAINBOW_LINES = 36;                // レインボーの集中線の本数(色相を 1周に並べる)
const RAINBOW_WIDTH = 0.6;               // 1本の太さ(線と線の間隔に対する割合。1 ですき間なし)
const RAINBOW_ROTATION_SPEED = 0.02;     // 回る速さ(1コマあたりのラジアン)
const RAINBOW_HUE_SPEED = 4;             // 色が流れる速さ(1コマあたりの色相の度)
const COUNTDOWN_POP_MS = 20 * STEP_MS;   // カウントダウンの文字が縮んで落ち着くまで
const ADDSCORE_MS = 24 * STEP_MS;        // 加点の文字を出している時間
const USER_CYCLE = 16;                   // ゲストの顔が脈打つ周期(コマ)
const USER_FACE_PX = 40;                 // ゲストの顔の大きさ(脈打つと 2倍)
const USER_SCORE_SIZE = 28;              // ゲストの得点の文字の大きさ(名前は 16)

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
// 背景の動き。x, y: 中央からのずれ(px) / vx, vy: 1コマに動く量(px) / mx, my: 動ける幅(layoutBg で決める)
let bgDrift = {x: 0, y: 0, vx: BG_DRIFT_X, vy: BG_DRIFT_Y, mx: 0, my: 0};
let bgTex = null;
let bgBmp = null;
let bgSeq = -1;
let bgVfx = null;      // 曲が鳴っている間の VFX(bg-vfx.mjs)
// RG の VFX(/dependencies/rg/vfx/)。RG と同じホスト(vfxHost.mjs)を載せ、RG で作った VFX をそのまま動かす。
// VFX は sceneRoot(背景と、その上の VFX のレイヤー)の中に描く。集中線・顔・得点・ランキングは、その上に重なる
const RG_VFX_HOST = "/dependencies/rg/vfx/vfxHost.mjs";
let sceneRoot = null;
let vfxHost = null;

// 押したときの絵(集中線 + 食べもの / はずれ)。押すたびに 1組を作り、後から出したものを上に重ねる(後勝ち)
let hitContainer = null;
let hits = [];        // いま出している組 [{group, lines, spr, base, speed, ms}]
let lineCtx = [];     // 集中線の形(色ごと。押すたびに作り直さず、共有する)
let setTex = {};      // セット名 -> {faces: [{tex, base}], misses: [{tex, base}]}
let justTex = null;   // リズムにちょうど合ったときに出す、丸く切り抜いた画像 {tex, base}
let faceTex = [];     // ゲスト用

// チキン
let chickenSpr = null;
let chickenMs = 0;
let rainbow = null;       // チキンの大当たりのレインボーの集中線(Container)
let rainbowCtx = null;    // その 1本の形(白。色は tint で付ける)
let rainbowMs = 0;
let rainbowHue = 0;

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

  // 重ねる順(下から): 背景画像 / 押したときの絵(集中線 + 食べもの / はずれ。この中は後勝ち) / チキン / ゲスト / ゲームの表示 / ランキング
  initBg();
  await initRgVfx();
  initHits();
  await initFaces();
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
    updateBg(k);
    updateRgVfx();
    updateHits(ms, k);
    updateChicken(ms, k);
    updateRainbow(ms, k);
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

// 画面を覆う大きさ(CSS の background-size: cover)の BG_ZOOM 倍にして、はみ出したぶんの中を、ゆっくり上下左右に動かす
// (端で折り返す)。動かすのは背景の VFX が止まっているとき(曲が鳴っていないとき)だけ。VFX の間は止めておき、
// VFX が終わったら、止めた位置から続ける。背景の画像を替えても、位置は続ける(はみ出しが小さい画像なら、その中に収める)
function layoutBg(){
  if((bgSprite == null) || (bgTex == null)) return;
  let s = Math.max(W / bgTex.width, H / bgTex.height) * BG_ZOOM;
  bgSprite.scale.set(s);
  bgDrift.mx = Math.max(0, ((bgTex.width * s) - W) / 2);    // 中央から左右に動ける幅
  bgDrift.my = Math.max(0, ((bgTex.height * s) - H) / 2);   // 中央から上下に動ける幅
  bgDrift.x = Math.min(Math.max(bgDrift.x, -bgDrift.mx), bgDrift.mx);
  bgDrift.y = Math.min(Math.max(bgDrift.y, -bgDrift.my), bgDrift.my);
  bgSprite.position.set((W / 2) + bgDrift.x, (H / 2) + bgDrift.y);
}

// 毎フレーム。端に着いたら向きを変える
function updateBg(k){
  if((bgSprite == null) || bgVfx.on || !bgSprite.visible) return;
  bgDrift.x += bgDrift.vx * k;
  bgDrift.y += bgDrift.vy * k;
  if(bgDrift.x > bgDrift.mx){ bgDrift.x = bgDrift.mx; bgDrift.vx = -Math.abs(bgDrift.vx); }
  if(bgDrift.x < -bgDrift.mx){ bgDrift.x = -bgDrift.mx; bgDrift.vx = Math.abs(bgDrift.vx); }
  if(bgDrift.y > bgDrift.my){ bgDrift.y = bgDrift.my; bgDrift.vy = -Math.abs(bgDrift.vy); }
  if(bgDrift.y < -bgDrift.my){ bgDrift.y = -bgDrift.my; bgDrift.vy = Math.abs(bgDrift.vy); }
  bgSprite.position.set((W / 2) + bgDrift.x, (H / 2) + bgDrift.y);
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
// 押したときの絵(集中線 + 食べもの / はずれ)
//
// 押すたびに、そのコントローラーの場所(zone)に、集中線と絵を 1組出す。
// 前の組は消さずに残し、後から出した組を上に重ねる(RG の VFX と同じく後勝ち)。
// 集中線は LINES_MS、絵は HIT_MS の間出して、自分で消える。

function initHits(){
  hitContainer = new Container();
  app.stage.addChild(hitContainer);
  makeLineCtx();
}

// 集中線の形(三角形)を色ごとに作る。長さは、画面のどこから出しても端まで届くように、画面の対角線の長さにする
function makeLineCtx(){
  let old = lineCtx;
  let size = Math.hypot(W, H);
  lineCtx = LINE_COLORS.map((color) => new GraphicsContext().poly([0, 0, size, -150, size, 150]).fill(color));
  // 前の形は、それを使っている集中線が消えてから捨てる
  if(old.length > 0){
    setTimeout(() => { for(let cnt=0;cnt<old.length;cnt++) old[cnt].destroy(); }, Math.max(LINES_MS, HIT_MS, FLY_MS_MAX) + 500);
  }
}

// zone = {slot, count}(controller-map.mjs の controllerZone)。ZONE_RANGE の幅を count 個に分け、slot 番目(左から)の中で
// 乱数で位置を決める。ばらつきの幅は、分ける数によらず 4つに分けたときと同じ(1つなら中央のまわりに出る)。
// zone が無いときは画面の中央
function zonePos(zone){
  if((zone == null) || !(zone.count >= 1) || !(zone.slot >= 0) || (zone.slot >= zone.count)) return {x: W / 2, y: H / 2};
  let step = (W * ZONE_RANGE) / zone.count;    // 場所と場所の間
  let zw = (W * ZONE_RANGE) / ZONE_COUNT;      // ばらつきのもとにする幅(4つに分けたときの 1つ分)
  let x = (W / 2) + (step * (zone.slot - ((zone.count - 1) / 2))) + ((Math.random() * 2 - 1) * zw * ZONE_SPREAD_X);
  x = Math.min(Math.max(x, W * ZONE_MARGIN), W * (1 - ZONE_MARGIN));
  let y = (H / 2) + ((Math.random() * 2 - 1) * H * ZONE_SPREAD_Y);
  return {x: x, y: y};
}

// level: 0 = 少なく(ふつう) / 1 = 多く(リズムにちょうど合ったとき) / 2 = 透けない線で画面を埋める(続けて合ったとき)
function makeLines(level){
  let lines = new Container();
  lines.alpha = (level >= 2)? 1 : BG_LINES_ALPHA;
  let angles = [];
  if(level >= 2){
    // もとの出し方: 1ラジアンずつ向きをずらして 48本
    for(let cnt=1;cnt<=BG_LINES_FULL;cnt++) angles.push(cnt);
  }else{
    let min = (level == 1)? BG_LINES_MANY_MIN : BG_LINES_MIN;
    let max = (level == 1)? BG_LINES_MANY_MAX : BG_LINES_MAX;
    let n = min + Math.floor(Math.random() * (max - min + 1));
    for(let cnt=0;cnt<n;cnt++) angles.push(Math.random() * Math.PI * 2);   // 向きは乱数(等間隔にしない)
  }
  for(let cnt=0;cnt<angles.length;cnt++){
    let line = new Graphics(lineCtx[Math.floor(Math.random() * lineCtx.length)]);
    line.rotation = angles[cnt];
    lines.addChild(line);
  }
  return lines;
}

// 出し始めの大きさ(base)は、幅が FACE_PX になる倍率。回りながら、1コマに base の 0.1 倍ずつ大きくなる
async function makeTexList(urls){
  let texs = await Promise.all(urls.map((u) => loadTexture(u)));
  return texs.map((tex) => ({tex: tex, base: (tex.width > 1)? (FACE_PX / tex.width) : 0.5}));
}

async function initFaces(){
  setTex = {};
  for(let name in SETS){
    setTex[name] = {
      faces: await makeTexList(SETS[name].faces),
      misses: await makeTexList(SETS[name].misses),
      fly: (SETS[name].fly === true)
    };
  }
  faceTex = await Promise.all(FACES.map((u) => loadTexture(u)));
}

function pickSet(name){
  return (name in setTex)? setTex[name] : setTex[DEFAULT_SET];
}

// 曲のもとにした 64x64 の画像を丸く切り抜いて、リズムにちょうど合ったときに出す絵にする
function makeJust(rgba){
  if(justTex != null){
    // 前の画像を使っている絵は、先に消す
    let old = justTex.tex;
    for(let cnt=hits.length-1;cnt>=0;cnt--){
      if(hits[cnt].spr.texture === old) removeHit(cnt);
    }
    old.destroy(true);
    justTex = null;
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
  justTex = {tex: Texture.from(cv), base: FACE_PX / JUST_PX};
}

// 1組を出す。item: {tex, base}
function addHit(item, level, zone){
  if(hits.length >= HIT_MAX) removeHit(0);
  let pos = zonePos(zone);
  let group = new Container();
  group.position.set(pos.x, pos.y);
  let lines = makeLines(level);
  group.addChild(lines);
  let spr = new Sprite(item.tex);
  spr.anchor.set(0.5);
  spr.scale.set(item.base);
  group.addChild(spr);
  hitContainer.addChild(group);   // いちばん上に重ねる(後勝ち)
  hits.push({group: group, lines: lines, spr: spr, base: item.base, speed: Math.random() * 0.2, ms: 0});
}

// 横切る絵を 1組出す(太鼓)。集中線と絵を一緒に、画面の外から外へ動かす
function addFly(item, level){
  if(hits.length >= HIT_MAX) removeHit(0);
  let size = FACE_PX * FLY_SCALE;
  let r = (Math.hypot(W, H) / 2) + size;              // 画面の外(どの向きでも見えない所)
  let a = Math.random() * Math.PI * 2;                // 入ってくる向き
  let dx = Math.cos(a), dy = Math.sin(a);
  let off = (Math.random() * 2 - 1) * Math.min(W, H) * FLY_OFFSET;   // 通り道を横へずらす
  let cx = (W / 2) - (dy * off), cy = (H / 2) + (dx * off);
  let fly = {x0: cx - (dx * r), y0: cy - (dy * r), x1: cx + (dx * r), y1: cy + (dy * r),
             ms: FLY_MS_MIN + (Math.random() * (FLY_MS_MAX - FLY_MS_MIN))};
  let group = new Container();
  group.position.set(fly.x0, fly.y0);
  let lines = makeLines(level);
  group.addChild(lines);
  let spr = new Sprite(item.tex);
  spr.anchor.set(0.5);
  spr.scale.set(item.base * FLY_SCALE);
  spr.rotation = Math.random() * Math.PI * 2;
  group.addChild(spr);
  hitContainer.addChild(group);
  let spin = (FLY_SPIN_MIN + (Math.random() * (FLY_SPIN_MAX - FLY_SPIN_MIN))) * ((Math.random() < 0.5)? -1 : 1);
  hits.push({group: group, lines: lines, spr: spr, base: item.base, speed: spin, ms: 0, fly: fly});
}

// 当たり。just: 食べものの絵の代わりに、丸く切り抜いた画像を出す(まだ作っていなければ、食べものの絵のまま)
function addFace(index, setName, just, level, zone){
  let set = pickSet(setName);
  let list = set.faces;
  if((index == undefined) || (index < 0) || (index >= list.length)) return;
  let item = ((just === true) && (justTex != null))? justTex : list[index];
  if(set.fly) addFly(item, level);
  else addHit(item, level, zone);
}

// はずれ
function addKuso(index, setName, zone){
  let set = pickSet(setName);
  let list = set.misses;
  if((index == undefined) || (list.length == 0)) return;
  index = ((index % list.length) + list.length) % list.length;   // 負の数でも 0〜 に収める
  if(set.fly) addFly(list[index], 0);
  else addHit(list[index], 0, zone);
}

function removeHit(i){
  let h = hits[i];
  hits.splice(i, 1);
  // 集中線の形と絵のテクスチャは共有しているので、捨てない(Graphics は渡された形を捨てない)
  h.group.destroy({children: true});
}

function clearHits(){
  while(hits.length > 0) removeHit(hits.length - 1);
}

function updateHits(ms, k){
  for(let cnt=hits.length-1;cnt>=0;cnt--){
    let h = hits[cnt];
    h.ms += ms;
    if(h.fly != null){
      // 横切る絵: 外から外へまっすぐ動かし、回す(大きさは変えない)。反対側の外に着いたら消す
      let t = h.ms / h.fly.ms;
      if(t >= 1){
        removeHit(cnt);
        continue;
      }
      h.group.position.set(h.fly.x0 + ((h.fly.x1 - h.fly.x0) * t), h.fly.y0 + ((h.fly.y1 - h.fly.y0) * t));
      if(h.lines.visible){
        if(h.ms >= LINES_MS) h.lines.visible = false;
        else h.lines.rotation += BG_ROTATION_SPEED * k;
      }
      h.spr.rotation += h.speed * k;
      continue;
    }
    if(h.ms >= HIT_MS){
      removeHit(cnt);
      continue;
    }
    if(h.lines.visible){
      if(h.ms >= LINES_MS){
        h.lines.visible = false;
      }else{
        h.lines.rotation += BG_ROTATION_SPEED * k;
      }
    }
    h.spr.rotation += h.speed * k;
    h.spr.scale.set(h.spr.scale.x + (h.base * 0.1 * k));
  }
}

///////////////////////////////////////////////////////////////////////
// チキン

async function initChicken(){
  let c = new Container();
  app.stage.addChild(c);
  // 大当たりのレインボーの集中線。チキンのすぐ下(押したときの絵より上)に、画面を埋めるように出す
  rainbow = new Container();
  rainbow.visible = false;
  c.addChild(rainbow);
  makeRainbow();
  chickenSpr = new Sprite(await loadTexture(CHICKEN_IMAGE));
  chickenSpr.anchor.set(0.5, 0.1);
  chickenSpr.scale.set(0.1);
  chickenSpr.visible = false;
  layoutChicken();
  c.addChild(chickenSpr);
}

function layoutChicken(){
  chickenSpr.position.set(W / 2, (H / 2) - 6);
  rainbow.position.set(W / 2, H / 2);
}

// レインボーの集中線を作る(画面の大きさが変わったときも作り直す)。
// 画面の中央から、色相を 1周に並べた RAINBOW_LINES 本の線を出す。長さは画面の対角線
function makeRainbow(){
  let old = rainbowCtx;
  let size = Math.hypot(W, H);
  let half = (Math.PI / RAINBOW_LINES) * RAINBOW_WIDTH;   // 1本の開き(半分)
  let h = size * Math.tan(half);
  rainbowCtx = new GraphicsContext().poly([0, 0, size, -h, size, h]).fill(0xFFFFFF);
  rainbow.removeChildren().forEach((g) => g.destroy());
  for(let cnt=0;cnt<RAINBOW_LINES;cnt++){
    let line = new Graphics(rainbowCtx);
    line.rotation = (Math.PI * 2 * cnt) / RAINBOW_LINES;
    rainbow.addChild(line);
  }
  if(old != null) old.destroy();
  tintRainbow();
}

// 色相(0〜360)から色を作る(彩度・明るさは最大)
function hueColor(hue){
  let h = (((hue % 360) + 360) % 360) / 60;
  let x = 1 - Math.abs((h % 2) - 1);
  let rgb = [[1, x, 0], [x, 1, 0], [0, 1, x], [0, x, 1], [x, 0, 1], [1, 0, x]][Math.floor(h) % 6];
  return (Math.round(rgb[0] * 255) << 16) | (Math.round(rgb[1] * 255) << 8) | Math.round(rgb[2] * 255);
}

// 線ごとに、並びの順に色相をずらして色を付ける。rainbowHue を進めると、色が流れる
function tintRainbow(){
  let lines = rainbow.children;
  for(let cnt=0;cnt<lines.length;cnt++){
    lines[cnt].tint = hueColor(rainbowHue + ((360 * cnt) / lines.length));
  }
}

function startRainbow(){
  rainbowMs = RAINBOW_MS;
  rainbow.alpha = 1;
  rainbow.visible = true;
}

function stopRainbow(){
  rainbowMs = 0;
  rainbow.visible = false;
}

function updateRainbow(ms, k){
  if(rainbowMs <= 0) return;
  rainbow.rotation += RAINBOW_ROTATION_SPEED * k;
  rainbowHue = (rainbowHue + (RAINBOW_HUE_SPEED * k)) % 360;
  tintRainbow();
  rainbowMs -= ms;
  rainbow.alpha = Math.min(1, Math.max(0, rainbowMs / RAINBOW_FADE_MS));
  if(rainbowMs <= 0) stopRainbow();
}

// rainbow: 大当たり。チキンの下にレインボーの集中線も出す(ふつうに鳴いたときは、出している最中のものはそのまま)
function startChicken(withRainbow){
  if(withRainbow === true) startRainbow();
  // 出している最中にまた鳴いたら(ロックは 2秒、出している時間は 3秒)、頭からやり直す。
  // やり直さないと、大きくなった続きからさらに大きくなっていく
  chickenSpr.scale.set(0.1);
  chickenSpr.rotation = 0;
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

  // 並び: 顔(中心が原点。脈打つと 40px → 80px) / その右に名前 / 名前の下に得点。
  // 得点は名前と重ならないように下の段に置き、大きめにして、伸び縮みはさせない(読みやすく)
  let face = new Sprite(tex);
  let base = (tex.width > 0)? (USER_FACE_PX / tex.width) : 1;
  face.anchor.set(0.5);
  face.scale.set(base);
  face.position.set(0, 0);

  let x = USER_FACE_PX + 4;   // 顔が 2倍になっても(半分の幅 = USER_FACE_PX)重ならない位置
  let name = makeText(String((ud.name != undefined)? ud.name : ""), 16, 0x000000, 4);
  name.anchor.set(0, 1);
  name.position.set(x, 2);    // 下の端を顔の中心の少し下に

  let score = makeText("+" + ud.score, USER_SCORE_SIZE, 0xFF0000, 5);
  score.anchor.set(0, 0);
  score.position.set(x, 2);   // 名前のすぐ下

  let c = new Container();
  c.addChild(face);
  c.addChild(name);
  c.addChild(score);
  c.position.set(-100, USER_FACE_PX + Math.floor(Math.random() * (H / 3)));   // 顔が 2倍になっても上が切れないように
  usersContainer.addChild(c);
  users.push({c: c, face: face, base: base, speed: Math.floor(Math.random() * 6) + 2});
}

function updateUsers(k){
  userTick += k;
  if(userTick > 60000) userTick -= 60000;
  if(users.length == 0) return;
  // 周期の中の位置(0〜16)。顔は 1〜9 の間だけ2倍(得点は読みやすいように動かさない)
  let p = userTick % USER_CYCLE;
  let half = USER_CYCLE / 2;
  let big = ((p >= 1) && (p < (half + 1)));
  for(let cnt=users.length-1;cnt>=0;cnt--){
    let u = users[cnt];
    u.c.position.x += u.speed * k;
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
    makeLineCtx();
    makeRainbow();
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
  case "addFace": addFace(data.index, data.set, data.just, data.level, data.zone); break;
  case "addKuso": addKuso(data.index, data.set, data.zone); break;
  case "clearHits": clearHits(); break;
  case "startChicken": startChicken(data.rainbow === true); break;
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
