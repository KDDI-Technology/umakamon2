// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/vfx/ripple.mjs) for umakamon2. Not modified.

// ripple.mjs
//
// VFX「水紋」。このVFXより下(シーンの絵と、先に出していたVFX)に水面のゆがみのフィルタを掛ける。
// 中心から外へ、輪になった波が広がる。水の中でスピーカーが震えているイメージで、
//   ・キックで大きくゆっくりした波、スネアで細かい波が中心から出る(ドラムが届かないときは拍をキックとして扱う)。
//     ドラムの強さで波の大きさが大きく変わる(弱いと小さく、強いと大きく)
//   ・音の大きさ(ctx.level())に合わせて、中心のあたりがいつも細かく震える。音が大きいところでは出る波も大きくなる
//   ・波そのものが光る(下が真っ黒でも見える)。2色のネオンの光が別々の向きから波の斜面に当たり、波の山も光る。
//     キック・スネアのたびに光がパッと強くなる(FLASH_*)。ネオンの2色は見え方を切り替えるたびに NEONS からランダムに選ぶ
//
// ノブ(static knobs で差し替え):
//   ノブ1(番号0) effect   … 見え方。EFFECTS の6種類(すき通り・光の反射・油膜・光の網・プリズム・深い水)。
//                            切り替えるたびに、波の細かさ・油膜の縞の細かさ・水の色を少しランダムに決め直す。
//                            効き目は FX_FOLLOW の速さでなめらかに移る
//   ノブ2(番号1) position … 中心の位置。回すと中心が画面の中を動く(ノブの値に対応した道筋)。
//                            初期値(64)は画面の中央(このVFXだけは、出る位置をランダムにしない)。ホストの回転・パンはしない
//   ノブ3(番号2) は、ホストの決まった働き(透明度)のまま。透明度(とフェードアウト)が、ゆがみ・色・光の効き目の強さになる
//   ノブ4(番号3) は、ホストの決まった働き(スピード)のまま。波の広がる速さ・消える速さに掛かる
//
// 掛け方: インスタンスの underFilter にフィルタを置くと、ホストがこのVFXより下にあるもの(シーンの絵と、先に出していたVFX)に掛ける
// (vfxHost.mjs を参照)。このVFXより後から出したVFXには掛からない(上に重なって、そのまま見える)。
// 負荷: 画面全体を1回描き直すぶん(全画面のフィルタ1枚)。1つの点につき、絵を1回(プリズムのときは3回)読む。光は計算だけ。
// VFXの書き方は sample.mjs を参照。

import { Container, Graphics, Filter, GlProgram, defaultFilterVert } from "../deps/pixi-v8-webworker.min.mjs";

const WAVE_MAX = 8;            // 同時に広がる波の数(シェーダーの mat4 2つ分。変えるならシェーダーも変える)
const WAVE_SPEED = 0.5;        // 波の広がる速さ(画面の短い辺/秒)
const WAVE_DECAY = 0.9;        // 波が弱まる速さ(1秒あたり e^-x 倍)
const WAVE_END_R = 1.6;        // 波がここまで広がったら消す(画面の短い辺に対する割合)
const KICK = {amp: 0.25, vel: 1.0, len: 0.14, width: 0.16, flash: 1.0};    // キックの波: 強さ = amp + vel×強さ、波長と幅は画面の短い辺に対する割合、flash=光の強まり
const SNARE = {amp: 0.12, vel: 0.55, len: 0.08, width: 0.1, flash: 0.5};  // スネアの波(細かい)
const VEL_CURVE = 1.6;         // ドラムの強さ(0〜1)をこの乗数で曲げる(弱い音と強い音の差を広げる)
const LOUD_WAVE = 0.6;         // 音が大きいほど波を大きくする割合(波の強さ ×(1 + これ×(2×震え - 1))。震え0で0.4倍、0.5でそのまま、1で1.6倍)
                               // 出力レベルが分からないときは掛けない
const FLASH_DECAY = 7;         // ドラムで強まった光が戻る速さ(1秒あたり e^-x 倍)
const BEAT_VEL = 0.7;          // ドラムが届かないとき、拍をこの強さのキックとして扱う
const BEAT_STEPS = 4;          // ドラムが届かないときに波を出す間隔(曲の16分の数)。4で1拍ごと
const DRUM_HOLD_SEC = 2;       // この秒数 hit が来なければ、ドラムが届いていないとみなす
const HUM_AMP = 0.38;          // 音の大きさによる中心の震えの強さ(音が大きいとき)
const HUM_CURVE = 1.5;         // 音の大きさをこの乗数で曲げる(小さい音では静かに、大きい音で大きく震える)
const HUM_GAIN = 2.5;          // 出力レベル(だいたい0〜0.5)に掛ける倍率(1で頭打ち)
const HUM_ATTACK = 30;         // 震えが音の大きさに付いていく速さ(大きくなるとき。1秒あたり e^-x の割合で寄せる)
const HUM_RELEASE = 6;         // 同(小さくなるとき)
const HUM_LEN = 0.09;          // 震えの波長(画面の短い辺に対する割合)
const POS_MARGIN = 0.1;        // 位置のノブで動く範囲の、画面の端からの余白(幅・高さに対する割合)
const POS_FOLLOW = 6;          // 位置のノブに中心が付いていく速さ(1秒あたり e^-x の割合で寄せる)
const FX_FOLLOW = 4;           // 見え方を切り替えたときに、効き目が移る速さ(1秒あたり e^-x の割合で寄せる)

// 見え方(ノブ1)。refract=ゆがみ、spec=光の反射(白)、oil=油膜の虹色、chroma=色のずれ(プリズム)、caustic=明暗の網、tint=水の色、
// neon=ネオンの光が波の斜面に当たる強さ、glow=波の山そのものが光る強さ
const EFFECTS = [
  {name: "clear", refract: 1.0, spec: 0.3, oil: 0, chroma: 0, caustic: 0, tint: 0, neon: 1.0, glow: 0.6},
  {name: "glint", refract: 0.8, spec: 1.0, oil: 0, chroma: 0, caustic: 0.15, tint: 0, neon: 0.7, glow: 0.4},
  {name: "oil", refract: 0.6, spec: 0.35, oil: 1.0, chroma: 0, caustic: 0, tint: 0, neon: 0.6, glow: 0.8},
  {name: "caustic", refract: 0.7, spec: 0.2, oil: 0, chroma: 0, caustic: 1.0, tint: 0, neon: 0.8, glow: 1.0},
  {name: "prism", refract: 0.8, spec: 0.3, oil: 0, chroma: 1.0, caustic: 0, tint: 0, neon: 1.2, glow: 0.5},
  {name: "deep", refract: 0.9, spec: 0.5, oil: 0, chroma: 0, caustic: 0.5, tint: 0.6, neon: 0.9, glow: 0.7}
];
const FX_KEYS = ["refract", "spec", "oil", "chroma", "caustic", "tint", "neon", "glow"];
// ネオンの2色の候補(RGB 0〜1)
const NEONS = [
  [[1.0, 0.17, 0.84], [0.0, 0.9, 1.0]],    // マゼンタ・シアン
  [[0.0, 1.0, 0.78], [0.48, 0.36, 1.0]],   // ミント・すみれ
  [[1.0, 0.42, 0.0], [1.0, 0.17, 0.84]],   // オレンジ・マゼンタ
  [[0.22, 1.0, 0.08], [0.0, 0.7, 1.0]],    // 黄緑・青
  [[1.0, 0.9, 0.0], [1.0, 0.17, 0.5]],     // 黄・ピンク
  [[0.0, 0.9, 1.0], [0.85, 0.9, 1.0]]      // シアン・白
];
const TINTS = [[0.35, 0.65, 1.0], [0.3, 0.85, 0.85], [0.4, 0.9, 0.6], [0.55, 0.5, 1.0]];   // 深い水の色の候補(RGB 0〜1)

const rand = (min, max) => min + (Math.random() * (max - min));
const pick = (list) => list[Math.floor(Math.random() * list.length)];

// 波1つ = vec4(半径, 強さ, 波数, 幅)。半径・幅は画面の短い辺に対する割合。8つを mat4 2つの列に入れる
// precision は highp(Pixiの頂点シェーダーと uInputSize などの精度をそろえないと、シェーダーがつながらない)
const FRAG = `
precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uInputClamp;

uniform vec2 uCenter;
uniform float uScale;
uniform float uTime;
uniform float uStrength;
uniform float uHum;
uniform mat4 uWavesA;
uniform mat4 uWavesB;
uniform vec4 uFx;
uniform vec4 uFx2;
uniform vec4 uTint;
uniform vec4 uNeonA;
uniform vec4 uNeonB;
uniform vec4 uGlow;

void addWave(vec4 w, float d, inout float h, inout float dh){
  if(w.y <= 0.0) return;
  float x = d - w.x;
  float iw2 = 1.0 / (w.w * w.w);
  float e = exp(-x * x * iw2);
  if(e < 0.002) return;
  float a = w.y / (1.0 + (2.5 * w.x));
  float c = cos(w.z * x);
  float s = sin(w.z * x);
  h += a * e * c;
  dh += a * ((-2.0 * x * iw2 * e * c) - (w.z * e * s));
}

vec4 samp(vec2 uv){
  return texture(uTexture, clamp(uv, uInputClamp.xy, uInputClamp.zw));
}

void main(void){
  vec2 pos = (vTextureCoord * uInputSize.xy) + uOutputFrame.xy;
  vec2 rel = (pos - uCenter) / uScale;
  float d = length(rel);
  vec2 dir = (d > 0.0001)? (rel / d) : vec2(0.0);
  float h = 0.0;
  float dh = 0.0;
  for(int i = 0; i < 4; i++){
    addWave(uWavesA[i], d, h, dh);
    addWave(uWavesB[i], d, h, dh);
  }
  float hk = uFx2.w;
  float he = exp(-d * 2.2);
  float ph = (hk * d) - (uTime * 18.0);
  h += uHum * he * sin(ph);
  dh += uHum * he * ((hk * cos(ph)) - (2.2 * sin(ph)));
  h *= uStrength;
  dh *= uStrength;

  vec2 off = dir * dh * uFx.x * uScale * 0.00016 * uInputSize.zw;
  vec4 color;
  if(uFx.w > 0.001){
    float sp = 1.0 + (uFx.w * 0.6);
    vec4 cr = samp(vTextureCoord + (off * sp));
    vec4 cg = samp(vTextureCoord + off);
    vec4 cb = samp(vTextureCoord + (off * (2.0 - sp)));
    color = vec4(cr.r, cg.g, cb.b, max(cr.a, max(cg.a, cb.a)));
  }else{
    color = samp(vTextureCoord + off);
  }
  vec3 rgb = color.rgb;

  rgb *= clamp(1.0 + (uFx2.x * h * 0.6), 0.0, 2.0);

  float oil = uFx.z * uStrength;
  if(oil > 0.001){
    float hue = (h * uFx2.z) + (d * 1.5) - (uTime * 0.08);
    vec3 bow = 0.5 + (0.5 * cos(6.2832 * (hue + vec3(0.0, 0.33, 0.67))));
    float wgt = oil * clamp(0.35 + (abs(dh) * 0.01), 0.0, 1.0);
    rgb = mix(rgb, (rgb * (0.4 + (1.2 * bow))) + (bow * 0.12 * color.a), wgt * 0.8);
  }

  float tint = uFx2.y * uStrength;
  rgb = mix(rgb, (rgb * uTint.rgb) + (uTint.rgb * 0.04 * color.a), tint);

  // 光(下の絵に関係なく足す): 2色のネオンが別々の向きから斜面に当たる + 波の山が光る + 白い反射
  float slope = dh * 0.006;
  vec2 g2 = dir * slope;
  float la = max(dot(g2, vec2(0.707, 0.707)), 0.0);
  float lb = max(dot(g2, vec2(-0.894, -0.447)), 0.0);
  float crest = max(h, 0.0);
  vec3 mixc = mix(uNeonA.rgb, uNeonB.rgb, 0.5 + (0.5 * sin((d * 9.0) - (uTime * 1.5))));
  vec3 neon = ((uNeonA.rgb * la) + (uNeonB.rgb * lb)) * uGlow.x * 1.4;
  neon += mixc * crest * uGlow.y * 0.6;
  neon *= uGlow.z;
  vec3 n = normalize(vec3(-g2, 1.0));
  vec3 l = normalize(vec3(-0.4, -0.6, 0.7));
  float spec = pow(max(dot(reflect(-l, n), vec3(0.0, 0.0, 1.0)), 0.0), 60.0) * uFx.y * 1.2 * uGlow.z;
  vec3 add = neon + vec3(spec);
  rgb += add;

  float alpha = max(color.a, min(max(add.r, max(add.g, add.b)), 1.0));
  finalColor = vec4(min(rgb, vec3(alpha)), alpha);
}
`;

export default class RippleVfx {
  static knobs = {
    0: {name: "effect", initial: 0},      // 見え方
    1: {name: "position", initial: 64}    // 中心の位置
  };
  static singleton = true;   // 重ねない(もう一度出すと、前の水紋はすぐに消える。vfxHost.mjs を参照)
  constructor(ctx){
    this.ctx = ctx;
    this.container = new Container();   // 透明な板だけを置く(holderの透明度を読むのにも使う)
    // 画面全体を覆う透明な板。フィルタはstageの中身がある範囲にしか掛からないので、下が何も無い(真っ黒な)所でも
    // 波の光が出るように、範囲を画面全体に保つ(holderの位置がずれていても画面に合うよう、毎フレーム holder の位置を打ち消す。
    // このVFXは大きさ・回転のノブを差し替えているので、holderの拡大・回転は無い)
    this.area = new Graphics();
    this.container.addChild(this.area);
    this.filter = null;
    this.underFilter = null;  // ホストがこのVFXより下に掛けるフィルタ(効かせないときは null)
    this.w = ctx.width;
    this.h = ctx.height;
    this.t = 0;
    this.waves = [];          // [{r, amp, k, width}]
    this.hum = 0;             // 中心の震え(0〜1)
    this.drumT = null;        // 最後にドラムの hit が来た時刻(実時間の秒)
    this.tickCount = 0;
    this.on = false;
    this.mode = 0;
    this.fx = {};             // いまの効き目(FX_FOLLOW で目標へ寄せる)
    this.fxTarget = {};
    this.oilFreq = 3;         // 油膜の縞の細かさ
    this.waveLen = 1;         // 波長の倍率(見え方を切り替えるたびに少し変える)
    this.tint = TINTS[0];
    this.neon = NEONS[0];
    this.flash = 0;           // ドラムで強まる光(0〜)
    this.levelOK = false;     // 出力レベル(ctx.level())が届いているか
    this.posV = 0.5;
    this.pos = {x: 0, y: 0};  // いまの中心(ピクセル、画面の中央が0)
    for(let key of FX_KEYS){
      this.fx[key] = 0;
      this.fxTarget[key] = 0;
    }
  }
  async init(){
    let program = GlProgram.from({vertex: defaultFilterVert, fragment: FRAG, name: "vfx-ripple"});
    this.filter = new Filter({
      glProgram: program,
      resources: {
        rippleUniforms: {
          uCenter: {value: new Float32Array(2), type: "vec2<f32>"},
          uScale: {value: 1, type: "f32"},
          uTime: {value: 0, type: "f32"},
          uStrength: {value: 0, type: "f32"},
          uHum: {value: 0, type: "f32"},
          uWavesA: {value: new Float32Array(16), type: "mat4x4<f32>"},
          uWavesB: {value: new Float32Array(16), type: "mat4x4<f32>"},
          uFx: {value: new Float32Array(4), type: "vec4<f32>"},
          uFx2: {value: new Float32Array(4), type: "vec4<f32>"},
          uTint: {value: new Float32Array([1, 1, 1, 1]), type: "vec4<f32>"},
          uNeonA: {value: new Float32Array(4), type: "vec4<f32>"},
          uNeonB: {value: new Float32Array(4), type: "vec4<f32>"},
          uGlow: {value: new Float32Array(4), type: "vec4<f32>"}
        }
      }
    });
    this.uni = this.filter.resources.rippleUniforms.uniforms;
    this.resize(this.w, this.h);
  }
  setKnob(index, value){
    if(index == 0){
      let mode = Math.min(EFFECTS.length - 1, Math.floor((value / 128) * EFFECTS.length));
      if(mode != this.mode){
        this.mode = mode;
        this._reroll();
      }
    }else if(index == 1){
      this.posV = value / 127;
    }
  }
  _reroll(){
    let e = EFFECTS[this.mode];
    for(let key of FX_KEYS) this.fxTarget[key] = e[key];
    this.oilFreq = rand(1, 2.5);
    this.waveLen = rand(0.8, 1.25);
    this.tint = pick(TINTS);
    this.neon = pick(NEONS);
  }
  start(){
    this.on = true;
    this.t = 0;
    this.waves = [];
    this.hum = 0;
    this.drumT = null;
    this.tickCount = 0;
    this.flash = 0;
    this._reroll();
    for(let key of FX_KEYS) this.fx[key] = this.fxTarget[key];
    let p = this._target();
    this.pos = {x: p.x, y: p.y};
    this._wave(KICK, BEAT_VEL);   // 出した瞬間に1つ波を出す
    this.update(0);
  }
  release(){
  }
  stop(){
    this.on = false;
    this.waves = [];
    this.underFilter = null;
  }
  resize(w, h){
    this.w = w;
    this.h = h;
    this.area.clear();
    this.area.rect(-w / 2, -h / 2, w, h).fill({color: 0x000000, alpha: 0});
  }
  tick(step, count){
    for(let cnt = 0; cnt < count; cnt++){
      this.tickCount++;
      if((this.tickCount % BEAT_STEPS == 0) && !this._drums()) this._wave(KICK, BEAT_VEL);
    }
  }
  // ドラムが鳴ったとき(ホストが update の直前に呼ぶ)
  hit(name, vel, count){
    if((name != "kick") && (name != "snare")) return;
    this.drumT = performance.now() / 1000;
    this._wave((name == "kick")? KICK : SNARE, Math.min(1, Math.max(0, vel)));
  }
  _drums(){
    return (this.drumT != null) && ((performance.now() / 1000) - this.drumT < DRUM_HOLD_SEC);
  }
  _wave(kind, vel){
    if(!this.on) return;
    let len = kind.len * this.waveLen;
    let v = Math.pow(vel, VEL_CURVE);
    let loud = this.levelOK? 1 + (LOUD_WAVE * ((2 * this.hum) - 1)) : 1;
    this.waves.push({r: 0, amp: (kind.amp + (kind.vel * v)) * loud, k: (Math.PI * 2) / len, width: kind.width * this.waveLen});
    this.flash = Math.max(this.flash, kind.flash * (0.3 + (0.7 * v)));
    if(this.waves.length > WAVE_MAX) this.waves.shift();
  }
  // ノブの値 → 中心(画面の中央からのピクセル)。64(0.5)で画面の中央
  _target(){
    let ax = (0.5 - POS_MARGIN) * this.w;
    let ay = (0.5 - POS_MARGIN) * this.h;
    let v = (this.posV * 127 - 64) / 127;
    return {
      x: ax * Math.sin(Math.PI * 2 * v),
      y: ay * Math.sin(Math.PI * 2 * 2 * v)
    };
  }
  update(dt){
    if(this.filter == null) return;
    this.t += dt;
    // 波を広げて弱める。広がりきったもの・弱まりきったものは消す
    let decay = Math.exp(-WAVE_DECAY * dt);
    for(let wv of this.waves){
      wv.r += WAVE_SPEED * dt;
      wv.amp *= decay;
    }
    this.waves = this.waves.filter((wv) => (wv.r < WAVE_END_R) && (wv.amp > 0.01));
    // 音の大きさで中心を震わせる
    let lv = (typeof this.ctx.level == "function")? this.ctx.level() : null;
    this.levelOK = (lv != null);
    let target = this.on? Math.pow(Math.min(1, ((lv == null)? 0 : lv) * HUM_GAIN), HUM_CURVE) : 0;
    let rate = (target > this.hum)? HUM_ATTACK : HUM_RELEASE;
    this.hum += (target - this.hum) * (1 - Math.exp(-rate * dt));
    this.flash *= Math.exp(-FLASH_DECAY * dt);
    // 中心を位置のノブへ寄せる。見え方を目標へ寄せる
    let p = this._target();
    let k = (dt == 0)? 1 : 1 - Math.exp(-POS_FOLLOW * dt);
    this.pos.x += (p.x - this.pos.x) * k;
    this.pos.y += (p.y - this.pos.y) * k;
    let kf = (dt == 0)? 1 : 1 - Math.exp(-FX_FOLLOW * dt);
    for(let key of FX_KEYS) this.fx[key] += (this.fxTarget[key] - this.fx[key]) * kf;
    this._apply();
  }
  _apply(){
    let holder = this.container.parent;
    let strength = (holder != null)? holder.alpha : 1;   // 透明度のノブ × フェードアウト
    if(holder != null) this.area.position.set((this.w / 2) - holder.x, (this.h / 2) - holder.y);
    let alive = this.on && (strength > 0.001);
    this.underFilter = alive? this.filter : null;
    if(!alive) return;
    let u = this.uni;
    let s = Math.min(this.w, this.h);
    u.uCenter[0] = (this.w / 2) + this.pos.x;
    u.uCenter[1] = (this.h / 2) + this.pos.y;
    u.uScale = s;
    u.uTime = this.t;
    u.uStrength = strength;
    u.uHum = this.hum * HUM_AMP;
    let a = u.uWavesA;
    let b = u.uWavesB;
    a.fill(0);
    b.fill(0);
    for(let cnt = 0; cnt < this.waves.length; cnt++){
      let wv = this.waves[cnt];
      let m = (cnt < 4)? a : b;
      let o = (cnt % 4) * 4;
      m[o] = wv.r;
      m[o + 1] = wv.amp;
      m[o + 2] = wv.k;
      m[o + 3] = wv.width;
    }
    u.uFx[0] = this.fx.refract;
    u.uFx[1] = this.fx.spec;
    u.uFx[2] = this.fx.oil;
    u.uFx[3] = this.fx.chroma;
    u.uFx2[0] = this.fx.caustic;
    u.uFx2[1] = this.fx.tint;
    u.uFx2[2] = this.oilFreq;
    u.uFx2[3] = (Math.PI * 2) / HUM_LEN;
    u.uTint[0] = this.tint[0];
    u.uTint[1] = this.tint[1];
    u.uTint[2] = this.tint[2];
    for(let cnt = 0; cnt < 3; cnt++){
      u.uNeonA[cnt] = this.neon[0][cnt];
      u.uNeonB[cnt] = this.neon[1][cnt];
    }
    u.uGlow[0] = this.fx.neon;
    u.uGlow[1] = this.fx.glow;
    u.uGlow[2] = 0.45 + (0.6 * this.flash) + (0.3 * this.hum);   // ドラムと音の大きさで光が強まる
  }
}
