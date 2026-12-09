// bg-vfx.mjs
// umakamon2 center app : VFX on the background image, moving with the rhythm of the BGM (runs in the worker)
// (C)2026 by KDDI Technology
// Programmed by Claude Code
//
// 曲が鳴っている間だけ、背景画像を 1枚のシェーダーで描き直す(ふだんの背景の Sprite は隠す)。
//   ・拡大(約 2倍。1.0倍より小さくはしない)、フォーカスの移動、回転 … 拍ごとに行き先を変える
//   ・タイリング、白黒、ASCII、ドット … 「区間」ごとに切り替える。区間の長さ(1〜8拍)と中身は乱数で決める(効果なしの区間も混ざる)
//   ・鏡写しのタイルが細かくなる区間 … 1 → 2 → 3 → 4 → 6 → 8 → 12 → 16 分割
//   ・ただのタイルが細かくなる区間 … 1 → 2 → 4 → … → 32 か 64 分割。タイルごとに明るさを変え、16分ごとに入れ替える
//   ・16分ごとの切り替え … 区間の最後の拍や、ときどき途中の拍で、16分ごとに 4回続けて別の見た目に変える
//   ・アクセント … ときどき 1フレームだけ、別の見た目(反転など)を挟む
// 画像の外にはみ出したところは、鏡写しに折り返して埋める(回しても拡大率を下げても、空きが出ない)。
// 拍の位置は、メインスレッドから届く sync({step, at, stepMs})で知る。
//   step: 16分音符の番号 / at: その音が鳴る時刻(performance.timeOrigin + performance.now() のミリ秒) / stepMs: 16分の長さ

import {
  Filter, GlProgram, Sprite, Texture
} from "/dependencies/pixi-v8-webworker.min.mjs";

const DEB = false;

const ZOOM_MIN = 1.25;       // 拍ごとの拡大率の範囲(平均が 2倍くらい)
const ZOOM_MAX = 2.8;
const ZOOM_FLOOR = 1.0;      // これより小さくしない
const ZOOM_KICK = 0.1;       // 拍の頭で一瞬だけ大きくする量
const FOCUS_RANGE = 0.5;     // フォーカスの動く幅(画像の幅・高さに対する割合)
const EASE_PART = 0.35;      // 拍の頭からこの割合の間に、次の行き先へ動く
const ROT_STEP = 0.4;        // 拍ごとに傾ける場面の、傾きの最大(ラジアン)
const ROT_SPIN = Math.PI / 2; // 回り続ける場面の、1小節あたりの回転
const CELL_ASCII = 16;       // ASCII の 1文字の大きさ(px。拍の頭で大きくなる)
const CELL_DOT = 14;         // ドットの間隔(px。同上)
const CELL_KICK = 0.6;
const GLYPHS = " .:-=+*#%@"; // 暗い → 明るい
const GLYPH_PX = 32;
const DIM_CELL = 0.85;       // ASCII・ドットのときの明るさ(地が黒いぶん、抑える量を減らす)
const DIM = 0.6;             // VFX 中の背景の明るさ(1.0 = もとのまま)。動きで目が疲れないよう抑える

const TILE_STEPS = [1, 2, 3, 4, 6, 8, 12, 16];   // 鏡写しのタイルが細かくなっていく場面の分割数
const MOSAIC_STEPS = [1, 2, 4, 8, 16, 32, 64];   // ただのタイルが細かくなっていく場面の分割数(32 か 64 まで)
const BURST_RATE = 0.08;     // 拍 1つあたり、16分ごとの切り替えが入る割合
const BURST_END_RATE = 0.5;  // 区間の最後の拍が、16分ごとの切り替えになる割合
const PLAIN_RATE = 0.35;     // 効果なし(拡大と移動だけ)の区間になる割合
// 区間の長さの候補(拍)。効果なし / ふつうの効果 / 細かくなっていく分割
const LEN_PLAIN = [2, 3, 4, 4, 6, 8];
const LEN_EFFECT = [1, 2, 2, 3, 4, 4, 6, 8];
const LEN_SHRINK = [4, 6, 8, 8];
const FLASH_RATE = 0.06;     // 16分音符 1つあたり、1フレームの差し込みが入る割合(1小節に 1回くらい)
const FLASH_FRAMES = 1;      // 差し込む長さ(フレーム)

// 場面: [タイルの数(0 = 鏡写しのタイルが細かくなる / -1 = ただのタイルが細かくなり、タイルごとに明るさが変わる), 白黒, ASCII, ドット, 重み]
const SCENES = [
  [1, 0, 0, 0, 3],
  [2, 0, 0, 0, 2],
  [1, 1, 0, 0, 2],
  [1, 0, 1, 0, 2],
  [1, 0, 0, 1, 2],
  [3, 1, 0, 0, 1],
  [2, 0, 1, 0, 1],
  [1, 1, 0, 1, 1],
  [2, 0, 0, 1, 1],
  [1, 1, 1, 0, 1],
  [0, 0, 0, 0, 3],
  [0, 1, 0, 0, 1],
  [-1, 0, 0, 0, 3],
  [-1, 1, 0, 0, 1]
];

// 確認用: 場面を 1つに固定する(?vfx=ascii など)
const FORCE = { plain: SCENES[0], tile: SCENES[1], gray: SCENES[2], ascii: SCENES[3], dot: SCENES[4], fine: SCENES[10], mosaic: SCENES[12] };

const VERTEX = `
in vec2 aPosition;
out vec2 vTextureCoord;
out vec2 vUv;
uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uOutputTexture;
void main(void){
  vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
  position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
  position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
  gl_Position = vec4(position, 0.0, 1.0);
  vTextureCoord = aPosition * (uOutputFrame.zw * uInputSize.zw);
  vUv = aPosition;
}
`;

const FRAGMENT = `
in vec2 vTextureCoord;
in vec2 vUv;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform sampler2D uBg;
uniform sampler2D uGlyph;
uniform vec2 uRes;
uniform vec2 uTexSize;
uniform vec2 uFocus;
uniform float uZoom;
uniform float uRot;
uniform float uTile;
uniform float uGray;
uniform float uAscii;
uniform float uDot;
uniform float uCell;
uniform float uInvert;
uniform float uMirror;
uniform float uTileVar;
uniform float uTileSeed;
void main(void){
  vec2 pix = vUv * uRes;
  vec2 local = vec2(0.5);
  vec2 sp = pix;
  if((uAscii > 0.5) || (uDot > 0.5)){
    // マス目の中心の色を、そのマス全体の色にする
    local = fract(pix / uCell);
    sp = (floor(pix / uCell) + 0.5) * uCell;
  }
  // タイリング(uMirror: 隣り合うタイルを鏡写しにする)
  vec2 p = (sp / uRes) * uTile;
  vec2 ti = floor(p);
  p = fract(p);
  if(uMirror > 0.5){
    if(mod(ti.x, 2.0) > 0.5) p.x = 1.0 - p.x;
    if(mod(ti.y, 2.0) > 0.5) p.y = 1.0 - p.y;
  }
  // 回転 → 拡大 → フォーカス
  vec2 q = (p - 0.5) * uRes;
  float cs = cos(uRot);
  float sn = sin(uRot);
  q = vec2((q.x * cs) - (q.y * sn), (q.x * sn) + (q.y * cs));
  float cover = max(uRes.x / uTexSize.x, uRes.y / uTexSize.y);
  vec2 uv = (q / (uZoom * cover * uTexSize)) + 0.5 + uFocus;
  // 画像の外は鏡写しに折り返す
  uv = 1.0 - abs(mod(uv, 2.0) - 1.0);
  vec4 col = texture(uBg, uv);
  float lum = dot(col.rgb, vec3(0.299, 0.587, 0.114));
  col.rgb = mix(col.rgb, vec3(lum), uGray);
  if(uTileVar > 0.0){
    // タイルごとに明るさを変える
    float h = fract(sin(dot(ti + vec2(uTileSeed, uTileSeed * 1.7), vec2(12.9898, 78.233))) * 43758.5453);
    col.rgb *= mix(1.0, 0.2 + (1.1 * h), uTileVar);
    col.rgb = min(col.rgb, vec3(1.0));
  }
  if(uAscii > 0.5){
    float n = ${GLYPHS.length}.0;
    float gi = clamp(floor(pow(lum, 0.7) * n), 0.0, n - 1.0);   // 暗い絵でも文字が出るよう、少し明るいほうへ寄せる
    float mk = texture(uGlyph, vec2((gi + local.x) / n, local.y)).r;
    col.rgb = mix(vec3(0.03), min((col.rgb * 1.35) + 0.08, vec3(1.0)), mk);
  }
  if(uDot > 0.5){
    float r = 0.56 * sqrt(lum);
    float d = length(local - 0.5);
    float mk = 1.0 - smoothstep(r - 0.06, r + 0.06, d);
    col.rgb = mix(vec3(0.04), min(col.rgb * 1.3, vec3(1.0)), mk);
  }
  col.rgb = mix(col.rgb, vec3(1.0) - col.rgb, uInvert);
  // ASCII とドットは地が黒くてもともと暗いので、抑える量を減らす
  float dim = mix(${DIM.toFixed(3)}, ${DIM_CELL.toFixed(3)}, max(uAscii, uDot));
  finalColor = vec4(col.rgb * dim, 1.0);
}
`;

function hash(n){
  let x = Math.sin((n * 127.1) + 311.7) * 43758.5453;
  return x - Math.floor(x);
}
function mix(a, b, t){
  return a + ((b - a) * t);
}
function nowMs(){
  return performance.timeOrigin + performance.now();
}
// 文字を横に並べた画像(白い文字、黒い地)
function makeGlyphs(){
  let c = new OffscreenCanvas(GLYPH_PX * GLYPHS.length, GLYPH_PX);
  let g = c.getContext("2d");
  g.fillStyle = "#000";
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = "#fff";
  g.font = "bold " + Math.round(GLYPH_PX * 0.95) + "px monospace";
  g.textAlign = "center";
  g.textBaseline = "middle";
  for(let cnt=0;cnt<GLYPHS.length;cnt++){
    g.fillText(GLYPHS[cnt], (cnt + 0.5) * GLYPH_PX, (GLYPH_PX * 0.5) + 1);
  }
  return c.transferToImageBitmap();
}

class BgVfx{
  // container: 背景の Container(この中の一番上に重ねる)
  constructor(container){
    this.container = container;
    this.on = false;
    this.sync_ = null;
    this.seed = 0;
    this.quad = null;
    this.filter = null;
    this.glyphBmp = null;
    this.glyphTex = null;
    this.W = 1;
    this.H = 1;
    this.failed = false;
    this.force = null;
    this.lastStep = -1;
    this.flash = 0;
    this.flashKind = 0;
    this.segs = [];
    this.segEnd = 0;
    this.debStep = -1;
  }
  _make(tex){
    this.glyphBmp = makeGlyphs();
    this.glyphTex = Texture.from(this.glyphBmp);
    this.filter = new Filter({
      glProgram: GlProgram.from({ vertex: VERTEX, fragment: FRAGMENT, name: "umk-bg-vfx" }),
      resources: {
        vfxUniforms: {
          uRes: { value: [this.W, this.H], type: "vec2<f32>" },
          uTexSize: { value: [tex.width, tex.height], type: "vec2<f32>" },
          uFocus: { value: [0, 0], type: "vec2<f32>" },
          uZoom: { value: 2, type: "f32" },
          uRot: { value: 0, type: "f32" },
          uTile: { value: 1, type: "f32" },
          uGray: { value: 0, type: "f32" },
          uAscii: { value: 0, type: "f32" },
          uDot: { value: 0, type: "f32" },
          uCell: { value: CELL_ASCII, type: "f32" },
          uInvert: { value: 0, type: "f32" },
          uMirror: { value: 1, type: "f32" },
          uTileVar: { value: 0, type: "f32" },
          uTileSeed: { value: 0, type: "f32" }
        },
        uBg: tex.source,
        uGlyph: this.glyphTex.source
      }
    });
    this.quad = new Sprite(Texture.WHITE);
    this.quad.visible = false;
    this.quad.filters = [this.filter];
    this.container.addChild(this.quad);
    this.resize(this.W, this.H);
  }
  resize(w, h){
    this.W = Math.max(1, w);
    this.H = Math.max(1, h);
    if(this.quad == null) return;
    this.quad.position.set(0, 0);
    this.quad.width = this.W;
    this.quad.height = this.H;
    this.filter.resources.vfxUniforms.uniforms.uRes = [this.W, this.H];
  }
  // 背景画像が替わったとき
  setTexture(tex){
    if((this.filter == null)||(tex == null)) return;
    this.filter.resources.uBg = tex.source;
    this.filter.resources.vfxUniforms.uniforms.uTexSize = [tex.width, tex.height];
  }
  // 拍の位置を受け取る。最初の 1回で始まる。tex: いまの背景画像、base: ふだんの背景の Sprite(隠す)
  sync(msg, tex, base){
    if(this.failed || (tex == null) || !(msg.stepMs > 0)) return;
    try{
      if(this.quad == null) this._make(tex);
      if(!this.on){
        this.on = true;
        this.seed = Math.floor(Math.random() * 1000);
        this.segs = [];
        this.segEnd = 0;
        this.setTexture(tex);
        this.container.addChild(this.quad);   // 一番上へ
        this.quad.visible = true;
        if(base != null) base.visible = false;
      }
      this.sync_ = { step: msg.step, at: msg.at, stepMs: msg.stepMs };
      this.force = (FORCE[msg.force] != undefined)? FORCE[msg.force] : null;
    }catch(e){
      // シェーダーが作れない環境では、ふだんの背景のままにする
      console.error("BgVfx.sync() failed: " + e);
      this.failed = true;
      this.stop(base);
    }
  }
  stop(base){
    this.on = false;
    this.sync_ = null;
    if(this.quad != null) this.quad.visible = false;
    if(base != null) base.visible = true;
  }
  // 場面を選ぶ。prev: 直前の場面(同じものは続けない)
  _pick(prev){
    if(this.force != null) return this.force;
    if((prev != SCENES[0]) && (Math.random() < PLAIN_RATE)) return SCENES[0];
    let total = 0;
    for(let cnt=1;cnt<SCENES.length;cnt++){
      if(SCENES[cnt] != prev) total += SCENES[cnt][4];
    }
    let pos = Math.random() * total;
    for(let cnt=1;cnt<SCENES.length;cnt++){
      if(SCENES[cnt] == prev) continue;
      pos -= SCENES[cnt][4];
      if(pos < 0) return SCENES[cnt];
    }
    return SCENES[1];
  }
  // その拍の区間。区間は、長さも中身も乱数で決めながら先へ継ぎ足していく(いつ何が出るかは、毎回変わる)
  // 区間: { start, len(拍), scene, id, max(モザイクの一番細かい分割), burst(最後の拍を 16分ごとに変えるか) }
  _seg(beat){
    while(this.segEnd <= beat){
      let prev = (this.segs.length > 0)? this.segs[this.segs.length - 1].scene : null;
      let scene = this._pick(prev);
      let lens = (scene == SCENES[0])? LEN_PLAIN : ((scene[0] <= 0)? LEN_SHRINK : LEN_EFFECT);
      let len = lens[Math.floor(Math.random() * lens.length)];
      this.segs.push({
        start: this.segEnd, len: len, scene: scene, id: this.segs.length,
        max: (Math.random() < 0.5)? 32 : 64,
        burst: (len >= 2) && (Math.random() < BURST_END_RATE)
      });
      this.segEnd += len;
    }
    for(let cnt=this.segs.length-1;cnt>=0;cnt--){
      if(this.segs[cnt].start <= beat) return this.segs[cnt];
    }
    return this.segs[0];
  }
  // 16分ごとの切り替え用: step ごとに違う場面(直前の step と同じにはしない)
  _any(step){
    if(this.force != null) return this.force;
    let idx = (n) => Math.floor(hash((n * 13.7) + this.seed + 83) * SCENES.length) % SCENES.length;
    let i = idx(step);
    if(i == idx(step - 1)) i = (i + 1) % SCENES.length;
    return SCENES[i];
  }
  // 毎フレーム呼ぶ
  update(){
    if(!this.on || (this.sync_ == null) || (this.filter == null)) return;
    let s = this.sync_.step + ((nowMs() - this.sync_.at) / this.sync_.stepMs);
    if(s < 0) s = 0;
    let stepI = Math.floor(s);
    let beat = Math.floor(s / 4);
    let bp = (s / 4) - beat;            // 拍の中の位置(0〜1)
    let seed = this.seed;
    let seg = this._seg(beat);
    let e = 1 - Math.pow(1 - Math.min(bp / EASE_PART, 1), 3);
    let kick = Math.exp(-bp * 5);
    // 拡大とフォーカス: 拍ごとの行き先へ、拍の頭ですばやく動く
    let zoomOf = (b) => mix(ZOOM_MIN, ZOOM_MAX, hash((b * 3.1) + seed));
    let zoom = mix(zoomOf(beat - 1), zoomOf(beat), e) * (1 + (ZOOM_KICK * kick));
    zoom = Math.max(ZOOM_FLOOR, zoom);
    let fx = (b) => (hash((b * 5.7) + seed + 11) - 0.5) * FOCUS_RANGE;
    let fy = (b) => (hash((b * 9.1) + seed + 23) - 0.5) * FOCUS_RANGE;
    // 回転: 区間ごとに、回さない / 拍ごとに傾ける / 回り続ける
    let rotMode = hash((seg.id * 4.7) + seed + 37);
    let rot = 0;
    if(rotMode > 0.7){
      let dir = (hash((seg.id * 2.3) + seed + 41) > 0.5)? 1 : -1;
      rot = dir * ((s - (seg.start * 4)) / 16) * ROT_SPIN;
    }else if(rotMode > 0.35){
      let ro = (b) => (hash((b * 6.3) + seed + 53) - 0.5) * 2 * ROT_STEP;
      rot = mix(ro(beat - 1), ro(beat), e);
    }
    // 16分ごとの切り替え: 区間の最後の拍(区間による)と、ときどき途中の拍で、4回続けて変える
    let scene = seg.scene;
    let inBurst = (seg.burst && (beat == (seg.start + seg.len - 1))) || (hash((beat * 8.9) + seed + 71) < BURST_RATE);
    if(inBurst) scene = this._any(stepI);
    // 分割。0 = 鏡写しのタイルが細かくなっていく / -1 = ただのタイルが細かくなっていく(タイルごとに明るさを変える)
    let tile = scene[0];
    let mirror = 1;
    let tileVar = 0;
    if(scene[0] <= 0){
      let steps = (scene[0] == 0)? TILE_STEPS : MOSAIC_STEPS.filter((n) => n <= seg.max);
      let prog = Math.min(0.999, Math.max(0, (s - (seg.start * 4)) / (seg.len * 4)));
      tile = inBurst? ((scene[0] == 0)? 4 : 16) : steps[Math.floor(prog * steps.length)];
      if(scene[0] < 0){
        mirror = 0;
        tileVar = 1;
      }
    }
    // アクセント: 16分の頭で、ときどき 1フレームだけ別の見た目を挟む
    if(stepI != this.lastStep){
      this.lastStep = stepI;
      if(hash((stepI * 3.3) + seed + 97) < FLASH_RATE){
        this.flash = FLASH_FRAMES;
        this.flashKind = Math.floor(hash((stepI * 5.1) + seed + 101) * 3);
      }
    }
    let invert = 0;
    if(this.flash > 0){
      this.flash --;
      if(this.flashKind == 0){
        invert = 1;                       // 色の反転
      }else if(this.flashKind == 1){
        scene = this._any(stepI + 7);     // 別の場面 + 反転
        tile = (scene[0] <= 0)? 4 : scene[0];
        invert = 1;
      }else{
        tile = 8;                         // 細かい分割 + 寄り
        zoom *= 1.5;
      }
    }
    let u = this.filter.resources.vfxUniforms.uniforms;
    u.uZoom = zoom;
    u.uFocus = [mix(fx(beat - 1), fx(beat), e), mix(fy(beat - 1), fy(beat), e)];
    u.uRot = rot;
    u.uTile = tile;
    u.uMirror = mirror;
    u.uTileVar = tileVar;
    u.uTileSeed = stepI % 97;             // タイルごとの明るさは、16分ごとに入れ替える
    u.uInvert = invert;
    u.uGray = scene[1];
    u.uAscii = scene[2];
    u.uDot = scene[3];
    u.uCell = ((scene[2] > 0)? CELL_ASCII : CELL_DOT) * (1 + (CELL_KICK * kick));
    if(DEB && (stepI != this.debStep) && ((stepI % 4) == 0)){
      this.debStep = stepI;
      console.log("BgVfx beat=" + beat + " seg=" + seg.id + " len=" + seg.len + " scene=" + scene.join(",") + " tile=" + tile);
    }
  }
}

export default BgVfx;
