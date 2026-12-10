// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/vfx/vfxController.mjs) for umakamon2. Not modified.

// vfxController.mjs
//
// VFX(Visual Effect)をメインスレッドから操作する。VFXの実体はPixiのworkerの中(vfxHost.mjs)にあり、
// ここからは animation-v8.mjs を通してメッセージで指示する。
// シーン(カレイドスコープ/circle)は曲ごとに切り替わるので、指示は全部のシーンのworkerへ送る。
// どちらのシーンが表示されていても、同じVFXが同じ状態で出る。
//
// 使い方:
//   import vfxController from "../libs2026/vfx/vfxController.mjs";
//   const vfx = new vfxController(anim);     // anim = animation-v8.mjs のインスタンス
//   await vfx.init();                                 // vfxList.mjs のVFXを読み込んで初期化する
//   vfx.start(number);                                // VFXの開始(画面レイヤーへの描画開始)
//   vfx.stop(number);                                 // VFXの停止(フェードアウトしてから画面レイヤーから消える)
//   vfx.setEnabled(on);                               // false: 全部すぐに消して、start() を受け付けない(曲の停止中)
//   vfx.clear();                                      // 全部すぐに消す(フェードアウトなし)
//   vfx.setData(number, data);                        // VFXへデータを渡す(ニュースの文など。VFXの setData(data) に届く)
//   vfx.setKnob(index, value);                        // ノブ(0〜127)。index: 0=大きさ 1=回転とランダムパン 2=透明度 3=スピード
//   vfx.toFront(number); vfx.toBack(number);          // 重なり順を変える(一番手前へ / 一番奥へ)
//   vfx.setOnTargetChange((number, knobs) => {...});  // ノブの対象が変わったとき
//
// ノブの対象(target)は「最後に start() されて、まだ stop() されていないVFX」。
// それが stop() されたら、その前に start() されてまだ動いているものへ戻る。動いているものが無ければ
// 対象は無く(null)、ノブを回しても何も変わらない。
// ノブの値は、VFXの1回の再生(start() から stop() まで)に対するパラメータ。start() のたびに初期値へ戻る
// (前の再生で回した値は持ち越さない)。動いている間は、VFXごとに自分の値を持つ。
//
// stop() してもすぐには消えず、VFX_FADE_SEC 秒(vfxList.mjs)かけてフェードアウトする。その間はノブの対象ではなく、
// stop() されたときの値のまま消えていく。フェードアウト中に同じ番号を start() すると、消えていく前の再生に
// 新しい再生が重なる(1つの番号につき VFX_INSTANCE_MAX 個まで。超えるときは一番古いものがすぐに消える)。
// この重なりは worker側(vfxHost.mjs)が持つ。ここが覚えているのは、stop() されていないVFXの番号だけ。
//
// 重なり順は固定ではなく、start() した順に上へ重なる(後から始めたものが手前)。
// toFront() / toBack() で後から変えられる。ノブの対象は重なり順とは別で、start() の順だけで決まる。

import { VFX_LIST, VFX_MAX } from "./vfxList.mjs";

const DEB = false;
const LOAD_TIMEOUT_MS = 10000;

// ノブの働きは、VFXごとに差し替えられる。VFXのクラスに static knobs = {ノブの番号: {name, initial}} を
// 書くと、そのノブは下の決まった働きをやめて、値がそのままVFXの setKnob(index, value) に届く(sample.mjs 参照)。
// 書かれていないノブは、下の決まった働きのまま。
//
// ノブ(0〜127)と決まった働きの対応。initial は何も触っていないときのノブの値。
//   大きさ   : 64で等倍。32回すごとに2倍(0で1/4倍、127で約3.9倍)
//   回転とランダムパン : 1つのノブで両方が変わる。0で回転なし・画面の中央。値が大きいほど回り(127で1周)、
//              同時に、出る位置が外側へ散らばる(127で画面の端まで)。
//              位置は、start() のたびと、このノブを回すたび(1クリックごと)に乱数で決め直す。
//              ノブの値は散らばりの幅を決める(回すたびに、その幅の中の予測できない場所へ飛ぶ)
//   透明度   : 127で不透明、0で見えない
//   スピード : 64で等速。32回すごとに2倍(0で1/4倍、127で約3.9倍)
export const VFX_KNOBS = [
  {name: "scale",    initial: 64,  toParams: (v) => ({scale: Math.pow(2, (v - 64) / 32)})},
  {name: "rotation", initial: 0,   toParams: (v) => ({rotation: (v / 127) * Math.PI * 2, pan: v / 127}), repan: true},
  {name: "alpha",    initial: 127, toParams: (v) => ({alpha: v / 127})},
  {name: "speed",    initial: 64,  toParams: (v) => ({speed: Math.pow(2, (v - 64) / 32)})}
];

class vfxController{
  constructor(anim){
    this.anim = anim;
    this.knobs = new Map();      // 番号 → [4つのノブの値(0〜127)] (今の再生で触ったVFXだけ)
    this.active = [];            // 動いているVFXの番号。start() された順
    this.loaded = new Set();     // 表示中のシーンで読み込めたVFXの番号
    this.overrides = new Map();  // 番号 → {ノブの番号: {name, initial}} (VFXが自分で受けるノブ。読み込みのときに届く)
    this.onTargetChange = null;
    this.enabled = true;         // false の間は start() を受け付けない
    this._loadWait = null;
  }
  // VFXを出してよいか。false にすると、出ているものを全部すぐに消し、true に戻すまで start() を受け付けない。
  // 曲の停止中はVFXを出さない、という使い方をする
  setEnabled(on){
    this.enabled = !!on;
    if(!this.enabled) this.clear();
  }
  // VFXへデータを渡す(VFXの setData(data) に届く)。動いていなくても渡せて、次に出るときに使われる。
  // data はworkerへ送れるもの(文字列・数値・配列・素のオブジェクト)
  setData(number, data){
    if(this._valid(number)) this.anim.vfx({cmd: "data", number: number, data: data});
  }
  // 出ているVFXを全部すぐに消す(フェードアウト中のものも、フェードアウトなしで)。ノブの対象も無くなる
  clear(){
    let before = this.target;
    this.active = [];
    this.knobs.clear();
    this.anim.vfx({cmd: "clear"});
    this._targetChanged(before);
  }
  // vfxList.mjs に載っているVFXを、各シーンのworkerで読み込んで初期化する。
  // 表示中のシーンの読み込みが済んだら {loaded: [番号...], errors: [{number, file, error}...]} で返る。
  // 読み込めなかったVFXがあっても失敗にはしない(errorsに入る)。
  init(){
    this.anim.setOnVfx((data, sceneName) => { this._onWorker(data, sceneName); });
    let p = new Promise((resolve) => {
      let timer = setTimeout(() => {
        this._loadWait = null;
        resolve({loaded: [], errors: [{error: "timeout"}]});
      }, LOAD_TIMEOUT_MS);
      this._loadWait = (result) => {
        clearTimeout(timer);
        this._loadWait = null;
        resolve(result);
      };
    });
    this.anim.vfx({cmd: "load", list: VFX_LIST});
    return p;
  }
  _onWorker(data, sceneName){
    if(data.event != "loaded") return;
    if(DEB) console.log("vfx: " + sceneName + " loaded " + data.loaded.join(",") + " errors=" + data.errors.length);
    if(sceneName !== this.anim.scene) return;   // 表示中のシーンの結果を代表にする
    for(let n of data.loaded) this.loaded.add(n);
    for(let n in (data.knobs || {})) this.overrides.set(Number(n), data.knobs[n]);
    if(this._loadWait != null) this._loadWait({loaded: data.loaded, errors: data.errors});
  }
  // ランダムパンの向きと距離(x/yとも-1〜1)。シーンごとのworkerで位置が食い違わないよう、ここで決めて送る
  _randomPan(){
    return {x: (Math.random() * 2) - 1, y: (Math.random() * 2) - 1};
  }
  // ランダムな位置(x/yとも0〜1、画面の左上が0)。VFXのクラスに static randomPosition = true があるときだけ使われる。
  // パンと同じく、シーンごとのworkerで位置が食い違わないよう、ここで決めて送る
  _randomPos(){
    return {x: Math.random(), y: Math.random()};
  }
  _valid(number){
    return Number.isInteger(number) && (number >= 0) && (number < VFX_MAX);
  }
  // ノブの対象のVFXの番号。無ければ null
  get target(){
    return (this.active.length > 0)? this.active[this.active.length - 1] : null;
  }
  // VFXのノブの値(0〜127)を4つ。今の再生で触っていないVFXは初期値
  getKnobs(number){
    let k = this.knobs.get(number);
    return (k != undefined)? [...k] : VFX_KNOBS.map((def, index) => this.knobDef(number, index).initial);
  }
  // そのVFXの、ノブ index の割り当て。{name, initial, override, keep}。
  // override=true は、VFXが自分で受けるノブ(VFXのクラスの static knobs に書かれたもの)。
  // keep=true は、ホストの決まった働きをしたまま、値をVFXにも届けるノブ(static knobs に keep: true。override は false)
  knobDef(number, index){
    let own = this.overrides.get(number);
    let def = VFX_KNOBS[index];
    if((own != undefined) && (own[index] != undefined)){
      if(own[index].keep && (def != undefined)) return {name: def.name, initial: own[index].initial, override: false, keep: true};
      return {name: own[index].name, initial: own[index].initial, override: true, keep: false};
    }
    return (def != undefined)? {name: def.name, initial: def.initial, override: false, keep: false} : undefined;
  }
  setOnTargetChange(func){
    this.onTargetChange = func;
  }
  // force: 対象が同じでも知らせる(ノブの値が初期値へ戻ったとき)
  _targetChanged(before, force){
    let now = this.target;
    if(((now === before) && !force) || (this.onTargetChange == null)) return;
    this.onTargetChange(now, (now != null)? this.getKnobs(now) : null);
  }
  // VFXの開始(画面レイヤーへの描画開始)。載っていない番号でも対象にはなる(何も描かれないだけ)。
  // setEnabled(false) の間は何もしない(falseを返す)
  start(number){
    if(!this._valid(number) || !this.enabled) return false;
    let before = this.target;
    let idx = this.active.indexOf(number);
    if(idx >= 0) this.active.splice(idx, 1);   // 動いているものをもう一度始めたら、前の再生は stop() されたものとして扱う(worker側も同じ)
    this.active.push(number);
    this.knobs.delete(number);   // ノブの値は再生ごと: 初期値から始める(worker側も start で初期値へ戻す)
    this.anim.vfx({cmd: "start", number: number, pan: this._randomPan(), pos: this._randomPos()});
    this._targetChanged(before, true);
    return true;
  }
  // VFXの停止。フェードアウトが始まり、ノブの対象から外れる
  stop(number){
    if(!this._valid(number)) return;
    let before = this.target;
    let idx = this.active.indexOf(number);
    if(idx >= 0) this.active.splice(idx, 1);
    this.anim.vfx({cmd: "stop", number: number});
    this._targetChanged(before);
  }
  // 重なり順を変える: そのVFXを一番手前へ / 一番奥へ。ノブの対象は変わらない
  toFront(number){
    if(this._valid(number)) this.anim.vfx({cmd: "front", number: number});
  }
  toBack(number){
    if(this._valid(number)) this.anim.vfx({cmd: "back", number: number});
  }
  // ノブ(0〜127)を対象のVFXへ反映する。対象が無ければ何もしない(falseを返す)。
  // index: 0=大きさ 1=回転とランダムパン 2=透明度 3=スピード
  setKnob(index, value){
    let def = VFX_KNOBS[index];
    let number = this.target;
    if((def == undefined) || (number == null)) return false;
    let k = this.getKnobs(number);
    k[index] = Math.min(127, Math.max(0, Math.round(value)));
    this.knobs.set(number, k);
    if(this.knobDef(number, index).override){
      // VFXが自分で受けるノブ: 値をそのまま渡す(ホストの決まった働きはしない)
      this.anim.vfx({cmd: "knob", number: number, index: index, value: k[index]});
      return true;
    }
    let msg = {cmd: "params", number: number, params: def.toParams(k[index])};
    if(def.repan) msg.pan = this._randomPan();   // 回すたびに別の場所へ飛ばす
    this.anim.vfx(msg);
    if(this.knobDef(number, index).keep) this.anim.vfx({cmd: "knob", number: number, index: index, value: k[index]});   // VFXにも届ける
    return true;
  }
}

export default vfxController;
