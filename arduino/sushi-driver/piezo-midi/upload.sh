#!/bin/sh
# Programmed by Claude Code
#
# ピエゾ MIDI のファームウェアをコンパイルし、RP2040-Zero に書き込む。
#
# 使い方:
#   ./firmware/upload.sh            コンパイルして、見つかったボードに書き込む
#   ./firmware/upload.sh <ポート>   ポートを指定して書き込む
#   ./firmware/upload.sh compile    コンパイルだけ行う
#
# コンパイルするたびに、書き込み用のファイル firmware/bin/piezo_midi.uf2 を作り直す。
# 別の RP2040-Zero に入れるときは、BOOT ボタンを押したまま USB をつなぎ、現れた RPI-RP2 ドライブに
# この .uf2 をコピーする（Arduino CLI が無い PC でもできる）。デバイス名はチップ固有の ID から作るので、
# 同じ .uf2 を何台に入れても、それぞれ別の名前（mi:muz:piezo-xxxxxxxxxxx）になる。
#   ./firmware/upload.sh monitor [ポート]
#                                   USB シリアルを開き、叩くたびの peak などを表示する（Ctrl-C で終わる）
#
# 初めて書き込むときや、書き込みに失敗するとき:
#   RP2040-Zero の BOOT ボタンを押したまま USB をつなぐ（または BOOT を押したまま RESET を押す）。
#   RPI-RP2 というドライブが現れたら、このスクリプトを実行する。
set -eu

SKETCH_DIR="$(cd "$(dirname "$0")/piezo_midi" && pwd)"
FQBN="rp2040:rp2040:waveshare_rp2040_zero:usbstack=tinyusb"
BIN_DIR="$(cd "$(dirname "$0")" && pwd)/bin"

if [ "${1:-}" = "monitor" ]; then
  PORT="${2:-}"
  if [ -z "$PORT" ]; then
    PORT="$(arduino-cli board list | awk '/rp2040/ && !/UF2_Board|uf2conv/ {print $1; exit}')"
  fi
  if [ -z "$PORT" ]; then
    PORT="$(ls /dev/cu.usbmodem* 2>/dev/null | head -n 1 || true)"
  fi
  if [ -z "$PORT" ]; then
    echo "RP2040-Zero の USB シリアルが見つかりません。" >&2
    arduino-cli board list >&2
    exit 1
  fi
  echo "モニター: $PORT（Ctrl-C で終わる）"
  exec arduino-cli monitor -p "$PORT" -c baudrate=115200
fi

BUILD_DIR="$(mktemp -d)"
trap 'rm -rf "$BUILD_DIR"' EXIT
arduino-cli compile --fqbn "$FQBN" --output-dir "$BUILD_DIR" "$SKETCH_DIR"
mkdir -p "$BIN_DIR"
cp "$BUILD_DIR/piezo_midi.ino.uf2" "$BIN_DIR/piezo_midi.uf2"
echo "書き込み用のファイル: $BIN_DIR/piezo_midi.uf2"

if [ "${1:-}" = "compile" ]; then
  exit 0
fi

PORT="${1:-}"
if [ -z "$PORT" ]; then
  # BOOTSEL モード（UF2 ドライブ）を優先し、無ければ USB シリアルのポートを使う。
  PORT="$(arduino-cli board list | awk '/UF2_Board|uf2conv/ {print $1; exit}')"
  if [ -z "$PORT" ]; then
    PORT="$(arduino-cli board list | awk '/rp2040/ {print $1; exit}')"
  fi
  if [ -z "$PORT" ]; then
    # 動作中の mi:muz piezo は Board Name が Unknown になるので、USB シリアルのポート名で探す。
    PORT="$(ls /dev/cu.usbmodem* 2>/dev/null | head -n 1 || true)"
  fi
fi

if [ -z "$PORT" ]; then
  echo "RP2040-Zero が見つかりません。BOOT ボタンを押したまま USB をつないでから、もう一度実行してください。" >&2
  arduino-cli board list >&2
  exit 1
fi

echo "書き込み先: $PORT"
arduino-cli upload --fqbn "$FQBN" -p "$PORT" "$SKETCH_DIR"
