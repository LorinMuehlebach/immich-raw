#!/usr/bin/env python3
"""Writes the JPEG XL DNG fixtures of packages/dng/src/jxl.test.ts (DNG 1.7, Compression 52546):

  cfa-lossless.dng     128 x 96 RGGB mosaic, 14-bit lossless, 64 px tiles, rows and columns
                       interleaved by 2 (each Bayer colour a block of its own, as DNG 1.7 allows)
  linear-lossless.dng  96 x 64 linear RGB, 12-bit lossless, two strips
  linear-lossy.dng     96 x 64 linear RGB, lossy (XYB): a grey half and red, green and blue
                       patches, with a camera's colour tags that don't apply to such samples

The samples of the lossless files follow cfa_value / linear_value, which the tests compute too.
Needs Python 3 with numpy and imagecodecs (pip install numpy imagecodecs). From the repository:
  python3 packages/dng/src/fixtures/jxl/make_jxl_dngs.py
"""
import os
import struct

import imagecodecs
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))

BYTE, ASCII, SHORT, LONG, RATIONAL, SRATIONAL = 1, 2, 3, 4, 5, 10
SIZE = {BYTE: 1, ASCII: 1, SHORT: 2, LONG: 4, RATIONAL: 8, SRATIONAL: 8}
FMT = {BYTE: "B", SHORT: "H", LONG: "I"}

# A camera's colour, as a phone writes it (the lossy file must not use it).
CAMERA_MATRIX = [0.9, -0.3, -0.1, -0.5, 1.4, 0.1, -0.1, 0.2, 0.6]
CAMERA_NEUTRAL = [0.36, 1.0, 0.79]
XYZ_TO_SRGB = [3.2404542, -1.5371385, -0.4985314, -0.969266, 1.8760108, 0.041556, 0.0556434, -0.2040259, 1.0572252]


def cfa_value(x, y):
    """The mosaic: black 512, white 16383."""
    return 512 + (x * 37 + y * 91 + (x * y) % 13) % 15000


def linear_value(x, y, c):
    """Linear RGB, 12-bit."""
    return (x * 29 + y * 53 + c * 701) % 4096


def rationals(values, signed):
    out = []
    for v in values:
        den = 1 if float(v).is_integer() else 1000000
        out += [int(round(v * den)), den]
    return out


def tiff(entries, segments):
    """A little-endian TIFF of one IFD (the raw image) whose segments follow it. entries: (tag, type, values)."""
    n = len(entries)
    ifd_at = 8
    data_at = ifd_at + 2 + 12 * n + 4
    blobs = bytearray()
    body = []
    seg_at = None
    # Offsets of the segments are filled in once the extra data's size is known.
    for tag, typ, values in sorted(entries, key=lambda e: e[0]):
        if typ == ASCII:
            raw = values.encode() + b"\0"
            count = len(raw)
        elif typ in (RATIONAL, SRATIONAL):
            raw = struct.pack("<" + ("i" if typ == SRATIONAL else "I") * len(values), *values)
            count = len(values) // 2
        else:
            raw = struct.pack("<" + FMT[typ] * len(values), *values)
            count = len(values)
        body.append([tag, typ, count, raw])
    # Lay out the out-of-line values, then the segments.
    for e in body:
        if len(e[3]) > 4:
            if len(blobs) % 2:
                blobs += b"\0"
            e.append(data_at + len(blobs))
            blobs += e[3]
        else:
            e.append(None)
    seg_at = data_at + len(blobs) + (len(blobs) % 2)
    offsets, at = [], seg_at
    for s in segments:
        offsets.append(at)
        at += len(s) + (len(s) % 2)
    out = bytearray(b"II*\0" + struct.pack("<I", ifd_at) + struct.pack("<H", n))
    for tag, typ, count, raw, where in body:
        if tag in (273, 324):  # StripOffsets, TileOffsets
            raw = struct.pack("<" + "I" * len(offsets), *offsets)
            if where is not None:
                blobs[where - data_at : where - data_at + len(raw)] = raw
        out += struct.pack("<HHI", tag, typ, count)
        out += struct.pack("<I", where) if where is not None else raw.ljust(4, b"\0")
    out += struct.pack("<I", 0)
    out += blobs
    if len(out) % 2:
        out += b"\0"
    for s in segments:
        out += s
        if len(s) % 2:
            out += b"\0"
    return bytes(out)


def common(make, width, height, photometric, spp, bits):
    return [
        (254, LONG, [0]),
        (256, LONG, [width]),
        (257, LONG, [height]),
        (258, SHORT, [bits] * spp),
        (259, SHORT, [52546]),
        (262, SHORT, [photometric]),
        (271, ASCII, make),
        (272, ASCII, "JXL Test"),
        (274, SHORT, [1]),
        (277, SHORT, [spp]),
        (284, SHORT, [1]),
        (50706, BYTE, [1, 7, 0, 0]),
        (50707, BYTE, [1, 7, 0, 0]),
        (50708, ASCII, f"{make} JXL Test"),
        (50721, SRATIONAL, rationals(CAMERA_MATRIX, True)),
        (50728, RATIONAL, rationals(CAMERA_NEUTRAL, False)),
        (50778, SHORT, [21]),
    ]


def interleave(tile, factor):
    """Rows (or columns, on the transposed tile) field by field: 0, f, 2f, ..., then 1, f + 1, ..."""
    return np.concatenate([tile[k::factor] for k in range(factor)])


def cfa_lossless():
    w, h, t = 128, 96, 64
    img = np.array([[cfa_value(x, y) for x in range(w)] for y in range(h)], dtype=np.uint16)
    tiles = []
    for ty in range(0, h, t):
        for tx in range(0, w, t):
            tile = np.zeros((t, t), np.uint16)
            part = img[ty : ty + t, tx : tx + t]
            tile[: part.shape[0], : part.shape[1]] = part
            tile = interleave(interleave(tile, 2).T, 2).T
            tiles.append(imagecodecs.jpegxl_encode(np.ascontiguousarray(tile), lossless=True, bitspersample=14))
    entries = common("Mosaic", w, h, 32803, 1, 16) + [
        (322, LONG, [t]),
        (323, LONG, [t]),
        (324, LONG, [0] * len(tiles)),
        (325, LONG, [len(s) for s in tiles]),
        (33421, SHORT, [2, 2]),
        (33422, BYTE, [0, 1, 1, 2]),
        (50710, BYTE, [0, 1, 2]),
        (50711, SHORT, [1]),
        (50714, LONG, [512]),
        (50717, LONG, [16383]),
        (50975, SHORT, [2]),
        (52547, SHORT, [2]),
    ]
    return tiff(entries, tiles)


def linear_lossless():
    w, h, rows = 96, 64, 32
    img = np.array([[[linear_value(x, y, c) for c in range(3)] for x in range(w)] for y in range(h)], dtype=np.uint16)
    strips = [imagecodecs.jpegxl_encode(np.ascontiguousarray(img[y : y + rows]), lossless=True, bitspersample=12) for y in range(0, h, rows)]
    entries = common("Linear", w, h, 34892, 3, 16) + [
        (273, LONG, [0] * len(strips)),
        (278, LONG, [rows]),
        (279, LONG, [len(s) for s in strips]),
        (50714, SHORT, [0, 0, 0]),
        (50717, SHORT, [4095, 4095, 4095]),
    ]
    return tiff(entries, strips)


def linear_lossy():
    w, h = 96, 64
    img = np.zeros((h, w, 3), np.float32)
    img[: h // 2] = 0.18
    third = w // 3
    img[h // 2 :, :third] = [0.6, 0.05, 0.04]
    img[h // 2 :, third : 2 * third] = [0.05, 0.5, 0.06]
    img[h // 2 :, 2 * third :] = [0.04, 0.06, 0.55]
    strip = imagecodecs.jpegxl_encode(img, level=95)
    entries = common("Lossy", w, h, 34892, 3, 16) + [
        (273, LONG, [0]),
        (278, LONG, [h]),
        (279, LONG, [len(strip)]),
        (50714, SHORT, [64, 64, 64]),
        (50717, SHORT, [1023, 1023, 1023]),
        (50730, SRATIONAL, rationals([1.5], True)),
    ]
    return tiff(entries, [strip])


for name, make in [("cfa-lossless.dng", cfa_lossless), ("linear-lossless.dng", linear_lossless), ("linear-lossy.dng", linear_lossy)]:
    data = make()
    with open(os.path.join(HERE, name), "wb") as f:
        f.write(data)
    print(f"{name}: {len(data)} bytes")
