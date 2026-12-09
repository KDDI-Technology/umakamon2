// chicken.mjs
// umakamon2 center app : chicken controller (Web MIDI, main thread)
// (C)2026 by KDDI Technology
// Programmed by Claude Code
//
// 叫ぶチキンコントローラー(XIAO RP2040)の Note On(100)を受ける。Web MIDI は Worker で使えないので
// メインスレッドに置き、絵は animation-center.mjs の startChicken() で出す。

import MIDI from "/dependencies/rg/deps/pomidi.mjs";

const DEB = false;

const DEVICE_NAME = "XIAO RP2040";
const NOTE_CHICKEN = 100;
const LOCK_MS = 5000;   // 一度鳴いたら、この時間は次を受けない

class chicken{
  constructor(){
    this.midi = null;
    this.onChicken = null;
    this.lockTimer = null;
  }
  // Web MIDI が使えないときは null
  async init(){
    if(DEB) console.log("chicken.init()");
    try{
      this.midi = await (new MIDI()).init();
    }catch(e){
      console.error("chicken.init() MIDI init failed: " + e);
      this.midi = null;
    }
    if(this.midi == null) return null;
    this.midi.setHandler(this._onMIDI.bind(this), DEVICE_NAME);
    return this;
  }
  setOnChicken(func){
    this.onChicken = func;
  }
  _onMIDI(e){
    const message = e.data[0] & 0xf0;
    if(DEB) console.log("chicken.onMIDI() mes: " + message + " d1:" + e.data[1] + " d2:" + e.data[2]);
    if((message != 0x90) || (e.data[1] != NOTE_CHICKEN)) return;
    if(this.lockTimer != null) return;
    this.lockTimer = setTimeout(() => {
      this.lockTimer = null;
    }, LOCK_MS);
    if(this.onChicken != null){
      this.onChicken();
    }
  }
}

export default chicken;
