// Programmed by Claude Code
//
// ピエゾ MIDI コントローラー（RP2040-Zero）
//
// ピエゾに振動が加わると、USB-MIDI で Note ON（CH2、Note 90）を送る。
// Note ON 以外の MIDI メッセージは送らない。
//
// ボード : Waveshare RP2040 Zero（rp2040:rp2040 コア、earlephilhower 版）
// USB    : Tools > USB Stack = "Adafruit TinyUSB"（usbstack=tinyusb）
// ライブラリ: Adafruit TinyUSB（コアに同梱）、MIDI Library（FortySevenEffects）、Adafruit NeoPixel
//
// カラー LED（ボード上の WS2812、GP16）: 叩くと、強さに応じた色（弱い = 青 → 緑 → 黄 → 強い = 赤）と
//   明るさで光り、LED_FADE_MS の時定数で消えていく。起動時に 赤 → 緑 → 青 の順に光る（色の順の確認用）。
//
// 回路: ピエゾ → 100kΩ → 分圧点（10kΩ と 3.3V ツェナーで GND へ）→ 10kΩ → GP29 (ADC3)
//   ピエゾの電圧を約 1/11 にしてから読むので、強く叩いてもクリップしにくい（schematic/ を参照）。
//
// ベロシティの調整:
//   USB シリアル（./firmware/upload.sh monitor）を開くと、叩くたびに次の 1 行を出す。
//     peak=<ピーク値 0〜4095> clip=<クリップしたサンプル数> n=<読んだサンプル数> vel=<ベロシティ>
//     th=<そのときのしきい値（二度鳴り対策で上がっていることがある）>
//   いちばん強く叩いたときの peak を PEAK_MAX に、叩いていないときに超えない値を THRESHOLD にする。
//   強く叩くと clip が 0 にならないなら、回路の分圧を強くする（R2 を 10kΩ → 4.7kΩ）。
//   弱く叩いても peak が小さすぎるなら、分圧を弱くする（R2 を 10kΩ → 47kΩ）。
//
// デバイス名: "mi:muz:piezo-" + チップ固有 ID から作る 11 文字（例: mi:muz:piezo-1A2b3C4d5E6）
//   複数台をつないでも PC 側で個別に識別できるようにする。
//   ID の文字列化は web-pio（©2025 D.F.Mac. @TripArts Music、MIT License）の
//   makeUUID.cpp と同じ方式（64 ビットを 6 ビットずつ 0-9 A-Z a-z @ & に変換）。
//   https://github.com/tadfmac/web-pio/tree/main/firmware/arduino/web-pio-xiao-RP2040

#include <Adafruit_TinyUSB.h>
#include <MIDI.h>
#include <Adafruit_NeoPixel.h>
#include <pico/unique_id.h>

// ---- 設定 ----------------------------------------------------------------
// アナログ入力に使えるのは GP26〜GP29（ADC0〜ADC3）だけ。
// 配線時にピンを変えたら、ここも変える。
const uint8_t PIEZO_PIN = 29;   // GP29 (ADC3)

const uint8_t MIDI_CH = 2;     // MIDI チャンネル（1〜16）
const uint8_t NOTE_NUM = 90;   // ノート番号

// ADC は 12 ビット（0〜4095 が 0〜3.3V）。
// 叩いていないのに鳴るなら上げる。弱く叩いて鳴らないなら下げる。
// 2026-12-15 の実測（R2 = 10kΩ）: 叩いていないときは 80 を超えなかった。叩いた 40〜190ms 後に
// peak 80〜141 の二度鳴りが出たので、それより上の 200 にした（ごく弱い打撃は peak 500 前後）。
// 2026-12-16 の実測（ピエゾをスポンジに入れたあと）: 叩いていない 32 秒と 57 秒は、80 を一度も超えなかった。
// ごく弱い打撃は peak 95〜141 なので、80 にした。
// 2026-12-16 しきい値 30 で測ると、叩いていないときの読みは 47〜51（0 ではなく約 48 の底上げがある）。
// その上に余裕を見て 60 にした。60 で叩いていない 70 秒間は反応ゼロ、さらに弱い打撃（peak 65〜70）も拾えた。
const uint16_t THRESHOLD = 60;

// ベロシティ 127 になるピーク値。いちばん強く叩いたときの peak に合わせる。
// ツェナーは 3.3V より手前から電流が流れ始めて頭が潰れるので、4095 より下で合わせる。
// 2026-12-15 の実測（R2 = 10kΩ）: 思い切り強く叩いて peak 1820〜2121。
// 2026-12-16 の実測（スポンジに入れたあと）: 思い切り強く叩いて peak 246〜1011。
const uint16_t PEAK_MAX = 1000;

// この値以上のサンプルをクリップとして数える（シリアル出力の clip）。
const uint16_t CLIP_LEVEL = 4000;

// しきい値を超えてから、ピークを探す時間（マイクロ秒）。
const uint32_t PEAK_WINDOW_US = 2000;

// 一度鳴らしたあと、次の検出を受け付けない時間（ミリ秒）。
// 一回叩いて二度鳴るなら長くする。連打に追いつかないなら短くする。
// 2026-12-16 の実測（スポンジに入れたあと）: 叩いた 42〜140ms 後まで、40ms おきに二度鳴り（peak 83〜284、
// 前の打撃の最大 100%）が続いた。スポンジがゆっくり戻る間、信号がしきい値を超え続けるため。160 で全部消える。
// 連打は 1 秒に約 6 回までになる。
// 2026-12-16: ARM_QUIET_US（叩きはじめだけを拾う）を入れたので、信号がしきい値を超え続ける間の二度鳴りは
// それで消える。160 では、ふつうの連打（1 回 170〜200ms）で、待っている間の打撃を取りこぼした
// （叩いた間隔が、連打の間隔の 2 倍の 300〜440ms にも分かれた）ので、50 に縮めた。
// 二度鳴りが戻るなら、長くするか ARM_QUIET_US を長くする。
const uint32_t MASK_MS = 50;

// 叩きはじめだけを拾う: 信号がしきい値（THRESHOLD）より下に ARM_QUIET_US 続いてから上がったときだけ、打撃として数える。
// MASK_MS が明けた瞬間に、続いている波（スポンジの戻りや、待っている間に始まった打撃の途中）を拾うと、
// 叩いた瞬間より最大 MASK_MS 遅れて Note ON が出てしまう（2026-12-16、アプリで「絵が遅れる」）。
// その遅れをなくすため、波の途中では鳴らさない（待っている間に始まった打撃は、遅らせず数えない）。
// 波の細かい揺れでしきい値を一瞬下回っただけでは数えないよう、少し続くのを待つ。0 で無効（前の動き）。
const uint32_t ARM_QUIET_US = 5000;

// 二度鳴り対策の可変しきい値: 鳴らしたあと、しきい値を「前の peak × RETRIGGER_RATIO」まで上げ、
// RETRIGGER_DECAY_MS の時定数で THRESHOLD まで下げていく。強く叩いたあとの振動ほど大きいので、それに合わせる。
// 2026-12-15 の実測: peak 2007 の 65ms 後に peak 330、peak 691 の 42ms 後に peak 141 の二度鳴りがあった。
// 0.3 / 150ms で、記録した二度鳴り 11 回のうち 10 回が消え、peak 2048 の 31ms 後でも peak 500 の打撃は拾える。
// 二度鳴りが残るなら RATIO を上げるか DECAY を長く、速い連打を取りこぼすなら逆にする。0 で無効。
const float RETRIGGER_RATIO = 0.3f;
const float RETRIGGER_DECAY_MS = 150.0f;

// ベロシティの決め方。
//   VELOCITY_FIXED  : 常に 127
//   VELOCITY_LINEAR : ピークに比例
//   VELOCITY_LOG    : ピークの対数に比例（弱い打撃の差が出やすい。耳の感じ方に近い）
enum VelocityCurve { VELOCITY_FIXED, VELOCITY_LINEAR, VELOCITY_LOG };
// 実測ではピークの幅が約 4 倍（500〜2100）と狭く、LOG では弱い打撃でも 50 前後になったので、LINEAR にした。
// 2026-12-16（スポンジに入れたあと）: ピークの幅が約 10 倍（95〜1011）に広がったので LOG に戻した。
// LINEAR では、ごく弱く 1〜8、普通 1〜21 と、ほとんど鳴らない。
const VelocityCurve VELOCITY_CURVE = VELOCITY_LOG;

// true なら、叩くたびに USB シリアルへ peak などを出す（シリアルを開いていなければ何もしない）。
const bool DEBUG_SERIAL = true;

// ---- カラー LED ----
const bool LED_ENABLE = true;
const uint8_t LED_PIN = 16;             // RP2040-Zero のボード上の WS2812
// 色の順。起動時の表示が 赤 → 緑 → 青 にならず 緑 → 赤 → 青 なら、NEO_GRB と NEO_RGB を入れ替える。
const neoPixelType LED_TYPE = NEO_RGB + NEO_KHZ800;
const uint8_t LED_MAX_BRIGHTNESS = 160; // いちばん強く叩いたときの明るさ（0〜255）。まぶしければ下げる
// いちばん弱く叩いたときの明るさ。ガンマ補正（gamma32）がかかるので、実際の明るさはおよそ (値 / 255)^2.6 倍
// （24 ではほぼ消えて見えたので 100 に上げた。100 → 約 22/255、160 → 約 84/255）。
const uint8_t LED_MIN_BRIGHTNESS = 100;
const float LED_FADE_MS = 300.0f;       // 消えていく時定数（ミリ秒）
const uint32_t LED_UPDATE_MS = 10;      // 消えていく途中の書き換え間隔

// デバイス名の先頭。
const char DEVICE_NAME_PREFIX[] = "mi:muz:piezo-";
// -------------------------------------------------------------------------

// チップ固有 ID（8 バイト）を文字にした長さ: 6 ビット × 10 文字 + 4 ビット × 1 文字。
const size_t UID_STR_LEN = 11;

static char uidStr[UID_STR_LEN + 1];
static char deviceName[sizeof(DEVICE_NAME_PREFIX) + UID_STR_LEN];

Adafruit_USBD_MIDI usbMidi;
MIDI_CREATE_INSTANCE(Adafruit_USBD_MIDI, usbMidi, MIDI);

Adafruit_NeoPixel led(1, LED_PIN, LED_TYPE);
static uint16_t ledHue = 0;        // 最後の打撃の色（Adafruit の色相: 0 = 赤、21845 = 緑、43690 = 青）
static float ledLevel = 0.0f;      // 最後の打撃の明るさ（0〜255）
static bool ledActive = false;     // 消えるまでの間 true
static uint32_t ledLastUpdateMs = 0;

static uint32_t lastHitMs = 0;
static uint16_t lastPeak = 0;
static bool hasHit = false;
static bool quiet = true;            // 信号がしきい値より下にあるか
static uint32_t quietStartUs = 0;    // しきい値より下になった時刻

// 今のしきい値（前の打撃からの時間で下がっていく。THRESHOLD より下にはならない）。
static uint16_t currentThreshold(uint32_t nowMs) {
  if (!hasHit || RETRIGGER_RATIO <= 0.0f) {
    return THRESHOLD;
  }
  float th = lastPeak * RETRIGGER_RATIO * expf(-(float)(nowMs - lastHitMs) / RETRIGGER_DECAY_MS);
  return (th > THRESHOLD) ? (uint16_t)th : THRESHOLD;
}

// ピーク値（THRESHOLD〜PEAK_MAX）をベロシティ（1〜127）にする。
static uint8_t peakToVelocity(uint16_t peak) {
  if (VELOCITY_CURVE == VELOCITY_FIXED) {
    return 127;
  }
  if (peak >= PEAK_MAX) {
    return 127;
  }
  if (peak <= THRESHOLD) {
    return 1;
  }
  float r;
  if (VELOCITY_CURVE == VELOCITY_LOG) {
    r = logf((float)peak / THRESHOLD) / logf((float)PEAK_MAX / THRESHOLD);
  } else {
    r = (float)(peak - THRESHOLD) / (PEAK_MAX - THRESHOLD);
  }
  int v = 1 + (int)lroundf(r * 126.0f);
  return (uint8_t)constrain(v, 1, 127);
}

// LED に今の明るさを書く（打撃からの時間で暗くする）。暗くなりきったら消して止める。
static void ledShow(uint32_t nowMs) {
  float v = ledLevel * expf(-(float)(nowMs - lastHitMs) / LED_FADE_MS);
  if (v < 1.0f) {
    led.clear();
    ledActive = false;
  } else {
    led.setPixelColor(0, led.gamma32(led.ColorHSV(ledHue, 255, (uint8_t)v)));
  }
  led.show();
  ledLastUpdateMs = nowMs;
}

// 叩いたときに呼ぶ。ベロシティから色と明るさを決める。
static void ledHit(uint8_t vel, uint32_t nowMs) {
  float r = (vel - 1) / 126.0f;                       // 0（弱い）〜 1（強い）
  ledHue = (uint16_t)(43690.0f * (1.0f - r));         // 青 → 緑 → 黄 → 赤
  ledLevel = LED_MIN_BRIGHTNESS + r * (LED_MAX_BRIGHTNESS - LED_MIN_BRIGHTNESS);
  ledActive = true;
  ledShow(nowMs);
}

// 起動時に 赤 → 緑 → 青 の順に光らせる（色の順の確認と、動いていることの確認）。
static void ledStartup() {
  const uint32_t colors[] = {led.Color(64, 0, 0), led.Color(0, 64, 0), led.Color(0, 0, 64)};
  for (uint32_t c : colors) {
    led.setPixelColor(0, c);
    led.show();
    delay(250);
  }
  led.clear();
  led.show();
}

// 0〜63 を 0-9 A-Z a-z @ & の 1 文字にする（web-pio の b6code2Ascii と同じ対応）。
static char sixBitToChar(uint8_t code) {
  if (code < 10) return '0' + code;
  if (code < 36) return 'A' + (code - 10);
  if (code < 62) return 'a' + (code - 36);
  return (code == 62) ? '@' : '&';
}

// チップ固有 ID から uidStr と deviceName を作る。
static void makeDeviceName() {
  pico_unique_board_id_t id;
  pico_get_unique_board_id(&id);

  uint64_t v = 0;
  for (int i = 0; i < 8; i++) {
    v = (v << 8) | id.id[i];
  }
  // 上位から 6 ビットずつ 10 文字、最後に残りの 4 ビットで 1 文字。
  for (int i = 0; i < 10; i++) {
    uidStr[i] = sixBitToChar((v >> (58 - 6 * i)) & 0x3F);
  }
  uidStr[10] = sixBitToChar(v & 0x0F);
  uidStr[UID_STR_LEN] = '\0';

  snprintf(deviceName, sizeof(deviceName), "%s%s", DEVICE_NAME_PREFIX, uidStr);
}

void setup() {
  if (!TinyUSBDevice.isInitialized()) {
    TinyUSBDevice.begin(0);
  }

  // USB のデバイス名（Product）、MIDI ポート名、シリアル番号に固有 ID を入れる。
  makeDeviceName();
  TinyUSBDevice.setProductDescriptor(deviceName);
  TinyUSBDevice.setSerialDescriptor(uidStr);
  usbMidi.setStringDescriptor(deviceName);

  MIDI.begin(MIDI_CHANNEL_OMNI);
  MIDI.turnThruOff();

  // 起動後に USB を付け直し、MIDI インターフェースを PC に認識させる。
  if (TinyUSBDevice.mounted()) {
    TinyUSBDevice.detach();
    delay(10);
    TinyUSBDevice.attach();
  }

  if (LED_ENABLE) {
    led.begin();
    ledStartup();
  }

  analogReadResolution(12);
  pinMode(PIEZO_PIN, INPUT);

  if (DEBUG_SERIAL) {
    Serial.begin(115200);
  }
}

void loop() {
#ifdef TINYUSB_NEED_POLLING_TASK
  TinyUSBDevice.task();
#endif
  MIDI.read();  // PC からの受信を読み捨てる（バッファが詰まらないように）

  // LED を少しずつ暗くする（ピークを探している間は書き換えない）。
  if (LED_ENABLE && ledActive && (millis() - ledLastUpdateMs) >= LED_UPDATE_MS) {
    ledShow(millis());
  }

  // 叩きはじめを見分けるため、待っている間も読み続け、しきい値より下にあった長さを見ておく。
  uint16_t v = analogRead(PIEZO_PIN);
  if (v < THRESHOLD) {
    if (!quiet) {
      quiet = true;
      quietStartUs = micros();
    }
    return;
  }
  // ここからは、しきい値以上
  bool armed = quiet && ((micros() - quietStartUs) >= ARM_QUIET_US);
  quiet = false;

  if (hasHit && (millis() - lastHitMs) < MASK_MS) {
    return;
  }
  if (hasHit && (ARM_QUIET_US > 0) && !armed) {
    return;  // 波の途中（叩きはじめではない）
  }
  uint16_t th = currentThreshold(millis());
  if (v < th) {
    return;
  }

  // しきい値を超えたら、PEAK_WINDOW_US の間ピークを探す。
  uint16_t peak = v;
  uint16_t clip = (v >= CLIP_LEVEL) ? 1 : 0;
  uint16_t n = 1;
  uint32_t start = micros();
  while ((micros() - start) < PEAK_WINDOW_US) {
    uint16_t s = analogRead(PIEZO_PIN);
    n++;
    if (s > peak) {
      peak = s;
    }
    if (s >= CLIP_LEVEL) {
      clip++;
    }
  }

  lastHitMs = millis();
  lastPeak = peak;
  hasHit = true;

  uint8_t vel = peakToVelocity(peak);
  if (TinyUSBDevice.mounted()) {
    MIDI.sendNoteOn(NOTE_NUM, vel, MIDI_CH);
  }
  if (LED_ENABLE) {
    ledHit(vel, lastHitMs);
  }

  // シリアルを開いているときだけ出す（開いていないと Serial は false）。
  if (DEBUG_SERIAL && Serial) {
    Serial.printf("peak=%u clip=%u n=%u vel=%u th=%u\r\n", peak, clip, n, vel, th);
  }
}
