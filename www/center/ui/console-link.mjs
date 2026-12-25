// console-link.mjs
// umakamon2 center app : link to the console window (console.html)
// (C)2026 by KDDI Technology
// Programmed by Claude Code
//
// 操作用の別ウィンドウ(/center/console.html)とのやりとり。主画面(center)の側。
// RG の console(2026/rg/index.html の「操作状況の別ウィンドウ」)と同じ方式: BroadcastChannel で状態を送り、操作を受ける。
// 状態は POLL_MS ごとに調べて、変わったときと、KEEP_MS ごと(コンソール側の「見つかりません」の判定用)に送る。
//
//   主画面 → コンソール: {type: "state", id, ...}             状態(中身は index.html の consoleState)
//                        {type: "rankReset", id, ok}          ランキングのリセットの結果
//                        {type: "bye", id}                    主画面が閉じた・読み込み直した
//   コンソール → 主画面: {type: "hello"}                      開いたとき・見つからないとき(すぐ状態を返す)
//                        {type: "key", id, keyCode, shiftKey} キー(主画面で押したのと同じ処理をする)
//                        {type: "rankReset", id}              ランキングのリセット(確認はコンソールで済ませてある)
// id は主画面ごとの乱数。center を 2つ開いていても、操作が両方に届かないようにするため。

const CHANNEL = "umakamon2-console";
const WINDOW_NAME = "umakamon2Console";
const PAGE = "/center/console.html";
const POLL_MS = 200;
const KEEP_MS = 1000;

class consoleLink{
  // getState: () => 状態 / onKey: (keyCode, shiftKey) => {} / onRankReset: async () => できたら true
  // mirror: (fps) => 主画面の canvas の MediaStream(コンソールの映像用。使えなければ null)
  constructor({getState, onKey, onRankReset, mirror}){
    this.getState = getState;
    this.onKey = onKey;
    this.onRankReset = onRankReset;
    this.id = crypto.getRandomValues(new Uint32Array(2)).join("-");
    this.bc = null;
    this.last = "";
    this.lastAt = 0;
    // コンソールが window.opener から読む
    window.centerConsole = {id: this.id, mirror: mirror};
  }
  init(){
    if(typeof BroadcastChannel != "function") return false;
    this.bc = new BroadcastChannel(CHANNEL);
    this.bc.onmessage = (e) => { this._onMessage(e.data); };
    setInterval(() => { this.post(false); }, POLL_MS);
    window.addEventListener("pagehide", () => { this.bc.postMessage({type: "bye", id: this.id}); });
    this.post(true);
    return true;
  }
  // コンソールを別ウィンドウ(popup)で開く。開いていれば、読み込み直さずに前へ出す。キーかクリックの処理の中から呼ぶこと。
  // まず URL 無しで同じ名前のウィンドウを探し、空(新しく開いた)ならページを読み込む
  open(){
    let w = window.open("", WINDOW_NAME, "popup,width=560,height=640");
    if(w == null){
      console.error("consoleLink.open() blocked");
      return;
    }
    try{
      if(w.location.href == "about:blank") w.location.href = PAGE;
    }catch(e){
      w.location.href = PAGE;
    }
    w.focus();
  }
  // force: 変わっていなくても送る
  post(force){
    if(this.bc == null) return;
    let st = this.getState();
    let json = JSON.stringify(st);
    let now = performance.now();
    if(!force && (json == this.last) && (now - this.lastAt < KEEP_MS)) return;
    this.last = json;
    this.lastAt = now;
    this.bc.postMessage(Object.assign({type: "state", id: this.id}, st));
  }
  async _onMessage(d){
    if(d == null) return;
    if(d.type == "hello"){
      this.post(true);
      return;
    }
    if(d.id !== this.id) return;
    if(d.type == "key"){
      this.onKey(d.keyCode, d.shiftKey === true);
      this.post(true);
    }else if(d.type == "rankReset"){
      let ok = await this.onRankReset();
      this.bc.postMessage({type: "rankReset", id: this.id, ok: ok});
    }
  }
}

export default consoleLink;
