// animation-guest.mjs
// umakamon2 guest app : proxy of the drawing worker (OffscreenCanvas)
// (C)2026 by KDDI Technology
// Programmed by Claude Code
//
// 描画は Web Worker(animation-guest-worker.mjs)で行う。このクラスは canvas を作って Worker へ渡し、
// あとは指示を postMessage するだけ。
// OffscreenCanvas(WebGL)が使えないブラウザでは init() が null を返し、以降の指示は何もしない
// (絵は出ないが、ボタンや音はそのまま使える)。

const DEB = false;

class animation{
  constructor(){
    this.worker = null;
    this.wrapper = null;
    this.canvas = null;
  }
  // Worker の準備が済むまで待つ。使えないときは null
  init(wrapper){
    if(DEB) console.log("animation.init()");
    this.wrapper = wrapper;
    let rect = wrapper.getBoundingClientRect();
    let width = rect.width || window.innerWidth;
    let height = rect.height || window.innerHeight;

    return new Promise((resolve) => {
      let worker = null;
      let fail = (reason) => {
        console.error("animation.init() failed: " + reason);
        if(worker != null) worker.terminate();
        if(this.canvas != null){
          this.canvas.remove();
          this.canvas = null;
        }
        this.worker = null;
        resolve(null);
      };
      let offscreen;
      try{
        this.canvas = document.createElement("canvas");
        this.canvas.style.width = "100%";
        this.canvas.style.height = "100%";
        this.canvas.style.display = "block";
        wrapper.appendChild(this.canvas);
        offscreen = this.canvas.transferControlToOffscreen();
        worker = new Worker(new URL("./animation-guest-worker.mjs", import.meta.url).href, {type: "module"});
      }catch(e){
        fail(e);
        return;
      }
      worker.onerror = (e) => { fail(e.message); };
      worker.onmessage = (e) => {
        let data = e.data;
        if(data.type == "ready"){
          this.worker = worker;
          resolve(this);
        }else if(data.type == "error"){
          fail(data.message);
        }
      };
      worker.postMessage({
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
  resize(w, h){
    this._post({type: "resize", width: w, height: h});
  }
  startBgLines(){ this._post({type: "startBgLines"}); }
  stopBgLines(){ this._post({type: "stopBgLines"}); }
  addFace(index){ this._post({type: "addFace", index: index}); }
  removeFace(){ this._post({type: "removeFace"}); }
}

export default animation;
