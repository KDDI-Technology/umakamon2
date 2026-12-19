#!/usr/bin/env python3
# Programmed by Claude Code
"""mi:muz piezo のケース パターン 3: 基板だけを入れる最小の箱（角を丸めた四角）。

材料は PLA。2 つの部品をピンで留める（ネジ、接着剤なし）。
  tray3.stl   箱（底と壁）。置いた向きのまま印刷する。3 つの角の壁の上面に、ふたのピンの穴（直径 3.3 mm）。
              高さは USB-C の窓の上端まで（窓は上に開いた切り欠きになり、ふたがふさぐ）。
              ピエゾのコネクタ（ピンヘッダ）の角の切り欠き（壁を底の上面まで開ける）。
  lid3.stl    ふた（厚さ 2 mm の平らな板）。下面に、箱の穴に差すピン（直径 3.0 mm）と、基板が浮かないように
              押さえる柱 2 本。
              上面を下にして（ひっくり返して）印刷する向きで出力する。
  plate3_PLA.3mf  箱とふたを A1 mini のプレート 1 枚に並べたもの。

座標（上から見た図 image.png と同じ向き）: X は USB-C の辺に沿って右へ、Y は USB-C の辺から奥へ、Z は上。
基板の左手前の角が原点。RP2040-Zero（青）は左側、ピエゾのコネクタは右奥にある。

使い方: case/.venv/bin/python case3/make_case3.py
寸法のうち「推定」と書いたものは写真から読んだ値なので、印刷の前に実物で測って直すこと。
"""
import sys
from pathlib import Path

import numpy as np
import trimesh
from manifold3d import Manifold

OUT = Path(__file__).resolve().parent
sys.path.insert(0, str(OUT.parent / "case"))
import make_case as mc  # noqa: E402  パターン 1 の基板の寸法（読むだけ）

SEG = 96

# ============================================================================
# 寸法（mm）
# ============================================================================
# ---- 基板（パターン 1 と同じ値）----
BOARD_W, BOARD_D, GREEN_D = mc.BOARD_W, mc.BOARD_D, mc.GREEN_D   # 29 × 26、緑基板の奥行き 20.5（推定）
GREEN_T, PIN_BELOW, STACK_H = mc.GREEN_T, mc.PIN_BELOW, mc.STACK_H
BLUE_W = mc.BLUE_W                 # RP2040-Zero の幅 18（推定）。左側
USB_X = mc.USB_X                   # USB-C の中心の、基板の左端からの距離 9.1（推定）
USB_Z = mc.USB_Z                   # USB-C の中心の、緑基板の下面からの高さ
USB_TOP, USB_D = mc.USB_TOP, mc.USB_D
OVERHANG_TOP = mc.OVERHANG_TOP     # 緑基板の下面から、RP2040-Zero のはみ出した部分の上面まで（実測 5）

# ---- 箱 ----
FIT = 0.2                 # 基板のまわりのすき間
FLOOR = 2.0               # 底の厚さ
PIN_GAP = 1.1             # 緑基板の下のピンの先と底のすき間
CORNER_PAD = 1.8          # 緑基板の 4 隅を下から支える台座の大きさ
LID_T = 2.0               # ふたの厚さ
PIN_OFF = 2.0             # ピンの中心の、箱の内側の角からの距離（X、Y とも）
CORNER_R = 3.0            # 外側の角の丸みの半径（ピンと同じ中心）。壁の厚さ = PIN_OFF + CORNER_R
EDGE_CH = 0.8             # 箱の底とふたの上面の外周の面取り
USB_PLUG_W = mc.USB_PLUG_W   # USB-C のプラグが入る窓の幅 13.5
USB_PLUG_H = mc.USB_PLUG_H   # 窓の高さ 10
CONN_X0 = BLUE_W + 1.0    # コネクタの切り欠きの左端（RP2040-Zero のはみ出しの右に 1 mm）
CONN_Y0 = 15.0            # コネクタの切り欠きの手前の端（コネクタは推定 Y = 17〜21）

# ---- ピン（ふた → 箱）----
PIN_D = 3.0               # ピンの直径
HOLE_D = 3.3              # 穴の直径（すき間 0.3 mm。3.1 では PLA どうしで入らなかった）
PIN_L = 5.0               # ピンの長さ
PIN_TIP = 0.4             # ピンの先の面取り
HOLE_DEPTH = PIN_L + 0.5  # 穴の深さ
HOLE_CH = 0.3             # 穴の入口の面取り

# ---- 押さえ柱（ふたの下面から）----
PRESS_GAP = 0.0           # 柱の先と、押さえる面のすき間（0.5 では 0.5 mm 届かなかったので 0 にした）
PRESS_D = 5.0             # USB-C の上の柱の直径
BACK_D = 4.0              # はみ出した部分の上の柱の直径（ボタンと縁の端子の間）

# ============================================================================
# 導出値
# ============================================================================
X0, X1 = -FIT, BOARD_W + FIT                  # 箱の内側
Y0, Y1 = -FIT, BOARD_D + FIT
WALL = PIN_OFF + CORNER_R
GREEN_Z = FLOOR + PIN_BELOW + PIN_GAP         # 緑基板の下面の高さ
USB_CZ = GREEN_Z + USB_Z
TRAY_H = USB_CZ + USB_PLUG_H / 2                       # 箱の高さ = USB-C の窓の上端 = ふた（平らな板）の下面
TOTAL_H = TRAY_H + LID_T
PARTS_TOP = GREEN_Z + (STACK_H - PIN_BELOW)            # 22 mm は、ピンにピエゾの端子を差したときの高さ（右奥の切り欠きから出るので、ふたとは関係ない）
USB_CX = USB_X
CORNERS = {"fl": (X0 - PIN_OFF, Y0 - PIN_OFF), "fr": (X1 + PIN_OFF, Y0 - PIN_OFF),
           "bl": (X0 - PIN_OFF, Y1 + PIN_OFF), "br": (X1 + PIN_OFF, Y1 + PIN_OFF)}
PIN_CORNERS = ("fl", "fr", "bl")              # 右奥の角はコネクタの切り欠きで無くなる
PRESSERS = (                                  # (X, Y, 先の高さ, 直径)
    (USB_CX, USB_D / 2, GREEN_Z + USB_TOP + PRESS_GAP, PRESS_D),
    (USB_CX, (GREEN_D + BOARD_D) / 2, GREEN_Z + OVERHANG_TOP + PRESS_GAP, BACK_D),
)

assert PIN_OFF * 2 ** 0.5 - HOLE_D / 2 >= 1.1, "ピンの穴と箱の内側の角の間が薄い"
assert CORNER_R - HOLE_D / 2 >= 1.1, "ピンの穴と外側の面の間が薄い"
assert HOLE_DEPTH < TRAY_H - GREEN_Z - GREEN_T, "ピンの穴が深すぎる"
assert X0 - PIN_OFF + HOLE_D / 2 + 1.0 < USB_CX - USB_PLUG_W / 2, "ピンの穴が USB-C の窓に近い"
assert CORNERS["fr"][1] + HOLE_D / 2 + 1.0 < CONN_Y0, "右手前のピンがコネクタの切り欠きに掛かる"
assert CORNERS["bl"][0] + HOLE_D / 2 + 1.0 < CONN_X0, "左奥のピンがコネクタの切り欠きに掛かる"
assert CONN_X0 > BLUE_W, "切り欠きが RP2040-Zero のはみ出しに掛かる"


# ============================================================================
# 形
# ============================================================================
def cyl(r, h, z0=0.0, r2=None, seg=SEG):
    return Manifold.cylinder(h, r, r if r2 is None else r2, seg).translate((0, 0, z0))


def box(x0, x1, y0, y1, z0, z1):
    return Manifold.cube((x1 - x0, y1 - y0, z1 - z0)).translate((x0, y0, z0))


def rounded_box(z0, z1, ch_bottom=0.0, ch_top=0.0, grow=0.0):
    """外形（角の丸い四角の柱）。下と上の外周を面取りできる。"""
    r = CORNER_R + grow
    posts = []
    for cx, cy in CORNERS.values():
        p = cyl(r, z1 - z0 - ch_bottom - ch_top, z0 + ch_bottom)
        if ch_bottom:
            p += cyl(r - ch_bottom, ch_bottom, z0, r2=r)
        if ch_top:
            p += cyl(r, ch_top, z1 - ch_top, r2=r - ch_top)
        posts.append(p.translate((cx, cy, 0)))
    return Manifold.batch_hull(posts)


def conn_cut(z0, z1):
    """ピエゾのコネクタ（ピンヘッダ）の角の切り欠き。外まで抜ける。"""
    return box(CONN_X0, X1 + WALL + 1, CONN_Y0, Y1 + WALL + 1, z0, z1)


def make_tray():
    body = rounded_box(0, TRAY_H, ch_bottom=EDGE_CH)
    body -= box(X0, X1, Y0, Y1, FLOOR, TRAY_H + 1)

    # 緑基板の 4 隅の台座（隅の約 2 mm 四方には はんだが無い）
    d = FIT + CORNER_PAD
    gy1 = GREEN_D + FIT
    for x0 in (X0, X1 - d):
        for y0 in (Y0, gy1 - d):
            body += box(x0, x0 + d, y0, y0 + d, FLOOR - 0.01, GREEN_Z)

    # USB-C の切り欠き（前の壁。箱の上端まで。上はふたの壁がふさぐ）
    body -= box(USB_CX - USB_PLUG_W / 2, USB_CX + USB_PLUG_W / 2, Y0 - WALL - 1, Y0 + 0.5,
                USB_CZ - USB_PLUG_H / 2, TRAY_H + 1)
    # コネクタの角: 壁を底の上面まで開ける（底は残す）
    body -= conn_cut(FLOOR, TRAY_H + 1)

    # ふたのピンの穴
    for k in PIN_CORNERS:
        cx, cy = CORNERS[k]
        hole = (cyl(HOLE_D / 2, HOLE_DEPTH + 0.01, TRAY_H - HOLE_DEPTH, seg=48)
                + cyl(HOLE_D / 2, HOLE_CH + 0.01, TRAY_H - HOLE_CH, r2=HOLE_D / 2 + HOLE_CH, seg=48))
        body -= hole.translate((cx, cy, 0))
    return body


def make_lid():
    """組み立てた位置のふた（平らな板。下面 Z = TRAY_H）。"""
    lid = rounded_box(TRAY_H, TOTAL_H, ch_top=EDGE_CH)
    lid -= conn_cut(TRAY_H - 1, TOTAL_H + 1)
    for k in PIN_CORNERS:
        cx, cy = CORNERS[k]
        pin = (cyl(PIN_D / 2, PIN_L - PIN_TIP + 0.01, TRAY_H - PIN_L + PIN_TIP, seg=48)
               + cyl(PIN_D / 2 - PIN_TIP, PIN_TIP, TRAY_H - PIN_L, r2=PIN_D / 2, seg=48))
        lid += pin.translate((cx, cy, 0))
    for x, y, z0, dia in PRESSERS:
        lid += cyl(dia / 2, TRAY_H - z0 + 0.01, z0, seg=48).translate((x, y, 0))
    return lid


def lid_print(lid):
    """ふたを上下に返して、上面を Z = 0 に置く。"""
    return lid.rotate((180, 0, 0)).translate((0, 0, TOTAL_H))


def floating(body, z_hi, dz=0.02):
    found, z = [], 0.0
    prev = body.slice(dz)
    while z < z_hi:
        z += dz
        cur = body.slice(z)
        for part in cur.decompose():
            if part.area() > 0 and (part ^ prev).area() <= 0:
                found.append(round(z, 2))
        prev = cur
    return found


def place(m, dx, dy):
    tm = mc.to_trimesh(m)
    c = tm.bounds.mean(axis=0)
    tm.apply_translation([dx - c[0], dy - c[1], -tm.bounds[0, 2]])
    return tm


def main():
    tray, lid = make_tray(), make_lid()
    lid_p = lid_print(lid)
    scene = trimesh.Scene()
    for name, m, dx in (("tray3", tray, -25), ("lid3", lid_p, 25)):
        mc.to_trimesh(m).export(OUT / f"{name}.stl")
        tm = place(m, dx, 0)
        bb = m.bounding_box()
        print(f"{name}: {bb[3] - bb[0]:.1f} x {bb[4] - bb[1]:.1f} x {bb[5] - bb[2]:.1f} mm, "
              f"体積 {m.volume() / 1000:.1f} cm3, 閉じている {tm.is_watertight}, "
              f"浮いた欠片 {len(floating(m, bb[5]))}")
        assert np.all(np.abs(tm.bounds[:, :2]) <= 88), f"{name}: プレートからはみ出す"
        scene.add_geometry(tm, node_name=name, geom_name=name)
    scene.export(OUT / "plate3_PLA.3mf")
    print(f"壁の厚さ {WALL:.1f}、箱の高さ {TRAY_H:.1f}、組み立てた高さ {TOTAL_H:.1f} mm"
          f"（ピエゾの端子を差した高さ Z={PARTS_TOP:.1f} は、右奥の切り欠きから上に出る）")
    print(f"USB-C の窓 X={USB_CX - USB_PLUG_W / 2:.2f}〜{USB_CX + USB_PLUG_W / 2:.2f} "
          f"Z={USB_CZ - USB_PLUG_H / 2:.1f}〜{USB_CZ + USB_PLUG_H / 2:.1f}")
    print(f"コネクタの切り欠き X≥{CONN_X0:.1f}、Y≥{CONN_Y0:.1f}（Z={FLOOR:.1f} から上）")
    for x, y, z0, d in PRESSERS:
        print(f"押さえ柱 X={x:.1f} Y={y:.2f} 先の高さ Z={z0:.1f} 直径 {d}")


if __name__ == "__main__":
    main()
