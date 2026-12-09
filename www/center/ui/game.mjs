// game.mjs
// umakamon2 center app : game state machine (main thread)
// (C)2026 by KDDI Technology
// Programmed by Claude Code
//
// ゲームの進行(状態・得点・時間・声・サーバーへの得点送信)を持つ。描画は持たず、
// animation-center.mjs(Worker のプロキシ)へ「何を出すか」だけを伝える。
// 時間はコマ数ではなく実時間(ms)で数える。

import Voices from "/libs/voices.mjs";

const DEB = false;

const COUNTDOWN_FV_MS = 2000;      // チャレンジ開始！
const COUNTDOWN_NUM_MS = 1000;     // 3 / 2 / 1 のそれぞれ
const COUNTDOWN_START_MS = 1000;   // スタート！
const PLAY_SEC = 30;               // プレイ時間
const RESULT_LATCH_MS = 5000;      // 結果を必ず出しておく時間
const RANKING_LATCH_MS = 3000;     // 結果のあと、ランキングを必ず出しておく時間
const SERVER_TIMEOUT_MS = 3000;

class game{
  constructor(anim, atx){
    this.anim = anim;
    this.atx = atx;
    this.status = 0; // 0: stop 1: countdown 2: playing 3: result 4: wait return
    this.score = 0;
    this.playCounter = 0;
    this.onGameStatusChange = null; // this.status が変化するタイミングでfire
    this.closeWaiting = false;
    this.rankLatched = false;   // ランキングを出しておく時間の最中
    this.socket = null;
    this.timers = [];
    this.voices = new Voices(this.atx);
  }
  async init(){
    if(DEB) console.log("game.init()");
    this.status = 0;
    await this.voices.load();
  }
  getStatus(){
    return this.status;
  }
  setOnGameStatusChange(func){
    this.onGameStatusChange = func;
  }
  setSocket(socket){
    this.socket = socket;
  }
  _fire(e){
    if(this.onGameStatusChange != null){
      this.onGameStatusChange(e);
    }
  }
  _after(ms, func){
    let id = setTimeout(() => {
      let idx = this.timers.indexOf(id);
      if(idx >= 0) this.timers.splice(idx, 1);
      func();
    }, ms);
    this.timers.push(id);
  }
  _clearTimers(){
    for(let cnt=0;cnt<this.timers.length;cnt++){
      clearTimeout(this.timers[cnt]);
    }
    this.timers = [];
  }
  start(){
    if(this.status != 0) return;
    this._startCountDown();
  }
  // 途中でも打ち切って待機へ戻す
  stop(){
    this._clearTimers();
    this.status = 0;
    this.score = 0;
    this.closeWaiting = false;
    this.rankLatched = false;
    this.anim.hideCountDown();
    this.anim.hidePlaying();
    this.anim.hideResult();
    this._fire({status: this.status});
  }

  /////////////////////////////////////
  // CountDown
  /////////////////////////////////////
  // 開始のカウントダウン。チャレンジ開始！,3,2,1,スタート!
  _startCountDown(){
    this.status = 1;
    this.voices.playTag(null, "whistle", 0.6);
    this.anim.showCountDown("チャレンジ開始！");
    this._fire({status: this.status});

    let t = COUNTDOWN_FV_MS;
    this._after(t, () => {
      this.voices.playTag(null, "3", 1);
      this.anim.showCountDown("3");
    });
    t += COUNTDOWN_NUM_MS;
    this._after(t, () => {
      this.voices.playTag(null, "2", 0.8);
      this.anim.showCountDown("2");
    });
    t += COUNTDOWN_NUM_MS;
    this._after(t, () => {
      this.voices.playTag(null, "1", 0.8);
      this.anim.showCountDown("1");
    });
    t += COUNTDOWN_NUM_MS;
    this._after(t, () => {
      this.voices.playTag(null, "start", 0.8);
      this.anim.showCountDown("スタート！");
    });
    t += COUNTDOWN_START_MS;
    this._after(t, () => {
      this.anim.hideCountDown();
      this._startPlaying();
    });
  }

  /////////////////////////////////////
  // Playing
  /////////////////////////////////////
  // ゲーム中の得点表示（画面上部へ）+ カウントダウン表示
  _startPlaying(){
    this.status = 2;
    this.score = 0;
    this.playCounter = PLAY_SEC;
    this.anim.showPlaying(this.playCounter);
    this._fire({status: this.status});
    // 1秒ごとの刻みは、開始時刻からの絶対時刻で予約する(遅れが積もらないように)
    for(let cnt=1;cnt<=PLAY_SEC;cnt++){
      this._after(cnt * 1000, () => { this._onPlaySecond(); });
    }
  }
  _onPlaySecond(){
    if(this.status != 2) return;
    // 1秒ごとの笛は鳴らさない(BGM と重なるため、やめた)
    this.playCounter --;
    this.anim.setPlayTime(this.playCounter);
    if(this.playCounter <= 0){
      if(DEB) console.log("playing end");
      this.anim.hidePlaying();
      this._startResult();
    }
  }
  // mode: "center"(展示のコントローラー。加点を大きく出す) / "guest"(スマホ。得点だけ足す)
  // big: リズムにちょうど合ったときの倍率(score はもう掛けてある値)。加点の文字を倍の大きさで出す。ふつうは 0
  // combo: 続けて合っている(文字をさらに倍にする)
  addScore(score, mode, big, combo){
    if(DEB) console.log("game.addScore() score=" + score);
    this.score += score;
    this.anim.setScore(this.score);
    if(mode == "guest"){
      return;
    }
    this.anim.showAddScore(score, (big > 0)? big : 0, combo === true);
  }

  /////////////////////////////////////
  // Result
  /////////////////////////////////////
  // 最終的な点数と順位を表示。RESULT_LATCH_MS の間は必ず出しておく。
  // そのあと status 4(待機へ戻る操作待ち)になり、ランキングが出る。ランキングも RANKING_LATCH_MS の間は
  // 必ず出しておき、終わったら {status: 4, rankingDone: true} を知らせる(録画はここまで)。
  async _startResult(){
    this.status = 3;
    this.voices.playTag(null, "whistle", 0.6);
    let score = this.score;
    let rank = null;
    let scores = null;
    this._after(RESULT_LATCH_MS, () => {
      this.status = 4;
      this.voices.playTag(null, "owari", 0.8);
      this.rankLatched = true;
      this._fire({status: this.status});
      this._after(RANKING_LATCH_MS, () => {
        this.rankLatched = false;
        this._fire({status: this.status, rankingDone: true});
        if(this.closeWaiting){
          this.closeWaiting = false;
          this.endSession();
        }
      });
    });
    if(this.socket != null){
      try{
        const res = await this.socket.timeout(SERVER_TIMEOUT_MS).emitWithAck("updateCenterScore", {time: Date.now(), score: score});
        rank = res.rank;
        scores = res.scores;
      }catch(err){
        console.error("updateCenterScore server error = " + err);
      }
    }
    // サーバーの返事を待つ間に打ち切られていたら出さない
    if((this.status != 3) && (this.status != 4)) return;
    this.anim.showResult(score, rank);
    this._fire({status: this.status, scores: scores});
  }
  // 結果の表示を閉じて待機へ戻る。結果やランキングを必ず出しておく時間の最中なら、出し終わってから閉じる
  endSession(){
    if((this.status == 4) && !this.rankLatched){
      this.status = 0;
      this.score = 0;
      this.closeWaiting = false;
      this.anim.hideResult();
      this._fire({status: this.status});
    }else if((this.status == 3) || (this.status == 4)){
      this.closeWaiting = true;
    }
  }
}

export default game;
