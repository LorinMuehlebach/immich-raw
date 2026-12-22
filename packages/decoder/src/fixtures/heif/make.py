# Writes the HEIC test files next to this script: small synthetic images with flat colour patches,
# so heif.test.ts can check what the decoder makes of their colours. Needs pillow-heif:
#   python3 -m venv /tmp/venv && /tmp/venv/bin/pip install pillow-heif==1.9.0
#   /tmp/venv/bin/python packages/decoder/src/fixtures/heif/make.py
# The first four are 48 x 32, four 24 x 16 patches: top left red, top right green, bottom left
# mid grey (code 128 of 255, or 512 of 1023), bottom right white. Lossless, 4:4:4.
# The orient-* and grid-* files hold a gradient with nothing symmetric about it, stored turned or
# mirrored (EXIF orientation 2, 5, 6 become irot/imir), and as a grid of 32 x 32 tiles whose
# last row and column are cut by the image size, like an iPhone's 512 x 512 tiles. They check
# that the device decoder (WebCodecs) puts tiles and transforms together as libheif does.
# libheif's encoder pads every image and tile to 64 x 64 and crops it back with a clap box, so
# these files also carry crops, on the image and on each tile.
import struct
from pathlib import Path

import pillow_heif

HERE = Path(__file__).parent
W, H = 48, 32


def patches(top: int, mid: int):
    """Interleaved RGB rows; `top` is the full-scale code, `mid` the grey."""
    px = []
    for y in range(H):
        for x in range(W):
            left, upper = x < W // 2, y < H // 2
            if upper:
                px.append((top, 0, 0) if left else (0, top, 0))
            else:
                px.append((mid, mid, mid) if left else (top, top, top))
    return px


def s15(v: float) -> bytes:
    return struct.pack('>i', round(v * 65536))


def icc_display_p3() -> bytes:
    """A minimal ICC v4 matrix/TRC profile: Display P3 primaries (D50-adapted), sRGB curve."""
    # Display P3's RGB -> XYZ D50 columns, as in Apple's "Display P3" profile.
    r, g, b = (0.515102, 0.241196, -0.00105), (0.291965, 0.692245, 0.041885), (0.157153, 0.066561, 0.784378)
    xyz = lambda v: b'XYZ \0\0\0\0' + b''.join(s15(c) for c in v)
    para = b'para\0\0\0\0' + struct.pack('>HH', 3, 0) + b''.join(s15(c) for c in (2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045))
    desc = 'Test Display P3'.encode('utf-16-be')
    mluc = b'mluc\0\0\0\0' + struct.pack('>II', 1, 12) + b'enUS' + struct.pack('>II', len(desc), 28) + desc
    tags = [(b'desc', mluc), (b'wtpt', xyz((0.9642, 1.0, 0.8249))), (b'rXYZ', xyz(r)), (b'gXYZ', xyz(g)), (b'bXYZ', xyz(b)), (b'rTRC', para), (b'gTRC', para), (b'bTRC', para)]
    offset = 128 + 4 + 12 * len(tags)
    table, data = b'', b''
    for sig, body in tags:
        body += b'\0' * (-len(body) % 4)
        table += sig + struct.pack('>II', offset + len(data), len(body))
        data += body
    size = offset + len(data)
    header = struct.pack('>I', size) + b'\0\0\0\0' + struct.pack('>I', 0x04400000) + b'mntrRGB XYZ ' + b'\0' * 12 + b'acsp' + b'\0' * 24 + s15(0.9642) + s15(1.0) + s15(0.8249)
    header += b'\0' * (128 - len(header))
    return header + struct.pack('>I', len(tags)) + table + data


def gradient(w: int, h: int):
    return [((x * 255) // (w - 1), (y * 255) // (h - 1), ((x + 2 * y) * 7) % 256) for y in range(h) for x in range(w)]


def exif_orientation(n: int) -> bytes:
    from PIL import Image

    e = Image.Exif()
    e[0x0112] = n
    return e.tobytes()


def save(name: str, px, bits: int, size=(W, H), **kw):
    mode = 'RGB' if bits == 8 else 'RGB;16'
    if bits == 8:
        raw = bytes(c for p in px for c in p)
    else:
        raw = b''.join(struct.pack('<H', c << (16 - bits)) for p in px for c in p)
    img = pillow_heif.from_bytes(mode, size, raw)
    img.save(HERE / name, quality=-1, chroma=444, **kw)
    print('wrote', name, (HERE / name).stat().st_size, 'bytes')


pillow_heif.options.SAVE_NCLX_PROFILE = True
save('p3-icc-8bit.heic', patches(255, 128), 8, icc_profile=icc_display_p3(), save_nclx_profile=False)
# YCbCr with the BT.601 matrix (6): libheif 1.23 writes BT.2020-matrix (9) files with BT.601 weights
# and reads them back the same way, which a device decoder wouldn't.
save('bt2020-nclx-10bit.heic', patches(1023, 512), 10, color_primaries=9, transfer_characteristics=13, matrix_coefficients=6, full_range_flag=1)
save('srgb-nclx-8bit.heic', patches(255, 128), 8, color_primaries=1, transfer_characteristics=13, matrix_coefficients=6, full_range_flag=1)
save('pq-nclx-10bit.heic', patches(1023, 512), 10, color_primaries=9, transfer_characteristics=16, matrix_coefficients=6, full_range_flag=1)
save('orient2-8bit.heic', gradient(40, 24), 8, (40, 24), exif=exif_orientation(2))
save('orient5-8bit.heic', gradient(40, 24), 8, (40, 24), exif=exif_orientation(5))
save('grid-orient6-8bit.heic', gradient(80, 56), 8, (80, 56), exif=exif_orientation(6), tile_size=32)
