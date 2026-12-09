// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/audios/beatclock-worklet.js) for umakamon2. Unmodified below this header.

// beatclock-worklet.js : 16分のカウンタをaudioスレッドで刻み、SharedArrayBufferへ書く。
// 読み手(OffscreenCanvasのworker)は毎フレーム値を見るだけなので、メインスレッドの詰まりで取りこぼさない。
// カウンタは単調増加かつ4の倍数が拍頭になるよう位相を合わせて発番する。
//
// SABの中身: [0]=16分カウンタ, [1]=出力レベル(直近のピーク×1000)。
// [2]〜[5]=ドラムを鳴らした回数(kick/snare/hat/other)、[6]〜[9]=その最後の強さ(×1000)。
// メインスレッドが発音の予約をしたときに {type:"hit", kind, vel, at} を送ってくるので、at になったら回数を進める
// (発音と同じタイミングで、メインスレッドの詰まりに左右されない)。SABが小さい(古い)ときは数えない。
// レベルは入力(マスターバス)から算出する。アニメーションが音量に反応するために使う。

// レンダークォンタム(約2.9ms)ごとの減衰率。速すぎるとアニメーション側(30fps=33ms間隔)が
// 読む頃には値が落ち切ってしまい、音量に反応しなくなる(0.92だと33msで0.4倍)。
// 0.985なら33msで0.85倍、半減まで約190msで、直近の音量の包絡として使える。
const LEVEL_DECAY = 0.985;

class beatclock extends AudioWorkletProcessor{
  constructor(){
    super();
    this.arr = null;
    this.level = 0;
    this.running = false;
    this.anchorTime = 0;
    this.anchorStep = 0;
    this.stepTime = 60 / 130 / 4;
    this.hits = [];   // ドラムの発音待ち [{kind, vel, at}] (at の早い順)
    this.port.onmessage = (e)=>{
      let data = e.data;
      switch(data.type){
      case "sab":
        this.arr = new Int32Array(data.sab);
        break;
      case "sync":
        this.stepTime = data.stepTime;
        this.anchorTime = data.anchorTime;
        this.anchorStep = this._nextOrigin(data.phase);
        this.running = true;
        break;
      case "stop":
        this.running = false;
        this.hits = [];
        break;
      case "hit":
        this._addHit(data);
        break;
      }
    };
  }
  // アンカー時刻に対応する番号を決める。過去の値より必ず大きく、かつ phase と同じ4分内位置になるよう選ぶ
  _nextOrigin(phase){
    let last = (this.arr != null)? Atomics.load(this.arr, 0) : 0;
    let base = last + 1;
    let adjust = ((((phase | 0) - base) % 4) + 4) % 4;
    return base + adjust;
  }
  // 発音待ちに入れる(at の早い順を保つ。ロールなどで前後することがある)
  _addHit(h){
    let idx = this.hits.length;
    while((idx > 0) && (this.hits[idx - 1].at > h.at)) idx--;
    this.hits.splice(idx, 0, {kind: h.kind, vel: h.vel, at: h.at});
    if(this.hits.length > 256) this.hits.shift();   // 念のため(止まったまま溜まり続けないように)
  }
  process(inputs){
    if(this.arr != null){
      // ドラム: 発音時刻が来たものの回数を進める
      while((this.hits.length > 0) && (this.hits[0].at <= currentTime)){
        let h = this.hits.shift();
        if(this.arr.length >= 10){
          Atomics.add(this.arr, 2 + h.kind, 1);
          Atomics.store(this.arr, 6 + h.kind, Math.round(h.vel * 1000));
        }
      }
      if(this.running && this.stepTime > 0){
        let step = this.anchorStep + Math.floor((currentTime - this.anchorTime) / this.stepTime);
        if(step > Atomics.load(this.arr, 0)){
          Atomics.store(this.arr, 0, step);
        }
      }
      // 出力レベル(ピーク)。緩やかに減衰させてアニメーション側で扱いやすくする
      let inp = inputs[0];
      let peak = 0;
      if(inp != undefined){
        for(let ch=0;ch<inp.length;ch++){
          let x = inp[ch];
          for(let cnt=0;cnt<x.length;cnt++){
            let a = (x[cnt] < 0)? -x[cnt] : x[cnt];
            if(a > peak) peak = a;
          }
        }
      }
      this.level = (peak > this.level)? peak : (this.level * LEVEL_DECAY);
      Atomics.store(this.arr, 1, Math.round(this.level * 1000));
    }
    return true;
  }
}

registerProcessor("beatclock-processor", beatclock);
