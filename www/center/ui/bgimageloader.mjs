// bgimageloader.mjs
// umakamon app bg imageloader
// (C)2025-2026 by KDDI Technology
// Programmed by H.Kodama (D.F.Mac.@TripArts Music)

const imageUrls = [
  "/img/bg/1.jpg",
  "/img/bg/2.jpg",
  "/img/bg/3.jpg",
  "/img/bg/4.jpg",
  "/img/bg/5.jpg",
  "/img/bg/6.jpg",
  "/img/bg/7.jpg",
  "/img/bg/8.jpg",
  "/img/bg/9.jpg",
  "/img/bg/10.jpg",
  "/img/bg/11.jpg",
  "/img/bg/12.jpg",
  "/img/bg/13.jpg",
  "/img/bg/14.jpg",
  "/img/bg/15.jpg",
  "/img/bg/16.jpg",
  "/img/bg/17.jpg",
  "/img/bg/18.jpg",
  "/img/bg/19.jpg",
  "/img/bg/20.jpg",
  // 2026-12-17 に追加した写真
  "/img/bg/1000002919-trim.jpg",
  "/img/bg/1000002940-trim.jpg",
  "/img/bg/1000002951-trim.jpg",
  "/img/bg/1000002953-trim.jpg",
  "/img/bg/1000002955-trim.jpg",
  "/img/bg/1000002958-trim.jpg",
  "/img/bg/1000002963-trim.jpg",
  "/img/bg/1000002965-trim.jpg",
  "/img/bg/1000002970-trim.jpg",
  "/img/bg/1000002972-trim.jpg",
  "/img/bg/1000002973-trim.jpg",
  "/img/bg/1000002975-trim.jpg",
  "/img/bg/1000002976-trim.jpg",
  "/img/bg/1000002981-trim.jpg",
  "/img/bg/1000002982-trim.jpg",
  "/img/bg/1000002984-trim.jpg",
  "/img/bg/1000002989-trim.jpg",
  "/img/bg/1000002994-trim.jpg",
  "/img/bg/1000002997-trim.jpg"
];

class bgImageLoader{
  // anim: animation-center.mjs。背景は canvas の中に描く(録画に入るように)
  constructor(anim){
    this.anim = anim;
    this.status = "unload";
    this.src = null;
  }
  async load(index){
    this.status = "loading";
    if(index == undefined){
      index = Math.floor(Math.random()*imageUrls.length);
    }
    console.log("bgImageLoader.load() index="+index);
    this.src = imageUrls[index];
    const ok = await this.anim.setBg(this.src);
    this.status = ok ? "loaded" : "unload";
  }
}

export default bgImageLoader;
