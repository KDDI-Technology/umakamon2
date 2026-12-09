// colabPlayer.mjs
// (C)2024 by D.F.Mac.@TripArts Music

import Posmp from "/libs/posmp2.mjs";
import Cans from "/libs/canout.mjs";

const DEB = false;

const samples = [
  "/wav/colab/1.wav",
  "/wav/colab/2.wav",
  "/wav/colab/3.wav",
  "/wav/colab/4.wav",
  "/wav/colab/5.wav",
  "/wav/colab/6.wav",
  "/wav/colab/7.wav",
  "/wav/colab/8.wav",
  "/wav/colab/9.wav",
  "/wav/colab/10.wav",
  "/wav/colab/11.wav",
  "/wav/colab/12.wav",
  "/wav/colab/13.wav",
  "/wav/colab/14.wav",
  "/wav/colab/15.wav",
  "/wav/colab/16.wav"
];

const VELOCITY = 1.4;

class colabPlayer{
  constructor(context) {
    this.path = null;
    this.loaded = false;
    this.samplers = [];
    this.context = context;
    this.context.resume();
    this.gain = 0.5;
    this.cans = null;
    this.canMode = false; // true=on false=off
  }
  setContext(ctx){
    this.context = ctx;
    for(let key in this.samplers){
      this.samplers[key].smp.setContext(ctx);
    }
  }
  setCanMode(onOff){
    this.canMode = onOff;
  }
  async load(){
    if(DEB) console.log("colabPlayer.load()");
    this.cans = new Cans();
    await this.cans.init();
    let res = [];
    let resPromises = [];
    for(let cnt=0;cnt<samples.length;cnt++){
      resPromises.push(this._loadSample(samples[cnt]));
    };
    res = await Promise.all(resPromises);
    for(let cnt=0;cnt<res.length;cnt++){
      this.samplers.push(res[cnt]);
    }

    this.loaded = true;
    return {sampler:this.samplers,sampler2:this.samplers2};
  }
  async _loadSample(sample){
    if(DEB) console.log("colabPlayer._loadSample() sample="+sample);
    return new Promise((resolve)=>{
　　　 let sampler = new Posmp(this.context);
      sampler.init(sample).then((_smp)=>{
        resolve({smp:_smp});
      });
    });
  }
  setGain(volume){
    if(DEB) console.log("colabPlayer.setGain() volume="+volume);
    this.gain = volume;
  }
  play(at,index,_velocity){
    if(DEB) console.log("colabPlayer.play() at="+at+" index="+index+" vel="+_velocity);
    this.context.resume();
    let sampler = this.samplers[index].smp;
    let _when = at;
    sampler.play({when:_when},(this.gain*_velocity));
    this.playCanOnly(index,this._midiTime(at));
  }
  // 音の時刻(AudioContext の秒。null なら今)を、MIDI を送る時刻(performance.now() の ms)に直す
  _midiTime(at){
    return ((at == null)||(at == 0))? undefined : (performance.now() + ((at - this.context.currentTime) * 1000));
  }
  // 缶だけ叩く(缶の出力が入のとき)。atMs = 叩く時刻(performance.now() の ms。省くと今)
  playCanOnly(index,atMs){
    if(this.canMode){
      this.cans.play(index%8,undefined,atMs);
    }
  }
  playSoundOnly(at,index,_velocity){
    if(DEB) console.log("colabPlayer.playSoundOnly() at="+at+" index="+index+" vel="+_velocity);
    this.context.resume();
    let sampler = this.samplers[index].smp;
    let _when = at;
    sampler.play({when:_when},(this.gain*_velocity));
  }
  polyPlay(at,indexes){
    if(DEB) console.log("colabPlayer.polyPlay() at="+at);
    for(let cnt=0;cnt<indexes.length;cnt++){
      this.play(at,indexes[cnt],VELOCITY);
    }
  }
}

export default colabPlayer;
