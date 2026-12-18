// animation-center.mjs
// umakamon2 center app : proxy of the drawing worker (OffscreenCanvas)
// (C)2026 by KDDI Technology
// Programmed by Claude Code
//
// 描画はすべて Web Worker(animation-center-worker.mjs)で行う。このクラスは canvas を作って
// Worker へ渡し、あとは指示を postMessage するだけ。ゲームの進行は game.mjs が持つ。
// canvas は1枚だけ(録画のとき captureStream() で途切れないように、切り替えをしない)。

const DEB = false;

class animation{
  constructor(){
    this.worker = null;
    this.wrapper = null;
    this.canvas = null;
    this.onFPS = null;
    this.bgSeq = 0;
    this.bgWait = {};   // seq -> resolve
  }
  // Worker の準備(フォント・画像の読み込み)が済むまで待つ。失敗したら null
  init(wrapper){
    if(DEB) console.log("animation.init()");
    this.wrapper = wrapper;
    let rect = wrapper.getBoundingClientRect();
    let width = rect.width || window.innerWidth;
    let height = rect.height || window.innerHeight;

    this.canvas = document.createElement("canvas");
    this.canvas.style.width = "100%";
    this.canvas.style.height = "100%";
    this.canvas.style.display = "block";
    wrapper.appendChild(this.canvas);

    return new Promise((resolve) => {
      let offscreen;
      try{
        offscreen = this.canvas.transferControlToOffscreen();
        this.worker = new Worker(new URL("./animation-center-worker.mjs", import.meta.url).href, {type: "module"});
      }catch(e){
        console.error("animation.init() failed: " + e);
        resolve(null);
        return;
      }
      this.worker.onerror = (e) => {
        console.error("animation worker error: " + e.message);
        resolve(null);
      };
      this.worker.onmessage = (e) => {
        let data = e.data;
        switch(data.type){
        case "ready":
          resolve(this);
          break;
        case "error":
          console.error("animation worker init failed: " + data.message);
          resolve(null);
          break;
        case "fps":
          if(this.onFPS != null) this.onFPS(data.value);
          break;
        case "vfx":
          if(this.onVfx != null) this.onVfx(data);
          break;
        case "bgApplied":
          if(data.seq in this.bgWait){
            this.bgWait[data.seq](data.ok);
            delete this.bgWait[data.seq];
          }
          break;
        default:
          break;
        }
      };
      // 画面の解像度は 1 に固定(もとの PIXI.settings.RESOLUTION = 1 と同じ。録画の画素数もこれで決まる)
      this.worker.postMessage({
        type: "init",
        canvas: offscreen,
        width: width,
        height: height,
        renderScale: 1
      }, [offscreen]);
    });
  }
  _post(msg){
    if(this.worker != null) this.worker.postMessage(msg);
  }
  setOnFPS(func){
    this.onFPS = func;
  }
  // canvas を映像ストリームにする(録画用)。使えない環境では null
  captureStream(fps){
    if((this.canvas == null) || (typeof this.canvas.captureStream != "function")) return null;
    try{
      return this.canvas.captureStream(fps);
    }catch(e){
      console.error("animation.captureStream() failed: " + e);
      return null;
    }
  }
  resize(w, h){
    this._post({type: "resize", width: w, height: h});
  }

  // 背景画像。Worker が読み込んで差し替えるまで待つ(失敗したら false)
  setBg(url){
    let absURL = new URL(url, location.href).href;
    this.bgSeq ++;
    let seq = this.bgSeq;
    return new Promise((resolve) => {
      // 後から来た要求に追い越された場合は Worker から返事が来ないので、古い待ちはここで終わらせる
      for(let key in this.bgWait){
        this.bgWait[key](false);
        delete this.bgWait[key];
      }
      this.bgWait[seq] = resolve;
      this._post({type: "setBg", url: absURL, seq: seq});
    });
  }

  // 演出
  // 背景の VFX と拍の表示。曲の拍の位置を知らせる(最初の 1回で始まる)。clock: {step, at, stepMs}。force が "0" なら VFX は出さない
  vfxSync(clock, force){ this._post({type: "vfxSync", step: clock.step, at: clock.at, stepMs: clock.stepMs, force: force}); }
  vfxStop(){ this._post({type: "vfxStop"}); }
  // RG の VFX(/dependencies/rg/vfx/)への指示と、ワーカーからの通知。RG の animation-v8.mjs と同じ名前にしてあり、
  // RG の vfxController.mjs がそのまま使う。msg = {cmd, ...}
  vfx(msg){ this._post(Object.assign({type: "vfx"}, msg)); }
  setOnVfx(func){ this.onVfx = func; }
  // 押したときの絵。集中線と絵を 1組、zone(コントローラーの場所。controller-map.mjs の controllerZone)に出す。
  // 前の組は消さずに、後から出した組を上に重ねる。集中線も絵も、決まった時間(約1秒)で自分で消える。
  // set: 絵のセット("nagasaki"(既定) / "sushi")
  // just: 食べものの絵の代わりに、曲のもとにした画像(丸く切り抜いたもの)を出す
  // level: 集中線。0 = 少なく(ふつう) / 1 = 多く(リズムに合った) / 2 = 透けない線で画面を埋める(続けて合った)
  addFace(index, set, just, level, zone){
    this._post({type: "addFace", index: index, set: set, just: just === true, level: (level > 0)? level : 0, zone: zone});
  }
  addKuso(index, set, zone){ this._post({type: "addKuso", index: index, set: set, zone: zone}); }
  clearHits(){ this._post({type: "clearHits"}); }
  // rainbow: 大当たり。チキンの下にレインボーの集中線も出す
  startChicken(rainbow){ this._post({type: "startChicken", rainbow: rainbow === true}); }
  // ud = {name, icon, index, score}
  addUser(ud){
    if(ud == null) return;
    this._post({type: "addUser", user: {name: ud.name, icon: ud.icon, index: ud.index, score: ud.score}});
  }

  // ゲームの表示(game.mjs から使う)
  showCountDown(text){ this._post({type: "countdown", text: text}); }
  // 曲のもとにした 64x64 の画像(RGBA)を、カウントダウンの頭に出す
  showTitle(rgba){ this._post({type: "title", rgba: rgba}); }
  hideCountDown(){ this._post({type: "countdownEnd"}); }
  showPlaying(sec){ this._post({type: "playStart", sec: sec}); }
  setPlayTime(sec){ this._post({type: "playTime", sec: sec}); }
  setScore(score){ this._post({type: "score", score: score}); }
  showAddScore(score, big, combo){ this._post({type: "addScore", score: score, big: (big > 0)? big : 0, combo: combo === true}); }
  hidePlaying(){ this._post({type: "playEnd"}); }
  showResult(score, rank){ this._post({type: "result", score: score, rank: rank}); }
  hideResult(){ this._post({type: "resultEnd"}); }

  // ランキング(ui-ranking-center.mjs から使う)
  // rows = [{rank, time(表示用の文字列), score}]
  setRankCenter(rows){ this._post({type: "rankCenter", rows: rows}); }
  // rows = [{rank, name, score, icon(ImageBitmap か null)}]。icon は Worker へ渡す(こちらでは使えなくなる)
  setRankGuest(rows){
    if(this.worker == null) return;
    let transfer = [];
    for(let cnt=0;cnt<rows.length;cnt++){
      if(rows[cnt].icon != null) transfer.push(rows[cnt].icon);
    }
    this.worker.postMessage({type: "rankGuest", rows: rows}, transfer);
  }
  showRanking(){ this._post({type: "rankShow"}); }
  hideRanking(){ this._post({type: "rankHide"}); }
}

export default animation;
