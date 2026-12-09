// movie.mjs
// umakamon2 center app : records a play, uploads the movie and shows the QR code of its page
// (C)2026 by KDDI Technology
// Programmed by Claude Code
//
// 1ゲームの流れ:
//   begin()  ゲーム開始。録画を始め、この動画の ID(推測できない乱数)を決める
//   showQr() ランキングが出たとき。再生ページの URL の QR コードを出す
//   finish() ランキングの最低表示時間が終わったとき。録画を終えてサーバーへ送る
//   cancel() 途中で打ち切ったとき。録画を捨てて QR コードを消す
// 送り終える前に QR コードを読まれてもよいように、再生ページの側が動画が届くのを待つ。

import Recorder from "./recorder.mjs";
// QR コードは window.qrcode(/dependencies/qrcode-generator.js。ページの <script> で読む)で作る

const DEB = false;

const API = "/center/api";
const PAGE = "/movie/";
const UPLOAD_TIMEOUT_MS = 60000;

class movie{
  // canvas: 録る canvas / context: ゲームの音の AudioContext / $qr: QR コードを出す要素
  constructor(canvas, context, $qr){
    this.recorder = new Recorder(canvas, context);
    this.$qr = $qr;
    this.publicUrl = location.origin;
    this.id = null;
    this.onUploaded = null;   // (info) => {}  info = {ok, id, bytes, ms, url}
  }
  // サーバーの設定(QR コードに入れる URL の先頭)を読む。録画できる環境なら true
  async init(){
    try{
      let res = await fetch(API + "/config");
      if(res.ok){
        let json = await res.json();
        if((typeof json.publicUrl == "string")&&(json.publicUrl != "")) this.publicUrl = json.publicUrl.replace(/\/+$/, "");
      }
    }catch(e){
      console.error("movie.init() failed: " + e);
    }
    return this.recorder.supported();
  }
  setOnUploaded(func){
    this.onUploaded = func;
  }
  // いつも録る音を足す
  addSource(node){
    this.recorder.addSource(node);
  }
  // いまの録画にだけ音を足す(BGM)
  addTemporary(node){
    return this.recorder.addTemporary(node);
  }
  url(){
    return (this.id == null)? null : (this.publicUrl + PAGE + "?id=" + this.id);
  }
  begin(){
    this.hideQr();
    this.id = null;
    if(!this.recorder.start()) return false;
    let bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    this.id = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return true;
  }
  showQr(){
    let url = this.url();
    if((url == null)||(this.$qr == null)) return;
    if(typeof window.qrcode != "function"){
      console.error("movie.showQr() failed: qrcode-generator is not loaded");
      return;
    }
    let qr = window.qrcode(0, "M");
    qr.addData(url);
    qr.make();
    this.$qr.querySelector(".movieQrCode").innerHTML = qr.createSvgTag({cellSize: 4, margin: 4, scalable: true});
    this.$qr.classList.remove("hide");
  }
  hideQr(){
    if(this.$qr != null) this.$qr.classList.add("hide");
  }
  async finish(){
    let id = this.id;
    if((id == null)||!this.recorder.isRecording()) return null;
    let blob = await this.recorder.stop();
    if(blob == null) return null;
    let t0 = performance.now();
    let ok = await this._upload(id, blob);
    let info = {ok: ok, id: id, bytes: blob.size, ms: Math.round(performance.now() - t0), url: this.publicUrl + PAGE + "?id=" + id};
    if(!ok && (this.id == id)) this.hideQr();   // 届かなかった動画の QR コードは出しておかない
    if(this.onUploaded != null) this.onUploaded(info);
    return info;
  }
  async cancel(){
    this.hideQr();
    if(this.recorder.isRecording()){
      this.id = null;
      await this.recorder.cancel();
    }
  }
  async _upload(id, blob){
    let ctrl = new AbortController();
    let timer = setTimeout(() => { ctrl.abort(); }, UPLOAD_TIMEOUT_MS);
    try{
      let res = await fetch(API + "/movie/" + id, {method: "PUT", headers: {"Content-Type": blob.type}, body: blob, signal: ctrl.signal});
      return res.ok;
    }catch(e){
      console.error("movie._upload() failed: " + e);
      return false;
    }finally{
      clearTimeout(timer);
    }
  }
}

export default movie;
