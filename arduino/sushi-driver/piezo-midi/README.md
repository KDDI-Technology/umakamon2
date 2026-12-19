# mi:muz piezo ファームウェア

<!-- Programmed by Claude Code -->

RP2040-Zero 用です。ピエゾを叩くと USB-MIDI で Note ON（CH2、Note 90）を送り、ボードのカラー LED が強さに応じて光ります。

## できあがったファイルを書き込む（Arduino CLI が無い PC でもできる）

`bin/piezo_midi.uf2` が、書き込み用のファイルです。

1. RP2040-Zero の BOOT ボタンを押したまま、USB ケーブルで PC につなぎます（つないだら離してよい）。
2. `RPI-RP2` というドライブが現れます。
3. `piezo_midi.uf2` を、そのドライブにコピーします。
4. コピーが終わると、ボードは自動で再起動します。LED が 赤 → 緑 → 青 の順に光れば、書き込めています。

デバイス名は、チップ固有の ID から作ります。同じ `.uf2` を何台に入れても、それぞれ別の名前（`mi:muz:piezo-xxxxxxxxxxx`）になります。
macOS では、初めてつないだ USB 機器を使ってよいか聞かれることがあるので、許可してください。

## コンパイルして書き込む（Arduino CLI）

```sh
./firmware/upload.sh compile          # コンパイルだけ（bin/piezo_midi.uf2 を作り直す）
./firmware/upload.sh                  # コンパイルして、つないだボードに書き込む
./firmware/upload.sh monitor          # 叩くたびの peak などを表示する
```

`upload.sh` は、コンパイルのたびに `bin/piezo_midi.uf2` を作り直します。設定（しきい値など）を変えたら、もう一度コンパイルしてから配ってください。

必要なもの: arduino-cli、rp2040:rp2040 コア（earlephilhower 版）、MIDI Library、Adafruit NeoPixel。
