// bgm.mjs
// umakamon2 center app : prepares the BGM of a game during the countdown
// (C)2026 by KDDI Technology
// Programmed by Claude Code
//
// スタートを押した瞬間に prepare() を呼ぶと、カウントダウン(3, 2, 1, スタート！)の間に
//   1. カメラから 64x64 の画像を作る(bgm-image.mjs)
//   2. 曲を作るサーバー(rg-lite)へ送って、30秒の曲データを受け取る
//   3. 曲が使うサンプル(ドラムなど)を先に読んでおく
// までを済ませる。間に合わなかった・失敗したときは song が null のまま(BGM 無しで進む)。
// 曲データを鳴らす処理は、まだここには無い。
//
// サーバーの場所: 既定は http://localhost:3190。URL の ?rglite=<URL> で変えられる。

import BgmImage from "./bgm-image.mjs";

const DEB = false;

const DEFAULT_SERVER = "http://localhost:3190";
const REQUEST_TIMEOUT_MS = 3000;   // 曲データを待つ時間
const PRELOAD_TIMEOUT_MS = 3500;   // サンプルの先読みを待つ時間(prepare の開始から)

class bgm{
  constructor(server){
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
    let info = { camera: shot.camera, effects: shot.effects, rgba: shot.rgba, imageMs: Math.round(performance.now() - t0), songMs: null, preloadMs: null, preloaded: 0, urls: 0, genre: null, bpm: null, ending: null, error: null };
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
    let urls = this._urls(song.rtm.sounds);
    info.urls = urls.length;
    info.preloaded = await this._preload(urls, PRELOAD_TIMEOUT_MS - (performance.now() - t0));
    info.preloadMs = Math.round(performance.now() - t0);
    if(DEB) console.log("bgm.prepare() " + JSON.stringify(info, (k, v) => (k == "rgba")? undefined : v));
    if((my == this.seq)&&(this.onPrepared != null)) this.onPrepared(info);
    return song;
  }
  // 用意した曲を捨てる(ゲームを打ち切ったとき)
  clear(){
    this.seq ++;
    this.song = null;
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
  _urls(sounds){
    let list = [];
    let add = (arr) => {
      if(!Array.isArray(arr)) return;
      for(let cnt=0;cnt<arr.length;cnt++){
        if((typeof arr[cnt] == "string")&&(list.indexOf(arr[cnt]) < 0)) list.push(arr[cnt]);
      }
    };
    if((sounds != undefined)&&(sounds.drums != undefined)){
      add(sounds.drums.hat);
      add(sounds.drums.kicks);
      add(sounds.drums.snares);
      add(sounds.drums.others);
    }
    if(sounds != undefined) add(sounds.efx);
    return list;
  }
  // サンプルを先に読んでおく(ブラウザーのキャッシュに入れる)。時間内に読めた数を返す
  async _preload(urls, ms){
    let done = 0;
    let all = Promise.all(urls.map(async (u) => {
      try{
        let res = await fetch(u);
        if(res.ok){
          await res.arrayBuffer();
          done ++;
        }
      }catch(e){
        // 読めなくても進む
      }
    }));
    await Promise.race([all, new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)))]);
    return done;
  }
}

export default bgm;
