// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/audios/looper2.mjs) for umakamon2. Unmodified below this header.

// looper2.mjs
//
// 2026版looper: AudioWorklet + WASM(C++)による軽量スクラッチ再生器。
// 従来のlooper.mjsは逆再生用PCMを複製して2本のBufferSourceを切り替えていたが、
// 本実装はWASMコア(looper.wasm)が倍精度の再生ヘッドを直接動かすため、
// 1つのバッファで負のレート・自由なシークが可能(逆再生バッファ不要でメモリ半減)。
//
// 既存looper.mjsとAPI互換: init(src) / setContext / start(at,rate,gain) /
// setfilterGain(at,value) / setMasterGain(at,value) / setSpeed(at,rate) /
// stop() / dispose() / resume() / isPlaying()
// 追加API:
//   setPosition(sec)      … 再生ヘッドを任意位置へジャンプ(スクラッチ。WASM側でデクリック)
//   setPositionAt(at,sec) … 指定時刻でジャンプ(28章。先読みスケジューラ用)
//   setSpeedStep(at,rate) … 指定時刻でレートを瞬時に切り替え(ランプ無し)
//   setScratchGain(at,v,ramp) … スクラッチ用のゲイン操作(クロスフェーダー)
//   getPosition()         … Promise<sec> 現在の再生位置
//   setLoopRange(s0,s1)   … ループ範囲を秒で指定
//   setSpeed(at,rate)     … rateは負値可。at指定時はlinearRampで滑らかに変化(0跨ぎ可)
const LOGLEVEL = 0; // 0: none, 1: errLog only, 2: inoLog+errLog

const MASTER_DEFAULT_GAIN = 0.55;
const GAIN_FADE = 0.012; // 36章: ゲイン即時変更時のマイクロフェード(クリック防止)

const SRC_BLOCKS = 32; // 28章: 素材を何分割してピークを測るか(スクラッチの掴み所と音量の計算に使う)

const WORKLET_URL = new URL("./looper-worklet.js", import.meta.url);
const WASM_URL = new URL("./looper.wasm", import.meta.url);

let wasmBytesPromise = null;
function fetchWasmBytes(){
  if(wasmBytesPromise == null){
    wasmBytesPromise = fetch(WASM_URL).then((res)=>{
      if(!res.ok) throw new Error("looper.wasm fetch error: "+res.status);
      return res.arrayBuffer();
    });
  }
  return wasmBytesPromise;
}

// AudioContextごとにaddModuleを1回だけ行う
const moduleAdded = new WeakMap();
function ensureModule(ctx){
  let p = moduleAdded.get(ctx);
  if(p == null){
    p = ctx.audioWorklet.addModule(WORKLET_URL);
    moduleAdded.set(ctx, p);
  }
  return p;
}

class looper2 {
  constructor(context){
    this.audioctx = null;
    if(context != undefined){
      this.audioctx = context;
    }
    this.rythmicFilter = null;
    this.masterVolume = null;
    this._output = null;
    this.node = null;
    this.sampleRate = 0;
    this.durationSec = 0;
    this.srcRms = 0;
    this.srcPeak = 0;
    this.blockPeaks = null;
    this.gStarted = false;
    this._posResolvers = [];
    this._pending = null; // node準備前に受けたstart/setSpeedの保留値
    // ゲインノードは同期生成する(旧looperと同じ)。非同期の_setupGraph内で生成すると、
    // 準備完了前にsetMasterGain等が呼ばれてnull参照で例外になり、呼び出し元のゲイン自動化を
    // 巻き添えで中断させるバグがあった(「AMスライダーを触るまで音が出ない」の原因)。
    if(this.audioctx != null){
      this._ensureGains();
    }
  }
  _ensureGains(){
    if(this.rythmicFilter != null){
      return;
    }
    this.rythmicFilter = this.audioctx.createGain();
    this.masterVolume = this.audioctx.createGain();
    this.rythmicFilter.gain.value = 0;
    this.masterVolume.gain.value = MASTER_DEFAULT_GAIN;
    this.rythmicFilter.connect(this.masterVolume);
    this.masterVolume.connect(this._output || this.audioctx.destination);
  }
  // 出力先(マスターバス)。ノード生成前に呼ばれても_ensureGains()で反映されるよう保持する
  setOutput(node){
    this._output = node;
    if(this.masterVolume != null){
      this.masterVolume.disconnect();
      this.masterVolume.connect(node);
    }
  }
  init(src){
    return new Promise((resolve,reject)=>{
      infoLog("looper2.init() with:["+src+"]");
      if(this.audioctx == null){
        window.AudioContext = window.AudioContext||window.webkitAudioContext;
        this.audioctx = new AudioContext();
      }
      this._setupGraph().then(()=>{
        if(src != null){
          this.src = src;
          return this._load(this.src).then(()=>{
            infoLog("looper2.init()->load() :"+this.src+" done");
            resolve(this);
          });
        }else{
          infoLog("looper2.init() only -> done");
          resolve(this);
        }
      }).catch((err)=>{
        errLog("looper2.init() error: "+err);
        reject(err);
      });
    });
  }
  async _setupGraph(){
    this._ensureGains();
    await ensureModule(this.audioctx);
    let bytes = await fetchWasmBytes();
    this.node = new AudioWorkletNode(this.audioctx, "looper-processor", {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      processorOptions: { wasmBytes: bytes }
    });
    this.node.port.onmessage = (e)=>{ this._onMessage(e.data); };
    this.node.connect(this.rythmicFilter);
    this.sampleRate = this.audioctx.sampleRate;
    // 準備完了前にstart()/setSpeed()が呼ばれていた場合はここで適用する。
    // ambient側のstart()はフラグ消費で一度しか呼ばれないため、取り逃すと永久に無音になる。
    if(this._pending != null){
      let p = this._pending;
      this._pending = null;
      if(p.gain != undefined){
        this.rythmicFilter.gain.value = p.gain;
      }
      if(p.rate != undefined){
        this.setSpeed(0, p.rate);
      }
    }
  }
  _onMessage(m){
    if(m.type == "position"){
      let sec = m.frame / this.sampleRate;
      let rs = this._posResolvers;
      this._posResolvers = [];
      for(const r of rs) r(sec);
    }else if(m.type == "error"){
      errLog("looper2 worklet error: "+m.message);
    }
  }
  setContext(ctx){
    console.log("looper2.setContext()");
    this.audioctx = ctx;
    // グラフはinit()/_setupGraph()で作り直す前提(旧looperと同じく再init運用)
  }
  _load(src){
    return new Promise((resolve,reject)=>{
      infoLog("looper2._load("+src+") start");
      fetch(src).then((res)=>{
        if(res.ok){
          return res.arrayBuffer();
        }else{
          throw new Error(res.status);
        }
      }).then(async (buf)=>{
        let audioBuf = await this.audioctx.decodeAudioData(buf);
        this.durationSec = audioBuf.duration;
        let frames = audioBuf.length;
        // チャンネルデータのコピーをtransferしてworkletへ(以後メインスレッド側には残らない)
        let chL = new Float32Array(frames);
        audioBuf.copyFromChannel(chL, 0);
        let chR = null;
        let transfers = [chL.buffer];
        if(audioBuf.numberOfChannels > 1){
          chR = new Float32Array(frames);
          audioBuf.copyFromChannel(chR, 1);
          transfers.push(chR.buffer);
        }
        // 28章: スクラッチの音量と掴み所を素材によらず揃えるため、
        // 全体のRMS/ピークと、32分割した区間ごとのピーク(音の詰まっている場所の目印)を測っておく
        // (transferすると読めなくなるのでpostMessageの前に測る)
        let sum = 0;
        let cnt2 = 0;
        let peak = 0;
        let blocks = new Float32Array(SRC_BLOCKS);
        let blockLen = Math.ceil(frames / SRC_BLOCKS);
        for(let cnt=0;cnt<chL.length;cnt+=4){
          let a = (chL[cnt] < 0)? -chL[cnt] : chL[cnt];
          if(a > peak) peak = a;
          let bi = Math.floor(cnt / blockLen);
          if((bi < SRC_BLOCKS)&&(a > blocks[bi])) blocks[bi] = a;
          sum += chL[cnt]*chL[cnt];
          cnt2 ++;
        }
        this.srcRms = (cnt2 > 0)? Math.sqrt(sum/cnt2) : 0;
        this.srcPeak = peak;
        this.blockPeaks = blocks;
        this.node.port.postMessage({type:"load", chL:chL, chR:chR, frames:frames}, transfers);
        infoLog("looper2._load() done!");
        resolve();
      }).catch((e)=>{
        errLog("looper2._load() ERROR: "+e);
        reject(e);
      });
    });
  }
  start(at,rate,gain){
    infoLog("looper2.start()");
    if(this.gStarted == false){
      this.gStarted = true;
      this.audioctx.resume();
      if(this.rythmicFilter != null){
        this.rythmicFilter.gain.value = gain;
      }
    }
    if(this.node == null){
      // node準備前: 保留して_setupGraph完了時に適用(gStartedは立てておき、以後のsetfilterGain等を活かす)
      this._pending = { rate:rate, gain:gain };
      return;
    }
    this.setSpeed(at,rate);
  }
  setfilterGain(at,value){
    infoLog("looper2.setfilterGain() at="+at+" value="+value);
    if(this.rythmicFilter == null) return;
    if(this.gStarted == true){
      if(value < 0.01){
        value = 0.01;
      }
      if(at == 0){
        this.rythmicFilter.gain.value = value;
      }else{
        this.rythmicFilter.gain.exponentialRampToValueAtTime(value,at);
      }
    }
  }
  setMasterGain(at,value){ // val = 0-1
    infoLog("looper2.setMasterGain() at="+at+" value="+value);
    if(this.masterVolume == null) return;
    let setValue = value*MASTER_DEFAULT_GAIN;
    if(at == 0){
      let now = this.audioctx.currentTime;
      this.masterVolume.gain.cancelScheduledValues(now);
      this.masterVolume.gain.setValueAtTime(this.masterVolume.gain.value,now);
      this.masterVolume.gain.linearRampToValueAtTime(setValue,now+GAIN_FADE); // 36章: クリック防止
    }else{
      this.masterVolume.gain.linearRampToValueAtTime(setValue,at);
    }
  }
  // rateは負値も可。旧looperと違い1本のパラメータなので0を跨ぐ変化もそのまま滑らかに通る
  setSpeed(at,rate){
    infoLog("looper2.setSpeed() at="+at+" rate="+rate);
    if(this.node == null){
      // node準備前は保留(最後に指定されたrateが準備完了時に適用される)
      if(this._pending == null) this._pending = {};
      this._pending.rate = rate;
      return;
    }
    let p = this.node.parameters.get("rate");
    if(at == 0){
      p.cancelScheduledValues(this.audioctx.currentTime);
      p.setValueAtTime(rate, this.audioctx.currentTime);
    }else{
      p.linearRampToValueAtTime(rate, at);
    }
  }
  setPosition(sec){
    if(this.node == null) return;
    this.node.port.postMessage({type:"position", frame: sec*this.sampleRate});
  }
  // 28章: 指定時刻(AudioContextの時計)で再生ヘッドを飛ばす。先読みスケジューラから使う。
  // AudioParamと違いportメッセージは即時到達なので、worklet側で時刻まで保持してから適用する。
  setPositionAt(at, sec){
    if(this.node == null) return;
    this.node.port.postMessage({type:"positionAt", frame: sec*this.sampleRate, time: at});
  }
  // レートを時刻atで瞬時に切り替える(ランプ無し)。スクラッチの折り返しに使う
  setSpeedStep(at, rate){
    if(this.node == null){
      if(this._pending == null) this._pending = {};
      this._pending.rate = rate;
      return;
    }
    this.node.parameters.get("rate").setValueAtTime(rate, at);
  }
  // スクラッチ用のゲイン。step=クロスフェーダーの開閉(瞬時)、ramp=滑らかな増減。
  setScratchGain(at, value, ramp){
    if(this.rythmicFilter == null) return;
    let v = (value < 0.0001)? 0.0001 : value;
    if(ramp == true){
      this.rythmicFilter.gain.linearRampToValueAtTime(v, at);
    }else{
      this.rythmicFilter.gain.setValueAtTime(v, at);
    }
  }
  getDuration(){
    return this.durationSec;
  }
  // 素材のRMS/ピーク(28章。スクラッチ時のゲイン正規化に使う)
  getRms(){
    return this.srcRms;
  }
  getPeak(){
    return this.srcPeak;
  }
  // 28章: 中央付近(30〜70%)で最も音の詰まっている位置。offsetRatioぶんだけずらして返す。
  // 中央がたまたま無音の素材でも、スクラッチが空振りしない。
  findScratchPos(offsetRatio){
    if((this.blockPeaks == null)||(this.durationSec <= 0)) return this.durationSec * 0.5;
    let lo = Math.floor(SRC_BLOCKS * 0.3);
    let hi = Math.ceil(SRC_BLOCKS * 0.7);
    let best = lo;
    for(let cnt=lo;cnt<hi;cnt++){
      if(this.blockPeaks[cnt] > this.blockPeaks[best]) best = cnt;
    }
    let ratio = ((best + 0.5) / SRC_BLOCKS) + (offsetRatio || 0);
    if(ratio < 0.05) ratio = 0.05;
    if(ratio > 0.95) ratio = 0.95;
    return this.durationSec * ratio;
  }
  // 指定位置付近のピーク(前後の区間も含む。スクラッチはその場で前後に動くため)
  getPeakAt(sec){
    if((this.blockPeaks == null)||(this.durationSec <= 0)) return this.srcPeak;
    let bi = Math.floor((sec / this.durationSec) * SRC_BLOCKS);
    let p = 0;
    for(let cnt=bi-1;cnt<=bi+1;cnt++){
      if((cnt < 0)||(cnt >= SRC_BLOCKS)) continue;
      if(this.blockPeaks[cnt] > p) p = this.blockPeaks[cnt];
    }
    let floorVal = this.srcPeak * 0.15; // ほぼ無音の場所でも持ち上げ過ぎない
    return (p > floorVal)? p : floorVal;
  }
  // 現在の出力ゲイン(マスター音量+曲のgainカーブ)。スクラッチの持ち上げ量の計算に使う
  getOutputGain(){
    return (this.masterVolume != null)? this.masterVolume.gain.value : 0;
  }
  getPosition(){
    return new Promise((resolve)=>{
      if(this.node == null){ resolve(0); return; }
      this._posResolvers.push(resolve);
      this.node.port.postMessage({type:"query"});
    });
  }
  setLoopRange(startSec, endSec){
    if(this.node == null) return;
    this.node.port.postMessage({type:"loop", start:startSec*this.sampleRate, end:endSec*this.sampleRate});
  }
  stop(){
    infoLog("looper2.stop()");
    if(this.node != null){
      let p = this.node.parameters.get("rate");
      p.cancelScheduledValues(this.audioctx.currentTime);
      p.setValueAtTime(0, this.audioctx.currentTime);
    }
    if(this.rythmicFilter != null){
      this.rythmicFilter.gain.value = 0;
    }
    this.gStarted = false;
  }
  dispose(){
    this.stop();
    if(this.node != null){
      // plan4 §5.5 P1-1: worklet側へ停止を伝える(素材PCMを載せたwasmメモリを解放させる)。
      // port.close() はしない: 直前の postMessage が確実に届くことを優先する。
      try{ this.node.port.postMessage({type:"dispose"}); }catch(e){}
      this.node.port.onmessage = null;
      this.node.disconnect();
      this.node = null;
    }
    if(this.rythmicFilter != null){
      this.rythmicFilter.disconnect();
      this.rythmicFilter = null;
    }
    if(this.masterVolume != null){
      this.masterVolume.disconnect();
      this.masterVolume = null;
    }
  }
  resume(){
    infoLog("looper2.resume()");
    this.audioctx.resume();
  }
  isPlaying(){
    infoLog("looper2.isPlaying()");
    return this.gStarted;
  }
  wait(ms){
    infoLog("looper2.wait()");
    return new Promise((resolve)=>{setTimeout(resolve,ms);});
  }
}

let infoLog = (str)=>{};
let errLog = (str)=>{};
let setLogLevel = function(log){
  if(log > 1){
    infoLog = console.log.bind(console, "%c%s", "color:blue;");
  }
  if(log > 0){
    errLog = console.log.bind(console, "%c%s", "color:red;font-weight:bold;");
  }
};

setLogLevel(LOGLEVEL);

export default looper2;
