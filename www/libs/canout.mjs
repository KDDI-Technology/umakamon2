// canout.mjs
// Simple output only Driver for mi:muz:can-RP2040
// (C)2025 by D.F.Mac.@TripArts Music

import pomidi from "/dependencies/rg/deps/pomidi.mjs";   // RG の MIDI(送る時刻を指定できる sendNoteOnAt を使う)

const canNoteNums = [36,38,40,41,43,45,47,48];

// umakamon2: 缶を叩く合図(MIDI)を遅らせる量(ms)。MIDI は WebAudio の音より早く届くので、そのぶんを合わせる。
// RG の STim(cansPlayer2.mjs の syncTime)と同じ役目。CanOut を複数作っても同じ値を使う。
let syncTime = 0;

class CanOut{
  constructor(){
    this.midi = null;
    this.deviceNames = [];
    this.onchange = null;
  }
  async init(){
    console.log("CanOut.init()");
    let midi = new pomidi();
    this.midi = await midi.init();
    if(this.midi != null){
      this.midi.setOnChange(this.#onChange.bind(this));
      await this.#getDeviceList();
    }
    if(this.midi == null){
      return null;
    }else{
      return this;
    }
  }
  static setSyncTime(ms){
    syncTime = Math.max(0, Number(ms) || 0);
  }
  static getSyncTime(){
    return syncTime;
  }
  setOnChange(func){
    this.onchange = func;
  }
  #getDeviceList(){
    console.log("CanOut.#getDeviceList()====>");
    this.deviceNames = [];
    let devCnt = 0;

    for(var cnt=0;cnt<this.midi.outputs.length;cnt++){
      let device = this.midi.outputs[cnt].name;
      if(device.startsWith("mi:muz:can-rp2040-")){
        devCnt ++;
        this.deviceNames.push(device);
      }
    }
  }
  #onChange(){
    console.log("CanOut._onChange()");
    this.#getDeviceList();
    if(this.onchange != null){
      this.onchange(this.deviceNames);
    }
  }
  // 缶を叩く。at = 叩く時刻(performance.now() と同じ時計の ms。省くと今)。
  // RG(cansPlayer2.mjs)と同じく、MIDI の送信時刻を指定して送る(タイマーで待つより揺れが小さい)。
  // 遅らせる量(syncTime)は、その時刻に足す
  play(index,name,at){
    let time = ((typeof at == "number")? Math.max(at, performance.now()) : performance.now()) + syncTime;
    console.log("canout.play() index="+index);
    let target = [];
    let _index = index % canNoteNums.length;
    if(name == undefined){
      target = this.deviceNames;
    }else{
      for(let cnt=0;cnt<this.deviceNames.length;cnt++){
        if(name == this.deviceNames[cnt]){
          target.push(name);
          break;
        }
      }
    }
    console.log("canout.play() target.length="+target.length);
    for(let cnt=0;cnt<target.length;cnt++){
      console.log("target="+target[cnt]);
      this.midi.sendNoteOnAt(time,1,canNoteNums[_index],100,[target[cnt]]);
    }
  }
  getDevices(){
    return this.deviceNames;
  }
  wait(ms){
    return new Promise((resolve)=>{setTimeout(resolve,ms);});
  }
}

export default CanOut;