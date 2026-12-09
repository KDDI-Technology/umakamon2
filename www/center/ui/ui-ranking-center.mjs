// ui-ranking-center.mjs
// umakamon2 center app : user ranking
// (C)2025-2026 by KDDI Technology
// Programmed by H.Kodama (D.F.Mac.@TripArts Music) / Claude Code
//
// ランキング(得点トップ10 と ゲスト過去30分トップ3)のデータをサーバーから受けて、表示を指示する。
// 表は canvas の中に描く(animation-center.mjs → Worker。録画に入るように DOM から移した)。
// DOM に残しているのは、表示を切り替えるボタンだけ。

import avatar from "/libs/animal-avatar-generator.esm.js";

const html = `
<style>
#uiRankToggle{
  position:absolute;
  top:10px;
  right:10px;
  width:40px;
  height:40px;
  cursor:pointer;
  background-color:white;
  background-image:url(/img/ranking.png);
  background-position:center;
  background-repeat:no-repeat;
  background-size:contain;
  border-radius:5px;
}
</style>
<slot></slot>
<div id="uiRankToggle"></div>
`;

const CENTER_ROWS = 10;
const GUEST_ROWS = 3;
const ICON_PX = 40;   // アイコンの画素数(表示は 20px。拡大に備えて2倍で作る)

class uiRankingCenter{
  // dom: ボタンを置く要素 / socket: サーバーとの接続 / anim: animation-center.mjs
  constructor(dom,socket,anim){
    this.dom = dom;
    this.shadow = this.dom.attachShadow({ mode: "open" });
    this.socket = socket;
    this.anim = anim;
    this.status = "hide";
    this.guestSeq = 0;
  }
  async init(){
    this.shadow.appendChild(this.#makeDomFromTemplate(html));
    this.$toggle = this.shadow.querySelector("#uiRankToggle");
    this.$toggle.onclick = () => {
      if(this.status == "hide"){
        this.show();
      }else{
        this.hide();
      }
    };
    this.socket.on("rankingUpdate",(data)=>{
      this.#updateView(data);
    });
    // サーバーでランキングがリセットされた
    this.socket.on("rankingReset",()=>{
      this.reload();
    });
    await this.#updateRanking();
    await this.#updateCenterScores();
  }
  // サーバーから取り直して、表を描き直す
  async reload(){
    await this.#updateRanking();
    await this.#updateCenterScores();
  }
  click(){
    this.$toggle.click();
  }
  hide(){
    this.anim.hideRanking();
    this.status = "hide";
  }
  show(){
    this.anim.showRanking();
    this.status = "show";
  }
  updateCenterScores(scores){
    this.#updateCenterView(scores);
  }
  async #updateRanking(){
    const ranking = await this.#getRanking();
    await this.#updateView(ranking);
  }
  async #updateCenterScores(){
    const scores = await this.#getCenterScores();
    this.#updateCenterView(scores);
  }
  async #updateView(ranking){
    if((ranking == null)||(ranking.users == undefined)){
      return;
    }
    // アイコンを画像にするのを待つ間に次の更新が来たら、古いほうは捨てる
    this.guestSeq ++;
    const seq = this.guestSeq;
    const num = (ranking.users.length > GUEST_ROWS)? GUEST_ROWS : ranking.users.length;
    const rows = [];
    for(let cnt=0;cnt<num;cnt ++){
      const user = ranking.users[cnt];
      const icon = await this.#genIcon(user.icon);
      rows.push({rank:cnt+1, name:String((user.name != undefined)? user.name : ""), score:user.score, icon:icon});
    }
    if(seq != this.guestSeq){
      for(let cnt=0;cnt<rows.length;cnt++){
        if(rows[cnt].icon != null){
          rows[cnt].icon.close();
        }
      }
      return;
    }
    this.anim.setRankGuest(rows);
  }
  #updateCenterView(scores){
    if(scores == null){
      return;
    }
    const num = (scores.length > CENTER_ROWS)? CENTER_ROWS : scores.length;
    const rows = [];
    for(let cnt=0;cnt<num;cnt ++){
      rows.push({rank:cnt+1, time:this.#formatDate(scores[cnt].time), score:scores[cnt].score});
    }
    this.anim.setRankCenter(rows);
  }
  #makeDomFromTemplate(template) {
    const t = document.createElement('template');
    t.innerHTML = template.trim();
    return t.content.cloneNode(true);
  }
  async #getRanking(){
    try {
      const res = await this.socket.timeout(3000).emitWithAck("getRankingFromMaster",null);
      return res;
    } catch (err) {
      console.error("uiRanking.#getRanking() server error = "+err);
      return null;
    }
  }
  async #getCenterScores(){
    try {
      const res = await this.socket.timeout(3000).emitWithAck("getCenterScores",null);
      return res;
    } catch (err) {
      console.error("uiRanking.#getCenterScores() server error = "+err);
      return null;
    }
  }
  // 動物の顔(SVG)を画像にする(Worker では SVG を画像にできないので、ここで作って渡す)。失敗したら null
  async #genIcon(str){
    if(str == null){
      return null;
    }
    const svg = avatar(str, { size: 128, backgroundColors: ['transparent'] ,blackout:false});
    const url = URL.createObjectURL(new Blob([svg], {type: "image/svg+xml"}));
    try{
      const img = new Image();
      await new Promise((resolve,reject)=>{
        img.onload = resolve;
        img.onerror = reject;
        img.src = url;
      });
      return await createImageBitmap(img, {resizeWidth: ICON_PX, resizeHeight: ICON_PX});
    }catch(err){
      console.error("uiRanking.#genIcon() failed = "+err);
      return null;
    }finally{
      URL.revokeObjectURL(url);
    }
  }
  #formatDate(ms){
    const d = new Date(ms);
    const yyyy = d.getFullYear();
    const mm   = String(d.getMonth() + 1).padStart(2, '0');
    const dd   = String(d.getDate()).padStart(2, '0');
    const hh   = String(d.getHours()).padStart(2, '0');
    const min  = String(d.getMinutes()).padStart(2, '0');
    const ss   = String(d.getSeconds()).padStart(2, '0');
    return `${yyyy}/${mm}/${dd} ${hh}:${min}:${ss}`;
  }
}

export default uiRankingCenter;
