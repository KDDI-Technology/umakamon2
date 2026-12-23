// bgm-image.mjs
// umakamon2 center app : makes the 64x64 source image of the BGM from the camera
// (C)2026 by KDDI Technology
// Programmed by Claude Code
//
// スタートを押した瞬間のカメラの映像から、曲のもとになる 64x64 の画像を作る。
//   1. 映像を縮める(短い辺を SHRINK_PX に)
//   2. 中央付近の、毎回ちがう位置から 64x64 を切り取る
//   3. 乱数で色を変える(ソラリゼーション / 反転 / 色の入れ替え / ポスタリゼーション)。人だと分からなくするため
// カメラはページを開いたときにつないでおく(押した瞬間にすぐ写せるように)。
// 外付けのカメラ(USB など)がつながっていれば、そちらを使う。無ければ内蔵のカメラ(_pickCamera を参照)。
// ?camera=<名前の一部> を付けると、名前にその文字を含むカメラを使う(確認用・展示で選び直すとき)。
// カメラが無い・許可されないときは、乱数の模様で代わりの画像を作る(曲は必ず作れる)。
// 画像はメモリーの中だけで扱い、保存しない。

const DEB = false;

const SIZE = 64;           // 曲のもとになる画像の 1辺
const SHRINK_PX = 128;     // 縮めたあとの短い辺。64x64 は、その中央付近から切り取る
const CENTER_RANGE = 0.6;  // 切り取る位置を動かす幅(動かせる範囲のうち、中央からこの割合まで)
const POSTER_LEVELS = [3, 4, 5, 6];   // ポスタリゼーションの段数の候補
const POSTER_NOISE = 10;   // 段にそろえたあとに足す揺らぎ(±)。画素の値が数通りだけになると、曲の変化が減るため
const PERMS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
const VIDEO_SIZE = { width: { ideal: 640 }, height: { ideal: 480 } };
// 内蔵・外付けでないカメラの名前(小文字で比べる)。iPhone(連係カメラ)・デスクビュー・仮想カメラも、外付けとは見なさない
const NOT_EXTERNAL = ["facetime", "built-in", "macbook", "imac", "内蔵", "iphone", "ipad", "desk view", "デスクビュー", "virtual", "obs", "snap camera", "zoom"];
// Chrome は USB のカメラの名前の後ろに (ベンダーID:プロダクトID) を付ける。例: "Webcam (1d6c:0103)"
const USB_ID = /\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i;

class bgmImage{
  constructor(){
    this.video = null;
    this.stream = null;
    this.work = null;    // 縮めた映像を描く canvas
    this.last = null;    // 直近に作った画像の情報(確認用)
  }
  // カメラをつなぐ。つなげたら true(つなげなくても capture() は代わりの画像を返す)
  async init(){
    if((navigator.mediaDevices == undefined)||(typeof navigator.mediaDevices.getUserMedia != "function")) return false;
    try{
      // まず既定のカメラで許可をもらう(許可の前はカメラの名前が読めないため)。そのあと、外付けがあれば付け替える
      this.stream = await navigator.mediaDevices.getUserMedia({ video: VIDEO_SIZE, audio: false });
      let want = await this._pickCamera();
      let now = this.stream.getVideoTracks()[0];
      let nowId = ((now != undefined)&&(typeof now.getSettings == "function"))? now.getSettings().deviceId : null;
      if((want != null)&&(want.deviceId != nowId)){
        try{
          let next = await navigator.mediaDevices.getUserMedia({ video: Object.assign({ deviceId: { exact: want.deviceId } }, VIDEO_SIZE), audio: false });
          this.stream.getTracks().forEach((t) => t.stop());
          this.stream = next;
        }catch(e){
          console.error("bgmImage.init() could not switch to \"" + want.label + "\": " + e);   // 既定のカメラのまま使う
        }
      }
      let track = this.stream.getVideoTracks()[0];
      console.log("bgmImage: camera \"" + ((track != undefined)? track.label : "?") + "\"");
      this.video = document.createElement("video");
      this.video.muted = true;
      this.video.playsInline = true;
      this.video.srcObject = this.stream;
      await this.video.play();
    }catch(e){
      console.error("bgmImage.init() camera failed: " + e);
      this.stream = null;
      this.video = null;
      return false;
    }
    return true;
  }
  // 使うカメラを選ぶ。?camera= の指定 > 名前に USB の ID が付いた外付け > 内蔵らしくない名前のもの。
  // どれも無ければ null(既定のカメラのまま)
  async _pickCamera(){
    let list;
    try{
      list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => (d.kind == "videoinput")&&(d.deviceId != ""));
    }catch(e){
      return null;
    }
    if(DEB) console.log("bgmImage cameras: " + list.map((d) => d.label).join(" / "));
    let q = new URLSearchParams(location.search).get("camera");
    if((q != null)&&(q != "")){
      let hit = list.find((d) => d.label.toLowerCase().indexOf(q.toLowerCase()) >= 0);
      if(hit != undefined) return hit;
      console.error("bgmImage: ?camera=" + q + " に合うカメラが無い。[" + list.map((d) => d.label).join(" / ") + "]");
    }
    let external = list.filter((d) => !NOT_EXTERNAL.some((w) => d.label.toLowerCase().indexOf(w) >= 0));
    let usb = external.find((d) => USB_ID.test(d.label));
    if(usb != undefined) return usb;
    return (external.length > 0)? external[0] : null;
  }
  hasCamera(){
    return (this.video != null)&&(this.video.videoWidth > 0);
  }
  // いまの映像から 64x64 RGBA(Uint8ClampedArray。長さ 16384)を作る。
  // 戻り値: { rgba, camera(カメラから作ったか), effects(かけた効果の名前) }
  capture(){
    let img = this.hasCamera()? this._fromCamera() : null;
    let camera = (img != null);
    if(img == null) img = this._fallback();
    let effects = this._recolor(img.data);
    this.last = { camera: camera, effects: effects };
    if(DEB) console.log("bgmImage.capture() camera=" + camera + " effects=" + effects.join(","));
    return { rgba: img.data, camera: camera, effects: effects };
  }
  // 確認用: canvas に描く
  draw(canvas, rgba){
    canvas.width = SIZE;
    canvas.height = SIZE;
    canvas.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(rgba), SIZE, SIZE), 0, 0);
  }
  // 映像を縮めて、中央付近から 64x64 を切り取る。写せなければ null
  _fromCamera(){
    try{
      let vw = this.video.videoWidth;
      let vh = this.video.videoHeight;
      let k = SHRINK_PX / Math.min(vw, vh);
      let w = Math.max(SIZE, Math.round(vw * k));
      let h = Math.max(SIZE, Math.round(vh * k));
      if(this.work == null) this.work = document.createElement("canvas");
      this.work.width = w;
      this.work.height = h;
      let ctx = this.work.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(this.video, 0, 0, w, h);
      // 動かせる範囲(0 〜 w-64)のうち、中央から CENTER_RANGE の割合まで
      let x = Math.round(((w - SIZE) / 2) * (1 + ((Math.random() * 2 - 1) * CENTER_RANGE)));
      let y = Math.round(((h - SIZE) / 2) * (1 + ((Math.random() * 2 - 1) * CENTER_RANGE)));
      return ctx.getImageData(x, y, SIZE, SIZE);
    }catch(e){
      console.error("bgmImage._fromCamera() failed: " + e);
      return null;
    }
  }
  // カメラが無いとき: 色の区画と濃淡の模様
  _fallback(){
    let img = new ImageData(SIZE, SIZE);
    let blocks = [];
    for(let cnt=0;cnt<16;cnt++){
      blocks.push([Math.random() * 255, Math.random() * 255, Math.random() * 255]);
    }
    let a = 2 + (Math.random() * 6);
    for(let y=0;y<SIZE;y++){
      for(let x=0;x<SIZE;x++){
        let blk = blocks[(Math.floor(y / 16) * 4) + Math.floor(x / 16)];
        let i = ((y * SIZE) + x) * 4;
        let wave = 40 * Math.sin(((x + y) / SIZE) * a);
        for(let c=0;c<3;c++){
          img.data[i + c] = blk[c] + wave + (Math.random() * 50);
        }
        img.data[i + 3] = 255;
      }
    }
    return img;
  }
  // 色を変える(data を書き換える)。かけた効果の名前を返す。
  // 必ずポスタリゼーションをかけ、反転か色の入れ替えのどちらかは必ず入る
  _recolor(data){
    let solar = (Math.random() < 0.35);
    let inv = [Math.random() < 0.5, Math.random() < 0.5, Math.random() < 0.5];
    let perm = PERMS[Math.floor(Math.random() * PERMS.length)];
    if(!inv[0] && !inv[1] && !inv[2] && (perm == PERMS[0])) inv[Math.floor(Math.random() * 3)] = true;
    let levels = POSTER_LEVELS[Math.floor(Math.random() * POSTER_LEVELS.length)];
    let step = 255 / (levels - 1);
    for(let i=0;i<data.length;i+=4){
      let src = [data[i], data[i + 1], data[i + 2]];
      for(let c=0;c<3;c++){
        let v = src[perm[c]];
        if(solar && (v > 127)) v = 255 - v;
        if(solar) v *= 2;
        if(inv[c]) v = 255 - v;
        v = Math.round(v / step) * step;
        v += (Math.random() * 2 - 1) * POSTER_NOISE;
        data[i + c] = v;   // Uint8ClampedArray なので 0〜255 に収まる
      }
      data[i + 3] = 255;
    }
    let names = ["posterize" + levels];
    if(solar) names.push("solarize");
    if(inv[0] || inv[1] || inv[2]) names.push("invert" + (inv[0]? "R" : "") + (inv[1]? "G" : "") + (inv[2]? "B" : ""));
    if(perm != PERMS[0]) names.push("swap" + perm.join(""));
    return names;
  }
}

export default bgmImage;
