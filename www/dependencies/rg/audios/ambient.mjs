// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/audios/ambient.mjs) for umakamon2. Unmodified below this header.

// 2026版: looperをAudioWorklet+WASM版(looper2)に差し替え(2026/plan.md 13章)。API互換。
import Looper from "./looper2.mjs";

const DEB = false;

class ambient{
  constructor(context) {
    this.urls = null;
    this.loaded = false;
    this.samples = {};
    this.context = context;
    this.playing = false;
    this._output = null;
  }
  // 出力先(マスターバス)。looperは曲ごとに作り直されるので保持して都度適用する
  setOutput(node){
    this._output = node;
    if(this.samples.ambient == null) return;
    for(let cnt=0;cnt<this.samples.ambient.length;cnt++){
      this.samples.ambient[cnt].setOutput(node);
    }
  }
  async updateSamples(urls){
    if(DEB) console.log("ambient.updateSamples()");
    this.urls = urls;
    this.samples = {};
    this.samples.ambient = [];
    let pAllRes = [];
    for(let cnt=0;cnt<this.urls.ambient.length;cnt++){
      this.samples.ambient[cnt] = new Looper(this.context);
      if(this._output != null) this.samples.ambient[cnt].setOutput(this._output);
      let p = this.samples.ambient[cnt].init(this.urls.ambient[cnt]);
      pAllRes.push(p);
    }
    Promise.all(pAllRes).then(()=>{
      if(DEB) console.log("ambient.updateSamples() done")
      this.loaded = true;
    });
  }
  setContext(ctx){
    if(DEB) console.log("ambient.setContext() isLoaded="+this.loaded);
    this.context = ctx;
    if(!this.loaded){
      return;
    }
    if(DEB) console.log("ambient nums="+this.samples.ambient.length);
    for(let cnt=0;cnt<this.samples.ambient.length;cnt++){
      if(DEB) console.log("ambient.setContext() looper"+cnt+" set");
      this.samples.ambient[cnt].setContext(ctx);
    }
  }
  start(){
    if(DEB) console.log("ambient.start()");
    if(this.playing == false){
      this.playing = true;
      for(let cnt=0;cnt<this.samples.ambient.length;cnt++){
        this.samples.ambient[cnt].start(0,0,0);
      }
    }
  }
  isPlaying(){
    if(DEB) console.log("ambient.isPlaying()");
    for(let cnt=0;cnt<this.samples.ambient.length;cnt++){
      if(this.samples.ambient[cnt].isPlaying()){
        return true;
      }
    }
    return false;
  }
  pause(index){
    if(DEB) console.log("ambient.pause()");
    this.samples.ambient[index].stop();
  }
  resume(index){
    if(DEB) console.log("ambient.resume()");
    this.samples.ambient[index].start(0,0,0);
  }

  stop(){
    if(DEB) console.log("ambient.stop()");
    for(let cnt=0;cnt<this.samples.ambient.length;cnt++){
      this.samples.ambient[cnt].stop();
    }
    this.playing = false;
  }
  dispose(){
    if(DEB) console.log("ambient.dispose()");
    for(let cnt=0;cnt<this.samples.ambient.length;cnt++){
      this.samples.ambient[cnt].dispose();
      this.samples.ambient[cnt] = null;
    }
    this.samples.ambient = null;
    this.urls = null;
    this.samples = null;
    this.playing = false;
  }
  setfilterGain(index,at,value){
    if(DEB) console.log("ambient.setfilterGain()");
    this.samples.ambient[index].setfilterGain(at,value);
  }
  setMasterGain(index,at,value){
    if(DEB) console.log("ambient.setMasterGain()");
    this.samples.ambient[index].setMasterGain(at,value);
  }
  setSpeed(index,at,rate){
    if(DEB) console.log("ambient.setSpeed()");
    this.samples.ambient[index].setSpeed(at,rate);
  }
  // 28章: スクラッチ用。looper2の追加APIへの素通し(未ロード時は何もしない)
  _looper(index){
    if((this.samples == null)||(this.samples.ambient == null)) return null;
    if((index == null)||(this.samples.ambient[index] == null)) return null;
    return this.samples.ambient[index];
  }
  getDuration(index){
    let l = this._looper(index);
    return (l != null)? l.getDuration() : 0;
  }
  getRms(index){
    let l = this._looper(index);
    return (l != null)? l.getRms() : 0;
  }
  getPeak(index){
    let l = this._looper(index);
    return (l != null)? l.getPeak() : 0;
  }
  findScratchPos(index,offsetRatio){
    let l = this._looper(index);
    return (l != null)? l.findScratchPos(offsetRatio) : 0;
  }
  getPeakAt(index,sec){
    let l = this._looper(index);
    return (l != null)? l.getPeakAt(sec) : 0;
  }
  getOutputGain(index){
    let l = this._looper(index);
    return (l != null)? l.getOutputGain() : 0;
  }
  setPositionAt(index,at,sec){
    let l = this._looper(index);
    if(l != null) l.setPositionAt(at,sec);
  }
  setSpeedStep(index,at,rate){
    let l = this._looper(index);
    if(l != null) l.setSpeedStep(at,rate);
  }
  setScratchGain(index,at,value,ramp){
    let l = this._looper(index);
    if(l != null) l.setScratchGain(at,value,ramp);
  }
  /**
   * 汎用パラメータ制御 (IParamControllable 準拠)
   */
  setControl(paramName, value, time, rampTime = 0.015, rampType = 'linear') {
    if (this.samples && this.samples.ambient) {
      for (let cnt = 0; cnt < this.samples.ambient.length; cnt++) {
        if (paramName === 'speed' || paramName === 'rate') {
          this.setSpeed(cnt, time, value);
        } else if (paramName === 'gain' || paramName === 'volume') {
          this.setMasterGain(cnt, time, value);
        } else if (paramName === 'filter' || paramName === 'cutoff') {
          this.setfilterGain(cnt, time, value);
        }
      }
    }
  }
}

export default ambient;
