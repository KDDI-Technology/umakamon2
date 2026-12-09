// recorder.mjs
// umakamon2 center app : records the play (canvas + sounds) as a movie
// (C)2026 by KDDI Technology
// Programmed by Claude Code
//
// RG(2026/rg/index.html の「録画(mp4)」)と同じ方式: canvas.captureStream() の絵と、
// MediaStreamAudioDestinationNode に集めた音を MediaRecorder で実時間のまま録る。
// 写るのは canvas だけ(DOM の表示は入らない)。画素数はそのときの canvas の大きさ。
// 音は、録画用の AudioContext のノードならそのまま、別の AudioContext(BGM)のノードなら
// MediaStream を経由して混ぜる。

const DEB = false;

const FPS = 30;
const VIDEO_BPS = 4000000;
const AUDIO_BPS = 128000;
const TAIL_MS = 300;       // 止める合図のあと、余韻を録る時間
const TYPES = [
  'video/mp4;codecs="avc1.640028,mp4a.40.2"',
  'video/mp4;codecs="avc1.42E01F,mp4a.40.2"',
  "video/mp4;codecs=avc1,mp4a.40.2",
  "video/mp4",
  "video/webm;codecs=vp9,opus",
  "video/webm"
];

class recorder{
  // canvas: 録る canvas / context: ゲームの音の AudioContext
  constructor(canvas, context){
    this.canvas = canvas;
    this.context = context;
    this.type = recorder.pickType();
    this.sources = [];   // いつも録る音(context のノード)
    this.rec = null;     // 録画中の状態
  }
  static pickType(){
    if((typeof MediaRecorder == "undefined")||(typeof MediaRecorder.isTypeSupported != "function")) return null;
    for(let t of TYPES){
      if(MediaRecorder.isTypeSupported(t)) return t;
    }
    return null;
  }
  supported(){
    return (this.type != null)&&(typeof this.canvas.captureStream == "function");
  }
  // "mp4" か "webm"
  ext(){
    return ((this.type != null)&&(this.type.indexOf("webm") >= 0))? "webm" : "mp4";
  }
  isRecording(){
    return this.rec != null;
  }
  // いつも録る音を足す(録画用の AudioContext のノード)
  addSource(node){
    this.sources.push(node);
    if(this.rec != null) node.connect(this.rec.mix);
  }
  // いまの録画にだけ音を足す。別の AudioContext のノードでもよい(BGM)。録画していなければ何もしない
  addTemporary(node){
    let r = this.rec;
    if(r == null) return false;
    try{
      if(node.context === this.context){
        node.connect(r.mix);
        r.temps.push({node: node});
      }else{
        let out = node.context.createMediaStreamDestination();
        node.connect(out);
        let src = this.context.createMediaStreamSource(out.stream);
        src.connect(r.mix);
        r.temps.push({node: node, out: out, src: src});
      }
    }catch(e){
      console.error("recorder.addTemporary() failed: " + e);
      return false;
    }
    return true;
  }
  // 録り始める。始められたら true
  start(){
    if(!this.supported() || (this.rec != null)) return false;
    let ctx = this.context;
    let r = {chunks: [], temps: [], done: null};
    try{
      r.video = this.canvas.captureStream(FPS);
      r.mix = ctx.createGain();
      // 絵は「耳に届く音」に合わせて出ているので、録る音も出力の遅れのぶんだけ遅らせて揃える
      r.delay = ctx.createDelay(1);
      r.delay.delayTime.value = Math.min(1, Math.max(0, ctx.outputLatency || ctx.baseLatency || 0));
      r.tap = ctx.createMediaStreamDestination();
      r.mix.connect(r.delay);
      r.delay.connect(r.tap);
      for(let node of this.sources) node.connect(r.mix);
      r.stream = new MediaStream([...r.video.getVideoTracks(), ...r.tap.stream.getAudioTracks()]);
      r.recorder = new MediaRecorder(r.stream, {mimeType: this.type, videoBitsPerSecond: VIDEO_BPS, audioBitsPerSecond: AUDIO_BPS});
      r.recorder.ondataavailable = (e) => { if(e.data && (e.data.size > 0)) r.chunks.push(e.data); };
      r.recorder.onerror = (e) => { console.error("recorder error: " + ((e.error != null)? e.error : e)); };
      r.stopped = new Promise((resolve) => { r.recorder.onstop = resolve; });
      r.recorder.start(1000);
    }catch(e){
      console.error("recorder.start() failed: " + e);
      this._release(r);
      return false;
    }
    this.rec = r;
    if(DEB) console.log("recorder.start() " + this.type);
    return true;
  }
  // 録り終えて、動画の Blob を返す(録れていなければ null)
  async stop(){
    let r = this.rec;
    if(r == null) return null;
    if(r.done != null) return r.done;
    r.done = (async () => {
      await new Promise((resolve) => setTimeout(resolve, TAIL_MS));
      try{
        if(r.recorder.state != "inactive") r.recorder.stop();
        await r.stopped;
      }catch(e){
        console.error("recorder.stop() failed: " + e);
      }
      this._release(r);
      if(this.rec === r) this.rec = null;
      if(r.chunks.length == 0) return null;
      return new Blob(r.chunks, {type: "video/" + this.ext()});
    })();
    return r.done;
  }
  // 録ったものを捨てる
  async cancel(){
    await this.stop();
  }
  _release(r){
    for(let node of this.sources){ try{ node.disconnect(r.mix); }catch(e){} }
    for(let t of r.temps){
      try{ if(t.out != undefined){ t.node.disconnect(t.out); t.src.disconnect(); }else{ t.node.disconnect(r.mix); } }catch(e){}
    }
    try{ r.mix.disconnect(); r.delay.disconnect(); }catch(e){}
    if(r.stream != undefined){ for(let t of r.stream.getTracks()){ try{ t.stop(); }catch(e){} } }
    if(r.video != undefined){ for(let t of r.video.getTracks()){ try{ t.stop(); }catch(e){} } }
  }
}

export default recorder;
