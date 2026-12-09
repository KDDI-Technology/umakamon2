// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/audios/colabPlayer.mjs) for umakamon2. Unmodified below this header.

import Posmp from "./posmp2.mjs";

const DEB = false;

const samples = [
  "/pusher/wav/colab/1.wav",
  "/pusher/wav/colab/2.wav",
  "/pusher/wav/colab/3.wav",
  "/pusher/wav/colab/4.wav",
  "/pusher/wav/colab/5.wav",
  "/pusher/wav/colab/6.wav",
  "/pusher/wav/colab/7.wav",
  "/pusher/wav/colab/8.wav",
  "/pusher/wav/colab/9.wav",
  "/pusher/wav/colab/10.wav",
  "/pusher/wav/colab/11.wav",
  "/pusher/wav/colab/12.wav",
  "/pusher/wav/colab/13.wav",
  "/pusher/wav/colab/14.wav",
  "/pusher/wav/colab/15.wav",
  "/pusher/wav/colab/16.wav"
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
    this._output = null;
  }
  // 出力先(マスターバス)。ロード前に呼ばれてもload()内で適用されるよう保持する
  setOutput(node){
    this._output = node;
    for(let key in this.samplers){
      this.samplers[key].smp.setOutput(node);
    }
  }
  setContext(ctx){
    this.context = ctx;
    for(let key in this.samplers){
      this.samplers[key].smp.setContext(ctx);
    }
  }
  async load(){
    if(DEB) console.log("colabPlayer.load()");
    let res = [];
    let resPromises = [];
    for(let cnt=0;cnt<samples.length;cnt++){
      resPromises.push(this._loadSample(samples[cnt]));
    };
    res = await Promise.all(resPromises);
    for(let cnt=0;cnt<res.length;cnt++){
      this.samplers.push(res[cnt]);
      if(this._output != null) res[cnt].smp.setOutput(this._output);
    }
    this.loaded = true;
    return this.samplers;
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
    let sampler = this.samplers[index].smp;
    let _when = at;
    sampler.play({when:_when},(this.gain*_velocity));
  }
  polyPlay(at,indexes,_len){
    if(DEB) console.log("colabPlayer.polyPlay() at="+at);
    let len = (_len != undefined) ? _len : indexes.length;
    for(let cnt=0;cnt<len;cnt++){
      this.play(at,indexes[cnt],VELOCITY);
    }
  }
}

export default colabPlayer;
