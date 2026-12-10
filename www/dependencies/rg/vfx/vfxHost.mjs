// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/vfx/vfxHost.mjs) for umakamon2. Not modified.

// vfxHost.mjs
//
// VFXをPixiの画面に載せる側(workerの中で動く)。メインスレッドの vfxController.mjs から
// {type:"vfx", cmd:...} のメッセージを受けて、VFXの読み込み・開始・停止・パラメータの反映を行う。
// シーン(カレイドスコープ/circle)のworkerがそれぞれ1つ持ち、シーンの絵の一番上のレイヤーに描く。
//
// 使い方(worker側):
//   import VfxHost from "../vfx/vfxHost.mjs";
//   vfxHost = new VfxHost(app, {width, height, baseURL, post: (m) => self.postMessage(m), layers});
//   vfxHost.layerActive(name);   // シーンのレイヤーを動かして(描いて)よいか
//   vfxHost.layerSpeed(name);    // シーンのレイヤーのスピードの倍率
//   vfxHost.layerScale(name);    // シーンのレイヤーの中身の大きさの倍率(objectScale のレイヤー)
//   vfxHost.update(step, level, sab);   // 毎フレーム。step=曲の16分カウンタ、level=出力レベル(SABの[1]/1000)、
//                                       // sab=拍時計のSAB(Int32Array)。ドラムを鳴らした回数を読む。どれも分かるときだけ
//   vfxHost.resize(w, h);
//   vfxHost.handle(data);    // {type:"vfx"} のメッセージ
//
// 再生(play): start から、stop のあとのフェードアウトが終わるまでを1回の再生と呼ぶ。
//   start … 新しい再生を始める。その番号で stop されていない再生が残っていれば、それは stop されたものとして扱う。
//   stop  … すぐには消さず、VFX_FADE_SEC 秒かけて透明にしてから消す。その間もアニメーションは動き続ける。
// フェードアウト中にもう一度 start すると、消えていく前の再生に新しい再生が重なる。こうして同じ番号のVFXを
// いくつも同時に出せる。数は1つの番号につき VFX_INSTANCE_MAX まで。それを超えるときは、その番号の
// 一番古い再生をすぐに消す。
// ただし VFXのクラスに static singleton = true を書くと、重ねない: start のたびに、その番号の前の再生(フェードアウト中のものも)を
// すぐに消してから始める(例: ripple.mjs、news.mjs)。読み込みが済む前の start では、まだクラスが分からないので重なることがある。
//   clear … すべての再生を、フェードアウトなしですぐに消す(曲が止まったとき)。
//
// 再生ごとに、VFXのクラスのインスタンスと外側のContainer(holder)を1組使う。インスタンスは足りなくなった
// ときに作り、再生が終わったら次の再生で使い回す(1つの番号につき最大 VFX_INSTANCE_MAX 個、捨てない)。
// 大きさ・回転・透明度はholderに掛け、スピードは update() に渡す時間に掛ける。VFX側はこれらを意識しなくてよい。
// これらのパラメータは再生ごとのもので、start のたびに初期値から始まる。params が届いたときに変わるのは、
// その番号の stop されていない再生だけ。フェードアウト中の再生は、stop されたときの値のまま消えていく。
// ノブの働きは、VFXごとに差し替えられる。VFXのクラスに static knobs = {ノブの番号: {name, initial}} を書くと、
// そのノブはホストの決まった働きをやめて、値(0〜127)がそのままVFXの setKnob(index, value) に届く。
// 書かれていないノブは今までどおり。差し替えたノブも再生ごとのもので、start のたびに initial から始まる。
// ランダムパン: start のたびと、回転のノブを回すたびに、向きと距離(panUnit、x/yとも-1〜1)が届く。holderの位置は
// 「出る位置 + panUnit × 画面の半分 × pan」で、pan(0〜1)が大きいほど外側へ散らばる。
// 出る位置はふつうは画面の中央。VFXのクラスに static randomPosition = true を書くと、start のたびに
// 画面内のランダムな位置になる(端から RANDOM_POS_MARGIN だけ内側。乱数はメインスレッドから pos として届く)。
// パンで画面の外へ出そうなときは、中心が画面の中に収まるように止める。
//
// シーンのレイヤーが対象のVFX: VFXのクラスに static layer = "名前" を書くと、そのVFXは自分では描かず、シーンが
// 描いているレイヤー(opts.layers[名前].container)を操作する。大きさ・回転・ランダムパンは holder ではなくその
// Containerに掛ける(画面の中央が軸)。レイヤーが無いworker(カレイドスコープの "fish" など)では何もしない。
// opts.layers = {名前: {container, fade, shade, idleBright, hideIdle, onShow, objectScale}}
//   fade: "revert" … フェードアウトは「元の見た目へ戻っていく」。再生が重なったら効き目を掛け合わせる
//                    (大きさ・明るさは掛け算、回転・パンは足し算。どれもフェードの進み具合で元へ戻す)。
//                    shade: true なら、Containerのすぐ上に黒い板を重ね、VFXの brightness(0〜1、0で真っ黒)を濃さにする。
//                    idleBright: 再生が無いときの明るさ(1=そのまま(既定)、0=真っ黒)。0のときは、フェードアウトで黒へ戻り、
//                    明るさは再生ごとの(brightness × フェード)の一番大きいものになる。真っ黒の間は Container を
//                    renderable=false にして描かない(visible はシーンが表示の切り替えに使っているので触らない)
//         "alpha"  … ふつうのVFXと同じ。透明度のノブとフェードアウトをContainerの透明度に掛ける。
//                    大きさ・回転・パン・スピードは一番新しい再生の値。スピードはシーンが layerSpeed() で読む
//   objectScale: true … 大きさのノブで Container を拡大しない(位置が外へ広がってしまうため)。倍率は layerScale() で
//                    シーンに渡し、シーンが中身(魚・円)の1つずつの大きさに掛ける。位置はそのまま
//   hideIdle: true … 再生が無い間はレイヤーを隠す(?live のとき、魚や円をスイッチで出すため)。
//                    隠れている間、シーンは layerActive() で動かすのを止める。onShow() は隠れていたのが出るときに呼ぶ
//
// 画面全体のフィルタ: VFXのインスタンスが stageFilter(Pixiのフィルタ。無ければ null)を持つと、ホストはそれを
// 画面全体(シーンのstage。シーンの絵とVFXの両方)に掛ける。シーンのworkerは毎フレーム applyStageFilters(target, base) を呼び、
// シーン自身が掛けているフィルタ(base)の後ろにVFXのフィルタを足して target.filters にする(変わったときだけ入れ替える)。
// 効き目の強さ(フェード)はVFXがフィルタの側で持つ。効かせないときは stageFilter を null にする(全画面の処理を省くため)。
// 例: mono.mjs(モノクロ)
//
// 下へのフィルタ: VFXのインスタンスが underFilter(Pixiのフィルタ。無ければ null)を持つと、ホストはそれを「そのVFXより下にあるもの」
// (シーンの絵と、それより前に始めて下に重なっているVFX)だけに掛ける。後から始めて上に重なったVFXには掛からない。例: ripple.mjs(水紋)
// しくみ: ホストは生成のときに stage の中身(シーンの絵)をまとめて root(Container)へ移し、stage = [root, top] にする。
// VFXのレイヤー(layer)は root の一番上。下へのフィルタは root に掛け、下へのフィルタを持つ一番上の再生より上の holder は、
// 毎フレーム top へ移す(applyStageFilters で。並びはそのまま)。重なり順を変えるときは、いったん layer へ戻してから変える。
// 下へのフィルタを持つ再生が2つ以上あるときは、どれも root に掛ける(一番上のものより下が対象。間の段は区別しない)。
// 画面全体のフィルタ(stageFilter)とシーンのフィルタ(base)は、これまでどおり stage(root と top の両方)に掛ける。
// ホストを作った後に stage へ足したものは top より上になる(シーンのworkerは、ホストを作る前に stage へ足しておくこと)。
//
// 重なり順: holderは1つのレイヤー(this.layer)の子で(下へのフィルタがあるときは、その上の分だけ this.top の子)、
// 子の並びの後ろにあるものほど手前に描かれる。top の子はいつも layer の子より手前。
// 重なり順は固定せず、start() のたびにそのholderを並びの最後へ移すので、後から始めたものが上に重なる。
// 並べ替えは Container.setChildIndex() で行う(同じ親の中で順番が変わるだけ)。
// toFront() / toBack() で、その番号の再生をまとめて一番手前 / 一番奥へ移すこともできる。

import { Container, Graphics } from "../deps/pixi-v8-webworker.min.mjs";
import { VFX_FADE_SEC, VFX_INSTANCE_MAX } from "./vfxList.mjs";

const DEB = false;
// ドラム: 拍時計のSABの[2]〜[5]が鳴らした回数、[6]〜[9]が最後の強さ(×1000)。並びは player.mjs の DRUM_HIT_KINDS と同じ
const DRUM_HIT_KINDS = ["kick", "snare", "hat", "other"];
const STEP_JUMP_MAX = 16;   // 1回の update で、曲の16分がこれより多く進んでいたら飛んだとみなし、1つ進んだものとして扱う
                            // (止まっていたworkerが動き出したときなどに、溜まった分をまとめて tick しないように)
const DT_MAX = 0.1;   // 1フレームで進める時間の上限(秒)。止まっていた後に一気に進まないようにする
const RANDOM_POS_MARGIN = 0.1;   // ランダムな位置の、画面の端からの余白(幅・高さに対する割合)。大きいほど中央寄り。VFXが端で切れてもよい

const defaultParams = () => ({scale: 1, rotation: 0, alpha: 1, speed: 1, pan: 0});

export default class VfxHost {
  constructor(app, opts){
    this.app = app;
    this.width = opts.width;
    this.height = opts.height;
    this.baseURL = opts.baseURL || "";
    this.post = opts.post || (() => {});
    this.now = opts.now || (() => performance.now());   // 時刻(ミリ秒)。フェードアウトはこの時計で進む
    // stage = [root(シーンの絵 + VFXのレイヤー。下へのフィルタはここに掛ける), top(下へのフィルタより上のVFX)]
    this.root = new Container();
    for(let child of [...app.stage.children]) this.root.addChild(child);   // 並びはそのまま
    app.stage.addChild(this.root);
    this.layer = new Container();   // シーンの絵より上に置く(rootの一番上)
    this.root.addChild(this.layer);
    this.top = new Container();     // 下へのフィルタを持つ再生より上の holder(applyStageFilters で移す)
    this.underLast = [];            // root に最後に掛けた下へのフィルタの並び
    app.stage.addChild(this.top);
    this.slots = new Map();         // 番号 → {mod, units: [{vfx, holder, play}], making} (読み込めたものだけ)
    this.plays = new Map();         // 番号 → [再生...] 始めた順(古いものが先)。読み込みの前後を通して持つ
    this.seq = 0;                   // 再生を始めた順の通し番号
    this.data = new Map();          // 番号 → アプリから届いたデータ(setData)
    this.lastStep = null;           // 最後に見た曲の16分カウンタ
    this.lastMs = null;
    this.level = null;              // 出力レベル(音の大きさ)。分からなければ null。VFXは ctx.level() で読む
    this.hitLast = null;            // 前のフレームで読んだドラムの回数
    this.stageLast = new Map();     // 画面全体のフィルタ: target → 最後に掛けたフィルタの並び
    // シーンのレイヤー(名前 → 状態)
    this.layers = new Map();
    let defs = opts.layers || {};
    for(let name in defs){
      let d = defs[name];
      if((d == undefined) || (d.container == undefined)) continue;
      let layer = {
        name: name, container: d.container, fade: (d.fade == "revert")? "revert" : "alpha",
        hideIdle: !!d.hideIdle, onShow: d.onShow || null,
        idleBright: (d.idleBright === 0)? 0 : 1,
        objectScale: !!d.objectScale,
        scale: 1,                   // objectScale のときの、中身の大きさの倍率
        shade: null,
        touched: false,             // Containerを変えたことがあるか(元へ戻すのが済むまで true)
        active: !d.hideIdle,        // 出ているか(hideIdle でなければいつも true)
        speed: 1
      };
      if(layer.hideIdle) layer.container.visible = false;
      if(d.shade && (layer.container.parent != null)){
        layer.shade = new Graphics();
        layer.shade.visible = false;
        layer.container.parent.addChildAt(layer.shade, layer.container.parent.getChildIndex(layer.container) + 1);
      }
      this.layers.set(name, layer);
    }
    this._drawShades();
    this._applyLayers(this.now());   // 再生が無いときの見た目(idleBright=0なら真っ黒)にしておく
  }
  _drawShades(){
    for(let [, layer] of this.layers){
      if(layer.shade == null) continue;
      layer.shade.clear();
      layer.shade.rect(-2, -2, this.width + 4, this.height + 4).fill({color: 0x000000});
    }
  }
  // そのVFXが操作するシーンのレイヤーの名前(static layer)。ふつうのVFXは null
  _layerName(number){
    let slot = this.slots.get(number);
    let name = (slot != undefined)? slot.mod.default.layer : undefined;
    return (typeof name == "string")? name : null;
  }
  // シーンのレイヤーを動かして(描いて)よいか。hideIdle のレイヤーは、再生がある間だけ true
  layerActive(name){
    let layer = this.layers.get(name);
    return (layer == undefined) || layer.active;
  }
  // シーンのレイヤーのスピードの倍率(スピードのノブ)
  layerSpeed(name){
    let layer = this.layers.get(name);
    return (layer == undefined)? 1 : layer.speed;
  }
  // シーンのレイヤーの中身の大きさの倍率(大きさのノブ。objectScale のレイヤーだけ。ほかは1)
  layerScale(name){
    let layer = this.layers.get(name);
    return (layer == undefined)? 1 : layer.scale;
  }
  // シーンのレイヤーを操作するVFXの効き目をまとめて、レイヤーへ反映する
  _applyLayers(now){
    if(this.layers.size == 0) return;
    let found = new Map();   // レイヤーの名前 → [再生...]
    for(let [number, list] of this.plays){
      let name = this._layerName(number);
      if((name == null) || !this.layers.has(name)) continue;
      for(let play of list){
        if(play.unit == null) continue;
        if(!found.has(name)) found.set(name, []);
        found.get(name).push(play);
      }
    }
    for(let [name, layer] of this.layers){
      let plays = found.get(name) || [];
      if(layer.fade == "revert"){
        this._applyRevert(layer, plays, now);
      }else{
        this._applyAlpha(layer, plays, now);
      }
    }
  }
  _setTransform(layer, scale, rotation, ox, oy){
    let c = layer.container;
    let cx = this.width / 2;
    let cy = this.height / 2;
    c.pivot.set(cx, cy);
    c.position.set(cx + (ox * this.width), cy + (oy * this.height));
    c.scale.set(scale);
    c.rotation = rotation;
  }
  // fade="revert": 全部の再生の効き目を掛け合わせる。フェードの進み具合で元へ戻す
  _applyRevert(layer, plays, now){
    if((plays.length == 0) && !layer.touched && (layer.idleBright == 1)) return;   // 触っていないものは変えない
    let scale = 1;
    let rotation = 0;
    let ox = 0;
    let oy = 0;
    let bright = layer.idleBright;
    for(let play of plays){
      let f = this._fade(play, now);
      let p = play.params;
      let b = Number.isFinite(play.unit.vfx.brightness)? Math.min(1, Math.max(0, play.unit.vfx.brightness)) : 1;
      scale *= 1 + ((p.scale - 1) * f);
      rotation += p.rotation * f;
      ox += play.panUnit.x * p.pan * 0.5 * f;
      oy += play.panUnit.y * p.pan * 0.5 * f;
      if(layer.idleBright == 1){
        bright *= 1 + ((b - 1) * f);    // そのままの明るさから、掛け合わせて暗くする
      }else{
        bright = Math.max(bright, b * f);   // 真っ黒から、一番明るいものまで明るくする
      }
    }
    layer.touched = (plays.length > 0);
    this._setTransform(layer, scale, rotation, ox, oy);
    if(layer.shade != null){
      layer.shade.alpha = 1 - bright;
      layer.shade.visible = (bright < 1);
      layer.container.renderable = (bright > 0);   // 真っ黒の間は描かない(負荷を減らす)
    }
  }
  // fade="alpha": 透明度は再生ごとの(透明度のノブ × フェード)の一番大きいもの。ほかは一番新しい再生の値
  _applyAlpha(layer, plays, now){
    if(plays.length == 0){
      layer.speed = 1;
      layer.scale = 1;
      if(layer.hideIdle){
        layer.active = false;
        layer.container.visible = false;
      }
      if(layer.touched){
        layer.touched = false;
        this._setTransform(layer, 1, 0, 0, 0);
        layer.container.alpha = 1;
      }
      return;
    }
    let newest = plays[0];
    let alpha = 0;
    for(let play of plays){
      if(play.seq > newest.seq) newest = play;
      alpha = Math.max(alpha, play.params.alpha * this._fade(play, now));
    }
    let p = newest.params;
    layer.touched = true;
    // objectScale のレイヤーは Container を拡大せず、倍率をシーンに渡す(シーンが中身の大きさに掛ける)
    layer.scale = layer.objectScale? p.scale : 1;
    this._setTransform(layer, layer.objectScale? 1 : p.scale, p.rotation, newest.panUnit.x * p.pan * 0.5, newest.panUnit.y * p.pan * 0.5);
    layer.container.alpha = alpha;
    layer.speed = p.speed;
    layer.container.visible = true;
    if(!layer.active){
      layer.active = true;
      if(layer.onShow != null) layer.onShow();
    }
  }
  // その番号の再生の並び(始めた順)
  _plays(number){
    let list = this.plays.get(number);
    if(list == undefined){
      list = [];
      this.plays.set(number, list);
    }
    return list;
  }
  // その番号の、まだ stop されていない再生。無ければ undefined
  _current(number){
    let list = this._plays(number);
    let play = list[list.length - 1];
    return ((play != undefined) && (play.releaseMs == null))? play : undefined;
  }
  // VFXのインスタンスとholderを1組作る
  async _make(number){
    let slot = this.slots.get(number);
    let vfx = new slot.mod.default({
      app: this.app, width: this.width, height: this.height, baseURL: this.baseURL, number: number,
      level: () => this.level
    });
    await vfx.init();
    let holder = new Container();
    holder.visible = false;
    holder.addChild(vfx.container);
    this.layer.addChild(holder);
    slot.units.push({vfx: vfx, holder: holder, play: null});
    if(this.data.has(number) && (typeof vfx.setData == "function")) vfx.setData(this.data.get(number));
    if(typeof vfx.resize == "function") vfx.resize(this.width, this.height);   // 作っている間に変わっていても合うように
  }
  // list = {番号: ファイル名}。読み込めなかったものは飛ばして、結果をメインスレッドへ返す。
  async load(list){
    let loaded = [];
    let errors = [];
    let knobs = {};   // 番号 → {ノブの番号: {name, initial}} (VFXが自分で受けるノブ)
    for(let key in list){
      let number = Number(key);
      if(this.slots.has(number)) continue;
      try{
        let mod = await import(new URL(list[key], import.meta.url).href);
        this.slots.set(number, {mod: mod, units: [], making: 0});
        try{
          await this._make(number);   // 1つめはここで作っておく(初期化の失敗もここで分かる)
        }catch(e){
          this.slots.delete(number);
          throw e;
        }
        loaded.push(number);
        if(mod.default.knobs != undefined) knobs[number] = this._knobs(number);
        // 読み込みの前に届いていた再生を画面に出す
        for(let play of [...this._plays(number)]) this._attach(number, play);
      }catch(e){
        console.error("vfxHost: VFX " + number + " (" + list[key] + ") の読み込みに失敗: " + e);
        errors.push({number: number, file: list[key], error: String(e)});
      }
    }
    this.post({type: "vfx", event: "loaded", loaded: loaded, errors: errors, knobs: knobs});
  }
  // VFXが自分で受けるノブ: クラスの static knobs = {ノブの番号(0〜3): {name, initial(0〜127), keep}}。
  // 書かれていないノブは、ホストの決まった働き(大きさ・回転とパン・透明度・スピード)のまま。
  // keep: true のノブは、ホストの決まった働きもしたまま、値をVFXの setKnob() にも届ける
  _knobs(number){
    let slot = this.slots.get(number);
    let def = (slot != undefined)? slot.mod.default.knobs : undefined;
    let out = {};
    if((def == undefined) || (def == null)) return out;
    for(let index = 0; index < 4; index++){
      let k = def[index];
      if((k == undefined) || (k == null)) continue;
      let initial = Number.isFinite(k.initial)? Math.min(127, Math.max(0, Math.round(k.initial))) : 0;
      out[index] = {name: String(k.name || ""), initial: initial, keep: k.keep === true};
    }
    return out;
  }
  // VFXが自分で受けるノブの値(0〜127)を、その番号の stop されていない再生へ渡す
  setKnob(number, index, value){
    let play = this._current(number);
    if((play == undefined) || (this._knobs(number)[index] == undefined)) return;
    play.knobs[index] = value;
    if((play.unit != null) && (typeof play.unit.vfx.setKnob == "function")) play.unit.vfx.setKnob(index, value);
  }
  // 再生にインスタンスを割り当てて画面に出す。空きが無ければ作り、出来たところで出す
  _attach(number, play){
    let slot = this.slots.get(number);
    if((slot == undefined) || (play.unit != null) || play.ended) return;
    let unit = slot.units.find((u) => u.play == null);
    if(unit != undefined){
      this._show(play, unit);
      return;
    }
    if(play.making || (slot.units.length + slot.making >= VFX_INSTANCE_MAX)) return;
    play.making = true;
    slot.making++;
    this._make(number).catch((e) => {
      console.error("vfxHost: VFX " + number + " を増やせなかった: " + e);
    }).then(() => {
      slot.making--;
      play.making = false;
      // 待っている間に終わった再生もあるので、いま待っているものへ古い順に割り当てる
      for(let p of [...this._plays(number)]){
        if(slot.units.some((u) => u.play == null)) this._attach(number, p);
      }
    });
  }
  _show(play, unit){
    unit.play = play;
    play.unit = unit;
    // 後から始めたものを手前にする。インスタンスを待っている間に後の再生が先に出ていたら、それらをさらに手前へ
    play.base = this._base(play.number, play.pos);
    this._gather();
    let front = (holder) => holder.parent.setChildIndex(holder, holder.parent.children.length - 1);
    front(unit.holder);
    let later = [];
    for(let [, slot] of this.slots){
      for(let u of slot.units){
        if((u.play != null) && (u.play.seq > play.seq)) later.push(u);
      }
    }
    later.sort((x, y) => x.play.seq - y.play.seq);
    for(let u of later) front(u.holder);
    this._applyParams(play);
    unit.holder.visible = true;
    unit.vfx.start();
    // VFXが自分で受けるノブ: 再生ごとに初期値から。インスタンスを待っている間に回されていれば、その値
    if(typeof unit.vfx.setKnob == "function"){
      let knobs = this._knobs(play.number);
      for(let index in knobs){
        let v = play.knobs[index];
        unit.vfx.setKnob(Number(index), (v != undefined)? v : knobs[index].initial);
      }
    }
    if((play.releaseMs != null) && (typeof unit.vfx.release == "function")) unit.vfx.release();
  }
  // 再生を終える: 画面から消して、インスタンスを次の再生で使えるようにする
  // deferLayers: シーンのレイヤーへの反映をしない(呼んだ側が後でまとめて反映する)
  _end(number, play, deferLayers){
    let list = this._plays(number);
    let idx = list.indexOf(play);
    if(idx >= 0) list.splice(idx, 1);
    play.ended = true;
    let unit = play.unit;
    if(unit == null) return;
    unit.vfx.stop();
    unit.holder.visible = false;
    unit.play = null;
    play.unit = null;
    if(!deferLayers && (this._layerName(number) != null)) this._applyLayers(this.now());   // 残りの再生の効き目だけにする(無ければ元へ戻す)
  }
  // フェードアウトの進み具合(1=そのまま、0=消えた)
  _fade(play, now){
    if(play.releaseMs == null) return 1;
    return Math.max(0, 1 - ((now - play.releaseMs) / (VFX_FADE_SEC * 1000)));
  }
  _applyParams(play){
    let unit = play.unit;
    if(unit == null) return;
    let p = play.params;
    unit.holder.scale.set(p.scale);
    unit.holder.rotation = p.rotation;
    unit.holder.alpha = p.alpha * this._fade(play, this.now());
    let x = play.base.x + (play.panUnit.x * p.pan * 0.5);
    let y = play.base.y + (play.panUnit.y * p.pan * 0.5);
    if(play.base.random){
      // ランダムな位置にパンが足されても、中心は画面の中に収める
      x = Math.min(1, Math.max(0, x));
      y = Math.min(1, Math.max(0, y));
    }
    unit.holder.position.set(this.width * x, this.height * y);
  }
  // VFXではないContainer(シーンの絵の一部)を、VFXと同じ重なり順の決まりで一番手前へ出す。
  // 例: live-effects の顔と背景の線(onAttackIndex のたびに呼ぶ)。後から始めたVFXは、またその上に重なる。
  // 一度呼んだContainerは、それからVFXのレイヤー(layer)の子になる(下へのフィルタも、ほかのVFXと同じように掛かる)
  raise(list){
    this._gather();
    for(let c of list){
      if(c == null) continue;
      if(c.parent === this.layer){
        this.layer.setChildIndex(c, this.layer.children.length - 1);
      }else{
        this.layer.addChild(c);
      }
    }
  }
  // その番号の再生を一番手前へ / 一番奥へ移す(その番号の再生どうしの前後は変えない)
  toFront(number){
    this._gather();
    for(let play of this._plays(number)){
      if(play.unit != null) play.unit.holder.parent.setChildIndex(play.unit.holder, play.unit.holder.parent.children.length - 1);
    }
  }
  toBack(number){
    this._gather();
    let list = this._plays(number);
    for(let cnt = list.length - 1; cnt >= 0; cnt--){
      if(list[cnt].unit != null) list[cnt].unit.holder.parent.setChildIndex(list[cnt].unit.holder, 0);
    }
  }
  // いまの重なり順(奥→手前)。画面に出ている再生の番号(同じ番号がいくつも出ていれば、その数だけ並ぶ)
  order(){
    let out = [];
    for(let holder of [...this.layer.children, ...this.top.children]){
      for(let [number, slot] of this.slots){
        if(slot.units.some((u) => (u.holder === holder) && (u.play != null))) out.push(number);
      }
    }
    return out;
  }
  // VFXが画面全体に掛けるフィルタ(インスタンスの stageFilter)。出ている再生の、始めた順
  stageFilters(){
    let list = [];
    for(let [, slot] of this.slots){
      for(let u of slot.units){
        if((u.play != null) && (u.vfx.stageFilter != undefined) && (u.vfx.stageFilter != null)) list.push(u);
      }
    }
    list.sort((x, y) => x.play.seq - y.play.seq);
    return list.map((u) => u.vfx.stageFilter);
  }
  // top へ移していた holder を layer の最後へ戻す(並びはそのまま。top の子はみな layer の子より上なので、これで元の並びになる)
  _gather(){
    while(this.top.children.length > 0) this.layer.addChild(this.top.children[0]);
  }
  // 下へのフィルタ: 掛けるものを root に掛け、それを持つ一番上の holder より上の holder を top へ移す
  _applyUnder(){
    this._gather();
    let list = [];
    let topIdx = -1;
    let kids = this.layer.children;
    for(let [, slot] of this.slots){
      for(let u of slot.units){
        if((u.play == null) || (u.vfx.underFilter == undefined) || (u.vfx.underFilter == null)) continue;
        list.push(u);
        topIdx = Math.max(topIdx, kids.indexOf(u.holder));
      }
    }
    list.sort((x, y) => x.play.seq - y.play.seq);
    let filters = list.map((u) => u.vfx.underFilter);
    if(topIdx >= 0){
      let move = kids.slice(topIdx + 1);
      for(let holder of move) this.top.addChild(holder);
    }
    let last = this.underLast;
    if((last.length == filters.length) && last.every((f, i) => f === filters[i])) return;
    this.root.filters = filters;
    this.underLast = filters;
  }
  // target(シーンのstage)に、base(シーン自身のフィルタ)+ VFXの画面全体のフィルタ を掛ける。並びが変わったときだけ入れ替える。
  // 下へのフィルタ(underFilter)もここで反映する。シーンのworkerは毎フレーム(描く前に)呼ぶこと
  applyStageFilters(target, base){
    this._applyUnder();
    let list = base.concat(this.stageFilters());
    let last = this.stageLast.get(target);
    if((last != undefined) && (last.length == list.length) && last.every((f, i) => f === list[i])) return;
    target.filters = list;
    this.stageLast.set(target, list);
  }
  // その番号の再生の数(フェードアウト中のものも含む)
  count(number){
    return this._plays(number).length;
  }
  // 出る位置(x/yとも0〜1、画面の左上が0)。VFXのクラスに static randomPosition = true があれば
  // pos(0〜1)を余白の内側に縮めて使い、無ければ(または pos が無ければ)画面の中央
  _base(number, pos){
    let slot = this.slots.get(number);
    let random = (slot != undefined) && (slot.mod.default.randomPosition === true);
    if(!random || (pos == undefined)) return {x: 0.5, y: 0.5, random: false};
    let fit = (v) => RANDOM_POS_MARGIN + (Math.min(1, Math.max(0, v)) * (1 - (RANDOM_POS_MARGIN * 2)));
    return {x: fit(pos.x), y: fit(pos.y), random: true};
  }
  // pan = {x, y} (-1〜1)。ランダムパンの向きと距離。無ければ中央
  // pos = {x, y} (0〜1)。ランダムな位置(static randomPosition = true のVFXだけが使う)
  start(number, pan, pos){
    let list = this._plays(number);
    let slot = this.slots.get(number);
    let olds = ((slot != undefined) && slot.mod.default.singleton)? [...list] : [];   // 重ねないVFX: 前の再生(あとですぐに消す)
    this.stop(number);   // stop されていない再生が残っていれば、フェードアウトへ回す
    while(list.length >= VFX_INSTANCE_MAX) this._end(number, list[0]);   // 一番古いものをすぐに消す
    this.seq++;
    let play = {
      number: number,
      knobs: {},                     // VFXが自分で受けるノブの値(回されたものだけ)
      seq: this.seq,                 // 始めた順
      params: defaultParams(),       // パラメータは再生ごと: 前の再生の値は持ち越さない
      panUnit: (pan != undefined)? {x: pan.x, y: pan.y} : {x: 0, y: 0},
      pos: (pos != undefined)? {x: pos.x, y: pos.y} : undefined,   // 読み込みの前に届いた再生のため、届いた値を取っておく
      base: {x: 0.5, y: 0.5, random: false},                       // 出る位置(_show で決める)
      releaseMs: null,               // stop された時刻。null = まだ stop されていない
      unit: null, making: false, ended: false
    };
    list.push(play);
    // 重ねないVFX: 前の再生をすぐに消す。シーンのレイヤーへの反映は、新しい再生をインスタンスに付けてから1回だけ行う
    // (途中で再生が0になった状態を反映すると、魚・円のレイヤーが一度隠れて出し直しになるため)。
    // 前の再生のインスタンスが空くので、新しい再生はそれをすぐに使える
    for(let old of olds) this._end(number, old, true);
    this._attach(number, play);
    if((olds.length > 0) && (this._layerName(number) != null)) this._applyLayers(this.now());
  }
  // フェードアウトを始める(消えるのは VFX_FADE_SEC 秒後)
  stop(number){
    let play = this._current(number);
    if(play == undefined) return;
    play.releaseMs = this.now();
    if((play.unit != null) && (typeof play.unit.vfx.release == "function")) play.unit.vfx.release();
  }
  // すべての再生を、フェードアウトなしですぐに消す(フェードアウト中のものも)
  clear(){
    for(let [number, list] of this.plays){
      while(list.length > 0) this._end(number, list[0]);
    }
  }
  // params = {scale, rotation(ラジアン), alpha(0〜1), speed, pan(0〜1)} のうち変えるものだけ
  // pan = {x, y} があれば、ランダムパンの向きと距離も入れ替える
  // 変わるのは、その番号の stop されていない再生だけ
  setParams(number, params, pan){
    let play = this._current(number);
    if(play == undefined) return;
    Object.assign(play.params, params);
    if(pan != undefined) play.panUnit = {x: pan.x, y: pan.y};
    this._applyParams(play);
  }
  // アプリからVFXへ渡すデータ(ニュースの文など)。その番号のインスタンス全部に渡し、後から作るものにも渡す
  setData(number, data){
    this.data.set(number, data);
    let slot = this.slots.get(number);
    if(slot == undefined) return;
    for(let unit of slot.units){
      if(typeof unit.vfx.setData == "function") unit.vfx.setData(data);
    }
  }
  // step = 曲の16分カウンタ(分からなければ渡さない)。進んだときに、出ているVFXの tick(step, count) を呼ぶ
  // ドラムの回数を読み、前のフレームから増えた種類ごとに {name, vel, count} を返す
  _readHits(sab){
    if((sab == undefined) || (sab == null) || (sab.length < 10)){
      this.hitLast = null;
      return [];
    }
    let now = [];
    for(let k = 0; k < DRUM_HIT_KINDS.length; k++) now.push(Atomics.load(sab, 2 + k));
    let out = [];
    if(this.hitLast != null){
      for(let k = 0; k < DRUM_HIT_KINDS.length; k++){
        let n = now[k] - this.hitLast[k];   // 減っていたら(SABが作り直された)数えない
        if(n > 0) out.push({name: DRUM_HIT_KINDS[k], vel: Atomics.load(sab, 6 + k) / 1000, count: Math.min(n, 4)});
      }
    }
    this.hitLast = now;
    return out;
  }
  update(step, level, sab){
    this.level = Number.isFinite(level)? level : null;
    let hits = this._readHits(sab);
    let ticks = 0;
    if((step != undefined) && (step != null) && (step !== this.lastStep)){
      // 巻き戻った(曲が変わった)ときや、大きく飛んだときは1つ進んだものとして扱う
      ticks = ((this.lastStep != null) && (step > this.lastStep))? step - this.lastStep : 1;
      if(ticks > STEP_JUMP_MAX) ticks = 1;
      this.lastStep = step;
    }
    let now = this.now();
    let dt = (this.lastMs == null)? 0 : Math.min(DT_MAX, (now - this.lastMs) / 1000);
    this.lastMs = now;
    for(let [number, list] of this.plays){
      for(let play of [...list]){
        if(play.releaseMs != null){
          let fade = this._fade(play, now);
          if(fade <= 0){
            this._end(number, play);
            continue;
          }
          if(play.unit != null) play.unit.holder.alpha = play.params.alpha * fade;
        }
        if(play.unit == null) continue;
        if((ticks > 0) && (typeof play.unit.vfx.tick == "function")) play.unit.vfx.tick(step, ticks);
        if((hits.length > 0) && (typeof play.unit.vfx.hit == "function")){
          for(let h of hits) play.unit.vfx.hit(h.name, h.vel, h.count);
        }
        play.unit.vfx.update(dt * play.params.speed);
      }
    }
    this._applyLayers(now);
  }
  resize(w, h){
    this.width = w;
    this.height = h;
    this._drawShades();
    this._applyLayers(this.now());
    for(let [, slot] of this.slots){
      for(let unit of slot.units){
        if(unit.play != null) this._applyParams(unit.play);
        if(typeof unit.vfx.resize == "function") unit.vfx.resize(w, h);
      }
    }
  }
  handle(data){
    if(DEB) console.log("vfxHost: " + data.cmd + " " + data.number);
    switch(data.cmd){
    case "load": this.load(data.list); break;
    case "start": this.start(data.number, data.pan, data.pos); break;
    case "stop": this.stop(data.number); break;
    case "clear": this.clear(); break;
    case "data": this.setData(data.number, data.data); break;
    case "knob": this.setKnob(data.number, data.index, data.value); break;
    case "params": this.setParams(data.number, data.params, data.pan); break;
    case "front": this.toFront(data.number); break;
    case "back": this.toBack(data.number); break;
    }
  }
}
