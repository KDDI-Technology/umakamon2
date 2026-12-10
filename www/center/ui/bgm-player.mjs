// bgm-player.mjs
// umakamon2 center app : plays the song data of the BGM with RG's player
// (C)2026 by KDDI Technology
// Programmed by Claude Code
//
// rg-lite が返した曲データ({rtm:{seq, sounds, master}})を、RG の player(/dependencies/rg/audios/)で鳴らす。
// player は 1曲ごとに作り直す(RG の player は曲を続けて流す作りで、1曲で止めて次を待つ使い方をしないため)。
// player の dispose() は AudioContext を閉じるので、ゲームの音の AudioContext は渡さず、
// player ごとに専用の AudioContext を作る。
// 作るのに時間がかかる(音源の wasm の用意)ので、前の曲が終わったら次のぶんを先に作っておく(warm)。
// 使わないトラック(cans / ambient / lead)は消音する。

import Player from "/dependencies/rg/audios/player.mjs";
import OdySynth from "/dependencies/rg/audios/odySynth.mjs";
import MogSynth from "/dependencies/rg/audios/mogSynth.mjs";
import BassFx from "./bgm-bassfx.mjs";

const DEB = false;

// ベースのフィルターワーク(bgm-bassfx.mjs)。URL に ?bassfx=0 を付けると外す(聞き比べ用)
const BASS_FX = (new URLSearchParams(location.search).get("bassfx") != "0");
const BASS_SUS_MAX = 32;   // 伸ばす音の長さの上限(16分の数)

const LEVEL = 0.55;         // BGM 全体の音量(叩いたときの音より控えめにする)
// RG の画面(2026/rg/index.html)のミキサーのフェーダーの初期値(使わないトラックは 0)
const MIX = { cans: 0, arp: 0.8, bass: 1.4, drums: 1.6, chord: 1.0, ambient: 0, lead: 0 };
const MUTE = { cans: true, ambient: true, lead: true };
const SYNTH_WAIT_MS = 2000; // 音源(wasm)の用意を待つ上限
const TAIL_MS = 300;        // 曲の最後の音を鳴らしてから止めるまで
const QUANT_MIN_SEC = 0.005; // クオンタイズ: これより近い16分音符には合わせず、その次へ回す
const REMAKE_MS = 3000;     // 止めてから、次の player を作り直すまで(余韻が消えるのを待つ)

class bgmPlayer{
  constructor(){
    this.making = null;    // 作っている / 作ってある player の Promise
    this.p = null;         // 曲を読み込んだ player
    this.loaded = false;
    this.playing = false;
    this.endTimer = null;
    this.onPlay = null;    // (node) => {}  鳴らし始めるとき。node = この曲の音の出口(録画用)
    this.token = 0;        // load() の通し番号(途中で stop() されたら捨てるため)
    this.busy = false;     // load() が player を触っている最中
  }
  // player を先に作っておく。作れたら player、作れなければ null
  warm(){
    if(this.making == null) this.making = this._make();
    return this.making;
  }
  async _make(){
    let context = null;
    try{
      context = new AudioContext();
      let p = new Player("virtual", { context: context });
      await p.init();
      return p;
    }catch(e){
      console.error("bgmPlayer._make() failed: " + e);
      if(context != null) context.close().catch(() => {});
      return null;
    }
  }
  // ベースの出口(bass.gain)とマスターの間に、フィルターワークを入れる
  _bassFx(p, song){
    if((p.bass == null)||(p.bass.gain == null)) return;
    if(p.umkBassFx == undefined){
      p.umkBassFx = new BassFx(p.context);
      p.umkBassFx.output.connect(p.masterInput());
    }
    let fx = p.umkBassFx;
    p.bass.gain.disconnect();
    p.bass.gain.connect(fx.input);
    // 型は曲のベースの音から決める(同じ曲データなら同じ型)
    let seed = Math.round(song.rtm.master.bpm) || 1;
    let seq = song.rtm.seq;
    for(let cnt=0;cnt<seq.length;cnt++){
      if(seq[cnt].bass != null) seed = (Math.imul(seed, 31) + seq[cnt].bass + cnt) >>> 0;
    }
    fx.setSeed(seed);
    p.umkBassNote = (at, rel, step, vel) => fx.note(at, rel, step, vel, p.timeIntvl);
  }
  // ベースの音源に、このアプリの 2つの処理を外から掛ける。RG の player.mjs は書き換えない(RG から読むため)。
  //   1. 伸ばす音: bassExpr.sustainDur(16分の数)が 2以上なら、その長さだけ伸ばす(RG の player は 16分×1.5 で切る)
  //   2. 1音鳴らすたびに p.umkBassNote(attackAt, relAt, step, vel) を呼ぶ(フィルターワーク用)
  // player は 1音ごとに、同じ 16分の中で triggerAttack() → triggerRelease(時刻) の順に呼ぶ。
  // attack で音の情報を覚え、すぐ後の release で、切る時刻を差し替える。
  // player の中の値(cnt = いまの16分、_schedNextTime = その発音時刻、s[nowSeqIdx].seq = 曲データ)を読んでいるので、
  // RG 側でここが変わったら、この関数を合わせること
  _bassHook(p){
    let synth = (p.bass != null)? p.bass.player : null;
    if((synth == null) || synth.umkHooked) return;
    synth.umkHooked = true;
    let attack = synth.triggerAttack.bind(synth);
    let release = synth.triggerRelease.bind(synth);
    // 強さ(vel)の引数の位置は音源で違う(player.mjs の呼び方と同じ見分け方)
    let velAt = ((synth instanceof OdySynth) || (synth instanceof MogSynth))? 7 : 2;
    let pend = null;
    synth.triggerAttack = (...args) => {
      // base = この16分の時刻(スケジューラの値)。next = 発音の時刻(裏拍はスウィングのぶん遅れる。player.mjs の playNote と同じ計算)
      let base = p._schedNextTime;
      let next = base;
      if((p.swing > 0) && ((p.cnt % 2) == 1)) next += p.swing * p.timeIntvl;
      pend = {at: args[1], vel: args[velAt], step: p.cnt, base: base, next: next};
      return attack(...args);
    };
    synth.triggerRelease = (time, ...rest) => {
      let n = pend;
      pend = null;
      // 曲の進行の中の release でなければ(止めるときなど)、そのまま通す
      if((n == null) || !Number.isFinite(time) || !Number.isFinite(n.next) || (n.base !== p._schedNextTime) || (n.step !== p.cnt)){
        return release(time, ...rest);
      }
      let rel = time;
      try{
        let seq = p.s[p.nowSeqIdx].seq;
        let ex = seq[n.step].bassExpr;
        let sus = ((ex != undefined) && (ex.sustainDur >= 2))? Math.min(ex.sustainDur, BASS_SUS_MAX) : 0;
        if(sus > 0){
          rel = n.next + (p.timeIntvl * sus);
          // 次のベースの音の直前で必ず終わらせる(player.mjs と同じ決まり)
          for(let k = n.step + 1; (k < seq.length) && (k <= (n.step + Math.max(24, sus))); k++){
            if(seq[k].bass != null){
              let nextAt = n.next + ((k - n.step) * p.timeIntvl);
              if(rel > (nextAt - 0.01)) rel = Math.max(n.next + 0.02, nextAt - 0.01);
              break;
            }
          }
        }
      }catch(e){
        rel = time;
      }
      let ret = release(rel, ...rest);
      if(typeof p.umkBassNote == "function") p.umkBassNote(n.at, rel, n.step, n.vel);
      return ret;
    };
  }
  // 曲を読み込む(サンプルの読み込みと音源の用意まで)。鳴らせる状態になったら true
  async load(song){
    this.loaded = false;
    let my = ++this.token;
    let p = await this.warm();
    if((p == null)||(song == null)||(song.rtm == undefined)||(my != this.token)) return false;
    this.busy = true;
    try{
      let master = song.rtm.master;
      // 曲ごとの設定。RG の offlineRender.mjs と同じ順序(set系は setNextSeq より先)
      p.setLeadTimbre(master.leadTimbre);
      p.setDrumRoll(master.drumRoll || { x2: 0.10, x4: 0.07 });
      p.setChordStab(master.chordStab);
      p.setSwing(master.swing);
      p.setChordDrone(master.chordDrone);
      p.setChordTimbre(master.chordTimbre);
      p.setBassTimbre(master.bassTimbre);
      p.setArpDevelop(master.arpDevelop);
      p.setArpPlan(master.arp, master.arpProgramB);
      p.setArpEngine(master.arpEngine);
      p.setChordSynth(master.chordSynth);
      p.setScratch(master.scratch);
      p.setGlide(master.glide);
      p.setMughajam(master.mughajam);
      p.setChordTimbreB(master.chordTimbreB);
      let drums = structuredClone(song.rtm.sounds);
      drums.ambient = [];   // player は ambient の一覧を読むので、空で渡す
      await p.setNextSeq(structuredClone(song.rtm.seq), drums, song.uid, 9999);
      p.setBPM(master.bpm);
      p.loadBass();
      if(BASS_FX) this._bassFx(p, song);
      this._bassHook(p);
      p.setGainMode(true);
      p.setCansGain(MIX.cans);       p.depCansGain(MIX.cans);
      p.setArpGain(MIX.arp);         p.depArpGain(MIX.arp);
      p.setBassGain(MIX.bass);       p.depBassGain(MIX.bass);
      p.setDrumsGain(MIX.drums);     p.depDrumsGain(null, MIX.drums);
      p.setChordGain(MIX.chord);     p.depChordGain(MIX.chord);
      p.setAmbientGain(MIX.ambient); p.depAmbientGain(null, MIX.ambient);
      p.setLeadGain(MIX.lead);       p.depLeadGain(MIX.lead);
      for(let key in MUTE) p.setMuteInst(key, MUTE[key]);
      p.setMasterGain(LEVEL);
      // 音源(wasm)の用意ができる前に鳴らし始めると、頭のベース/ARP が消えたり団子になる
      let t0 = performance.now();
      let waiting = () => [((p.bass != null)? p.bass.player : null), p.arp, p.chord].some((inst) => (inst != null)&&(inst.ready === false));
      while(waiting() && ((performance.now() - t0) < SYNTH_WAIT_MS)){
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    }catch(e){
      console.error("bgmPlayer.load() failed: " + e);
      this.busy = false;
      this.making = null;
      this._discard(p);
      return false;
    }
    this.busy = false;
    if(my != this.token){
      // 読み込みの途中で stop() された。曲を入れてしまった player は使い回せないので作り直す
      this.making = null;
      this._discard(p);
      return false;
    }
    this.p = p;
    this.loaded = true;
    return true;
  }
  // 鳴らし始める。曲の終わりで自分で止まる。鳴らせたら true
  play(){
    if(!this.loaded || (this.p == null) || this.playing) return false;
    let p = this.p;
    p.setStopAtEnd(true, (endAt) => {
      let ms = Math.max(0, (endAt - p.context.currentTime) * 1000) + TAIL_MS;
      this.endTimer = setTimeout(() => { this.stop(); }, ms);
    });
    try{
      p.play();
    }catch(e){
      console.error("bgmPlayer.play() failed: " + e);
      return false;
    }
    this.playing = true;
    if((this.onPlay != null)&&(p.masterTrack != null)&&(p.masterTrack.analyserNode != null)) this.onPlay(p.masterTrack.analyserNode);
    return true;
  }
  // いまから次の16分音符までの秒数。曲が鳴っていなければ null。
  // RG の player は、叩いた音を「次の16分音符」で鳴らす(setColabTrigger)。ここでは同じ拍の位置を
  // player のスケジューラの値から求めて、ゲームの側の音をその時刻に予約できるようにする。
  // スウィング(16分の裏拍の遅れ)も player と同じ量だけ足す。
  nextStepIn(){
    let p = this.p;
    if(!this.playing || (p == null)) return null;
    let iv = p.timeIntvl;
    let next = p._schedNextTime;   // 次に予約する16分音符の時刻(player の context の秒)。その番号は p.cnt
    if(!(iv > 0) || (next == null) || p._schedHold || (p.nowSeqIdx == null)) return null;
    let len = p.s[p.nowSeqIdx].seq.length;
    let now = p.context.currentTime + QUANT_MIN_SEC;
    let at = (k) => {
      let step = (((p.cnt + k) % len) + len) % len;
      return next + (k * iv) + ((((step % 2) == 1) && (p.swing > 0))? (p.swing * iv) : 0);
    };
    let k = 0;
    while((k > -16) && (at(k - 1) >= now)) k --;   // 予約済みの拍のうち、まだ来ていないいちばん近いもの
    while((k < 16) && (at(k) < now)) k ++;
    return Math.max(0, at(k) - p.context.currentTime);
  }
  // 曲の拍の位置(背景の VFX 用)。曲が鳴っていなければ null
  // 戻り値: { step: 16分音符の番号, at: その音が耳に届く時刻(performance.timeOrigin + performance.now() のミリ秒), stepMs: 16分の長さ }
  clock(){
    let p = this.p;
    if(!this.playing || (p == null)) return null;
    let iv = p.timeIntvl;
    let next = p._schedNextTime;
    if(!(iv > 0) || (next == null) || p._schedHold || (p.nowSeqIdx == null)) return null;
    let late = (p.context.outputLatency > 0)? p.context.outputLatency : 0;
    let sec = (next - p.context.currentTime) + late;
    return { step: p.cnt, at: performance.timeOrigin + performance.now() + (sec * 1000), stepMs: iv * 1000 };
  }
  // いまが、いちばん近い拍(4分音符)からどれだけずれているか。拍の長さに対する割合(-0.5〜0.5。負 = 拍より前)。
  // 曲が鳴っていなければ null
  beatOffset(){
    let c = this.clock();
    if(c == null) return null;
    let pos = (c.step + (((performance.timeOrigin + performance.now()) - c.at) / c.stepMs)) / 4;
    return pos - Math.round(pos);
  }
  // 止める(鳴らす前でも、読み込みの途中でもよい)。次の曲のために player を作り直す
  stop(){
    if(this.endTimer != null){
      clearTimeout(this.endTimer);
      this.endTimer = null;
    }
    this.token ++;
    let p = this.p;
    this.p = null;
    this.loaded = false;
    this.playing = false;
    if(p == null) return;   // 曲を入れていない player はそのまま次に回す(読み込みの途中なら load() が片づける)
    this.making = null;
    try{
      p.stop();
    }catch(e){
      console.error("bgmPlayer.stop() failed: " + e);
    }
    this._discard(p);
  }
  _discard(p){
    this.making = new Promise((resolve) => {
      setTimeout(async () => {
        try{
          await p.dispose();
        }catch(e){
          if(DEB) console.log("bgmPlayer dispose failed: " + e);
        }
        resolve(await this._make());
      }, REMAKE_MS);
    });
  }
}

export default bgmPlayer;
