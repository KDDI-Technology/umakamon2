// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/audios/drums.mjs) for umakamon2. Unmodified below this header.

import Posmp from "./posmp2.mjs";

const DEB = false;

const DEFALULT_VOLUMES={
  hat:0.4,
  kick:0.5,
  snare:0.4,
  other:0.25,
  efx:0.2
};

const DEFAULT_GAIN = 1.2;

class drumsPlayer{
  constructor(context) {
    if(DEB) console.log("drumsPlayer.constructor()");
    this.urls = null;
    this.loaded = false;
    this.samples = {};
    this.context = context;
    this.volumes = {
      hat:DEFALULT_VOLUMES.hat,
      kick:DEFALULT_VOLUMES.kick,
      snare:DEFALULT_VOLUMES.snare,
      other:DEFALULT_VOLUMES.other,
      efx:DEFALULT_VOLUMES.efx
    };
    // 鳴らすたびに呼ぶ(name, vel, at)。VFXをドラムに合わせるため player.mjs が設定する
    this.onHit = null;
  }
  setContext(ctx){
    if(DEB) console.log("drumsPlayer.setContext()");
    this.context = ctx;
    if(!this.loaded){
      if(DEB) console.log("unload");
      return;
    }
    for(let cnt=0;cnt<this.samples.hat.length;cnt++){
      this.samples.hat[cnt].setContext(this.context);
    }
    for(let cnt=0;cnt<this.samples.kicks.length;cnt++){
      this.samples.kicks[cnt].setContext(this.context);
    }
    for(let cnt=0;cnt<this.samples.snares.length;cnt++){
      this.samples.snares[cnt].setContext(this.context);
    }
    for(let cnt=0;cnt<this.samples.others.length;cnt++){
      this.samples.others[cnt].setContext(this.context);
    }
    for(let cnt=0;cnt<this.samples.efx.length;cnt++){
      this.samples.efx[cnt].setContext(this.context);
    }
  }
  updateSamples(urls){
    if(DEB) console.log("drumsPlayer.updateSamples()");
    return new Promise(async (resolve)=>{
      this.urls = urls;
      this.samples = {};
      this.samples.hat = [];
      let pAllRes = [];
      for(let cnt=0;cnt<this.urls.drums.hat.length;cnt++){
        this.samples.hat[cnt] = new Posmp(this.context);
        let p = this.samples.hat[cnt].init(this.urls.drums.hat[cnt]);
        pAllRes.push(p);
      }
      this.samples.kicks = [];
      for(let cnt=0;cnt<this.urls.drums.kicks.length;cnt++){
        this.samples.kicks[cnt] = new Posmp(this.context);
        let p = this.samples.kicks[cnt].init(this.urls.drums.kicks[cnt]);
        pAllRes.push(p);
      }
      this.samples.snares = [];
      for(let cnt=0;cnt<this.urls.drums.snares.length;cnt++){
        this.samples.snares[cnt] = new Posmp(this.context);
        let p = this.samples.snares[cnt].init(this.urls.drums.snares[cnt]);
        pAllRes.push(p);
      }
      this.samples.others = [];
      for(let cnt=0;cnt<this.urls.drums.others.length;cnt++){
        this.samples.others[cnt] = new Posmp(this.context);
        let p = this.samples.others[cnt].init(this.urls.drums.others[cnt]);
        pAllRes.push(p);
      }
      this.samples.efx = [];
      for(let cnt=0;cnt<this.urls.efx.length;cnt++){
        this.samples.efx[cnt] = new Posmp(this.context);
        let p = this.samples.efx[cnt].init(this.urls.efx[cnt]);
        pAllRes.push(p);
      }
      Promise.all(pAllRes).then(()=>{
        if(DEB) console.log("drumsPlayer.updateSamples() done");
        this.loaded = true;
        this.setGain(DEFAULT_GAIN);
        resolve();
      });
    });
  }
  // rate: 再生レート(省略時1.0)。§20: フィルのタムを下降させる輪郭に使う。
  play(name,index,vel,at,rate){
    if(DEB) console.log("drumsPlayer.play() name="+name+" idx="+index+" vel="+vel+" at="+at);
    let instance = null;
    let randPitch = false;
    let _rate = (typeof rate === "number" && rate > 0)? rate : 1.0;
    switch(name){
      case "hat": instance = this.samples.hat; break;
      case "kick": instance = this.samples.kicks; break;
      case "snare": instance = this.samples.snares; break;
      case "other": instance = this.samples.others; break;
      case "efx": instance = this.samples.efx; randPitch=true; break;
      default: break;
    }
    if(instance == null){
      return null;
    }
    if(randPitch == true){
      if(Math.random() > 0.8){
        _rate = Math.random() + 0.5;
      }
    }
    instance[index].play({when:at, rate:_rate},(this.volumes[name]*vel));
    if(this.onHit != null) this.onHit(name, vel, at);
  }
  setMIDIVal2Vol(name,midiValue){
    if(DEB) console.log("drumsPlayer.setMIDIVal2Vol() name="+name+" mVal="+midiValue);
    let max = DEFALULT_VOLUMES[name];
    let val = (midiValue / 127) * max;
    this.setVolume(name,val);
  }
  setVolume(name,volume){
    if(DEB) console.log("drumsPlayer.setVolume() name="+name+" volume="+volume);
    this.volumes[name] = volume;
  }
  setOutput(node){
    if(this.loaded == false) return;
    for(let cnt=0;cnt<this.samples.hat.length;cnt++){
      this.samples.hat[cnt].setOutput(node);
    }
    for(let cnt=0;cnt<this.samples.kicks.length;cnt++){
      this.samples.kicks[cnt].setOutput(node);
    }
    for(let cnt=0;cnt<this.samples.snares.length;cnt++){
      this.samples.snares[cnt].setOutput(node);
    }
    for(let cnt=0;cnt<this.samples.others.length;cnt++){
      this.samples.others[cnt].setOutput(node);
    }
    for(let cnt=0;cnt<this.samples.efx.length;cnt++){
      this.samples.efx[cnt].setOutput(node);
    }
  }
  setGain(gain,at){
    if(DEB) console.log("drumsPlayer.setGain() called");
    if(this.loaded == false){
      console.log("drumsPlayer.setGain() loading does not completed yet.")
      return;
    }
    for(let cnt=0;cnt<this.samples.hat.length;cnt++){
      this.samples.hat[cnt].setGain(gain*DEFAULT_GAIN,at);
    }
    for(let cnt=0;cnt<this.samples.kicks.length;cnt++){
      this.samples.kicks[cnt].setGain(gain*DEFAULT_GAIN,at);
    }
    for(let cnt=0;cnt<this.samples.snares.length;cnt++){
      this.samples.snares[cnt].setGain(gain*DEFAULT_GAIN,at);
    }
    for(let cnt=0;cnt<this.samples.others.length;cnt++){
      this.samples.others[cnt].setGain(gain*DEFAULT_GAIN,at);
    }
    for(let cnt=0;cnt<this.samples.efx.length;cnt++){
      this.samples.efx[cnt].setGain(gain*DEFAULT_GAIN,at);
    }
  }
  resetAllVolumes(){
    if(DEB) console.log("drumsPlayer.resetAllVolumes()");
    for(let name in DEFALULT_VOLUMES){
      this.resetVolume(name);
    }
  }
  resetVolume(name){
    if(DEB) console.log("drumsPlayer.resetVolume() name="+name);
    this.setVolume(name,DEFALULT_VOLUMES[name]);
  }
  stop(){
    if(DEB) console.log("drumsPlayer.stop()");
    for(let cnt=0;cnt<this.samples.hat.length;cnt++){
      this.samples.hat[cnt].stop();
      this.samples.hat[cnt] = null;
    }
    this.samples.hat = null;
    for(let cnt=0;cnt<this.samples.kicks.length;cnt++){
      this.samples.kicks[cnt].stop();
      this.samples.kicks[cnt] = null;
    }
    this.samples.kicks = null;
    for(let cnt=0;cnt<this.samples.snares.length;cnt++){
      this.samples.snares[cnt].stop();
      this.samples.snares[cnt] = null;
    }
    this.samples.snares = null;
    for(let cnt=0;cnt<this.samples.others.length;cnt++){
      this.samples.others[cnt].stop();
      this.samples.others[cnt] = null;
    }
    this.samples.others = null;
    for(let cnt=0;cnt<this.samples.efx.length;cnt++){
      this.samples.efx[cnt].stop();
      this.samples.efx[cnt] = null;
    }
    this.samples.efx = null;
    this.samples = null;
    this.urls = null;
  }
}

export default drumsPlayer;
