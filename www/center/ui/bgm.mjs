// bgm.mjs
// umakamon2 center app : prepares the BGM of a game during the countdown
// (C)2026 by KDDI Technology
// Programmed by Claude Code
//
// スタートを押した瞬間に prepare() を呼ぶと、カウントダウン(3, 2, 1, スタート！)の間に
//   1. カメラから 64x64 の画像を作る(bgm-image.mjs)
//   2. 曲を作るサーバー(rg-lite)へ送って、30秒の曲データを受け取る
//   3. 曲を鳴らす用意をする(サンプルの読み込みと音源の用意。bgm-player.mjs)
// までを済ませる。play() で鳴らし始め、曲の終わり(30秒)で自分で止まる。
// 間に合わなかった・失敗したときは、BGM 無しで進む。
//
// サーバーの場所: 既定は https://rglite.mz4u.net。URL の ?rglite=<URL> で変えられる(手元の rg-lite なら ?rglite=http://localhost:3190)。

import BgmImage from "./bgm-image.mjs";
import BgmPlayer from "./bgm-player.mjs";

const DEB = false;

const DEFAULT_SERVER = "https://rglite.mz4u.net";
const REQUEST_TIMEOUT_MS = 3000;   // 曲データを待つ時間

class bgm{
  constructor(server){
    this.player = new BgmPlayer();
    let q = new URLSearchParams(location.search).get("rglite");
    this.server = ((server != undefined)? server : ((q != null)? q : DEFAULT_SERVER)).replace(/\/$/, "");
    this.image = new BgmImage();
    this.song = null;       // 直近に用意できた曲({uid, rtm:{seq, sounds, master}})。用意できていなければ null
    this.info = null;       // 直近の prepare() の経過(確認用)
    this.seq = 0;           // prepare() の通し番号(古い応答を捨てるため)
    this.onPrepared = null; // prepare() が終わったら呼ぶ(info を渡す)
  }
  async init(){
    let camera = await this.image.init();
    this.player.warm();   // 最初の曲のぶんを先に作っておく(待たない)
    if(DEB) console.log("bgm.init() camera=" + camera + " server=" + this.server);
    return camera;
  }
  setOnPrepared(func){
    this.onPrepared = func;
  }
  // 曲を用意する。用意できたら曲データ、できなければ null
  async prepare(){
    let my = ++this.seq;
    let t0 = performance.now();
    this.song = null;
    let shot = this.image.capture();
    let info = { camera: shot.camera, effects: shot.effects, rgba: shot.rgba, imageMs: Math.round(performance.now() - t0), songMs: null, readyMs: null, ready: false, genre: null, bpm: null, ending: null, error: null };
    this.info = info;
    let song = await this._request(shot.rgba);
    if(my != this.seq) return null;   // 次の prepare() が始まっていたら捨てる
    info.songMs = Math.round(performance.now() - t0);
    if(song == null){
      info.error = "曲データを受け取れない";
      if(this.onPrepared != null) this.onPrepared(info);
      return null;
    }
    let m = song.rtm.master;
    info.genre = m.genre;
    info.bpm = m.bpm;
    info.ending = (m.lite != undefined)? m.lite.ending : null;
    this.song = song;
    info.ready = await this.player.load(song);
    if(my != this.seq) return null;
    info.readyMs = Math.round(performance.now() - t0);
    if(!info.ready) info.error = "曲を鳴らす用意ができない";
    if(DEB) console.log("bgm.prepare() " + JSON.stringify(info, (k, v) => (k == "rgba")? undefined : v));
    if((my == this.seq)&&(this.onPrepared != null)) this.onPrepared(info);
    return song;
  }
  // 鳴らし始めるときに、曲の音の出口のノードを知らせる(録画用)
  setOnPlay(func){
    this.player.onPlay = func;
  }
  // 用意した曲を鳴らし始める。鳴らせたら true(用意が間に合っていなければ false)
  play(){
    return this.player.play();
  }
  // いまから次の16分音符までの秒数(叩いた音を曲に合わせるため)。曲が鳴っていなければ null
  nextStepIn(){
    return this.player.nextStepIn();
  }
  // 曲の拍の位置(背景の VFX 用)。曲が鳴っていなければ null
  clock(){
    return this.player.clock();
  }
  // いまが、いちばん近い拍からどれだけずれているか(拍の長さに対する割合。-0.5〜0.5)。曲が鳴っていなければ null
  beatOffset(){
    return this.player.beatOffset();
  }
  // 止めて、用意した曲を捨てる(ゲームを打ち切ったとき)
  stop(){
    this.seq ++;
    this.song = null;
    this.player.stop();
  }
  async _request(rgba){
    let ctrl = new AbortController();
    let timer = setTimeout(() => { ctrl.abort(); }, REQUEST_TIMEOUT_MS);
    try{
      let res = await fetch(this.server + "/seq", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: rgba, signal: ctrl.signal });
      if(!res.ok) return null;
      let json = await res.json();
      if((json == null)||(json.status != "OK")||(json.data == undefined)||(json.data.rtm == undefined)) return null;
      return json.data;
    }catch(e){
      console.error("bgm._request() failed: " + e);
      return null;
    }finally{
      clearTimeout(timer);
    }
  }
}

export default bgm;
