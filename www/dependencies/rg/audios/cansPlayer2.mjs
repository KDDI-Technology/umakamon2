// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/audios/cansPlayer2.mjs) for umakamon2. Unmodified below this header.

// posmp version (for static audio context)
import Posmp from "./posmp2.mjs";
import MIDI from "../deps/pomidi.mjs";

const DEB = false;

const DEFAULT_CANS_GAIN = 0.9;
const DEFAULT_MASTER_GAIN = 1.2;

const WAV_PRE_PATH = "/pusher/wav/cans/";

const noteNums = [36,38,40,41,43,45,47,48,49,50,51,52,53,54,55,56];

class cansPlayer{
  constructor(context) {
    this.path = null;
    this.loaded = false;
    this.samplers = [];
    this.midi = null;
    this.context = context;
    this.context.resume();
    this.cansGain = DEFAULT_CANS_GAIN;
    this.masterGain = DEFAULT_MASTER_GAIN;
    this.isCansMuted = true;
    this._output = null;
    this.syncTime = 0;
  }
  async init(mode){
    if(DEB) console.log("cansPlayer.init() mode="+mode);
    if(mode == "real"){
      this.mode = mode;
      let midi = new MIDI();
      this.midi = await midi.init();
      this.startTime = performance.now() - this.context.currentTime * 1000;
    }
  }
  setContext(ctx){
    this.context = ctx;
    for(let cnt=0;cnt<this.samplers.length;cnt++){
      this.samplers[cnt].setContext(ctx);
    }
    this.startTime = performance.now() - this.context.currentTime * 1000;
  }
  getMIDITime(audioTime){
    if(DEB) console.log("cansPlayer.getMIDITime() audioTime="+audioTime);
    let duration;
    if(audioTime == 0){
      duration = 0;
    }else{
      duration = audioTime - this.context.currentTime;
    }
    return performance.now() + (duration * 1000)+this.syncTime;
  }
  async load(){
    if(DEB) console.log("cansPlayer.load()");
    let res = [];
    let resPromises = [];
    for(let cnt=0;cnt<noteNums.length;cnt++){
      resPromises.push(this._loadSample(noteNums[cnt]));
    }
    res = await Promise.all(resPromises);
    this.samplers = res;
    if(DEB) console.log("promise.res.length="+this.samplers.length)
    if(this._output != null){
      for(let cnt=0;cnt<this.samplers.length;cnt++){
        this.samplers[cnt].setOutput(this._output);
      }
    }
    // ロード完了前にsetGain()が呼ばれた場合(RESET直後のミキサー再適用など)はsamplersが空で適用できていない。
    // 保存済みのmasterGainをここで適用する(無いとスライダーを動かすまでミキサー音量が効かない)。
    for(let cnt=0;cnt<this.samplers.length;cnt++){
      this.samplers[cnt].setGain(this.masterGain);
    }
    this.loaded = true;
    return this.samplers;
  }
  async _loadSample(_num){
    if(DEB) console.log("cansPlayer._loadSample() sample="+sample);
    return new Promise((resolve)=>{
　　　 let sampler = new Posmp(this.context);
      sampler.init(WAV_PRE_PATH+_num+".wav").then((_smp)=>{
        resolve(_smp);
      });
    });
  }
  // 出力先(マスターバス)。ロード前に呼ばれてもload()内で適用されるよう保持する
  setOutput(node){
    this._output = node;
    for(let cnt=0;cnt<this.samplers.length;cnt++){
      this.samplers[cnt].setOutput(node);
    }
  }
  setGain(volume,at){
    if(DEB) console.log("cansPlayer.setGain() volume="+volume);
    this.masterGain = DEFAULT_MASTER_GAIN*volume;
    for(let cnt=0;cnt<this.samplers.length;cnt++){
      this.samplers[cnt].setGain(this.masterGain,at);
    }
  }
  play(at,_note,_velocity){
    if(DEB) console.log("cansPlayer.play() at="+at+" note="+_note+" vel="+_velocity);
    this.samplers[_note].play({when:at},(this.cansGain*_velocity));
    if(this.mode == "real"){
      let midiTime = this.getMIDITime(at);
      if(this.midi != null){
        if(this.isCansMuted == false){
          this.midi.sendNoteOnAt(midiTime,noteNums[_note],1);
        }
      }else{
        if(DEB) console.log("MIDI is not supported!");
      }
    }
  }
  polyPlay(at,_notes,_len){
    if(DEB) console.log("cansPlayer.polyPlay() at="+at);
    let len = (_len != undefined) ? _len : _notes.length;
    for(let cnt=0;cnt<len;cnt++){
      this.play(at,_notes[cnt].note,_notes[cnt].velocity);
    }
  }
  setSyncTime(time){
    this.syncTime = time;
  }
  setMuteCans(mode){
    this.isCansMuted = mode;
  }
}

export default cansPlayer;
