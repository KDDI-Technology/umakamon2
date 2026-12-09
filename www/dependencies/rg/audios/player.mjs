// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/audios/player.mjs) for umakamon2. Modified for umakamon2 (search "umakamon2:").

// for v0.40

// 2026版: サブモジュールは全て2026/libs側(./)を参照する(2024/rg等からは参照されない自己完結チェーン)。
// スケジューラはTone.jsに依存せず、playerのAudioContextの時計のみで動く先読み方式(setScheduler()参照)。
// 発音時刻は必ずplayerのcontext基準で扱うこと(別contextの時計を混ぜる時計変換は禁止)。
import CHORD_NAMES from "./chordNames.mjs";
import Cans from "./cansPlayer2.mjs"; // singleton
import Drums from "./drums.mjs";
import Ambient from "./ambient.mjs"; // looper2(AudioWorklet+WASM)を使う2026側ambient
import Chord from "./chordPlayer.mjs";
import DroneChord from "./droneSynth.mjs"; // chill専用コードドローンシンセ
import AnalogBass from "./analogBass.mjs"; // dance/techno用アナログシンセベース
import Arp from "./arp.mjs";
import LightArp from "./lightarp.mjs";
import Colab from "./colabPlayer.mjs";
import LightSynth from "./lightSynth.mjs";
import Filter from "./filter.mjs";
import Delay from "./delay.mjs"; // 2026版: setWet()追加済み
import LeadSynth from "./leadSynth.mjs"; // 2026版: リード専用(レガート的リトリガーでクリック防止)
import SlapBassSynth from "./slapBassSynth.mjs"; // Plan 2: チョッパー/スラップ専用打撃音源
import MasterTrack from "./mastertrack.mjs"; // 2026版: マスタートラック切り出し(MasterTrack class)
import OdySynth, { ODY_PRESETS } from "./odySynth.mjs"; // Plan 3: Ody Wasmシンセ
import MogSynth, { MOG_PRESETS } from "./mogSynth.mjs"; // 2026版: Mog Wasmシンセ
import MogArp from "./mogArp.mjs"; // 2026版: Mog Wasmアルペジエーター
import Fm7Synth, { FM7_PRESETS } from "./fm7Synth.mjs"; // 2026版: FM7 6-Op FMシンセ
import Pro5Synth, { PRO5_PRESETS } from "./pro5Synth.mjs"; // 2026版: Prophet-5 Poly Wasmシンセ
import develop from "./develop.mjs"; // §15: 刻みの発展(位相ずらし/ポリメーター/逆行/伸縮)

const DEB = false;
// VFXへ知らせるドラムの種類(SABの[2]〜[5]の並び。beatclock-worklet.js と graphics側のvfxHostが同じ並びで読む)
const DRUM_HIT_KINDS = ["kick", "snare", "hat", "other"];

const canIdxs = [0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15];

const XMAS_DRUMS_GAIN      = 2.1;
const XMAS_BASS_GAIN       = 2.0;
const DEFAULT_BASS_GAIN    = 1.6;
const DEFAULT_DRUMS_GAIN   = 1.0;
const DEFAULT_AMBIENT_GAIN = 1.0;
const DEFAULT_CHORD_GAIN   = 1.0;
const DEFAULT_CANS_GAIN    = 0.6;
const DEFAULT_ARP_GAIN     = 0.5;
const DEFAULT_LEAD_GAIN    = 0.35; // リードの基準音量(波形正規化・ミキサーLDと乗算される)
// 歌唱の基準音量。ミキサーのLD(リード)と乗算する。
// leadの実効ゲインは 0.35 × 波形係数(0.5〜1.0) × ミキサー値 ≒ 0.13 だが、
// 鋸波の倍音とディレイ送りでleadの方が体感音量が大きく出るため、素材レベル差を補正して
// 歌が埋もれないようにしてある(ミキサー既定0.6のとき実効0.75)。
const DEFAULT_VOCAL_GAIN   = 1.25;

// 28章: スクラッチ中のambientのゲイン。素材のピークと現在の出力ゲイン(曲のgainカーブ込み)で
// 逆算し、サンプルや場面によらずマスターへ入る山の高さを揃える(持ち上げ過ぎてリミッターを叩かない)。
const SCRATCH_PEAK_TARGET = 0.70; // マスター入力でのスクラッチのピーク
const SCRATCH_GAIN_REF = 0.08;    // 出力ゲインの下限(曲でambientを絞っている場面まで持ち上げない)
const SCRATCH_GAIN_MIN = 1.0;
const SCRATCH_GAIN_MAX = 10.0;

// Plan 3 §5: 自動化(seq[].mod)を次の値へ滑らせる長さ。16分ステップ数で指定する。
// サーバーは小節頭かつ4小節ごとにしかmodを出さない(実測: 平均5.78小節に1回)ので、
// 4小節=64ステップかけて滑らせると段差ではなく連続したフィルターの動きになる(118BPMで約8.1秒)。
// 短くすると変化がはっきりするが階段に近づく。
const MOD_RAMP_STEPS = 64;
// Plan 3: ベースのglide(直前音から滑る)の上限秒数。ベースは16分の短い刻みが多いので、
// 長いと次の音に食い込んで音痴に聞こえる。サーバーの指定(16分ステップ数)をここで頭打ちにする。
const BASS_GLIDE_MAX = 0.06;
const GAIN_FADE = 0.012; // 36章: ゲイン即時変更時のマイクロフェード(クリック防止)
// 波形ごとの音量正規化係数。倍音の多い波形ほど体感音量が大きいため、
// 波形が曲ごとに変わっても聴感上の音量が揃うように基準ゲインへ乗算する。
// 実効ゲイン = DEFAULT_LEAD_GAIN × LEAD_OSC_NORM[波形] × ミキサー値(leadGain)
const LEAD_OSC_NORM = {
  sine:     1.0,
  triangle: 0.9,
  sawtooth: 0.6,
  square:   0.5
};
// ドラムのトランジェント調整用コンプ(Plan 3: マスターバスコンプ導入に伴い、過度な潰れを防ぐ緩やかな設定に調整)。
// makeupは1.0〜1.05で素直に通し、マスター側コンプと協調して全体バランスを整える。
const DRUM_COMP = {threshold: -8, knee: 6, ratio: 2.8, attack: 0.005, release: 0.12, makeup: 1.05};
// 2026-12-05 ユーザー指摘「立ち上がりの遅い音をリードで使うとリズムと合わない」: リードの前倒し(bass の getAttackLead と同じ考え方)。
// 聞こえ始める時刻(音色の getAttackLead = 音量が最大の半分に届くまで)と、滑り込む音程が落ち着くまでの一部を、拍より先に鳴らす。
// 離す時刻は拍のまま。コードは chordPlayer.mjs が同じ値で前倒しする。
const LEAD_ONSET_MAX = 0.1;             // 前倒しの上限(秒)。先読み(LOOKAHEAD 0.15)の内に収める
const LEAD_PITCH_APPROACH_RATIO = 0.3;  // 滑り込み(glide / bend)の長さに掛ける係数。bass のミョン(PITCH_LEAD_RATIO)と同じ値

// 曲の境界で前曲のbass/leadを消すリリース時間(秒)。音色のrelease(bass 0.1〜0.2/lead 0.6)のままだと
// 次の曲の頭に前曲の余韻が残る。段差を作らない程度に短くする。
const SEQ_END_RELEASE = 0.08;

// マスター段。全楽器を masterBus に集約し、masterGain の「後段」にリミッターを置く。
// これでスライダーをどれだけ上げても天井(ceiling)は超えない(上げるほどGRが深くなるだけ)。
const MASTER = {gain: 0.5, ceiling: -2.0, knee: 0, ratio: 20, attack: 0.003, release: 0.25};

const DEFAULT_LEAD_TIMBRE  = { // 曲データ受信前の初期音色(lib2026/leadgen.mjsのchooseTimbre()未反映時のフォールバック)
  oscType: "sawtooth",
  envelope: { attack:0.01, decay:0.15, sustain:0.7, release:0.6 }
};

class player{
  constructor(mode, options) {
    if(DEB) console.log("new player()")
    if(mode != undefined){
      if(mode == "real"){
        this.mode = "real";
      }else{
        this.mode = "virtual";
      }
    }else{
      this.mode = "virtual";
    }
    this._useLightArp = !!(options && options.lightArp);
    this._useTinyAM = !!(options && options.tinyAM);
    this._useFx = !!(options && options.enableFx);
    this._useDelay = !!(options && options.addDelay);
    window.AudioContext = window.AudioContext||window.webkitAudioContext;
    // options.context を渡すとそれを使う(OfflineAudioContextでの書き出し用)。
    // オフライン時は実時間のスケジューラを使わず renderOffline() で描画する。
    this._offline = !!(options && options.context && (typeof options.context.startRendering == "function"));
    this.context = (options && options.context)? options.context : new AudioContext();
    this.bass = null;
    this.cnt = 0;
    this.prevTime = 0;
    this.bpm = 130;
    this.timeIntvl = 60 / this.bpm / 4;
    this.s = [null,null];
    this.nowSeqIdx = null;
    this.seqCnt = 0;
    this.isCansLoaded = false;
    this.isBassLoaded = false;
    this.isLeadLoaded = false; // 2026版: リード(6章、音源のduration対応)
    this.leadGain = 1.0; // 2026版: ミキサー値(実効ゲイン = DEFAULT_LEAD_GAIN * _leadNorm * leadGain)
    this._leadNorm = 1.0; // 2026版: 波形正規化係数(loadLeadで音色から決定)
    this._leadDelay = null; // 2026版: リード後段のショートディレイ
    // 2026版: ドラムのx2/x4連打(32分ロール)確率。既定値は2024相当。setDrumRoll()でジャンル別に上書きされる
    this._rollX2 = 0.10;
    this._rollX4 = 0.07;
    this.schedulerID = null;
    this.beatSAB = null;   // 16分カウンタの共有バッファ(SAB未対応環境ではnull)
    this.beatNode = null;
    this.beatSink = null;
    this.beatLeadSteps = 0;
    this.beatLeadMs = 0;
    this.onSeqChange = null;
    this.stopAtEnd = false;   // true: stop at the end of the song instead of advancing
    this.onSongEnd = null;
    this._schedHold = false;
    this.ambientDefaultGain = 0.6;
    this.isAmbientStartWaiting = false;
    this.isPlaying = false;
    this.chord = null;
    this._nextChordStab = false; // 次曲のコードスタブ指定(master.chordStab)
    this._nextChordDrone = false; // 次曲のコードドローン指定(master.chordDrone、chill用)
    this._nextChordTimbre = null; // 次曲のコード音色プリセット(master.chordTimbre)
    this._nextChordTimbreB = null; // 20章: Bメロ用のコード音色(master.chordTimbreB。nullなら切り替えなし)
    this._nextArpPlan = null;
    this._arpRhythm = null;      // 34章: ARPのリズム型(master.arp.rhythm)
    this._arpDevelop = null;     // §15: ARPの発展プラン(サーバーのmaster.arpDevelop)
    this._arpBar = null;         // その小節の発音位置
    this._nextArpEngine = null;    // 27章: ARPエンジン("light"|"tiny")
    this._arpEngineNow = null;
    this._nextChordSynth = null;   // 27章: コード音源の種類("AMSynth"|"TinyAMSynth")
    this._nextGlide = null;        // 29章: light系音源のグライド発生確率({arp,chord})
    this._nextMughajam = null;        // 32章: 旋法プラン(master.mughajam)
    this._mughajamCents = null;       // 絶対ピッチクラスごとのセント表
    this._nextArpProgramB = null;  // 20章: Bメロ用のARPプログラム(master.arpProgramB)
    this._chordTimbreA = null;     // 現在のA区間用プリセット(区間が戻ったときに復帰する)
    this._arpProgramA = null;
    this._sectionNow = null;       // 現在のセクション文字(A/B/C)
    this._nextBassTimbre = null;  // 次曲のベース音色プリセット(master.bassTimbre。null=triangle)
    this._bassTimbreNow = null;   // 現在ロード中のベース音色名(不要な作り直しを避ける)
    this._nextLeadTimbre = null;  // 次曲のリード音色プリセット(master.leadTimbre。null=既定音色)
    this._leadTimbreNow = null;   // 現在ロード中のリード音色名(不要な作り直しを避ける)
    this._bassIsAnalog = false;   // 現在のベースがアナログシンセか(テンポ追従リリース予約の判定)
    this._droneChord = null;      // chill専用ドローンシンセ(遅延生成)
    this._chordIsDrone = false;   // 現在の曲のコードがドローンシンセ側で鳴っているか
    this.swing = 0;      // 16分裏拍の遅らせ量(16分音符長に対する割合0〜0.6)
    this._nextSwing = 0; // 次曲のスウィング量(曲切替時にswingへ反映)
    this.isChordLoaded = false;
    this.isCansMuted = true;
    this.cans = null;
    this.chord = null;
    this.tsTimeGap = 0;
    this.arp = null;
    this.canIdxs = Array.from(canIdxs);
    if(DEB) console.log("const() this.nowCanNotes="+this.nowCanNotes);
    this.arpMode = 0; // 0: normal 1: reverse 2: all
    this.arpDivMode = 0; // 0: fix=1, 1: fix=2, 2: random
    this.nowAmbientRate = 1.0;
    this._scratchPlan = null;    // 28章: スクラッチのパターンプール(master.scratch)
    this._scratchUntil = 0;      // スクラッチ実行中の終了時刻(この間はambientの通常レート更新を止める)
    this.colabTriggers = [
      false,false,false,false,
      false,false,false,false,
      false,false,false,false,
      false,false,false,false
    ];
    this.cansTriggers = [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0];
    // 外の装置(vc-player)へ送る缶のトリガー(setCansTrigger(index, true))。次の16分で cansExt(index, 発音時刻) を呼ぶ。
    // WebAudio の缶は鳴らさない。cansExt が null(装置が無い)のときは、ふつうのトリガーとして WebAudio で鳴らす
    this.cansExtTriggers = [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0];
    this.cansExt = null;
    // pre-allocated buffers to avoid per-tick GC pressure
    this._cansNotes = [];
    for(let i = 0; i < 16; i++){
      this._cansNotes.push({note: 0, velocity: 0});
    }
    this._cansNotesLen = 0;
    this._colabBuf = new Array(16);
    this._colabBufLen = 0;
    this._modChordBuf = [];
    this.muteInst = {
      drum: false,
      chord: false,
      arp: false,
      cans: false,
      bass: false,
      ambient: false,
      colab: false,
      lead: false // 2026版: リード(6章)
    };
    this.arpGain     = DEFAULT_ARP_GAIN;
    this.cansGain    = DEFAULT_CANS_GAIN;
    this.drumsGain   = DEFAULT_DRUMS_GAIN;
    this.chordGain   = DEFAULT_CHORD_GAIN;
    this.bassGain    = 1.0; // 他楽器と同じくミキサー値を保持する(DEFAULT_BASS_GAINはdepBassGain側で1回だけ掛ける)
    this.ambientGain = DEFAULT_AMBIENT_GAIN; // master gain
    this.gainMode = false; // true=manual false=auto
    this.xmasMode = false;
    this.modValue = 0; // -11 to +11 semitones
    // 歌唱(コーラス)。index.html から差し込む。null のときは完全に何もしない。
    this.vocal = null;
    this.arpFilter = null;
    this.bassFilter = null;
    this.drumsFilter = null;
    this.drumComp = null;   // ドラム専用コンプ(initDrumBus)
    this.drumMakeup = null;
    this.masterTrack = null; // 2026版: MasterTrack (mastertrack.mjs)
    this.masterBus = null;  // 全楽器の集約先(initMasterBus)
    this.masterGainNode = null;
    this.masterLimiter = null;
    this._delayBus = null;
    this._delay = null;
  }
  async init(){
    this.initMasterBus();
    await this.initBeatClock();
    await OdySynth.preload(this.context);
    await MogSynth.preload(this.context);
    await Fm7Synth.preload(this.context);
    await Pro5Synth.preload(this.context);
    this.initDrumBus();
    this.cans = new Cans(this.context);
    await this.cans.init(this.mode);
    this.cans.setGain(DEFAULT_CANS_GAIN);
    this.chord = new Chord(this.context);
    await this.chord.init(this._useTinyAM ? "TinyAMSynth" : "AMSynth");
    this.shuffleCans();
    if(DEB) console.log("init() this.canIdxs="+this.canIdxs);
    this.arp = this._useLightArp ? new LightArp(this.context) : new Arp(this.context);
    this._arpEngineNow = this._useLightArp ? "light" : "tiny";
    this.arp.setBPM(this.bpm);
    this.arp.resetPos();
    this.resetArp();
    if(this._useFx || this._useDelay){
      this._delayBus = this.context.createGain();
      this._delayBus.connect(this.masterInput());
      if(this._useDelay){
        this._delay = new Delay(this.context);
        this._delay.setBPM(this.bpm);
        this._delay.connect(this.masterInput());
        this._delayBus.connect(this._delay.input);
      }
      if(this._useFx){
        // arp → arpFilter → delayBus
        this.arpFilter = new Filter(this.context);
        this.arp.gain.disconnect();
        this.arp.gain.connect(this.arpFilter.input);
        this.arpFilter.connect(this._delayBus);
        // bass → bassFilter → destination
        this.bassFilter = new Filter(this.context);
        this.bassFilter.connect(this.masterInput());
        // drums → drumsFilter → drumComp(initDrumBusで繋ぎ直す)
        this.drumsFilter = new Filter(this.context);
        this.drumsFilter.connect(this.masterInput());
      }else{
        // arp → delayBus (filter なし)
        this.arp.gain.disconnect();
        this.arp.gain.connect(this._delayBus);
      }
      // chord → delayBus (reload() でも維持される)
      this.chord.setOutput(this._delayBus);
    }
    this.colab = new Colab(this.context);
    this.colab.setOutput(this.masterInput());
    await this.colab.load();
    // 全楽器をマスターバスへ集約する(_useFx時は各フィルタ/ディレイの出口が集約先になる)
    if(!this._useFx && !this._useDelay){
      this.arp.gain.disconnect();
      this.arp.gain.connect(this.masterInput());
      this.chord.setOutput(this.masterInput());
    }
    this.cans.setOutput(this.masterInput());
  }
  setXmasMode(){ // for Tree
    this.drumsGain = XMAS_DRUMS_GAIN;
    this.bassGain  = XMAS_BASS_GAIN;
    this.xmasMode = true;
  }
  resetArp(){
    this.arp.resetParam();
    let arpSelector1 = Math.random();
    let arpSelector2 = Math.random();
    if(arpSelector1 > 0.9){
      this.arpMode = 2;
      this.arp.setReverb(0.1);      
    }else if(arpSelector1 > 0.6){
      this.arpMode = 1;
      this.arp.setReverb(0.1);      
    }else{
      this.arpMode = 0;
      this.arp.setReverb(1.0);      
    }
    if(arpSelector2 > 0.8){
      if(this.gainMode == false){
        this.arpGain = 0.4;
        this.arp.setGain(this.arpGain);
      }
      this.arpDivMode = 2;
    }else if(arpSelector2 > 0.5){
      if(this.gainMode == false){
        this.arpGain = 0.4;
        this.arp.setGain(this.arpGain);      
      }
      this.arpDivMode = 1;      
    }else{
      if(this.gainMode == false){
        this.arpGain = 0.5;
        this.arp.setGain(this.arpGain);
      }
      this.arpDivMode = 0;      
    }
  }
  async resetContext(){
    if(DEB) console.log("resetContext()");
    let newContext = new AudioContext();
    // 未使用のレガシーメソッド
    if(this.cans != null){
      if(DEB) console.log("resetContext() set cans context");
      await this.cans.setContext(newContext);
    }
    if(this.chord != null){
      if(DEB) console.log("resetContext() set chord context");
      await this.chord.setContext(newContext);
    }
    for(let cnt=0;cnt<this.s.length;cnt++){
      if(this.s[cnt] != null){
        if(this.s[cnt].drums != null){
          if(DEB) console.log("resetContext() set chord context ch="+cnt);
          this.s[cnt].drums.setContext(newContext);
        }
        if(this.s[cnt].ambient != null){
          if(DEB) console.log("resetContext() set ambient context ch="+cnt);
          this.s[cnt].ambient.setContext(newContext);
        }
      }
    }
    this.loadBass();
    if(this.arp != null){
      this.arp.setContext(newContext);
    }
    this.context.close();
    this.context = null;
    this.context = newContext;
    this.context.resume();
    if(DEB) console.log("resetContext() done!");
  }
  // 次の曲として受け取れるかどうか(setNextSeq が捨てる条件と同じ)。
  // index.html は次曲の設定(set系)の前にこれで確かめる。捨てられる曲で nextImage を立てたり
  // 次曲の音色などを上書きしたりすると、次の取得が止まり、前の曲(s[next] に残っている)がもう一度流れる。
  // 曲の切り替わりのあと s[next] には「直前に流れた曲」が残っているので、それと同じ画像も受け取らない。
  acceptsNextSeq(img){
    if(this.nowSeqIdx == null) return true;
    let next = this.nowSeqIdx ^ 1;
    if(img == this.s[this.nowSeqIdx].img) return false;
    if(this.s[next] != null){
      if(this.s[next].cnt > this.s[this.nowSeqIdx].cnt) return false;
      if(img == this.s[next].img) return false;
    }
    return true;
  }
  async setNextSeq(seq,drums,img,thrdCan){
    let start = performance.now();
    if(DEB) console.log("player.setNextSeq() seqCnt="+this.seqCnt+" img="+img);
    if(this.nowSeqIdx == null){
      this.nowSeqIdx = 0;
      this.seqCnt = 0;
      this.s[this.nowSeqIdx] = {};
      let startD = performance.now();
      this.s[this.nowSeqIdx].drums = new Drums(this.context);
      this.s[this.nowSeqIdx].drums.onHit = (name, vel, at)=>{ this._drumHit(name, vel, at); };
      if(this.gainMode == true){
        this.depChordGain(this.chordGain);
        this.depBassGain(this.bassGain);
        this.depDrumsGain(this.nowSeqIdx,this.drumsGain);
        this.depAmbientGain(this.nowSeqIdx,this.ambientGain);
        this.depArpGain(this.arpGain);
      }
      this.s[this.nowSeqIdx].seq = seq;
      this.s[this.nowSeqIdx].img = img;
      this.s[this.nowSeqIdx].cnt = this.seqCnt;
      this.s[this.nowSeqIdx].thrdCan = thrdCan;
      // drumsとambientのロード/デコードは独立なので並列化する(初回ロードの待ち時間短縮)
      let pDrums = this.s[this.nowSeqIdx].drums.updateSamples(structuredClone(drums));
      this.s[this.nowSeqIdx].ambient = new Ambient(this.context);
      this.s[this.nowSeqIdx].ambient.setOutput(this.masterInput());
      let pAmbient = this.s[this.nowSeqIdx].ambient.updateSamples(structuredClone(drums));
      await pDrums;
      this.s[this.nowSeqIdx].drums.setOutput(this.drumBusInput());
      let endD = performance.now();
      await pAmbient;
      let endA = performance.now();
      if(DEB) console.log("D="+(endD-startD)+" A="+(endA-endD));
      // 初回ロードの曲はchangeNextSeqを通らないため、曲頭適用(スウィング/スタブ/音色)をここでも行う。
      // 前提: index.html側はset系(setChordTimbre等)を先に呼んでからsetNextSeqを呼ぶこと。
      this._applySongChordSetup();
      if(this.onSeqChange != null){
        await this.onSeqChange(this.s[this.nowSeqIdx].img);
      }
    }else{
      let next = this.nowSeqIdx ^ 1;
      if(this.s[next] != null){
        if(this.s[next].cnt > this.s[this.nowSeqIdx].cnt){
          if(DEB) console.log("next data arleady set. abort setting");
          return;
        }
        if((img == this.s[this.nowSeqIdx].img)||(img == this.s[next].img)){
          if(DEB) console.log("recieve data is same as next or playing data. dispose it");
          return;
        }
      }else{
        if(img == this.s[this.nowSeqIdx].img){
          if(DEB) console.log("recieve data is same as playing data. dispose it");
          return;
        }
        if(DEB) console.log("next data is null");
      }
      if(this.s[next] != null){
        if(this.s[next].drums != null){
          this.s[next].drums.stop();
          this.s[next].drums = null;
        }
        if(this.s[next].ambient != null){
          this.s[next].ambient.dispose();
          this.s[next].ambient = null;
        }
        for(let cnt=0;cnt<this.s[next].seq.length;cnt++){
          this.s[next].seq[cnt].b =null;
          this.s[next].seq[cnt].h =null;
          this.s[next].seq[cnt].s =null;
          this.s[next].seq[cnt].o1 =null;
          this.s[next].seq[cnt].o2 =null;
          this.s[next].seq[cnt].o3 =null;
          this.s[next].seq[cnt].bass =null;
          this.s[next].seq[cnt].chord.trig =null;
          this.s[next].seq[cnt].chord.now =null;
          this.s[next].seq[cnt].chord =null;
          this.s[next].seq[cnt] =null;
        }
        this.s[next].seq = null;
        this.s[next].thrdCan = null;
        this.s[next].img = null;
        this.s[next] = null;
      }
      this.s[next] = {};
      this.s[next].drums = new Drums(this.context);
      this.s[next].drums.onHit = (name, vel, at)=>{ this._drumHit(name, vel, at); };
      this.s[next].seq = seq;
      this.s[next].img = img;
      this.seqCnt ++;
      if(DEB) console.log("seqCnt="+this.seqCnt);
      this.s[next].cnt = this.seqCnt;
      this.s[next].thrdCan = thrdCan;
      await this.s[next].drums.updateSamples(structuredClone(drums));
      this.s[next].drums.setOutput(this.drumBusInput());
      this.s[next].ambient = new Ambient(this.context);
      this.s[next].ambient.setOutput(this.masterInput());
      this.s[next].prevAmbientIndex = null;
      await this.s[next].ambient.updateSamples(structuredClone(drums));
    }
    let end = performance.now();
    if(DEB) console.log("setNextSeq time = "+(end-start));
  }
  setOnSeqChange(func){
    if(DEB) console.log("player.setOnSeqChange()");
    this.onSeqChange = func;
  }
  // 曲末で止めるかどうか(録画用)。trueの間は、曲の最後の16分を予約した時点で
  // func(曲末の時刻=player context基準) を呼び、次の曲へは進まない。
  setStopAtEnd(on, func){
    this.stopAtEnd = !!on;
    this.onSongEnd = (on && (func != undefined))? func : null;
  }
  resetOnSeqChange(){
    if(DEB) console.log("player.resetOnSeqChange()");
    this.onSeqChange = null;
  }
　setOnBeat(func){
    if(DEB) console.log("player.setOnBeat()");
    this.onBeat = func;
  }
　resetOnBeat(func){
    if(DEB) console.log("player.resetOnBeat()");
    this.onBeat = null;
  }
  // boundaryTime: 次の曲の1音目が鳴る時刻(player context基準)。前曲の余韻をここで止める。
  async changeNextSeq(boundaryTime){
    let start = performance.now();
    if(DEB) console.log("player.changeNextSeq()");
    let next = (this.nowSeqIdx ^ 1);
    if(this.s[next] == null){
      return;
    }
    // bass/leadは曲の境界で止める処理が無く、前曲の最後の音が次曲の頭に残っていた。
    // 即時ではなく境界時刻に予約すること(即時だと前曲の最後の音の予約済みアタックを
    // cancelAndHoldが消してしまう)。次曲の1音目が来る場合は、そのアタックのcancelAndHoldが
    // このリリース予約を打ち消すのでレガートは保たれる。
    let bt = (boundaryTime != undefined)? boundaryTime : this.context.currentTime;
    if(this.xmasMode == false){
      if(this.isBassLoaded && (this.bass != null) && (this.bass.player != null)){
        this.bass.player.triggerRelease(bt, SEQ_END_RELEASE);
      }
      if(this.isLeadLoaded && (this.lead != null) && (this.lead.player != null)){
        this.lead.player.triggerRelease(bt, SEQ_END_RELEASE);
      }
    }
    this.s[this.nowSeqIdx].ambient.stop();
    this.nowSeqIdx ^= 1;
    this.shuffleCans();
    if(DEB) console.log("changeNextSeq() this.canIdxs="+this.canIdxs);
    this.cnt = 0;
    if(this.onSeqChange != null){
      await this.onSeqChange(this.s[this.nowSeqIdx].img);
    }
    this.isAmbientStartWaiting = true;
    this.chord.stop();
    if(this._droneChord != null){
      this._droneChord.stop(); // 前曲がドローンならリリース(長いreleaseで自然に消える)
    }
    this._applySongChordSetup();
    if(this.arp != null){
      this.resetArp();
      this.arp.resetPos();
    }
    if(this.gainMode == true){
      this.depChordGain(this.chordGain);
      this.depBassGain(this.bassGain);
      this.depDrumsGain(this.nowSeqIdx,this.drumsGain);
      this.depAmbientGain(this.nowSeqIdx,this.ambientGain);
      this.depArpGain(this.arpGain);
    }
    let end = performance.now();
    if(DEB) console.log("changeNextSeq time = "+(end-start));
  }
  getArpDiv(){
    if(Math.random() > (1/3)) return 1;
    switch(this.arpDivMode){
    case 0: return 1;
    case 1: return 2;
    case 2: return (Math.random() > 0.5) ? 2 : 1;
    }
  }
  // 先読みスケジューラ: 25msごとに起き、150ms先までに発音時刻が入る16分ノートをスケジュールする。
  // 注: setIntervalはバックグラウンドタブで間引かれるが、本アプリはvisibilitychangeで自動停止するため実害なし。
  setScheduler(){
    if(DEB) console.log("player.setScheduler()");
    this.stopScheduler();
    this.timeIntvl = 60 / this.bpm / 4;
    this._schedNextTime = this.context.currentTime + 0.2;
    this._schedHold = false;
    this.syncBeatClock();
    this._schedTimer = setInterval(()=>{
      const LOOKAHEAD = 0.15;
      while(!this._schedHold && (this._schedNextTime < this.context.currentTime + LOOKAHEAD)){
        this.timeIntvl = 60 / this.bpm / 4; // BPM変更に追従(次の16分から反映)
        this.onSchedule(this._schedNextTime);
        this._schedNextTime += this.timeIntvl;
      }
    }, 25);
  }
  stopScheduler(){
    if(this._schedTimer){
      clearInterval(this._schedTimer);
      this._schedTimer = null;
    }
    this._schedNextTime = null;
    if(this.beatNode != null) this.beatNode.port.postMessage({type: "stop"});
  }
  // nextTime = この16分ノートの発音時刻(player context基準)
  onSchedule(nextTime){
    let halfTime = nextTime - (this.timeIntvl / 2); // 旧実装と同じ意味論(halfduration=timeIntvl/2)
    if(this.isPlaying){
      this.playNote(nextTime,halfTime);
      // 歌唱フレーズのトリガー(該当ステップでなければ何もしない)
      if(this.vocal != null){
        this.vocal.onStep(this.cnt,nextTime);
      }
    }else{
      if(DEB) console.log("player isn't playing now.");
    }
    if(this.onBeat != null){
      let nextTimeout = Math.floor((nextTime - this.context.currentTime) * 1000)-40;
      if(nextTimeout < 1){
        nextTimeout = 1;
      }
      if(DEB) console.log("nextTimeout="+nextTimeout);
      // 予約時点の値を渡す(通知時のthis.cntは先読み分だけ進んでおり、進み量が揺れると拍番号が飛ぶ)
      let _step = this.cnt;
      let _numBeats = this.s[this.nowSeqIdx].seq.length;
      setTimeout(()=>{
        this.onBeat(_step, _numBeats);
      },nextTimeout);
    }
    this.cnt ++;
    if(this.nowSeqIdx != null){

      if(this.cnt >= this.s[this.nowSeqIdx].seq.length){
        if(this.stopAtEnd){
          // 曲末で止める(録画用)。次の曲へ進まず、以降の予約をやめて曲末の時刻を知らせる。
          // 実際の停止(stop())は通知を受けた側が曲末の時刻に行う。
          this._schedHold = true;
          this.cnt = 0;
          if(this.onSongEnd != null) this.onSongEnd(nextTime + this.timeIntvl);
          return;
        }
         if(this.s[this.nowSeqIdx].cnt != this.seqCnt){
          this.changeNextSeq(nextTime + this.timeIntvl); // 次曲の1音目の時刻を渡す
        }
      }
    }
    this.cnt %= this.s[this.nowSeqIdx].seq.length;
  }
  // 書き出し用: 曲ごとに乱数で決まる設定(ARPのモード/分割/音色、コードのランダム音色)を取り出す。
  // これを書き出し側の player に渡すと、聴いていたテイクと同じ構成で描画できる。
  getRenderSetup(){
    return {
      bpm: this.bpm,          // 画面で変更したBPM
      mod: this.modValue,     // 画面で変更したMOD(半音)
      arpMode: this.arpMode,
      arpDivMode: this.arpDivMode,
      arpProgram: (this.arp != null)? this.arp.program : null,
      arpEngine: this._arpEngineNow,
      chordSynth: (this.chord != null)? this.chord.synType : null,
      arpGain: this.arpGain,
      chordParam: ((this.chord != null) && (this.chord.preset == null))? this.chord.getFixedParam() : null
    };
  }
  // getRenderSetup()の値を反映する(オフライン書き出し側で使う)
  applyRenderSetup(setup){
    if(setup == null) return;
    if(setup.bpm != undefined) this.setBPM(setup.bpm);
    if(setup.mod != undefined) this.setMod(setup.mod);
    if(setup.arpEngine != undefined){
      this.setArpEngine(setup.arpEngine);
      this._applyArpEngine();
    }
    if((setup.chordSynth != null) && (this.chord != null)) this.chord.synType = setup.chordSynth;
    if(setup.arpMode != undefined) this.arpMode = setup.arpMode;
    if(setup.arpDivMode != undefined) this.arpDivMode = setup.arpDivMode;
    if((setup.arpProgram != null) && (this.arp != null)) this.arp.setProgram(setup.arpProgram);
    if((setup.chordParam != null) && (this.chord != null)){
      this.chord.setFixedParam(setup.chordParam);
      this.chord.reload();
    }
  }
  // オフライン書き出し用: suspend/resume で「今(currentTime)」を進めながら曲全体を描画する。
  // 全ステップを一度に予約するとcurrentTimeが0のままなので、ゲインの即時適用
  // (Posmp/chordPlayer等の cancelScheduledValues(currentTime) + setValueAtTime(currentTime))が
  // すべて時刻0に集中し、後から予約したランプまで消してしまう。
  // 実測ではドラムが約10dB、cansが約13dB小さくなっていた。
  // 既定のチャンクは16ステップ=1小節。ゲインの自動化が小節単位なので、
  // 小節の頭で currentTime がその小節の時刻になり、実時間の再生と同じ意味になる。
  // 注意: 次のsuspendは必ずresume()より先に登録すること(でないと描画が先に進んで止まらなくなる)。
  // 戻り値: 描画済みのAudioBuffer
  async renderOffline(startTime, stepsPerChunk){
    if(this.nowSeqIdx == null) return null;
    let ctx = this.context;
    let chunk = (stepsPerChunk != undefined)? stepsPerChunk : 16;
    let len = this.s[this.nowSeqIdx].seq.length;
    let t0 = (startTime != undefined)? startTime : 0.05;
    this.timeIntvl = 60 / this.bpm / 4;
    this.isPlaying = true;
    this.cnt = 0;
    // アンビエントは play() / changeNextSeq() からしか開始されないのでここで開始する
    if(!this.muteInst.ambient && (this.s[this.nowSeqIdx].ambient != null)){
      this.s[this.nowSeqIdx].ambient.start();
    }
    let quantum = 128 / ctx.sampleRate;   // suspendはレンダー量子(128サンプル)単位
    let wakeAt = (step)=>{
      let at = t0 + (step * this.timeIntvl) - (this.timeIntvl * 0.5);
      return Math.max(quantum, Math.round(at / quantum) * quantum);
    };
    let step = 0;
    let scheduleChunk = ()=>{
      for(let cnt=0;(cnt < chunk)&&(step < len);cnt++,step++){
        let t = t0 + (step * this.timeIntvl);
        this.playNote(t, t - (this.timeIntvl / 2));
        // 歌唱フレーズのトリガー。onSchedule()(実時間の経路)と同じ順序・同じ引数で呼ぶ。
        // ここを書き忘れると、p.vocal を挿しても書き出しに歌が入らない
        // (実時間は onSchedule 経由、書き出しはこのループ経由で、経路が別々のため)
        if(this.vocal != null){
          this.vocal.onStep(this.cnt, t);
        }
        this.cnt ++;
      }
    };
    scheduleChunk();                                  // 先頭のチャンク(currentTime=0の時点)
    let waiter = (step < len)? ctx.suspend(wakeAt(step)) : null;
    let rendering = ctx.startRendering();             // suspendを登録してから描画を始める
    while(waiter != null){
      await waiter;
      scheduleChunk();
      waiter = (step < len)? ctx.suspend(wakeAt(step)) : null;
      // 外部ライブラリ対策で resume() を無効化している場合があるので本物を呼ぶ
      if(typeof ctx._realResume == "function"){ ctx._realResume(); }else{ ctx.resume(); }
    }
    this.isPlaying = false;
    return await rendering;
  }
  // 16分カウンタをaudioスレッドで刻むworklet。SAB未対応環境ではnullのままにして従来の通知経路を使う
  async initBeatClock(){
    this.beatSAB = null;
    this.beatNode = null;
    this.beatSink = null;
    if(this._offline) return null; // アニメーション用の拍時計なのでオフライン書き出しでは不要
    if(typeof SharedArrayBuffer == "undefined" || self.crossOriginIsolated != true) return null;
    try{
      await this.context.audioWorklet.addModule(new URL("./beatclock-worklet.js", import.meta.url).href);
      // [0]=16分カウンタ [1]=出力レベル(ピーク×1000)
      // [2]〜[5]=ドラムを鳴らした回数(kick/snare/hat/other) [6]〜[9]=その最後の強さ(×1000)。VFXがドラムに合わせるため
      let sab = new SharedArrayBuffer(40);
      let node = new AudioWorkletNode(this.context, "beatclock-processor", {numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1]});
      // 接続されていないノードはprocess()が呼ばれないため、無音のゲイン経由でdestinationへ繋ぐ
      let sink = this.context.createGain();
      sink.gain.value = 0;
      node.connect(sink);
      sink.connect(this.context.destination);
      node.port.postMessage({type: "sab", sab: sab});
      // マスター段の出力をレベル計測用に入力へ渡す(このノードは音を出さないのでミックスには影響しない)
      if(this.masterLimiter != null){
        this.masterLimiter.connect(node);
      }
      this.beatSAB = sab;
      this.beatNode = node;
      this.beatSink = sink;
    }catch(e){
      if(DEB) console.log("player.initBeatClock() error: "+e);
      this.beatSAB = null;
      this.beatNode = null;
      this.beatSink = null;
      return null;
    }
    return this.beatSAB;
  }
  getBeatSAB(){
    return this.beatSAB;
  }
  // ドラムを鳴らす予約をしたとき(drums.mjs の onHit)。拍時計のworkletへ発音時刻を知らせ、その時刻にSABの回数を進めてもらう。
  // 拍のアニメーションと同じだけ先行させる(syncBeatClock() の lead)。efx は数えない
  _drumHit(name, vel, at){
    if(this.beatNode == null) return;
    let kind = DRUM_HIT_KINDS.indexOf(name);
    if(kind < 0) return;
    let lead = ((60 / this.bpm / 4) * this.beatLeadSteps) + (this.beatLeadMs / 1000);
    this.beatNode.port.postMessage({type: "hit", kind: kind, vel: vel, at: at - lead});
  }
  // マスターバス。全楽器の出力先。mastertrack.mjs の MasterTrack に委譲。
  initMasterBus(){
    this.masterTrack = new MasterTrack(this.context);
    this.masterBus = this.masterTrack.getInputNode();
    this.masterGainNode = this.masterTrack.gainNode;
    this.masterLimiter = this.masterTrack.limiterNode;
  }
  // ミョンベースの前倒し量の係数(試聴用。0=前倒しなし、1.0=ピッチスイープ長ぶん)
  setBassAttackLead(ratio){
    AnalogBass.setPitchLeadRatio(ratio);
  }
  getBassAttackLead(){
    return AnalogBass.getPitchLeadRatio();
  }
  setMasterGain(value,at){
    if(this.masterTrack != null){
      this.masterTrack.setGain(value, at);
    }
  }
  getMasterReduction(){
    return (this.masterTrack != null)? this.masterTrack.getReduction() : 0;
  }
  // 楽器の出力先。マスターバス未生成の環境でもdestinationへ落ちるようにしておく
  masterInput(){
    return (this.masterTrack != null)? this.masterTrack.getInputNode() : (this.masterBus != null ? this.masterBus : this.context.destination);
  }
  // マスタートラックの取得
  getMasterTrack(){
    return this.masterTrack;
  }
  // マスターエフェクトの挿入
  addMasterEffect(effect, at){
    if(this.masterTrack != null){
      this.masterTrack.addEffect(effect, at);
    }
  }
  // マスターエフェクトの削除
  removeMasterEffect(effect, at){
    if(this.masterTrack != null){
      this.masterTrack.removeEffect(effect, at);
    }
  }
  // ドラム専用バス。曲ごとに作り直されるdrumsをここへ集約する(drums → comp → makeup → destination)
  initDrumBus(){
    this.drumComp = this.context.createDynamicsCompressor();
    this.drumComp.threshold.value = DRUM_COMP.threshold;
    this.drumComp.knee.value = DRUM_COMP.knee;
    this.drumComp.ratio.value = DRUM_COMP.ratio;
    this.drumComp.attack.value = DRUM_COMP.attack;
    this.drumComp.release.value = DRUM_COMP.release;
    this.drumMakeup = this.context.createGain();
    this.drumMakeup.gain.value = DRUM_COMP.makeup;
    this.drumComp.connect(this.drumMakeup);
    this.drumMakeup.connect(this.masterInput());
    if(this._useFx && this.drumsFilter != null){
      this.drumsFilter.disconnect();
      this.drumsFilter.connect(this.drumComp);
    }
  }
  getDrumReduction(){
    return (this.drumComp != null)? this.drumComp.reduction : 0;
  }
  drumBusInput(){
    return (this._useFx && this.drumsFilter != null)? this.drumsFilter.input : this.drumComp;
  }
  // 拍アニメーションの先行量(16分いくつ分＋ms)。従来の見え方に合わせるため呼び出し側が指定する
  setBeatLead(steps, ms){
    this.beatLeadSteps = steps || 0;
    this.beatLeadMs = ms || 0;
    this.syncBeatClock();
  }
  syncBeatClock(){
    if(this.beatNode == null) return;
    if(this._schedNextTime == null) return;
    let stepTime = 60 / this.bpm / 4;
    let lead = (stepTime * this.beatLeadSteps) + (this.beatLeadMs / 1000);
    this.beatNode.port.postMessage({
      type: "sync",
      stepTime: stepTime,
      anchorTime: this._schedNextTime - lead,
      phase: this.cnt % 4
    });
  }
  setBPM(bpm){
    if(DEB) console.log("player.setBPM() BPM="+bpm);
    this.bpm = bpm;
    // 歌唱のタイムストレッチ。次の16分の時刻に合わせることで、
    // 曲の刻みが変わる瞬間とストレッチが変わる瞬間を音声時刻で一致させる。
    if(this.vocal != null) this.vocal.setBPM(bpm, this._schedNextTime);
    if(this._delay) this._delay.setBPM(bpm);
    if(this._leadDelay) this._leadDelay.setBPM(bpm);
    if(this.arp) this.arp.setBPM(bpm); // arpの刻み間隔もBPMに追従させる
    this.syncBeatClock();
  }
  async loadCans(){
    await this.cans.load();
    this.cans.setMuteCans(true);
    this.isCansLoaded = true;
  }
  setMuteCans(mode){
    this.isCansMuted = mode;
    this.cans.setMuteCans(mode);
  }
  async loadDrums(samples){
    await drums.updateSamples(samples);
  }
  loadBass(){
    if(DEB) console.log("player.loadBass()");
    if(this.xmasMode == false){
      if(this.bass != null){
        this.bass.player.dispose();
        this.bass.player = null;
      }
      this.bass = {};
      this.bass.player = new LightSynth(this.context, {
        oscillator:{type:"triangle"},
        envelope:{
          attack: 0.01,
          decay: 2.8,
          sustain: 0.001,
          release: 0.2,
        }
      });
      this.bass.gain = this.context.createGain();
      this.bass.gain.gain.value = DEFAULT_BASS_GAIN;
      this.bass.gain.connect(this._useFx ? this.bassFilter.input : this.masterInput());
      this.bass.player.chain(this.bass.gain);

      // Plan 2: チョッパー/スラップ専用アタック音源(金属フレットクリック・ピッチスイープ・レゾナントポップ)
      // スラップ指定ノートにのみ瞬間的に重ね打ちし、全体のベース音色を壊さずに奏法を表現する
      if(this.slapPlayer != null){
        this.slapPlayer.dispose();
      }
      this.slapPlayer = new SlapBassSynth(this.context);
      this.slapPlayer.chain(this.bass.gain);

      // loadBassはtriangleで構築するため、曲のベース音色指定が既に来ていればここで差し替える
      // (boot/RESETはplayerUpdate→loadBassの順。これが無いとtriangleで上書きされたままになる)
      this._bassTimbreNow = "(triangle)";
      this._applyBassTimbre();
    }
    // xmasMode のベースは bass2.mjs(webaudio-tinysynth) だったが、2026チェーンからは
    // setXmasMode() を呼ぶ経路が無く到達不能だったので、ファイルごと削除した(§28)。
    // 2024/tree は 2024/libs 側を使うので影響しない。
    this.isBassLoaded = true;
    this._applyLeadTimbre();
  }
  // 2026版: リード(6章)。既存のLightSynth(bassと同じ音源クラス)をもう1声分使い、
  // triggerAttack(音程,今すぐ) → triggerRelease(音程,dur分だけ先の時刻)で明示的に長さを持たせる
  // (『音源のduration対応』)。xmasModeは対象外(2024/treeでは使わない)。
  // timbre: {oscType,envelope:{attack,decay,sustain,release}} (lib2026/leadgen.mjsが曲ごとに1回生成、
  // seqdata.data.rtm.master.leadTimbre経由でindex.htmlから渡される)。未指定なら既定音色。
  loadLead(timbre){
    if(DEB) console.log("player.loadLead() timbre="+JSON.stringify(timbre));
    if(this.xmasMode == true){
      return;
    }
    let t = timbre || this._nextLeadTimbre || DEFAULT_LEAD_TIMBRE;
    if(this.lead != null){
      // 発音中にdispose()で即時停止するとクリックが出るため、50msでフェードアウトしてから遅延破棄する
      let oldPlayer = this.lead.player;
      let oldGain = this.lead.gain;
      if(oldGain){
        oldGain.gain.cancelScheduledValues(this.context.currentTime);
        oldGain.gain.setValueAtTime(oldGain.gain.value, this.context.currentTime);
        oldGain.gain.linearRampToValueAtTime(0, this.context.currentTime + 0.05);
      }
      setTimeout(()=>{
        if(oldPlayer) oldPlayer.dispose();
        if(oldGain) oldGain.disconnect();
      }, 120);
    }
    this.lead = {};
    // Plan 3: Wasmシンセ(Pro5 / Mog / Ody)の選定。どの曲で使うかは lib2026/timbres.mjs が画素シードで決める
    // (ここで乱数を引くと書き出し側の player が別の音色を引き、聴いていたテイクと変わる)
    const isPro5 = (t.type === "pro5") || (t.type === "prophet5") || (t.engine === "pro5") || (t.engine === "prophet5");
    const isMog = (t.type === "mog") || (t.type === "minimoog") || (t.engine === "mog") || (t.engine === "minimoog");
    const isOdy = (t.type === "ody") || (t.type === "odyssey") || (t.engine === "ody") || (t.engine === "odyssey");
    /*if(DEB)*/ console.log(`[Player] loadLead: selected timbre=${t.name || t.preset || "(default)"} (type=${t.type || "standard"}) => isPro5=${isPro5}, isMog=${isMog}, isOdy=${isOdy}`);
    if(isPro5){
      const presetKey = (t.preset !== undefined) ? t.preset : 1; // 1: POLY LEAD / SYNC
      const pro5 = new Pro5Synth(this.context, {role: "lead"});
      pro5.init(presetKey);
      this.lead.player = pro5;
      this._leadNorm = 1.0;
    }else if(isMog){
      const presetKey = (t.preset ? t.preset.replace("minimoog-", "mog-") : "mog-fat-lead");
      const mog = new MogSynth(this.context, {role: "lead"}); // 音量の基準はmogSynth.mjs側で持つ
      mog.init(presetKey);
      this.lead.player = mog;
      this._leadNorm = 1.0;
    }else if(isOdy){
      const presetKey = (t.preset ? t.preset.replace("odyssey-", "ody-") : "ody-sync-lead");
      const ody = new OdySynth(this.context, {role: "lead"}); // 音量の基準はodySynth.mjs側で持つ
      ody.init(presetKey);
      this.lead.player = ody;
      this._leadNorm = 1.0;
    }else{
      this.lead.player = new LeadSynth(this.context, {
        oscillator:{type:t.oscType},
        envelope: t.envelope
      });
      this._leadNorm = LEAD_OSC_NORM[t.oscType] ?? 1.0;
    }
    this.lead.gain = this.context.createGain();
    this.lead.gain.gain.value = DEFAULT_LEAD_GAIN * this._leadNorm * this.leadGain;
    let leadDest = this._useFx ? this.bassFilter.input : this.masterInput();
    this.lead.gain.connect(leadDest); // dry
    // ショートディレイ(16分音符のピンポンディレイ)を後段にセンド接続する。
    // wetはdelay.mjsのsetWet()で直接指定
    if(this._leadDelay == null){
      this._leadDelay = new Delay(this.context);
      this._leadDelay.setBPM(this.bpm);
      this._leadDelay.setFeedback(50);
      this._leadDelay.setWet(0.66);
      this._leadDelay.connect(leadDest);
    }
    this.lead.gain.connect(this._leadDelay.input); // wet send
    this.lead.player.chain(this.lead.gain);
    this._leadTimbreNow = this._leadTimbreName(t);
    this.isLeadLoaded = true;
  }
  _leadTimbreName(timbre){
    let t = timbre || DEFAULT_LEAD_TIMBRE;
    return t.name || t.preset || t.oscType || "(default)";
  }
  // リード音源を_nextLeadTimbreに合わせて差し替える(曲頭適用とloadBass()の両方から呼ばれる)。
  _applyLeadTimbre(){
    if(this.xmasMode == true){
      return;
    }
    if(this.isLeadLoaded && (this._leadTimbreNow == this._leadTimbreName(this._nextLeadTimbre))){
      return;
    }
    this.loadLead(this._nextLeadTimbre);
  }
  setLeadGain(value,at){
    if(DEB) console.log("player.setLeadGain() value="+value);
    this.leadGain = value;
    // 歌唱もリードのスライダーに追従させる(歌はリードの延長として扱う)
    if(this.vocal != null){
      this.vocal.setVolume(Math.min(1.0, DEFAULT_VOCAL_GAIN * value));
    }
  }
  // 36章: ゲインの即時変更を12msのランプにする。1サンプルで跳ぶと鳴っている音がプチッと鳴るため。
  // (曲のgainカーブは小節頭に val を即時適用するので、ドロップアウト0→復帰1の段差が特に目立っていた)
  _rampGain(param, value){
    let now = this.context.currentTime;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(value, now + GAIN_FADE);
  }
  depLeadGain(value,at){
    if(DEB) console.log("player.depLeadGain() value="+value);
    if((this.lead == null)||(this.lead.gain == null)){
      return;
    }
    let g = DEFAULT_LEAD_GAIN * this._leadNorm * value;
    if(at == undefined){
      this._rampGain(this.lead.gain.gain, g); // 36章: クリック防止
    }else{
      this.lead.gain.gain.linearRampToValueAtTime(g,at);
    }
  }
  // §20: ロール(x2/x4連打)を鳴らす。t = "s"(スネア) / "h"(ハット) / "o1"(タム・パーカッション)、n = 2 or 4。
  // 3箇所に同じ処理が並んでいたのを1つにまとめただけで、鳴り方は従来と同じ。
  // タム(o1rate付き)は連打の中でもレートを下げ、下降の輪郭を保つ。
  _playRoll(s,cnt,type,n,nextTime,quatterduration,halfduration){
    let st = s.seq[cnt];
    let name, idx, val, rate;
    if(type == "s"){ name = "snare"; idx = st.snd.s; val = st.s; }
    else if(type == "h"){ name = "hat"; idx = st.snd.h; val = st.h; }
    else { name = "other"; idx = st.snd.o1; val = st.o1; rate = st.o1rate; }
    if(idx == null) return;
    let v = this.calcVel(val);
    let rt = (typeof rate === "number")? rate : undefined;
    let dn = (k) => (rt != undefined)? rt * (1 - 0.06*k) : undefined;
    // スネアだけ従来から少し弱い(ドラムンベースのフィルの要として元々この値だった)
    let c = (type == "s")? [0.5, 0.7, 0.9] : [0.55, 0.75, 0.95];
    if(n >= 4){
      s.drums.play(name,idx,v*c[0],nextTime+quatterduration,dn(1));
      s.drums.play(name,idx,v*c[1],nextTime+halfduration,dn(2));
      s.drums.play(name,idx,v*c[2],nextTime+halfduration+quatterduration,dn(3));
    }else{
      s.drums.play(name,idx,v*0.85,nextTime+halfduration,dn(1));
    }
  }
  // 2026版: ドラムのx2/x4連打(32分ロール)のジャンル別確率を設定する(master.drumRoll経由)。
  setDrumRoll(cfg){
    if(cfg == null){
      return;
    }
    if(typeof cfg.x2 == "number") this._rollX2 = cfg.x2;
    if(typeof cfg.x4 == "number") this._rollX4 = cfg.x4;
    if(DEB) console.log("player.setDrumRoll() x2="+this._rollX2+" x4="+this._rollX4);
  }
  // 次曲のコードをスタブ(短エンベロープ)にするか(master.chordStab)。
  // 曲切替(changeNextSeq)のchord.reload()直前に反映する。
  setChordStab(flag){
    this._nextChordStab = (flag === true);
  }
  // 次曲のスウィング量(master.swing)。曲切替時にswingへ反映する。
  // 2024データ(master.swing無し)は0=ストレートのまま。
  setSwing(value){
    this._nextSwing = (typeof value == "number")? value : 0;
  }
  // 次曲のコードをドローン(サステインの残るエンベロープ)にするか(master.chordDrone。chill用)。
  setChordDrone(flag){
    this._nextChordDrone = (flag === true);
  }
  // 次曲のコード音色プリセット(master.chordTimbre)。
  // type:"am"=chordPlayerのプリセット / type:"drone"=専用ドローンシンセ / null=従来のランダム音色。
  setChordTimbre(timbre){
    this._nextChordTimbre = (timbre != null)? timbre : null;
  }
  // 20章: Bメロ用のコード音色。nullなら区間で音色を変えない。
  setChordTimbreB(timbre){
    this._nextChordTimbreB = (timbre != null)? timbre : null;
  }
  // 27章: 曲ごとのARPエンジン("mog"=mogArp / "light"=lightarp / "fm7"=arp.mjs / "tiny"=arp.mjs)。曲頭に差し替える。
  setArpEngine(name){
    this._nextArpEngine = (name === "mog" || name === "moog")? "mog" : ((name === "light")? "light" : ((name === "fm7" || name === "tiny")? "fm7" : null));
  }
  // 27章: 曲ごとのコード音源の種類("FM7" | "TinyAMSynth" | "AMSynth")。
  setChordSynth(type){
    this._nextChordSynth = (type != null)? type : null;
  }
  // 32章: jazz mughajam の旋法プラン(master.mughajam)。曲頭に全パートへ微分音を配る。
  // セント表は「mayeからの度数」で来るので、絶対ピッチクラス基準に回してから配る。
  setMughajam(plan){
    this._nextMughajam = ((plan != null)&&(plan.centsByPc != undefined))? plan : null;
    if(this._nextMughajam == null){
      this._mughajamCents = null;
      return;
    }
    let out = new Array(12).fill(0);
    for(let cnt=0;cnt<12;cnt++){
      let pc = ((this._nextMughajam.maye + cnt) % 12 + 12) % 12;
      out[pc] = this._nextMughajam.centsByPc[cnt] || 0;
    }
    this._mughajamCents = out;
  }
  // その音に与える微分音(セント)。旋法が無い曲は常に0。
  _centsFor(note){
    if(this._mughajamCents == null) return 0;
    return this._mughajamCents[((note % 12) + 12) % 12] || 0;
  }
  // 32章(P3): 音律の漂い(drift)と maye移動 を反映してセント表を作り直し、各パートへ配り直す。
  // 小節頭に呼ぶ。dropは中立音(セントが0でない度数)にだけ掛けるので、平均律の骨組みは動かない。
  _updateMughajamTables(bar){
    if(this._nextMughajam == null) return;
    let plan = this._nextMughajam;
    let shift = 0;
    if((plan.mayeShift != null)&&(bar >= plan.mayeShift.startBar)&&(bar < plan.mayeShift.endBar)){
      shift = plan.mayeShift.semi;
    }
    let drift = 0;
    if((plan.drift != null)&&(plan.drift.cents > 0)&&(plan.drift.bars > 0)){
      drift = plan.drift.cents * Math.sin((2 * Math.PI * bar) / plan.drift.bars);
    }
    let out = new Array(12).fill(0);
    for(let cnt=0;cnt<12;cnt++){
      let base = plan.centsByPc[cnt] || 0;
      let pc = (((plan.maye + shift + cnt) % 12) + 12) % 12;
      out[pc] = (base != 0)? (base + drift) : 0;
    }
    let same = (this._mughajamCents != null);
    if(same){
      for(let cnt=0;cnt<12;cnt++){
        if(Math.abs(this._mughajamCents[cnt] - out[cnt]) > 0.5){
          same = false;
          break;
        }
      }
    }
    if(same) return;
    this._mughajamCents = out;
    this.chord.setMughajam(out, plan.chordMicro, plan.colourVoice);
    if(typeof this.arp.setMughajam == "function") this.arp.setMughajam(out);
  }
  // 29章: light系音源(lightarp / LightAMSynth)のグライド発生確率(master.glide)。
  // {arp, chord} のいずれか/両方。nullでグライド無し。
  setGlide(glide){
    this._nextGlide = (glide != null)? glide : null;
  }
  // ARPエンジンを差し替える(音源が変わるので作り直して繋ぎ直す)
  _applyArpEngine(){
    if(this._nextArpEngine == null) return;
    if(this._nextArpEngine === this._arpEngineNow) return;
    let old = this.arp;
    if(old != null){
      try{ old.gain.disconnect(); }catch(e){}
      // plan4 §5.5 P0-3: 旧エンジンを破棄する。これが無いと音源(wasm worklet や
      // start()済みのオシレータ)が鳴らないまま残り、曲ごとに積み上がる。
      // 発音中でも次の音源へ切り替わる瞬間なので、ここは即時で捨てる。
      try{ if(typeof old.dispose == "function") old.dispose(); }catch(e){}
    }
    if(this._nextArpEngine === "mog" || this._nextArpEngine === "moog"){
      this.arp = new MogArp(this.context);
    }else if(this._nextArpEngine === "light"){
      this.arp = new LightArp(this.context);
    }else if(this._nextArpEngine === "pro5" || this._nextArpEngine === "prophet5"){
      this.arp = new Arp(this.context, { engine: "pro5" });
    }else{
      this.arp = new Arp(this.context);
    }
    this._arpEngineNow = this._nextArpEngine;
    this.arp.setBPM(this.bpm);
    this.arp.resetPos();
    this.resetArp();
    this.arp.gain.disconnect();
    this.arp.gain.connect(this._useFx ? this.arpFilter.input : (this._useDelay ? this._delayBus : this.masterInput()));
    this.depArpGain(this.arpGain);
    /*if(DEB)*/ console.log(`[Player] _applyArpEngine: engine=${this._arpEngineNow} (timbre=${this.arp?.getTimbreName?.() || "(default)"})`);
  }
  // 28章: ambient(looper)のスクラッチ。master.scratch(パターンプール)をそのまま渡す。
  // nullを渡すと従来の簡易スクラッチ(o1由来)に戻る。
  setScratch(plan){
    this._scratchPlan = ((plan != null)&&(plan.pool != null)&&(plan.pool.length > 0))? plan : null;
    this._scratchUntil = 0;
  }
  // 1回ぶんのスクラッチを予約する。ev = {i:プール番号, rev:1で前後反転}
  // サンプル中央付近へ再生ヘッドを飛ばしてから、パターンのレート/ゲイン自動化を流す。
  _playScratch(s,ev,at){
    if((this._scratchPlan == null)||(s.ambient == null)||(s.ambientIndex == null)) return;
    let pat = this._scratchPlan.pool[ev.i];
    if(pat == null) return;
    let idx = s.ambientIndex;
    let dur = pat.steps * this.timeIntvl;
    let rev = (ev.rev == 1)? -1 : 1;
    // 掴み所はサンプル中央付近で音の詰まっている位置(パターンのposと曲ごとのjitterでずらす)
    let posSec = s.ambient.findScratchPos(idx,(pat.pos || 0) + (this._scratchPlan.jitter || 0));
    let outGain = s.ambient.getOutputGain(idx);
    if(outGain < SCRATCH_GAIN_REF) outGain = SCRATCH_GAIN_REF; // 絞られている場面ではその分だけ小さく鳴る
    let level = s.ambient.getPeakAt(idx,posSec) * outGain;
    let base = (level > 0.0001)? (SCRATCH_PEAK_TARGET / level) : (this.ambientDefaultGain * 4);
    if(base < SCRATCH_GAIN_MIN) base = SCRATCH_GAIN_MIN;
    if(base > SCRATCH_GAIN_MAX) base = SCRATCH_GAIN_MAX;
    if(s.ambient.getDuration(idx) > 0) s.ambient.setPositionAt(idx,at,posSec);
    for(let cnt=0;cnt<pat.rate.length;cnt++){
      let p = pat.rate[cnt];
      let t = at + (p[0]*dur);
      if(p[2] == 1){
        s.ambient.setSpeedStep(idx,t,p[1]*rev);
      }else{
        s.ambient.setSpeed(idx,t,p[1]*rev);
      }
    }
    if(pat.gain != null){
      for(let cnt=0;cnt<pat.gain.length;cnt++){
        let g = pat.gain[cnt];
        s.ambient.setScratchGain(idx,at + (g[0]*dur),g[1]*base,(g[2] != 1));
      }
    }
    // 終了後は通常のレート/音量へ戻す
    let end = at + dur + 0.001;
    s.ambient.setSpeedStep(idx,end,this.nowAmbientRate);
    s.ambient.setScratchGain(idx,end,this.ambientDefaultGain,false);
    this._scratchUntil = end;
    if(DEB) console.log("player._playScratch() "+pat.name+" at="+at.toFixed(3)+" dur="+dur.toFixed(3));
  }
  // 20章: ARPのフレーズ(master.arp)とBメロ用プログラム(master.arpProgramB)。
  // §15: ARPの刻みの発展プラン。曲ごとの性格はサーバーが決める(クライアントで乱数を引くと
  // 書き出しと再生で別物になるため。plan3 §8.1)。master.arpDevelop をそのまま渡す。
  setArpDevelop(dev){
    this._arpDevelop = (dev != null)? dev : null;
  }
  setArpPlan(plan, programB){
    this._nextArpPlan = (plan != null)? plan : null;
    this._nextArpProgramB = (programB != null)? programB : null;
    // 34章: ARPのリズム型。持たない曲(2024シーケンス/neutral)は従来のo3ゲートのまま。
    this._arpRhythm = ((plan != null)&&(plan.rhythm != null)&&(plan.rhythm.cycleSteps != undefined))? plan.rhythm : null;
    // Plan 2 §11: A/Bで刻みの型を入れ替える。崩し量(mutate)も曲ごとに変える。
    this._arpRhythmA = this._arpRhythm;
    this._arpRhythmB = ((plan != null)&&(plan.altRhythm != null)&&(plan.altRhythm.cycleSteps != undefined))? plan.altRhythm : null;
    this._arpMutate = ((plan != null)&&(plan.mutate != undefined))? plan.mutate : null;
    this._arpBar = null;
    this._arpBarIdx = -1;
  }
  // 34章: その小節のARPの発音位置を作る。型を土台に、小節ごとに足す/間引く/休むで単調さを崩す。
  // 密度はコードのo3(=画素由来のアクセント)で決まる従来の性格を残すため、強いo3のステップは足しやすくする。
  _buildArpBar(bar, o3sum){
    let r = this._arpRhythm;
    if(r == null) return null;
    let base = r.cycleSteps[bar % r.cycleSteps.length].slice();
    let heat = Math.min(1, o3sum / 1200); // その小節のo3の総量(0〜1目安)
    // Plan 2 §11: 崩し量は曲ごと(画像のdensity/deviation由来)。従来は全曲同じ固定値だった。
    let mu = this._arpMutate;
    let mAdd = (mu != null)? mu.add : 0.2;
    let mDrop = (mu != null)? mu.drop : 0.30;
    let mRest = (mu != null)? mu.rest : 0.06;
    if((base.length < 16)&&(Math.random() < (mAdd + (heat * 0.4)))){
      const EXTRA = [3, 7, 11, 15, 2, 6, 10, 14, 1, 5, 9, 13];
      let num = 1 + ((Math.random() < 0.35)? 1 : 0);
      for(let cnt=0;cnt<num;cnt++){
        let pos = EXTRA[Math.floor(Math.random() * EXTRA.length)];
        if(base.indexOf(pos) < 0) base.push(pos);
      }
    }
    if((base.length > 2)&&(Math.random() < (mDrop - (heat * 0.15)))){
      let drop = 1 + ((Math.random() < 0.4)? 1 : 0);
      for(let cnt=0;(cnt<drop)&&(base.length > 1);cnt++){
        base.splice(Math.floor(Math.random() * base.length), 1);
      }
    }
    if(Math.random() < mRest) return []; // まれに1小節休む(息継ぎ)
    base.sort((a, b) => a - b);
    // §15: 型そのものを動かす発展(位相ずらし/ポリメーター/逆行/伸縮)を最後に掛ける
    // plan6 §4.4: サーバーが決めたポリメーターの区間(sectionCycles)では、その区間の周期で回す
    let dev = this._arpDevelop;
    if((dev != null)&&(dev.sectionCycles != undefined)){
      for(let cnt=0;cnt<dev.sectionCycles.length;cnt++){
        let sc = dev.sectionCycles[cnt];
        if((bar >= sc.start)&&(bar < sc.end)){
          dev = Object.assign({}, dev, { cycle: sc.cycle });
          break;
        }
      }
    }
    return develop.steps(base, dev, { bar: bar, energy: heat });
  }
  // 次曲のベース音色プリセット(master.bassTimbre)。
  // type:"minimoog" / type:"odyssey" / type:"analog"=アナログシンセベース(dance/techno) / null=現行のtriangleベース。
  setBassTimbre(timbre){
    this._nextBassTimbre = (timbre != null)? timbre : null;
  }
  // ベース音源を_nextBassTimbreに合わせて差し替える(曲頭適用とloadBass()の両方から呼ばれる)。
  // gainノードは既存のまま(DEFAULT_BASS_GAIN×ミキサーの意味論を維持)、シンセ本体だけ入れ替える。
  _applyBassTimbre(){
    if(this.xmasMode == true){
      return;
    }
    if((this.bass == null)||(this.bass.player == null)){
      return; // loadBass()未実行。loadBass()の最後に再適用される
    }
    let bt = this._nextBassTimbre;
    let want = (bt != null)? bt.name : "(triangle)";
    if(this._bassTimbreNow == want && this._bassTimbreNow != "(triangle)"){
      return;
    }
    // 旧シンセは即時disposeするとリリース尾が切れてクリックが出るため、リリース後に遅延破棄する(loadLeadと同じ方式)
    let oldPlayer = this.bass.player;
    if(oldPlayer && typeof oldPlayer.triggerRelease === "function") oldPlayer.triggerRelease();
    setTimeout(()=>{
      if(oldPlayer && typeof oldPlayer.dispose === "function") oldPlayer.dispose();
    }, 250);

    if(bt != null && (bt.type === "mog" || bt.type === "minimoog")){
      const mog = new MogSynth(this.context, {role: "bass"}); // 音量の基準はmogSynth.mjs側で持つ
      mog.init(bt.preset ? bt.preset.replace("minimoog-", "mog-") : "mog-model-d-bass");
      this.bass.player = mog;
      this._bassIsAnalog = true;
      want = bt.name || `(mog:${bt.preset})`;
    }else if(bt != null && (bt.type === "ody" || bt.type === "odyssey")){
      const ody = new OdySynth(this.context, {role: "bass"}); // 音量の基準はodySynth.mjs側で持つ
      ody.init(bt.preset ? bt.preset.replace("odyssey-", "ody-") : "ody-punch-bass");
      this.bass.player = ody;
      this._bassIsAnalog = true;
      want = bt.name || `(ody:${bt.preset})`;
    }else if(bt != null && bt.type === "analog"){
      this.bass.player = new AnalogBass(this.context, bt);
      this._bassIsAnalog = true;
    }else{
      this.bass.player = new LightSynth(this.context, {
        oscillator:{type:"triangle"},
        envelope:{
          attack: 0.01,
          decay: 2.8,
          sustain: 0.001,
          release: 0.2,
        }
      });
      this._bassIsAnalog = false;
      want = "(triangle)";
    }
    this.bass.player.chain(this.bass.gain);
    this._bassTimbreNow = want;
    /*if(DEB)*/ console.log(`[Player] _applyBassTimbre: selected=${want} (type=${bt?.type || "triangle"})`);
  }
  // 曲頭に適用する設定(_next*)をまとめて反映する。changeNextSeq(曲切替)と、setNextSeq()の
  // 初回ロードパス(最初の曲はchangeNextSeqを通らない)の両方から必ず呼ぶこと。
  _applySongChordSetup(){
    this.swing = this._nextSwing; // スウィングは曲単位で切り替える
    // 27章: ARPエンジン/コード音源の種類を先に反映する(この後のフレーズ設定を新しい方へ効かせる)
    this._applyArpEngine();
    if((this._nextChordSynth != null) && (this.chord != null)){
      this.chord.synType = this._nextChordSynth;
    }
    // 20章: ARPのフレーズと区間音色。曲頭はA区間から始める。
    this.arp.setPhrase(this._nextArpPlan);
    this._chordTimbreA = this._nextChordTimbre;
    this._arpProgramA = null; // resetArp()で決まる乱数プログラムを曲頭のA音色とする
    this._sectionNow = "A";
    this._applyBassTimbre(); // ベース音源をジャンル音色に差し替える(loadBass未実行時は内部でスキップ)
    this._applyLeadTimbre(); // リード音源を曲の音色に差し替える
    // P2-①: コード音色プリセットの適用。type:"drone"は専用ドローンシンセへルーティングする。
    let ct = this._nextChordTimbre;
    this._chordIsDrone = (ct != null && ct.type == "drone");
    // 型の制約強化/chill: スタブ/ドローン指定をreload前に反映(makeSynParamが参照する)
    this.chord.stabMode = (this._nextChordStab === true);
    this.chord.droneMode = (this._nextChordDrone === true) && (!this._chordIsDrone); // ドローンシンセ使用時はchordPlayer側の疑似ドローンは不要
    this.chord.setPreset((ct != null && ct.type == "am")? ct : null);
    // 29章: light系音源のグライド(アクセント)。エンジンを差し替えた後に設定する。
    this.chord.setGlide((this._nextGlide != null)? this._nextGlide.chord : 0);
    if(typeof this.arp.setGlide == "function"){
      this.arp.setGlide((this._nextGlide != null)? this._nextGlide.arp : 0);
    }
    // 32章: 旋法の微分音を各パートへ配る(ARPはエンジン差し替え後に設定すること)
    this.chord.setMughajam(this._mughajamCents,
      (this._nextMughajam != null)? this._nextMughajam.chordMicro : null,
      (this._nextMughajam != null)? this._nextMughajam.colourVoice : 1);
    if(typeof this.arp.setMughajam == "function") this.arp.setMughajam(this._mughajamCents);
    this.chord.reload();
    if(this._chordIsDrone){
      if(this._droneChord == null){
        this._droneChord = new DroneChord(this.context); // ロングディレイ内蔵のためdelayBusの16分ディレイは通さない
        this._droneChord.setOutput(this.masterInput());
      }
      this._droneChord.setPreset(ct);
      this._droneChord.reload();
      this._droneChord.setGain(this.chordGain); // ミキサーのCH値を反映
    }
    const arpTimbre = this.arp?.getTimbreName?.() || "(default)";
    const chordTimbre = this._chordIsDrone
      ? (this._droneChord?.preset?.name || ct?.name || "(drone)")
      : (this.chord?.getTimbreName?.() || ct?.name || "(default)");
    /*if(DEB)*/ console.log(`[Player] _applyArp: engine=${this._arpEngineNow || "fm7"} timbre=${arpTimbre}`);
    /*if(DEB)*/ console.log(`[Player] _applyChord: synth=${this.chord?.synType || "FM7"} timbre=${chordTimbre} (isDrone=${this._chordIsDrone}, isStab=${this.chord?.stabMode === true})`);
  }
  // 2026版: 新しい曲データが来るたびに呼び、リードの音色を曲ごとに切り替える(様々なリード音を鳴らせるように)。
  // 次曲のデータは再生中に届くため、他のset系と同じく貯めるだけにして曲頭(_applySongChordSetup)で適用する
  // (即時に差し替えると、鳴っている曲の途中から次曲の音色になり、書き出しと一致しなくなる)。
  setLeadTimbre(timbre){
    if(this.xmasMode == true){
      return;
    }
    this._nextLeadTimbre = (timbre != null)? timbre : null;
  }
  setMod(value){
    if(DEB) console.log("player.setMod() "+value);
    this.modValue = value;
    // 歌唱のピッチシフト(テンポとは独立)
    if(this.vocal != null) this.vocal.setMod(value, this._schedNextTime);
  }
  // 20章: A/B(/C)区間が変わったときに音色を切り替える。
  // コード音源はreload()で作り直すため鳴っていた音は切れるが、区間の切れ目としては自然な挙動として許容する。
  // ARPのプログラム切り替えは即時で副作用がない。
  _applySection(letter){
    if(letter == this._sectionNow) return;
    this._sectionNow = letter;
    let toB = (letter != "A");
    // Plan 2 §11: ARPのフレーズと刻みの型もセクションで入れ替える(同じ形の反復から逃げる)
    if((this.arp != null)&&(typeof this.arp.useVariant == "function")) this.arp.useVariant(toB);
    if(this._arpRhythmB != null){
      this._arpRhythm = toB? this._arpRhythmB : this._arpRhythmA;
      this._arpBarIdx = -1;
    }
    if(this._arpProgramA == null) this._arpProgramA = this.arp.program;
    if(this._nextArpProgramB != null){
      this.arp.setProgram(toB? this._nextArpProgramB : this._arpProgramA);
      /*if(DEB)*/ console.log(`[Player] _applySection(${letter}): arp timbre=${this.arp?.getTimbreName?.() || "(default)"}`);
    }
    if((this._nextChordTimbreB != null)&&(!this._chordIsDrone)){
      let want = toB? this._nextChordTimbreB : this._chordTimbreA;
      if(want != null){
        this.chord.setPreset(want);
        this.chord.reload();
        /*if(DEB)*/ console.log(`[Player] _applySection(${letter}): chord timbre=${this.chord?.getTimbreName?.() || "(default)"}`);
      }
    }
  }
  setChord(chord){
    if(DEB) console.log("player.setChord() "+chord);
    this.chord.now = chord;
  }
  setArpGain(value,at){
    if(DEB) console.log("player.setArpGain() value="+value);
    this.arpGain = value;
  }
  depArpGain(value,at){
    if(DEB) console.log("player.depArpGain() value="+value);
    
    if(this.arp == null){
      return;
    }
    if(at == undefined){
      this.arp.setGain(value);
    }else{
      this.arp.setGain(value,at);
    }
  }

  setChordGain(value,at){
    if(DEB) console.log("player.setChordGain() value="+value);
    this.chordGain = value;
  }
  depChordGain(value,at){
    if(DEB) console.log("player.depChordGain() value="+value);

    if(this.chord == null){
      return;
    }
    if(at == undefined){
      this.chord.setGain(value);
    }else{
      this.chord.setGain(value,at);
    }
    // ドローンシンセ側にも同じゲインを適用(ミキサーCH/フェード自動化の両方が効く)
    if(this._droneChord != null){
      this._droneChord.setGain(value,at);
    }
  }
  setCansGain(value,at){
    if(DEB) console.log("player.setCansGain() value="+value);
    this.cansGain = DEFAULT_CANS_GAIN*value;
  }
  depCansGain(value,at){
    if(DEB) console.log("player.depCansGain() value="+value);
    // 25章: colab(コラボ音源)の音量はcansの設定に従う。専用チャンネルは持たない
    if(this.colab != null){
      this.colab.setGain(value);
    }
    if(this.cans == null){
      return;
    }
    this.cans.setGain(value,at);
  }
  setBassGain(value,at){
    if(DEB) console.log("player.setBassGain() value="+value);
    this.bassGain = value;
  }
  depBassGain(value,at){
    if(DEB) console.log("player.depBassGain() value="+value);
    if(this.bass == null){
      return;
    }
    if(this.xmasMode == false){
      if(at == undefined){
        this._rampGain(this.bass.gain.gain, DEFAULT_BASS_GAIN*value); // 36章: クリック防止
      }else{
        this.bass.gain.gain.linearRampToValueAtTime(DEFAULT_BASS_GAIN*value,at);
      }
    }else{
      this.bass.setGain(DEFAULT_BASS_GAIN*value,at);
    }
  }
  setDrumsGain(value,at){
    if(DEB) console.log("player.setDrumsGain() value="+value);
    this.drumsGain = value;
  }
  depDrumsGain(_pat,gain,at){
    let pat;
    if(_pat == null){
      pat = this.nowSeqIdx;
    }else{
      pat = _pat;
    }
    if((this.s[pat] == null)||(this.s[pat].drums == null)){
      return;
    }
    if(at == undefined){
      this.s[pat].drums.setGain(gain);
    }else{
      this.s[pat].drums.setGain(gain,at);
    }
  }
  setAmbientGain(value,at){
    if(DEB) console.log("player.setAmbientGain() value="+value);
    this.ambientGain = value;
  }
  depAmbientGain(_pat,value,at){
    if(DEB) console.log("player.depAmbientGain() value="+value);
    let pat;
    if(_pat == null){
      pat = this.nowSeqIdx;
    }else{
      pat = _pat;
    }
    if((this.s[pat] == null)||(this.s[pat].ambient == null)){
      return;
    }
    // dep系は「値の適用」のみを行うこと。保存値(this.xxxGain)の変更はset系だけが行う。
    if(at == undefined){
      for(let cnt=0;cnt<this.s[pat].ambient.samples.ambient.length;cnt++){
        this.s[pat].ambient.setMasterGain(cnt,0,value);        
      }
    }else{
      for(let cnt=0;cnt<this.s[pat].ambient.samples.ambient.length;cnt++){
        this.s[pat].ambient.setMasterGain(cnt,at,value);        
      }
    }
  }
  shuffleCans(){
    let cans = canIdxs.slice();
    for (let cnt = cans.length - 1; cnt > 0; cnt--) {
      let cnt2 = Math.floor(Math.random() * (cnt + 1));
      [cans[cnt], cans[cnt2]] = [cans[cnt2], cans[cnt]];
    }
    this.canIdxs = cans;
  }
  // Plan 3: 汎用動的パラメータモジュレーション処理 (De-clickingスムージング対応)
  _processModulation(seqStep, nextTime){
    if(!seqStep || !seqStep.mod) return;
    const mod = seqStep.mod;
    const ramp = Math.max(0.012, this.timeIntvl * MOD_RAMP_STEPS); // 次の値へ滑らせる長さ

    // Lead パート
    if(mod.lead && this.lead && this.lead.player){
      for(const [param, val] of Object.entries(mod.lead)){
        if(typeof this.lead.player.setControl === 'function'){
          this.lead.player.setControl(param, val, nextTime, ramp);
        }
      }
    }
    // Bass パート
    if(mod.bass && this.bass && this.bass.player){
      for(const [param, val] of Object.entries(mod.bass)){
        if(typeof this.bass.player.setControl === 'function'){
          this.bass.player.setControl(param, val, nextTime, ramp);
        }
      }
    }
    // Chord パート
    if(mod.chord && this.chord){
      for(const [param, val] of Object.entries(mod.chord)){
        if(typeof this.chord.setControl === 'function'){
          this.chord.setControl(param, val, nextTime, ramp);
        }
      }
    }
    // Ambient パート
    if(mod.ambient && this.s[this.nowSeqIdx] && this.s[this.nowSeqIdx].ambient){
      for(const [param, val] of Object.entries(mod.ambient)){
        if(typeof this.s[this.nowSeqIdx].ambient.setControl === 'function'){
          this.s[this.nowSeqIdx].ambient.setControl(param, val, nextTime, ramp);
        }
      }
    }
  }
  automateMasterGain(data,nextTime){
    if(data == null){
      return;
    }
    try{
      this._automateMasterGainInner(data,nextTime);
    }catch(e){
      // 楽器の初期化タイミング等での例外が、他楽器のランプ予約まで巻き添えにしないよう保護
      if(DEB) console.log("automateMasterGain ERROR: "+e);
    }
  }
  _automateMasterGainInner(data,nextTime){
    // 2026版: 楽器ごとの個別gainシーケンス(lib2026/gainseq.mjs)があればそちらを優先し、
    // 無ければ従来通りdata自体を全楽器共通のマスターカーブとして使う(2024互換。2024側のplayer.mjsは無変更)。
    let bassData = data.bass || data;
    let chordData = data.chord || data;
    let drumsData = data.drums || data;
    let ambientData = data.ambient || data;
    let arpData = data.arp || data;
    let leadData = data.lead || data; // リードもマスターカーブ(フェードイン/アウト)の対象

    if(leadData.val != null){
      this.depLeadGain(leadData.val*this.leadGain);
    }
    if(leadData.next != null){
      let duration = nextTime + (leadData.next * this.timeIntvl*16);
      this.depLeadGain(leadData.valto*this.leadGain,duration);
    }
    if(bassData.val != null){
      this.depBassGain(bassData.val*this.bassGain);
    }
    if(chordData.val != null){
      this.depChordGain(chordData.val*this.chordGain);
    }
    if(drumsData.val != null){
      this.depDrumsGain(this.nowSeqIdx,drumsData.val*this.drumsGain);
    }
    if(ambientData.val != null){
      this.depAmbientGain(this.nowSeqIdx,ambientData.val*this.ambientGain);
    }
    if(arpData.val != null){
      this.depArpGain(arpData.val*this.arpGain);
    }
    if(bassData.next != null){
      if(DEB) console.log("automateMasterGain() bass.next="+bassData.next);
      let duration = nextTime + (bassData.next * this.timeIntvl*16);
      this.depBassGain(bassData.valto*this.bassGain,duration);
    }
    if(chordData.next != null){
      let duration = nextTime + (chordData.next * this.timeIntvl*16);
      this.depChordGain(chordData.valto*this.chordGain,duration);
    }
    if(drumsData.next != null){
      let duration = nextTime + (drumsData.next * this.timeIntvl*16);
      this.depDrumsGain(this.nowSeqIdx,drumsData.valto*this.drumsGain,duration);
    }
    if(ambientData.next != null){
      let duration = nextTime + (ambientData.next * this.timeIntvl*16);
      this.depAmbientGain(this.nowSeqIdx,ambientData.valto*this.ambientGain,duration);
    }
    if(arpData.next != null){
      let duration = nextTime + (arpData.next * this.timeIntvl*16);
      this.depArpGain(arpData.valto*this.arpGain,duration);
    }
  }
  selectCans(seq){
    if(DEB) console.log("player.selectCans()");
    let note1 = null;
    let note2 = null;
    this._cansNotesLen = 0;
    const CAN_THD = this.s[this.nowSeqIdx].thrdCan;

    let val = 0;
    if(seq.b > CAN_THD){
      note1 = this.canIdxs[0];
      val = seq.b;
    }
    if((seq.h > CAN_THD)&&(seq.h > val)){
      note2 = note1;
      note1 = this.canIdxs[1];
      val = seq.h;
    }
    if((seq.s > CAN_THD)&&(seq.s > val)){
      note2 = note1;
      if(Math.random() > 0.5){
        note1 = this.canIdxs[2];
      }else{
        note1 = this.canIdxs[3];
      }
      val = seq.s;
    }
    /*
    if((seq.o1 > CAN_THD)&&(seq.o1 > val)){
      note2 = note1;
      note1 ="F2";
      val = seq.o1;
    }*/
    if((seq.o2 > CAN_THD)&&(seq.o2 > val)){
      note2 = note1;
      note1 = this.canIdxs[4];
      val = seq.o2;
    }
    if((seq.o3 > CAN_THD+32)&&(seq.o3 > val)){
      note2 = note1;
      if(Math.random() > 0.5){
        note1 = this.canIdxs[5];
      }else{
        note1 = this.canIdxs[6];
      }
      val = seq.o3;
    }
    if(seq.bass != null){
      if(Math.random() > 0.7){
        note2 = note1; note1 = this.canIdxs[7];
      }
    }
    if(note1 != null){
      this.cansTriggers[note1] = -1;
    }
    if(note2 != null){
      this.cansTriggers[note2] = -1;
    }
    for(let cnt=0;cnt<16;cnt++){
      if(this.cansTriggers[cnt] != 0){
        if(DEB) console.log("cans triger on !!!!!!!!!!!!!!!!!!")
        let n = this._cansNotes[this._cansNotesLen];
        n.note = cnt;
        if(this.cansTriggers[cnt] == -1){
          n.velocity = this.calcVel(val);
        }else{
          n.velocity = 1;
        }
        this._cansNotesLen++;
      }
    }
  }
  playNote(nextTime,halfTime) {
    // nextTime/halfTimeはplayerのcontext時計基準。発音時刻に別contextの時計との変換を持ち込まないこと
    // (時計差は再初期化で数分単位になり得て、全発音が未来に予約され無音になる)。
    if(DEB) console.log("player.playNote() cnt="+this.cnt+" nextTime="+nextTime);

    let halfduration = nextTime - halfTime;
    let quatterduration = halfduration / 2;
    let addtime = 0.0001;
    let bassTrig = 0;
    let notes = 0;
    let s = this.s[this.nowSeqIdx];
    let cnt = this.cnt;
    // ゲイン自動化はミキサー値(this.xxxGain)への乗算で適用され手動ミキサーと共存できる(gainModeでガードしないこと)
    this.automateMasterGain(s.seq[cnt].gain,nextTime);

    // Plan 3: 動的パラメータモジュレーション (フィルター開閉、LFO、PWM等のクリックフリーディスパッチ)
    this._processModulation(s.seq[cnt], nextTime);

    // スウィング: 16分裏拍(奇数ステップ)の発音を16分音符長×swingだけ遅らせる。
    // ゲイン自動化(上のautomateMasterGain)は小節基準のため遅らせない。両時刻を等しくずらすのでロール間隔は不変。
    if((this.swing > 0)&&((cnt % 2) == 1)){
      let sw = this.swing * this.timeIntvl;
      nextTime += sw;
      halfTime += sw;
    }

    if(this.isCansLoaded && !this.muteInst.cans){
      this.selectCans(s.seq[cnt]);
      if(DEB) console.log("_cansNotesLen="+this._cansNotesLen);
      if(this._cansNotesLen != 0){
        this.cans.polyPlay(nextTime,this._cansNotes,this._cansNotesLen);
        this.clearCansTriggers();
      }
    }

    // 外の装置(vc-player)へ送る缶のトリガー。缶のパートの消音(muteInst.cans)に関係なく送る(演奏者が押したもの)
    for(let i = 0; i < 16; i++){
      if(this.cansExtTriggers[i] == 0) continue;
      this.cansExtTriggers[i] = 0;
      if(this.cansExt != null) this.cansExt(i, nextTime);
    }

    this.pickColabTriggers();
    if(!this.muteInst.colab){
      this.colab.polyPlay(nextTime,this._colabBuf,this._colabBufLen);
    }
    this.clearColabTriggers();

    if(!this.muteInst.drum){
      if(s.seq[cnt].snd.b != null) s.drums.play("kick",s.seq[cnt].snd.b,1,nextTime);
      // 2026-08-25: dance/techno/dnbのキック補完(重ね打ち)。選ばれたキックとは別の
      // kicks[2]を、サーバー側(genrtm.mjs)が選んだ方式(4つ打ち/単純重ね/強拍重ね)で
      // 同じタイミングに重ねて鳴らす(キックの音量感を補う)。
      if(s.seq[cnt].snd.b2 != null) s.drums.play("kick",s.seq[cnt].snd.b2,1,nextTime);
      if(s.seq[cnt].snd.h != null) s.drums.play("hat",s.seq[cnt].snd.h,this.calcVel(s.seq[cnt].h),nextTime);
      if(s.seq[cnt].snd.s != null) s.drums.play("snare",s.seq[cnt].snd.s,this.calcVel(s.seq[cnt].s),nextTime);
      if(s.seq[cnt].snd.o1 != null) s.drums.play("other",s.seq[cnt].snd.o1,this.calcVel(s.seq[cnt].o1),nextTime,s.seq[cnt].o1rate);
      if(s.seq[cnt].snd.o2 != null) s.drums.play("efx",s.seq[cnt].snd.o2,this.calcVel(s.seq[cnt].o2),nextTime);
      // x2/x4連打(32分ロール、クレッシェンド)。確率はジャンル別(setDrumRoll()でmaster.drumRollから設定)。
      // 意図的に入れているアクセントなのでクライアント側で抽選する。
      // 書き出しでは同じアルゴリズムを走らせるので、聞いたフィルと完全一致はしない(それで良い)。
      if(s.seq[cnt].h > 120 && Math.random() < this._rollX4){
        this._playRoll(s,cnt,"h",4,nextTime,quatterduration,halfduration);
      }else if(s.seq[cnt].h > 100 && Math.random() < this._rollX2){
        this._playRoll(s,cnt,"h",2,nextTime,quatterduration,halfduration);
      }
      if(s.seq[cnt].s > 100 && Math.random() < this._rollX4){
        this._playRoll(s,cnt,"s",4,nextTime,quatterduration,halfduration);
      }
      if(s.seq[cnt].o1 > 116 && Math.random() < this._rollX4*0.5){
        this._playRoll(s,cnt,"o1",4,nextTime,quatterduration,halfduration);
      }else if(s.seq[cnt].o1 > 100 && Math.random() < this._rollX2*0.7){
        this._playRoll(s,cnt,"o1",2,nextTime,quatterduration,halfduration);
      }
    }
    let _g = Math.floor(cnt / 64);
    let gindex = _g % 2;
    let pindex = gindex ^ 1;

    if(!this.muteInst.ambient){
      let isActAmbient = false;
      if(this.isAmbientStartWaiting){
        this.isAmbientStartWaiting = false;
        s.ambient.start();
      }
      if((cnt % 64) == 0){
        if(DEB) console.log("cnt % 64 = 0");
        let aIdx = s.seq[cnt].o3 % 2;
        if(s.ambientIndex != aIdx){
          if(s.ambientIndex != null){
            s.ambient.pause(s.ambientIndex);
          }
          s.ambientIndex = aIdx;
          s.ambient.resume(aIdx);
          let gain = this.ambientDefaultGain;
          s.ambient.setfilterGain(s.ambientIndex,nextTime,gain);
        }
      }
      // 28章: スクラッチ実行中は通常のレート自動化を止める(途中でレートを奪うとスクラッチが潰れる)
      let scratching = (nextTime < this._scratchUntil);
      if((cnt % 16) == 0){
        if(DEB) console.log("cnt % 16 = 0");
        this.nowAmbientRate = (s.seq[cnt].o2 -127) / 127;
        if((this.nowAmbientRate >= 0)&&(this.nowAmbientRate < 0.2)){
          this.nowAmbientRate = 0.2;
        }else if((this.nowAmbientRate < 0)&&(this.nowAmbientRate > -0.2)){
          this.nowAmbientRate = -0.2;
        }
        if(!scratching) s.ambient.setSpeed(s.ambientIndex,nextTime,this.nowAmbientRate);
        isActAmbient = true;
      }else{
        if(s.seq[cnt].h > 64){
          this.nowAmbientRate = (s.seq[cnt].o2 -127) / 127;
          if((this.nowAmbientRate >= 0)&&(this.nowAmbientRate < 0.2)){
            this.nowAmbientRate = 0.2;
          }else if((this.nowAmbientRate < 0)&&(this.nowAmbientRate > -0.2)){
            this.nowAmbientRate = -0.2;
          }
          if(!scratching) s.ambient.setSpeed(s.ambientIndex,nextTime,this.nowAmbientRate);
//          let gain = 0.9;
//          s.ambient.setfilterGain(s.ambientIndex,nextTime,gain);
//          s.ambient.setfilterGain(s.ambientIndex,nextTime+halfduration,0.2);
          isActAmbient = true;
        }else{
    //      let gain = this.ambientDefaultGain;
    //      s.ambient.setfilterGain(s.ambientIndex,nextTime,gain);
        }
      }
      if(this._scratchPlan != null){
        // 28章: サーバーが配置したスクラッチ(lib2026/scratchgen.mjs)を再生する
        if((s.seq[cnt].scr != null)&&(!scratching)){
          this._playScratch(s,s.seq[cnt].scr,nextTime);
        }
      }else if(isActAmbient == false){
//        if(DEB) console.log(s.seq[cnt].o1);
        if((s.seq[cnt].o1 >= 112)&&((cnt%2)==1)){
          let rnd = Math.random();
          if(rnd > 0.3){
//            if(DEB) console.log("ambient scratch on");
            let rate = (this.nowAmbientRate > 0)? -10.2 : 10.2;
//            let revrate = (this.nowAmbientRate > 0)? 10.2 : -10.2;
            let gain = this.ambientDefaultGain + 0.6;
//            s.ambient.setSpeed(s.ambientIndex,nextTime-halfduration,rate);
//            s.ambient.setSpeed(s.ambientIndex,nextTime,revrate);
            s.ambient.setSpeed(s.ambientIndex,nextTime,rate);
            s.ambient.setfilterGain(s.ambientIndex,nextTime,gain);
            s.ambient.setSpeed(s.ambientIndex,nextTime+halfduration,this.nowAmbientRate);
            s.ambient.setfilterGain(s.ambientIndex,nextTime+halfduration,this.ambientDefaultGain);
          }
        }
      }
    }
    let mod = this.modValue;
    if((s.seq[cnt].bass != null)&&(this.isBassLoaded)&&(!this.muteInst.bass)){
      try{
        let bassNote = s.seq[cnt].bass + mod;
        if(this.xmasMode == false){
          // ここで時刻無しのtriggerRelease()を呼んではいけない。releaseは「今」実行されるが
          // attackは先読み分(73〜146ms実測)だけ先に予約されるため、次ノートを予約する時点で
          // 前ノートがまだ鳴り始めていないと、cancelAndHoldAtTime(now)が予約済みのアタックごと
          // 取り消してしまう(実測で24音中5音が消えていた)。音の受け渡しはtriggerAttack側の
          // cancelAndHoldAtTime(t)がレガート的に行い、ノートオフは下の予約とゲートが担当する。
          // ミョン(pitchEnv)の音色は音程が落ち着く瞬間を拍に合わせるため、その分だけ前倒しして発音する。
          // 前倒し量はanalogBass側が音色から返す(ミョン無しは0)。スケジューラが遅れた場合は現在時刻で頭打ち。
          let attackAt = nextTime;
          if(typeof this.bass.player.getAttackLead == "function"){
            let lead = this.bass.player.getAttackLead();
            if(lead > 0) attackAt = Math.max(nextTime - lead, this.context.currentTime);
          }
          // 18章: サーバーがbassExpr.velでアクセント/ゴーストノートを指定する(未指定は1.0)
          let bassEx = s.seq[cnt].bassExpr;
          let bassVel = (bassEx != undefined)? bassEx.vel : undefined;
          // Plan 3: ベースの表現。glideはステップ数→秒(上限あり)、bendは{from:セント,time:秒}をそのまま渡す。
          let bassGlide = 0;
          if((bassEx != undefined)&&(bassEx.glide != undefined)){
            bassGlide = Math.min(BASS_GLIDE_MAX, bassEx.glide * this.timeIntvl);
          }
          let bassBend = (bassEx != undefined)? bassEx.bend : null;
          // OdySynth / MogSynth は引数の並びがリード互換(note,time,maxAttackSec,glideSec,vib,cents,bend,vel)。
          // LightSynth/AnalogBassの並び(note,time,vel,cents)で呼ぶとcentsがglideSec(秒)に入り、
          // mughajamの曲でglide_timeが数十秒になって音程が張り付く。velと微分音も届かない。
          if((this.bass.player instanceof OdySynth) || (this.bass.player instanceof MogSynth)){
            this.bass.player.triggerAttack(CHORD_NAMES[bassNote], attackAt, undefined, bassGlide, null, this._centsFor(bassNote), bassBend, bassVel);
          }else{
            // LightSynth(triangle) / AnalogBass 共通のベース用シグネチャ
            this.bass.player.triggerAttack(CHORD_NAMES[bassNote], attackAt, bassVel, this._centsFor(bassNote), bassGlide, bassBend);
          }

          // Plan 2: チョッパー/スラップ指定ノートにのみパーカッシブな打撃レイヤー(Thumb/Pop/Ghost)を重ねる
          if((s.seq[cnt].bassExpr != undefined)&&(s.seq[cnt].bassExpr.slap)&&(this.slapPlayer != null)){
            let slapType = (typeof s.seq[cnt].bassExpr.slap === "string") ? s.seq[cnt].bassExpr.slap : "pop";
            let slapVel = (bassVel != undefined) ? bassVel : 1.0;
            this.slapPlayer.triggerAttack(CHORD_NAMES[bassNote], attackAt, slapVel, slapType);
          }
          // テンポ追従のノートオフを予約する(16分×1.5後)。速い16分の走りでは次のattackが
          // 予約を取り消すためレガートは維持される。アナログベースはこれが無いと刻みの間
          // sustainが鳴り続け、ゲイン自動化の上昇に乗って増大する持続音になる。
          // 36章: リリースが次のベース音より後ろに残ると、次の音のアタックと自動化が重なって
          // 振幅が1サンプルで跳ぶ(実測: 特定の音間隔でΔ0.39のプチッ)。次の音の直前で必ず終わらせる。
          let relAt = nextTime + (this.timeIntvl * 1.5);
          // umakamon2: bassExpr.sustainDur(16分の数)が 2以上なら、その長さだけ伸ばす(RG の player には無い処理)
          let bassSus = ((bassEx != undefined)&&(bassEx.sustainDur >= 2))? Math.min(bassEx.sustainDur, 32) : 0;
          if(bassSus > 0) relAt = nextTime + (this.timeIntvl * bassSus);
          for(let k=cnt+1;(k<s.seq.length)&&(k<=(cnt+Math.max(24, bassSus)));k++){
            if(s.seq[k].bass != null){
              let nextBassAt = nextTime + ((k - cnt) * this.timeIntvl);
              if(relAt > (nextBassAt - 0.01)) relAt = Math.max(nextTime + 0.02, nextBassAt - 0.01);
              break;
            }
          }
          this.bass.player.triggerRelease(relAt);
          // umakamon2: ベースを 1音鳴らすたびに知らせる(フィルターワーク用。RG の player には無い処理)
          if(typeof this.onBassNote == "function") this.onBassNote(attackAt, relAt, cnt, bassVel);
        }else{
          let vel = (s.seq[cnt].o1 / 6)+60;
          if((this.cnt % 16) == 0){
            vel += 30;
          }
          if(vel > 127){
            vel = 127;
          }
          this.bass.play(bassNote,vel,nextTime);
        }
      }catch(e){
        if(DEB) console.log("ERROR CATCHED: "+e);
      }
    }
    // 2026版: リード(6章)。dur(16分音符ステップ数)分だけ先の時刻にtriggerReleaseを明示的にスケジュールすることで、
    // テンポが変わってもズレない形で「その音の長さ」を表現する(『音源のduration対応』)。
    if((s.seq[cnt].lead != null)&&(this.isLeadLoaded)&&(!this.muteInst.lead)){
      try{
        let lead = s.seq[cnt].lead;
        let leadNote = lead.note + mod;
        let noteLen = lead.dur * this.timeIntvl;
        // 32章: zərbi(伴奏は正確、旋律だけ拍から微かにずれる)。先読み内に収まるよう±0.1秒に制限。
        let leadAt = nextTime;
        if(lead.shift != undefined){
          let sft = Math.max(-0.1, Math.min(0.1, lead.shift));
          leadAt = Math.max(this.context.currentTime, nextTime + sft);
        }
        let releaseAt = leadAt + noteLen;
        // 表現パラメータ(7章): glideはステップ数→秒、vibratoのrateは周期/拍→Hz(テンポ追従)に換算
        let glideSec = (lead.glide != undefined)? (lead.glide * this.timeIntvl) : 0;
        let vib = null;
        if(lead.vibrato != undefined){
          // 生成側で2つの書式が混在しているのでどちらも受ける。
          //   7章(mughajam.mjs / genrtm.mjs) … {rate(周期/拍), depth(セント)}
          //   plan3(leadgen.mjs)             … {rateHz(Hz), depthCents(セント), delaySec}
          // 以前は前者しか見ていなかったため、leadgenの曲では rateHz が NaN・depthCents が
          // undefined になり、音源側のガードに弾かれてビブラートが一度も掛かっていなかった。
          let vb = lead.vibrato;
          let rateHz = (vb.rateHz != undefined)? vb.rateHz : ((vb.rate != undefined)? (vb.rate * (this.bpm/60)) : 0);
          let depthCents = (vb.depthCents != undefined)? vb.depthCents : vb.depth;
          if((rateHz > 0)&&(depthCents > 0)){ // NaN/undefinedもここで落ちる
            vib = {
              rateHz: rateHz,
              depthCents: depthCents,
              delaySec: Math.min(0.3, noteLen*0.35) // 遅がけビブラート(発音後に掛かり始める)
            };
          }
        }
        // 2026-12-05: 前倒し。音色の立ち上がり(attackはノート長の半分で頭打ち。triggerAttackと同じ) + 滑り込みの長さ×係数。
        // 主音の発音(leadOn)と前打音だけを早め、離す時刻(releaseAt)とトリルは拍のまま。今の時刻より前にはできない
        let leadOn = leadAt;
        {
          let early = (typeof this.lead.player.getAttackLead == "function")? this.lead.player.getAttackLead(noteLen*0.5) : 0;
          let approach = ((lead.bend != undefined)&&(lead.bend != null))? (lead.bend.time || 0.08) : 0;
          if(glideSec >= 0.01) approach = Math.max(approach, glideSec);
          early = Math.min(LEAD_ONSET_MAX, early + approach * LEAD_PITCH_APPROACH_RATIO);
          if(early > 0) leadOn = Math.max(this.context.currentTime, leadAt - early);
        }
        // 32分/64分音符のサブステップ表現: グレースノート(前打音)
        // 主音の直前(32分〜64分手前)に短いアプローチ音を鳴らし、レガートで主音へ吸い付く
        if(lead.grace != undefined){
          let gNote = lead.grace.note + mod;
          let gDur = (lead.grace.dur || 0.25) * this.timeIntvl; // 64分〜32分音符幅
          let gAt = Math.max(this.context.currentTime, leadOn - gDur);
          let gVel = (lead.vel != undefined ? lead.vel : 0.85) * 0.85;
          this.lead.player.triggerAttack(CHORD_NAMES[gNote], gAt, gDur * 0.4, 0, null, this._centsFor(gNote), null, gVel);
          glideSec = Math.max(glideSec, 0.035); // 主音へスムーズにレガート接続
        }

        // attackはノート長の半分を上限にクランプし、速いパッセージでも音が立ち上がるようにする。
        this.lead.player.triggerAttack(CHORD_NAMES[leadNote], leadOn, noteLen*0.5, glideSec, vib, this._centsFor(leadNote), lead.bend, lead.vel);

        // 32分/64分音符のサブステップ表現: 装飾トリル/ターン
        // 発音中(32分音符間隔)に隣接音を高速往復してシンセ・管楽器の生々しいアーティキュレーションを創出
        if(lead.trill != undefined){
          let trillStepSec = (lead.trill.step || 0.5) * this.timeIntvl; // 32分音符(0.5)または64分音符(0.25)
          let tNote = lead.trill.note + mod;
          let count = lead.trill.count || 2;
          for(let ti = 0; ti < count; ti++){
            let tAt = leadAt + ((ti + 1) * trillStepSec);
            if(tAt >= releaseAt - 0.02) break;
            let n = (ti % 2 === 0)? tNote : leadNote;
            this.lead.player.triggerAttack(CHORD_NAMES[n], tAt, trillStepSec * 0.5, 0.02, null, this._centsFor(n), null, lead.vel);
          }
        }

        // 32章: 語尾を落とす装飾(fall)はリリース時刻に周波数を下げる
        if((lead.fall != undefined)&&(typeof this.lead.player.releaseFall == "function")){
          this.lead.player.releaseFall(releaseAt, lead.fall);
        }
        this.lead.player.triggerRelease(releaseAt);
        this._leadSoundingUntil = releaseAt; // ARPのダッキング判定用にリード発音区間を記録
      }catch(e){
        if(DEB) console.log("ERROR CATCHED(lead): "+e);
      }
    }
    if(s.seq[cnt].chord.now != null){
      this._updateMughajamTables(Math.floor(cnt / 16)); // 32章: 音律の漂いとmaye移動を小節頭で反映
      this.setChord(s.seq[cnt].chord.now);
      this.arp.setChordCore(s.seq[cnt].chord.core);
      // §11: freeRunの曲はフレーズの位置を戻さない(毎小節同じ形で始まる単調さを崩す)
      if(this.arp.freeRun != true) this.arp.resetPos();
      this.arp.advanceBar(); // 小節が変わるたびにフレーズの転回周期を進める
      if(s.seq[cnt].chord.sec != undefined){
        this._applySection(s.seq[cnt].chord.sec);
      }
    }
    let modChord;
    if(this.chord.now && mod != 0){
      const src = this.chord.now;
      const len = src.length;
      this._modChordBuf.length = len;
      for(let i = 0; i < len; i++) this._modChordBuf[i] = src[i] + mod;
      modChord = this._modChordBuf;
    }else{
      modChord = this.chord.now;
    }
    if(!this.muteInst.chord){
      if(s.seq[cnt].chord.trig){
        if(this._chordIsDrone && (this._droneChord != null) && this._droneChord.loaded && modChord){
          // chillは専用ドローンシンセで発音(pad+リングモジュレーション+ロングディレイ)
          this._droneChord.play(modChord,nextTime);
        }else if(this.chord.loaded && modChord){
          // §19: サーバーが決めたアクセント/表情(vel, expr)を渡す
          // plan6: 主題を持つコードの最上音(chord.top)があれば、そのボイシングで鳴らす
          let top = s.seq[cnt].chord.top;
          if((top != undefined)&&(top != null)){
            this.chord.play((mod != 0)? top.map((v) => v + mod) : top,nextTime,s.seq[cnt].chord);
          }else{
            this.chord.play(modChord,nextTime,s.seq[cnt].chord);
          }
        }
      }
    }
    // arp
    // 拍位置ベースのアクセント(拍頭強・裏弱)+ヒューマナイズで強弱をつける。
    // さらにリード発音中はベロシティを45%にダッキングし、高音域での衝突を避ける。
    // §26: イントロでARPを伏せる(サーバーが seq[].arpOff で指定する)
    if(!this.muteInst.arp && (s.seq[cnt].arpOff !== true)){
      let arpdiv = this.getArpDiv();
      let pos16 = this.cnt % 16;
      let arpVel;
      if(pos16 == 0){
        arpVel = 120;               // 小節頭
      }else if((pos16 % 4) == 0){
        arpVel = 108;               // 拍頭
      }else if((pos16 % 2) == 0){
        arpVel = 88;                // 8分裏
      }else{
        arpVel = 72;                // 16分裏
      }
      arpVel += Math.floor(Math.random()*13) - 6; // ±6のヒューマナイズ
      if((this._leadSoundingUntil != undefined)&&(nextTime < this._leadSoundingUntil)){
        arpVel = Math.floor(arpVel * 0.45); // リード発音中はダッキング
      }
      if(arpVel > 127) arpVel = 127;
      if(arpVel < 1) arpVel = 1;
      let mel = s.seq[cnt].arpMel;
      if((mel != undefined)&&(mel != null)){
        // plan6: 主題を持つ ARP(サーバーの seq[].arpMel)。主題の音の出だしは必ず鳴らし、
        // 音が続く間は ARP の刻み(リズム型 or o3)で同じ音を打ち直す(1つおきに1オクターブ下)
        let onset = (s.seq[cnt].arpMelOn === true);
        let fire = onset;
        if(!fire){
          if(this._arpRhythm != null){
            let bar = Math.floor(cnt / 16);
            if(bar != this._arpBarIdx){
              this._arpBarIdx = bar;
              let o3sum = 0;
              for(let cnt2=bar*16;(cnt2<(bar+1)*16)&&(cnt2<s.seq.length);cnt2++) o3sum += s.seq[cnt2].o3;
              this._arpBar = this._buildArpBar(bar, o3sum);
            }
            fire = (this._arpBar != null)&&(this._arpBar.indexOf(pos16) >= 0);
          }else{
            fire = (s.seq[cnt].o3 > 0);
          }
        }
        if(fire){
          let n = mel + mod;
          if(onset){
            this._arpMelPulse = 0;
          }else{
            this._arpMelPulse = (this._arpMelPulse != undefined)? this._arpMelPulse + 1 : 1;
            if((this._arpMelPulse % 2) == 1) n -= 12;
          }
          let v = onset? Math.max(arpVel, 104) : Math.floor(arpVel * 0.75);
          if(v > 127) v = 127;
          // 2026-12-04: playMel を持たない ARP 音源が来ても、例外で曲の進行(onSchedule)を止めない
          if(typeof this.arp.playMel == "function"){
            this.arp.playMel(n, nextTime, v);
          }else{
            this.arp.play([n - 24], 1, nextTime, v);
          }
        }
      }else if(this._arpRhythm != null){
        // 34章: リズム型で鳴らす。小節が変わったらその小節の発音位置を作り直す。
        let bar = Math.floor(cnt / 16);
        if(bar != this._arpBarIdx){
          this._arpBarIdx = bar;
          let o3sum = 0;
          for(let cnt2=bar*16;(cnt2<(bar+1)*16)&&(cnt2<s.seq.length);cnt2++) o3sum += s.seq[cnt2].o3;
          this._arpBar = this._buildArpBar(bar, o3sum);
        }
        if((this._arpBar != null)&&(this._arpBar.indexOf(pos16) >= 0)){
          this.arp.play(modChord,arpdiv,nextTime,arpVel);
        }
      }else if(this.arpMode == 0){
        if(s.seq[cnt].o3 > 0){
          this.arp.play(modChord,arpdiv,nextTime,arpVel);
        }
      }else if(this.arpMode == 1){
        if(s.seq[cnt].o3 == 0){
          this.arp.play(modChord,arpdiv,nextTime,arpVel);
        }
      }else{
        this.arp.play(modChord,arpdiv,nextTime,arpVel);
      }
    }
  }
  calcVel(val){
    if(DEB) console.log("player.calcVel()");
    return (val / 255);
  }
  calcBassTrig(s){
    if(DEB) console.log("player.calcBassTrig()");
    let cnt=this.cnt;
    let calc = (s.seq[cnt].b < s.seq[cnt].h)? s.seq[cnt].h : s.seq[cnt].b;
    calc = (calc < s.seq[cnt].s)? s.seq[cnt].s : calc;
    calc = (calc < s.seq[cnt].o1)? s.seq[cnt].o1 : calc;
    calc = (calc < s.seq[cnt].o2)? s.seq[cnt].o2 : calc;
    calc = (calc < s.seq[cnt].o3)? s.seq[cnt].o3 : calc;
    return calc;
  }
  play(){
    if(DEB) console.log("player.play()");
    this.cnt = 0;
    this.context.resume();
    this.isPlaying = true;
    this.timeIntvl = 60 / this.bpm / 4;
    this.setScheduler();
    if(!this.muteInst.ambient){
      this.s[this.nowSeqIdx].ambient.start();
    }
  }
  stop(){
    if(DEB) console.log("player.stop()");
    let transStopTime = Math.floor((this.timeIntvl * 4) * 1000);
    this.isPlaying = false;

    if(this.nowSeqIdx != null && this.s[this.nowSeqIdx] && this.s[this.nowSeqIdx].ambient){
      this.s[this.nowSeqIdx].ambient.stop();
    }
    this.stopScheduler();
    // 歌はスケジューラではなくworklet側で最後まで鳴り切る作りなので、明示的に止める。
    // (止めないと、トリガー済みのフレーズがPCMを読み切るまで最長で数十秒鳴り続ける)
    if(this.vocal != null){
      this.vocal.stop();
    }

    // 即時リリース
    if(this.isLeadLoaded && this.lead && this.lead.player){
      this.lead.player.triggerRelease();
    }
    if(this.isBassLoaded && this.bass && this.bass.player){
      if(this.xmasMode == false){
        this.bass.player.triggerRelease();
      }else{
        this.bass.stop();
      }
    }
    if(this.chord && this.chord.loaded){
      this.chord.stop();
    }
    if(this._droneChord != null){
      this._droneChord.stop();
    }

    setTimeout(async ()=>{
      if(this.isLeadLoaded && this.lead && this.lead.player){
        this.lead.player.triggerRelease();
      }
      if(this.isBassLoaded && this.bass && this.bass.player){
        if(this.xmasMode == false){
          this.bass.player.triggerRelease();
        }else{
          this.bass.stop();
        }
      }
      if(this.chord && this.chord.loaded){
        this.chord.stop();
      }
      if(this._droneChord != null){
        this._droneChord.stop();
      }
      if(DEB) console.log("@@@@@ Transport stopped");
    },transStopTime);
  }
  setColabTrigger(index){
    this.colabTriggers[index] = true;
  }
  colabPlay(index){
    this.colab.play(0,index,1);
  }
  // ext = true: 外の装置(cansExt)へ送るトリガー
  setCansTrigger(index, ext){
    if(ext && (this.cansExt != null)){
      this.cansExtTriggers[index] ++;
      return;
    }
    this.cansTriggers[index] ++;
//    if(DEB) console.log("setCansTrigger index="+index+" val="+this.cansTriggers[index]);
  }
  cansPlay(index){
    this.cans.play(0,index,1);
  }
  // 外の装置へ缶を送る関数 func(index, at)。at = 発音時刻(このplayerの context の時計、秒)。null で外す
  setCansExt(func){
    this.cansExt = func;
  }
  clearColabTriggers(){
    for(let cnt=0;cnt<16;cnt++){
      this.colabTriggers[cnt] = false;
    }
  }
  clearCansTriggers(){
    for(let cnt=0;cnt<16;cnt++){
      this.cansTriggers[cnt] = 0;
    }
  }
  pickColabTriggers(){
    this._colabBufLen = 0;
    for(let cnt=0;cnt<16;cnt++){
      if(this.colabTriggers[cnt] == true){
        this._colabBuf[this._colabBufLen] = cnt;
        this._colabBufLen++;
      }
    }
  }
  setMuteInst(name, value){
    if(name in this.muteInst){
      this.muteInst[name] = value;
    }
  }
  setArpCutoff(midi){
    if(this.arpFilter) this.arpFilter.setCutoff(midi);
  }
  setBassCutoff(midi){
    if(this.bassFilter) this.bassFilter.setCutoff(midi);
  }
  setDrumsCutoff(midi){
    if(this.drumsFilter) this.drumsFilter.setCutoff(midi);
  }
  setResonance(midi){
    if(this.arpFilter)   this.arpFilter.setResonance(midi);
    if(this.bassFilter)  this.bassFilter.setResonance(midi);
    if(this.drumsFilter) this.drumsFilter.setResonance(midi);
  }
  setDelayFeedback(midi){
    if(this._delay) this._delay.setFeedback(midi);
  }
  setGainMode(mode){
    if(DEB) console.log("player.setGainMode() mode="+mode);
    this.gainMode = mode;
    if(mode == false){
      this.setArpGain(DEFAULT_ARP_GAIN);
      this.depArpGain(DEFAULT_ARP_GAIN);
      this.setCansGain(DEFAULT_CANS_GAIN);
      this.depCansGain(DEFAULT_CANS_GAIN);
      this.setBassGain(1.0); // ミキサー値の既定。DEFAULT_BASS_GAINはdepBassGain側で掛かる
      this.depBassGain(1.0);
      this.setDrumsGain(DEFAULT_DRUMS_GAIN);
      this.depDrumsGain(this.nowSeqIdx,DEFAULT_DRUMS_GAIN);
      this.setChordGain(DEFAULT_CHORD_GAIN);
      this.depChordGain(DEFAULT_CHORD_GAIN);
      this.setAmbientGain(DEFAULT_AMBIENT_GAIN);
      this.depAmbientGain(this.nowSeqIdx,DEFAULT_AMBIENT_GAIN);
    }
  }
  async dispose(){
    if(DEB) console.log("player.dispose()");
    this.s[this.nowSeqIdx].ambient.stop();
    this.stopScheduler();
    if(this.vocal != null){
      this.vocal.stop();
      // plan4 §5.5 P1-1: RESETはこの後 context.close() するが、閉じる前に歌のworkletも終わらせる
      if(typeof this.vocal.dispose == "function") this.vocal.dispose();
      this.vocal = null;
    }

    if(this.isBassLoaded){
      if(this.xmasMode == false){
        this.bass.player.triggerRelease();
        this.bass.player.dispose();
        this.bass.player = null;
        if(this.slapPlayer != null){
          this.slapPlayer.dispose();
          this.slapPlayer = null;
        }
        this.bass.gain.disconnect();
        this.bass.gain = null;
        this.bass = null;
      }else{
        this.bass.stop();
      }
    }
    if(this.isLeadLoaded){
      this.lead.player.triggerRelease();
      this.lead.player.dispose();
      this.lead.player = null;
      this.lead.gain.disconnect();
      this.lead.gain = null;
      this.lead = null;
      if(this._leadDelay){
        this._leadDelay.dispose();
        this._leadDelay = null;
      }
      this.isLeadLoaded = false;
    }
    if(this.chord.loaded){
      this.chord.stop();
      this.chord = null;
    }
    if(this._droneChord != null){
      this._droneChord.dispose();
      this._droneChord = null;
    }
    if(this.drumComp != null){
      this.drumComp.disconnect();
      this.drumMakeup.disconnect();
      this.drumComp = null;
      this.drumMakeup = null;
    }
    if(this.masterTrack != null){
      this.masterTrack.dispose();
      this.masterTrack = null;
      this.masterBus = null;
      this.masterGainNode = null;
      this.masterLimiter = null;
    }else if(this.masterBus != null){
      this.masterBus.disconnect();
      this.masterGainNode.disconnect();
      this.masterLimiter.disconnect();
      this.masterBus = null;
      this.masterGainNode = null;
      this.masterLimiter = null;
    }
    if(this.beatNode != null){
      this.beatNode.port.postMessage({type: "stop"});
      this.beatNode.disconnect();
      this.beatSink.disconnect();
      this.beatNode = null;
      this.beatSink = null;
      this.beatSAB = null;
    }
    // plan4 §5.5 P1-1: ARPも破棄する。context.close()で道連れにはなるが、
    // 閉じる前にworkletへ停止を伝えておく(LightArpのオシレータも止まる)。
    if(this.arp != null){
      try{ if(typeof this.arp.dispose == "function") this.arp.dispose(); }catch(e){}
      this.arp = null;
    }
    await this.context.close();
    this.context = null;
    this.cnt = null;
    this.prevTime = null;
    this.bpm = null;
    this.timeIntvl =null;
    for(let cnt=0;cnt<this.s.length;cnt++){
      if(this.s[cnt] != null){
        if(this.s[cnt].drums != null){
          this.s[cnt].drums.stop();
          this.s[cnt].drums = null;
        }
        if(this.s[cnt].ambient != null){
          this.s[cnt].ambient.dispose();
          this.s[cnt].ambient = null;
        }
        for(let cnt2=0;cnt2<this.s[cnt].seq.length;cnt2++){
          this.s[cnt].seq[cnt2].b =null;
          this.s[cnt].seq[cnt2].h =null;
          this.s[cnt].seq[cnt2].s =null;
          this.s[cnt].seq[cnt2].o1 =null;
          this.s[cnt].seq[cnt2].o2 =null;
          this.s[cnt].seq[cnt2].o3 =null;
          this.s[cnt].seq[cnt2].bass =null;
          this.s[cnt].seq[cnt2].chord.trig =null;
          this.s[cnt].seq[cnt2].chord.now =null;
          this.s[cnt].seq[cnt2].chord =null;
          this.s[cnt].seq[cnt2] =null;
        }
        this.s[cnt].seq = null;
        this.s[cnt].thrdCan = null;
        this.s[cnt].img = null;
        this.s[cnt] = null;
      }
    }
    this.s = null;
    this.nowSeqIdx = null;
    this.seqCnt = null;
    this.isCansLoaded = null;
    this.isBassLoaded = null;
    this.schedulerID = null;
    this.onSeqChange = null;
    this.ambientDefaultGain = null;
    this.isAmbientStartWaiting = null;
    this.isPlaying = null;
    this.chord = null;
    this.isChordLoaded = null;
    this.cans = null;
    this.chord = null;
    this.tsTimeGap = null;
  }
};

export default player;



