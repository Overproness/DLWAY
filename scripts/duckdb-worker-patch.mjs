// Patches the self-hosted DuckDB-WASM worker so reading a remote file by "signed link" only downloads
// the byte ranges a query needs, instead of the whole file.
//
// The bug (duckdb-wasm issue #2228, open, present from 1.30.0): to learn a remote file's size the worker
// sends `GET` with `Range: bytes=0-0` and then reads `Content-Length` — which for that one-byte answer is
// "1" — and splits it on "/" as if it were `Content-Range` ("bytes 0-0/12345"). The size is never found,
// so the worker falls back to a `HEAD` request. A link signed for GET (an S3 / R2 / GCS presigned URL, a
// Hugging Face CDN link) refuses HEAD, and the worker then downloads the entire file.
//
// The fix reads `Content-Range` for the size and keeps `Content-Length` for the "is this really a
// one-byte answer" check. The server must list Content-Range in Access-Control-Expose-Headers, which
// lib/objectStore/corsHelp.ts's rule does.
//
// The worker is minified, so the patch is anchored on the shape of the code (variable names captured, not
// assumed) and FAILS LOUDLY when that shape isn't found: after a DuckDB upgrade either the bug is fixed
// upstream (drop this patch) or the shape moved (update the pattern). It never ships silently unpatched.

export const WORKER_PATCH_VERSION = 1;

// let h=null;try{h=m.getResponseHeader("Content-Length")}catch(S){console.warn("Failed to get Content-Length on request")}let v=h==null?void 0:h.split("/")[1],g=h,
const BROKEN_SIZE_PROBE =
  /let (\w+)=null;try\{\1=(\w+)\.getResponseHeader\("Content-Length"\)\}catch\((\w+)\)\{console\.warn\("Failed to get Content-Length on request"\)\}let (\w+)=\1==null\?void 0:\1\.split\("\/"\)\[1\],(\w+)=\1,/;

// The same statement after the fix has `Content-Range` in it; used to tell "already patched" from "shape moved".
const FIXED_MARKER = 'getResponseHeader("Content-Range")';

export function patchDuckDbWorker(source) {
  if (source.includes(FIXED_MARKER) && !BROKEN_SIZE_PROBE.test(source)) {
    // Upstream already reads Content-Range: nothing to patch.
    return { source, patched: false, reason: "already reads Content-Range" };
  }
  const matches = source.match(new RegExp(BROKEN_SIZE_PROBE.source, "g")) ?? [];
  if (matches.length !== 1) {
    throw new Error(
      `[duckdb] worker patch: expected exactly one size probe reading Content-Length, found ${matches.length}. ` +
        "The DuckDB-WASM worker changed: check whether duckdb-wasm issue #2228 is fixed upstream, then update or drop scripts/duckdb-worker-patch.mjs.",
    );
  }
  const patched = source.replace(
    BROKEN_SIZE_PROBE,
    (_all, len, xhr, err, size, hdr) =>
      `let ${len}=null,__cr=null;try{${len}=${xhr}.getResponseHeader("Content-Length");__cr=${xhr}.getResponseHeader("Content-Range")}catch(${err}){console.warn("Failed to get Content-Length on request")}` +
      `let ${size}=__cr==null?void 0:__cr.split("/")[1],${hdr}=${len},`,
  );
  return { source: patched, patched: true, reason: "size now read from Content-Range" };
}
