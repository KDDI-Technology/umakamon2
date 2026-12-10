// pixi-v8-webworker.min.mjs (shim)
// umakamon2 : RG の VFX(../vfx/*.mjs)は "../deps/pixi-v8-webworker.min.mjs" を読む。
// RG のファイルを書き換えずに置けるように、ここから本体(/dependencies/pixi-v8-webworker.min.mjs)を出し直す。
// 同じモジュールを指すので、Pixi が 2つになることはない。
// (C)2026 by KDDI Technology
// Programmed by Claude Code

export * from "../../pixi-v8-webworker.min.mjs";
