"""Writes __tests__/fixtures/qr/vectors.json: QR codes made by an independent encoder (the `qrcode` package) for the addresses the Studio's own encoder
(lib/deploy/share/qr.ts) is held to. Run once, and again only if the cases change:

    python scripts/make-qr-fixtures.py            (needs `pip install qrcode`)

(segno was tried first and is not used: in byte mode it adds a stray all-zero codeword before the pad codewords, which decodes but is not what ISO/IEC 18004 writes.)

Each case is the text, the version and mask the package chose at level M in one byte-mode segment, and the matrix as rows of 0 and 1. The cases cover every version from 1 to 10 (the version-7-and-up
version information, the alignment patterns, blocks of two sizes), text beyond ASCII, and every one of the eight masks on one address.
"""
import json
import os

import qrcode
from qrcode import constants

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "__tests__", "fixtures", "qr")


def rows(matrix):
    return ["".join("1" if cell else "0" for cell in row) for row in matrix]


def make(text, version, mask):
    qr = qrcode.QRCode(version=version, error_correction=constants.ERROR_CORRECT_M, box_size=1, border=0, mask_pattern=mask)
    qr.add_data(text.encode("utf-8"), optimize=0)  # one byte-mode segment, the way the Studio's encoder writes it
    qr.make(fit=version is None)
    return qr


def mask_of(matrix):
    """The mask a finished matrix was made with, read from its format information (the package does not keep the mask it chose)."""
    cells = [(8, 0), (8, 1), (8, 2), (8, 3), (8, 4), (8, 5), (8, 7), (8, 8), (7, 8), (5, 8), (4, 8), (3, 8), (2, 8), (1, 8), (0, 8)]
    bits = 0
    for r, c in cells:
        bits = (bits << 1) | (1 if matrix[r][c] else 0)
    return ((bits ^ 0x5412) >> 10) & 7


def case(text, mask=None):
    qr = make(text, None, mask)
    matrix = qr.get_matrix()
    used = mask_of(matrix)
    assert mask is None or used == mask
    return {"text": text, "version": qr.version, "mask": used, "forcedMask": mask, "rows": rows(matrix)}


def sized(prefix, length):
    return (prefix + "x" * length)[:length]


texts = [
    "https://a.io",
    "https://huggingface.co/spaces/someone/iris-classifier",
    "https://someone.github.io/my-model-page/",
    "https://huggingface.co/spaces/someone-with-a-long-name/a-model-page-with-a-long-name-too",
    "hello, world",
    "Café ☕ — naïve résumé",
    sized("https://example.com/", 17),   # version 1 at its limit
    sized("https://example.com/", 18),   # just over it: version 2
    sized("https://example.com/", 32),   # version 2 at its limit
    sized("https://example.com/", 53),   # version 3
    sized("https://example.com/", 78),   # version 4
    sized("https://example.com/", 106),  # version 5
    sized("https://example.com/", 134),  # version 6
    sized("https://example.com/", 154),  # version 7
    sized("https://example.com/", 192),  # version 8
    sized("https://example.com/", 230),  # version 9 (blocks of 36 and 37)
]
# versions 8, 9 and 10 take longer texts than the lengths above (a data capacity of 154, 182 and 216 codewords); pick lengths that land in each
texts = [t for t in texts if len(t.encode("utf-8")) <= 213]
more = []
for length in (120, 150, 180, 200, 213):
    more.append(sized("https://example.org/path/", length))
cases = [case(t) for t in texts + more]
for mask in range(8):
    cases.append(case("https://huggingface.co/spaces/someone/iris-classifier", mask))

versions = sorted({c["version"] for c in cases})
os.makedirs(ROOT, exist_ok=True)
with open(os.path.join(ROOT, "vectors.json"), "w", encoding="utf-8") as handle:
    json.dump({"generator": "qrcode %s, level M, byte mode" % getattr(qrcode, "__version__", "?"), "versions": versions, "cases": cases}, handle)
print("wrote %d cases, versions %s" % (len(cases), versions))
