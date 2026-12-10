// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/vfx/particles.mjs) for umakamon2. Not modified.

// particles.mjs
//
// VFX「パーティクル」。白い粒が画面の中を飛び回り、画面の端で跳ね返る。粒は曲の拍ごとに少しずつ増えて、
// PARTICLE_MAX 個で止まる(start のたびに最初から)。
// 画面全体に出すVFXなので、出る位置は中央(randomPosition は付けない)。座標は画面のピクセル(原点が画面の中央)。
//
// 動きのパターン(ノブ1で切り替える。0〜127 を PATTERNS の数で等分):
//   0 bounce  … まっすぐ飛んで跳ね返る
//   1 gravity … 下へ落ちて、床で弾む(弾む高さは保つ)
//   2 swirl   … 曲がりながら飛ぶ(粒ごとに右回り・左回り)
//   3 attract … 画面の中をゆっくり動く1点へ引き寄せられる
//   4 burst   … キックごとに画面の中央から外へはじかれ、だんだん遅くなる(ドラムが届かないときは拍ごと)
//   5 pulse   … 画面の中央に集まり、ドラムに合わせて外へ散らばって、すぐ中央へ戻る(キックで大きく、スネアで中くらい)。
//               粒ごとに「散らばる遠さ」が違い、ゆっくり回る。
//               ドラムが届かないとき(hit() が来ないとき)は、音の大きさ(ctx.level())に合わせる。それも分からなければ拍ごと
//
// ドラム: ホストが hit(name, vel, count) で知らせてくる(発音と同じタイミング)。キックとスネアに反応する。
// どのパターンでも、粒が一瞬大きくなって戻る。そのうえでパターンごとに:
//   bounce … キックで一瞬速くなる(すぐ元の速さへ戻る)。スネアで向きが少し変わる
//   gravity… キックで一斉に跳ね上がる。スネアで小さく跳ねる
//   swirl  … キックで速くなり、回る向きが入れ替わる。スネアで向きが少し変わる
//   attract… 引き寄せる点からはじき出され、また引き寄せられる
//   burst  … キックで中央からはじかれる
//   pulse  … キック・スネアで一気に散らばり、すぐ中央へ戻る
// DRUM_HOLD_SEC 秒 hit が来なければ、ドラムが届かない(またはドラムの無い曲)とみなして、拍で同じように反応する
// (pulse だけは音の大きさ、それも分からなければ拍)。
// パターンを切り替えても粒の位置はそのまま(速さだけ、そのパターンに合うように直す)。
//
// 色(ノブ2): 0で白。回すと色がつき、色相が一周する。粒はどれも白で描いておき、粒を入れたContainerの
// tint で色を掛ける(Pixi v8 の tint は子に引き継がれるので、粒ごとに変えなくてよい。フィルタも要らない)。
//
// ノブ3(番号2) は、ホストの決まった働き(透明度)のまま。
// ノブ4(番号3) speed    … スピード。ホストの決まった働き(127で約3.9倍)より激しくするため差し替え:
//                          64で等速、0で1/8倍、127で約8倍(SPEED_OCTAVES)。VFXの中で update(dt) の dt に掛ける
// VFXの書き方は sample.mjs を参照。

import { Container, Graphics } from "../deps/pixi-v8-webworker.min.mjs";

const PARTICLE_MAX = 100;      // 粒の数の上限
const START_NUM = 12;          // start したときに出す粒の数
const ADD_NUM = 4;             // 拍ごとに足す粒の数
const SPAWN_STEPS = 4;         // 粒を足す間隔(曲の16分の数)。4で1拍ごと
const SPAWN_SEC = 0.5;         // tickが来ない間の、粒を足す間隔(秒)
const TICK_LOST_SEC = 1;       // この秒数 tick が来なければ、時間で足す
const R_MIN = 3;               // 粒の半径(画面の短い辺1000pxあたりのピクセル)
const R_MAX = 9;
const SPEED_MIN = 120;         // 粒の速さ(画面の短い辺1000pxあたりのピクセル/秒)
const SPEED_MAX = 360;
const GRAVITY = 900;           // gravity の重力の加速度(同上/秒²)
const SWIRL_MIN = 0.8;         // swirl の曲がる速さ(ラジアン/秒)
const SWIRL_MAX = 2.4;
const ATTRACT = 600;           // attract の引き寄せる強さ(同上/秒²)
const BURST = 900;             // burst の拍ではじく速さ(同上/秒)
const BURST_DRAG = 1.6;        // burst の減速(1秒あたり e^-x 倍)
const PULSE_R_MIN = 40;        // pulse の、静かなときの集まりの半径(画面の短い辺1000pxあたり)
const PULSE_R_MAX = 800;       // pulse の、一番大きい音のときに散らばる半径(同上)
const PULSE_LEVEL_SCALE = 2;   // 出力レベルに掛ける倍率(circleシーンの円と同じ。0.5で目一杯)
const PULSE_RELEASE = 1.2;     // 音が小さくなったときに戻る速さ(1秒あたりに下がる量)
const PULSE_BEAT_LV = 0.7;     // 音の大きさが分からないとき、拍で上げる量
const PULSE_SPRING = 70;       // 目標の位置へ引き戻す強さ
const PULSE_DAMP = 11;         // 揺れを抑える強さ(小さいほど、ぷるんと行き過ぎる)
const PULSE_KICK = 260;        // 拍で外へはじく速さ(大きい音のとき)
const DRUM_HOLD_SEC = 2;       // この秒数 hit が来なければ、ドラムが届いていないとみなす
const PULSE_DRUM_KICK = 0.55;  // pulse: キックで散らばる量 = これ + 残り×強さ(0〜1)
const PULSE_DRUM_SNARE = 0.35; // pulse: スネアで散らばる量 = これ + 0.35×強さ
const PULSE_DRUM_HOLD = 0.08;  // pulse: ドラムで開いた大きさを保つ時間(秒)。粒が外まで届くように
const PULSE_DRUM_DECAY = 12;   // pulse: そのあと中央へ戻る速さ(1秒あたり e^-x 倍。12で0.06秒に半分)
const PULSE_DRUM_SPRING = 900; // pulse: ドラムに合わせるときのばねの強さ(硬くして、開く・戻るに粒をぴったり付いていかせる)
const PULSE_DRUM_DAMP = 40;    // pulse: そのときの揺れを抑える強さ
const POP_SCALE = 1.5;         // ドラムで粒が大きくなる量(キック最大で 1+これ 倍)
const POP_DECAY = 10;          // 大きくなった粒が戻る速さ(1秒あたり e^-x 倍)
const BOOST = 3;               // bounce/swirl: キックで速くなる量(最大で 1+これ 倍)
const BOOST_RECOVER = 4;       // bounce/swirl: 元の速さへ戻る速さ(1秒あたり e^-x の割合で寄せる)
const SNARE_TURN = 0.9;        // bounce/swirl: スネアで向きが変わる大きさ(ラジアン、最大)
const GRAVITY_JUMP = 1100;     // gravity: キックで跳ね上がる速さ(画面の短い辺1000pxあたりのピクセル/秒)
const GRAVITY_VX_MAX = 400;    // gravity: 横向きの速さの上限(同上)
const ATTRACT_REPEL = 1400;    // attract: キックではじき出す速さ(同上)
const BEAT_VEL = 0.7;          // ドラムが届かないとき、拍をこの強さのキックとして扱う
const PATTERNS = ["bounce", "gravity", "swirl", "attract", "burst", "pulse"];

const SPEED_OCTAVES = 3;       // スピードのノブ: 64から端まで回したときに、2の何乗倍まで変わるか(3で1/8倍〜8倍)

const rand = (min, max) => min + (Math.random() * (max - min));

// 色相(0〜1)・彩度(0〜1)から 0xRRGGBB (明るさはいつも最大)
function hsv(h, s){
  let f = (n) => {
    let k = (n + (h * 6)) % 6;
    return 1 - (s * Math.max(0, Math.min(k, 4 - k, 1)));
  };
  return (Math.round(f(5) * 255) << 16) | (Math.round(f(3) * 255) << 8) | Math.round(f(1) * 255);
}

export default class ParticlesVfx {
  static knobs = {
    0: {name: "pattern", initial: 0},   // 動きのパターン
    1: {name: "color", initial: 0},     // 色(0で白)
    3: {name: "speed", initial: 64}     // スピード(ホストの決まった働きより激しく)
  };
  constructor(ctx){
    this.ctx = ctx;
    this.container = new Container();
    this.w = ctx.width;
    this.h = ctx.height;
    this.unit = 1;
    this.pool = [];          // 粒のGraphics(使い回す。PARTICLE_MAX 個まで作る)
    this.parts = [];         // 出ている粒 [{g, x, y, vx, vy, r, speed, spin}]
    this.pattern = 0;
    this.t = 0;
    this.spawnT = 0;
    this.tickT = null;
    this.tickCount = 0;
    this.attractor = {x: 0, y: 0};
    this.speed = 1;          // スピードのノブ
    this.lv = 0;             // pulse の散らばり具合(0〜1)。音が大きくなるとすぐ上がり、ゆっくり下がる
    this.drumT = null;       // 最後にドラムの hit が来た時刻(実時間の秒)
    this.hitT = -1;          // pulse: 最後にドラムで開いた時刻(VFXの時間)
    this.pop = 0;            // ドラムで粒が大きくなっている量(0〜1)
  }
  async init(){
    this.resize(this.ctx.width, this.ctx.height);
  }
  setKnob(index, value){
    if(index == 0){
      let p = Math.min(PATTERNS.length - 1, Math.floor((value / 128) * PATTERNS.length));
      if(p != this.pattern){
        this.pattern = p;
        this._enterPattern();
      }
    }else if(index == 1){
      // 0で白。16までで色がつききり、そのあとは色相が一周する
      this.container.tint = (value == 0)? 0xFFFFFF : hsv(value / 128, Math.min(1, value / 16));
    }else if(index == 3){
      this.speed = Math.pow(2, ((value - 64) / 64) * SPEED_OCTAVES);
    }
  }
  start(){
    this.t = 0;
    this.tickT = null;
    this.tickCount = 0;
    this.spawnT = SPAWN_SEC;
    this.pattern = 0;
    this.lv = 0;
    this.drumT = null;
    this.pop = 0;
    this.container.tint = 0xFFFFFF;
    for(let p of this.parts){
      p.g.visible = false;
      this.pool.push(p.g);
    }
    this.parts = [];
    this._spawn(START_NUM);
    this.update(0);
  }
  stop(){
  }
  tick(step, count){
    this.tickT = this.t;
    for(let cnt = 0; cnt < count; cnt++){
      this.tickCount++;
      if(this.tickCount % SPAWN_STEPS != 0) continue;
      this._spawn(ADD_NUM);
      if(!this._drums()) this._beatReact();   // ドラムが届いていないときは拍で動かす(届いているときは hit() で動かす)
    }
  }
  // ドラムが届いていないときの拍での反応
  _beatReact(){
    if(PATTERNS[this.pattern] == "pulse"){
      this._pulseBeat();
    }else{
      this._react("kick", BEAT_VEL);
    }
  }
  // ドラムが届いているか
  _drums(){
    return (this.drumT != null) && ((performance.now() / 1000) - this.drumT < DRUM_HOLD_SEC);
  }
  // ドラムが鳴ったとき(ホストが update の直前に呼ぶ)
  hit(name, vel, count){
    if((name != "kick") && (name != "snare")) return;
    this.drumT = performance.now() / 1000;
    this._react(name, Math.min(1, Math.max(0, vel)));
  }
  // キック・スネアへの反応(v=強さ0〜1)。ドラムが届かないときは拍をキックとして呼ぶ
  _react(name, v){
    let kick = (name == "kick");
    let amount = kick? PULSE_DRUM_KICK + ((1 - PULSE_DRUM_KICK) * v) : PULSE_DRUM_SNARE + (0.35 * v);
    this.pop = Math.max(this.pop, kick? amount : amount * 0.7);
    let pat = PATTERNS[this.pattern];
    for(let p of this.parts){
      if((pat == "bounce") || (pat == "swirl")){
        if(kick){
          let cur = Math.max(1, Math.hypot(p.vx, p.vy));
          let k = (p.speed * (1 + (BOOST * amount))) / cur;
          p.vx *= k;
          p.vy *= k;
          if(pat == "swirl") p.spin = -p.spin;
        }else{
          this._turn(p, rand(-SNARE_TURN, SNARE_TURN) * amount);
        }
      }else if(pat == "gravity"){
        // 上向きの速さを「少なくともこれだけ」にする(足していくと、跳ねるたびに勢いがたまって暴れる)
        p.vy = Math.min(p.vy, -GRAVITY_JUMP * amount * rand(0.6, 1) * (kick? 1 : 0.5));
        p.vx = Math.max(-GRAVITY_VX_MAX, Math.min(GRAVITY_VX_MAX, p.vx + (rand(-200, 200) * amount)));
      }else if(pat == "attract"){
        if(kick){
          let dx = p.x - this.attractor.x;
          let dy = p.y - this.attractor.y;
          let d = Math.hypot(dx, dy);
          let a = (d > 1)? Math.atan2(dy, dx) : rand(0, Math.PI * 2);
          let s = ATTRACT_REPEL * amount * rand(0.6, 1);
          p.vx += Math.cos(a) * s;
          p.vy += Math.sin(a) * s;
        }else{
          this._turn(p, rand(-SNARE_TURN, SNARE_TURN) * amount);
        }
      }
    }
    if(pat == "burst"){
      if(kick) this._burst();
    }else if(pat == "pulse"){
      if(amount >= this.lv){
        this.lv = amount;   // 一気に開く(粒は硬いばねで付いていく)
        this.hitT = this.t;
      }
    }
  }
  // 速度の向きを回す
  _turn(p, a){
    let c = Math.cos(a);
    let s = Math.sin(a);
    let vx = (p.vx * c) - (p.vy * s);
    p.vy = (p.vx * s) + (p.vy * c);
    p.vx = vx;
  }
  // pulse: 拍で外へはじく(音が大きいほど強く)。音の大きさが分からないときは、ここで散らばり具合を上げる
  _pulseBeat(){
    if(this.ctx.level() == null) this.lv = Math.max(this.lv, PULSE_BEAT_LV);
    for(let p of this.parts){
      let d = Math.hypot(p.x, p.y);
      let a = (d > 1)? Math.atan2(p.y, p.x) : p.ang;
      let s = PULSE_KICK * this.lv * p.reach;
      p.vx += Math.cos(a) * s;
      p.vy += Math.sin(a) * s;
    }
  }
  // 粒を足す。画面の中のランダムな1点から、ばらばらの向きへ飛ばす
  _spawn(num){
    let ox = rand(-0.4, 0.4) * this.w;
    let oy = rand(-0.4, 0.4) * this.h;
    for(let cnt = 0; cnt < num; cnt++){
      if(this.parts.length >= PARTICLE_MAX) return;
      let g = this.pool.pop();
      if(g == undefined){
        g = new Graphics();
        this.container.addChild(g);
      }
      let r = rand(R_MIN, R_MAX);
      g.clear();
      g.circle(0, 0, r * this.unit).fill({color: 0xFFFFFF});   // 白で描く(色は container.tint で掛ける)
      g.visible = true;
      let a = rand(0, Math.PI * 2);
      let speed = rand(SPEED_MIN, SPEED_MAX);
      this.parts.push({
        g: g, x: ox, y: oy, r: r, speed: speed,
        vx: Math.cos(a) * speed, vy: Math.sin(a) * speed,     // 速度は「画面の短い辺1000pxあたり」の単位で持つ
        spin: rand(SWIRL_MIN, SWIRL_MAX) * ((Math.random() < 0.5)? 1 : -1),
        ang: a, reach: rand(0.25, 1)   // pulse: 中央から見た向きと、散らばる遠さ(0〜1)
      });
    }
  }
  // パターンに入ったときに速さを直す
  _enterPattern(){
    let name = PATTERNS[this.pattern];
    if(name == "burst") this._burst();
    if(name == "gravity"){
      // 弾む高さがばらばらになるよう、上向きの速さを振り直す
      for(let p of this.parts) p.vy = -rand(0.3, 1) * Math.sqrt(2 * GRAVITY * (this.h / this.unit) * 0.8);
    }
  }
  // 画面の中央から外へはじく
  _burst(){
    for(let p of this.parts){
      let d = Math.hypot(p.x, p.y);
      let a = (d > 1)? Math.atan2(p.y, p.x) : rand(0, Math.PI * 2);
      let s = BURST * rand(0.6, 1.2);
      p.vx = Math.cos(a) * s;
      p.vy = Math.sin(a) * s;
    }
  }
  update(dt){
    dt *= this.speed;
    this.t += dt;
    // tick が来ていない間は時間で足す
    if((this.tickT == null) || (this.t - this.tickT > TICK_LOST_SEC)){
      if(this.t >= this.spawnT){
        this._spawn(ADD_NUM);
        if(!this._drums()) this._beatReact();
        this.spawnT = this.t + SPAWN_SEC;
      }
    }else{
      this.spawnT = this.t + SPAWN_SEC;
    }
    let name = PATTERNS[this.pattern];
    let u = this.unit;
    if(name == "pulse"){
      // 散らばり具合: 音が大きくなったらすぐ上げ、小さくなったらゆっくり下げる
      let level = this.ctx.level();
      let target = (level == null)? 0 : Math.min(1, level * PULSE_LEVEL_SCALE);
      if(this._drums()){
        if(this.t - this.hitT > PULSE_DRUM_HOLD) this.lv *= Math.exp(-PULSE_DRUM_DECAY * dt);   // 少し保ってから、すぐ中央へ戻る
      }else{
        this.lv = (target > this.lv)? target : Math.max(target, this.lv - (PULSE_RELEASE * dt));
      }
    }
    // ドラムで大きくなった粒を戻す
    this.pop *= Math.exp(-POP_DECAY * dt);
    let size = 1 + (POP_SCALE * this.pop);
    // 引き寄せる点: 画面の中をゆっくり8の字に動く
    this.attractor.x = Math.sin(this.t * 0.37) * this.w * 0.3;
    this.attractor.y = Math.sin(this.t * 0.74) * this.h * 0.3;
    for(let p of this.parts){
      if(name == "bounce"){
        this._keepSpeed(p, p.speed, dt);
      }else if(name == "gravity"){
        p.vy += GRAVITY * dt;
      }else if(name == "swirl"){
        let c = Math.cos(p.spin * dt);
        let s = Math.sin(p.spin * dt);
        let vx = (p.vx * c) - (p.vy * s);
        p.vy = (p.vx * s) + (p.vy * c);
        p.vx = vx;
        this._keepSpeed(p, p.speed, dt);
      }else if(name == "attract"){
        let dx = this.attractor.x - p.x;
        let dy = this.attractor.y - p.y;
        let d = Math.max(1, Math.hypot(dx, dy));
        p.vx += (dx / d) * ATTRACT * dt;
        p.vy += (dy / d) * ATTRACT * dt;
        let v = Math.hypot(p.vx, p.vy) * u;
        let cap = p.speed * (2 + (6 * this.pop)) * u;   // はじき出された直後は速くてよい
        if(v > cap){
          p.vx *= cap / v;
          p.vy *= cap / v;
        }
      }else if(name == "burst"){
        let k = Math.exp(-BURST_DRAG * dt);
        p.vx *= k;
        p.vy *= k;
      }
      if(name == "pulse"){
        this._pulseMove(p, dt);
      }else{
        p.x += p.vx * u * dt;
        p.y += p.vy * u * dt;
      }
      this._bounce(p);
      p.g.position.set(p.x, p.y);
      p.g.scale.set(size);
    }
  }
  // pulse: 中央を回りながら、散らばり具合に応じた半径の位置へばねで引き寄せる(座標は1000pxあたりの単位で計算)。
  // ばねは1フレームの時間が長いと暴れる(スピードのノブを上げたときなど)ので、1/60秒以下に刻んで進める
  _pulseMove(p, dt){
    let u = this.unit;
    let drums = this._drums();
    let k = drums? PULSE_DRUM_SPRING : PULSE_SPRING;
    let damp = drums? PULSE_DRUM_DAMP : PULSE_DAMP;
    let n = Math.max(1, Math.ceil(dt * 60));
    let h = dt / n;
    p.ang += p.spin * 0.15 * dt;
    let r = PULSE_R_MIN + (p.reach * this.lv * (PULSE_R_MAX - PULSE_R_MIN));
    let tx = Math.cos(p.ang) * r;
    let ty = Math.sin(p.ang) * r;
    let x = p.x / u;
    let y = p.y / u;
    for(let cnt = 0; cnt < n; cnt++){
      p.vx += (((tx - x) * k) - (p.vx * damp)) * h;
      p.vy += (((ty - y) * k) - (p.vy * damp)) * h;
      x += p.vx * h;
      y += p.vy * h;
    }
    p.x = x * u;
    p.y = y * u;
  }
  // 速さを決まった値へ寄せる(向きはそのまま)。他のパターンから来たときに、徐々に元の速さへ戻る
  _keepSpeed(p, speed, dt){
    let v = Math.hypot(p.vx, p.vy);
    if(v < 1){
      let a = rand(0, Math.PI * 2);
      p.vx = Math.cos(a) * speed;
      p.vy = Math.sin(a) * speed;
      return;
    }
    let k = (v + ((speed - v) * (1 - Math.exp(-BOOST_RECOVER * dt)))) / v;
    p.vx *= k;
    p.vy *= k;
  }
  // 画面の端で跳ね返る
  _bounce(p){
    let r = p.r * this.unit;
    let left = (-this.w / 2) + r;
    let right = (this.w / 2) - r;
    let top = (-this.h / 2) + r;
    let bottom = (this.h / 2) - r;
    if(p.x < left){
      p.x = left;
      p.vx = Math.abs(p.vx);
    }else if(p.x > right){
      p.x = right;
      p.vx = -Math.abs(p.vx);
    }
    if(p.y < top){
      p.y = top;
      p.vy = Math.abs(p.vy);
    }else if(p.y > bottom){
      p.y = bottom;
      p.vy = -Math.abs(p.vy);
    }
  }
  resize(w, h){
    this.w = w;
    this.h = h;
    let unit = Math.min(w, h) / 1000;
    if(unit != this.unit){
      // 粒の大きさを描き直す
      this.unit = unit;
      for(let p of this.parts){
        p.g.clear();
        p.g.circle(0, 0, p.r * unit).fill({color: 0xFFFFFF});
      }
    }
    for(let p of this.parts) this._bounce(p);
  }
}
