// The single-file web app: the page, the runtime and the model in one HTML file. It is the one form that works when it is
// double-clicked from disk or attached to an email, at the price of the model being a third larger (base64) and not cached
// on its own. Meant for small models; the folder is the form for everything else.

import { TFJS_INTEGRITY, TFJS_URL } from "../pins";
import { decodeText, type BundleFile } from "../bundle/files";
import { escapeHtml, embedJson, embedScript } from "./html";
import { RUNTIME_PATH } from "./webApp";

/** Above this, a single file is a poor idea and the Studio says so. */
export const SINGLE_FILE_ADVISED_BYTES = 8 * 1024 * 1024;

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** The bundle's files, less the page and the runtime (which the file carries as code), as one HTML file. */
export function singleFileHtml(name: string, files: BundleFile[]): string {
  const runtime = files.find((f) => f.path === RUNTIME_PATH);
  if (!runtime) throw new Error("The bundle has no runtime to put in the page.");
  const text: Record<string, string> = {};
  const binary: Record<string, string> = {};
  for (const file of files) {
    if (file.path === RUNTIME_PATH || file.path === "index.html" || file.path === "README.md") continue;
    if (file.contentType === "application/json") text[file.path] = decodeText(file);
    else binary[file.path] = base64(file.bytes);
  }
  return [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(name)}</title>`,
    `<script src="${TFJS_URL}" integrity="${TFJS_INTEGRITY}" crossorigin="anonymous"></script>`,
    "<script>",
    embedScript(decodeText(runtime)),
    "</script>",
    "</head>",
    "<body>",
    '<div id="app"></div>',
    "<script>",
    `var files = ${embedJson(text)};`,
    `var binary = ${embedJson(binary)};`,
    "Object.keys(binary).forEach(function(path) { files[path] = DLWAY.bytesFromBase64(binary[path]); });",
    "DLWAY.mountApp(document.getElementById('app'), { files: files });",
    "</script>",
    "</body>",
    "</html>",
    "",
  ].join("\n");
}
