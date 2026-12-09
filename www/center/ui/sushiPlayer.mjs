// sushiPlayer.mjs
// umakamon2 center app : sounds of the sushi picture set
// (C)2026 by KDDI Technology
// Programmed by Claude Code
//
// 寿司セットの音(/wav/sushi/sounds.json にある 4組 32音)を鳴らす。
// 呼び方は colabPlayer-cans.mjs と同じ(play / playSoundOnly)。
// 缶への出力は、colabPlayer の設定(canMode)と缶(cans)をそのまま使う。
// 音が 1 つも読めなかったときは length が 0 になる(呼ぶ側は、いまの音に切り替える)。

import { outputBus } from "/libs/posmp2.mjs";

const LIST_URL = "/wav/sushi/sounds.json";
const LEVEL = 0.7;     // 全体の音量。sounds.json の gain(音ごとにそろえる倍率)に掛ける
const CAN_NUM = 8;     // 缶の数

class sushiPlayer{
  // context: AudioContext / colab: colabPlayer(缶の設定をもらう。無くてもよい)
  constructor(context, colab){
    this.context = context;
    this.colab = colab;
    this.sounds = [];    // {buffer, gain}
    this.gain = 1;
    this.output = null;  // 出力先。null なら posmp2 と同じ出口(outputBus)
  }
  get length(){
    return this.sounds.length;
  }
  setGain(volume){
    this.gain = volume;
  }
  // 録画などで出力先を変えるとき
  setOutput(node){
    this.output = node;
  }
  // 読めた音の数を返す
  async load(){
    let list = null;
    try{
      let res = await fetch(LIST_URL);
      if(res.ok) list = await res.json();
    }catch(e){
      list = null;
    }
    if((list == null) || !Array.isArray(list.sets)){
      console.error("sushiPlayer: " + LIST_URL + " load failed");
      return 0;
    }
    let items = [];
    for(let cnt=0;cnt<list.sets.length;cnt++){
      items = items.concat(list.sets[cnt].items);
    }
    let loaded = await Promise.all(items.map((item) => this._loadSample(item)));
    this.sounds = loaded.filter((s) => s != null);
    return this.sounds.length;
  }
  async _loadSample(item){
    try{
      let res = await fetch(item.file);
      if(!res.ok) return null;
      let buffer = await this.context.decodeAudioData(await res.arrayBuffer());
      return {buffer: buffer, gain: (typeof item.gain == "number")? item.gain : 1};
    }catch(e){
      console.error("sushiPlayer: " + item.file + " load failed");
      return null;
    }
  }
  // 音を鳴らし、缶の出力が入のときは缶も叩く
  play(at, index, velocity){
    if(!this.playSoundOnly(at, index, velocity)) return;
    this.playCanOnly(index, ((at == null)||(at == 0))? undefined : (performance.now() + ((at - this.context.currentTime) * 1000)));
  }
  // 缶だけ叩く(缶の出力が入のとき)。atMs = 叩く時刻(performance.now() の ms。省くと今)
  playCanOnly(index, atMs){
    if((this.colab != undefined) && this.colab.canMode && (this.colab.cans != null)){
      this.colab.cans.play(index % CAN_NUM, undefined, atMs);
    }
  }
  // 音だけ鳴らす。鳴らせたら true
  playSoundOnly(at, index, velocity){
    let sound = this.sounds[index];
    if(sound == undefined) return false;
    this.context.resume();
    let src = this.context.createBufferSource();
    src.buffer = sound.buffer;
    let gain = this.context.createGain();
    gain.gain.value = this.gain * LEVEL * sound.gain * ((velocity == undefined)? 1 : velocity);
    src.connect(gain);
    gain.connect((this.output != null)? this.output : outputBus(this.context));
    src.start((at == null)? 0 : at);
    return true;
  }
}

export default sushiPlayer;
