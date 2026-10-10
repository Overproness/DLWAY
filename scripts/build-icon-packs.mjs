// Builds the Explorer's file icon packs: public/icon-packs/<pack>.json.
//
// The packs are VS Code file icon themes, all MIT-licensed, taken from Open VSX at a pinned version:
//   Material Icon Theme   PKief/material-icon-theme
//   Catppuccin Icons      Catppuccin/catppuccin-vsc-icons   (Mocha for dark themes, Latte for light)
//   Symbols               miguelsolorio/symbols
//
// Each is thousands of files, most for tools this Studio will never see, so a pack here is one JSON
// file holding a subset: the icons that the SAMPLE_FILES and SAMPLE_FOLDERS below resolve to, every
// other name or extension the theme gives those same icons, and the SVGs themselves. A file type
// that is not covered shows the pack's plain file icon — add a sample for it and run this again.
//
//   node scripts/build-icon-packs.mjs                 download, unpack, build
//   node scripts/build-icon-packs.mjs --src <dir>     build from <dir>/<pack>/extension (already unpacked)
//
// Each pack's licence text travels inside its JSON, and public/icon-packs/NOTICE.md lists them.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'public', 'icon-packs');

const SOURCES = {
  material: { extension: 'PKief/material-icon-theme', version: '5.39.0', homepage: 'https://github.com/material-extensions/vscode-material-icon-theme' },
  catppuccin: { extension: 'Catppuccin/catppuccin-vsc-icons', version: '1.26.0', homepage: 'https://github.com/catppuccin/vscode-icons' },
  symbols: { extension: 'miguelsolorio/symbols', version: '0.0.26', homepage: 'https://github.com/miguelsolorio/vscode-symbols' },
};

/** One output file each. Catppuccin draws every icon once per flavour, so its two flavours are two files. */
const PACKS = [
  { file: 'material', source: 'material', name: 'Material Icon Theme', theme: 'dist/material-icons.json' },
  { file: 'catppuccin-mocha', source: 'catppuccin', name: 'Catppuccin Icons (Mocha)', theme: 'dist/mocha/theme.json' },
  { file: 'catppuccin-latte', source: 'catppuccin', name: 'Catppuccin Icons (Latte)', theme: 'dist/latte/theme.json' },
  { file: 'symbols', source: 'symbols', name: 'Symbols', theme: 'src/symbol-icon-theme.modified.json' },
];

// What a machine-learning, data and web workspace holds. Names only matter for what they resolve to.
const SAMPLE_FILES = `
main.js a.mjs a.cjs a.jsx a.ts a.tsx a.d.ts a.mts a.vue a.svelte a.astro a.html a.htm a.css a.scss a.sass a.less a.styl
a.json a.jsonc a.json5 a.jsonl a.ndjson a.geojson a.js.map a.wasm a.graphql a.gql a.mdx a.pug a.hbs a.ejs
a.test.js a.test.ts a.test.tsx a.spec.js a.spec.ts a.stories.tsx a.e2e.ts
a.py a.pyi a.pyc a.pyx a.ipynb requirements.txt pyproject.toml setup.py setup.cfg Pipfile poetry.lock uv.lock environment.yml
tox.ini pytest.ini .python-version manage.py a.r a.rmd a.jl a.m a.mat a.sas
a.csv a.tsv a.xlsx a.xls a.parquet a.arrow a.feather a.avro a.db a.sqlite a.sqlite3 a.sql a.h5 a.hdf5 a.npy a.npz
a.pkl a.pickle a.pt a.pth a.onnx a.safetensors a.tflite a.pb a.ckpt a.bin a.dat a.xml a.yaml a.yml a.toml a.ini
a.cfg a.conf a.properties a.env .env .env.local .env.example a.proto a.dvc dvc.yaml
README.md a.md a.markdown a.rst a.txt a.pdf a.tex a.bib a.doc a.docx a.ppt a.pptx a.odt a.rtf a.log
LICENSE LICENSE.md CHANGELOG.md CONTRIBUTING.md AUTHORS TODO.md CITATION.cff CODE_OF_CONDUCT.md SECURITY.md AGENTS.md CLAUDE.md
a.png a.jpg a.jpeg a.gif a.webp a.svg a.ico a.bmp a.tiff a.avif a.mp4 a.mov a.webm a.mp3 a.wav a.flac
a.ttf a.otf a.woff a.woff2 a.psd a.ai a.fig a.glb a.gltf a.obj a.stl a.drawio a.mmd
a.zip a.tar a.gz a.tgz a.7z a.rar a.jar a.exe a.dll a.so a.dmg a.iso
a.c a.h a.cpp a.cc a.hpp a.cs a.java a.class a.kt a.go go.mod go.sum a.rs Cargo.toml Cargo.lock a.rb Gemfile a.php
a.swift a.dart a.lua a.pl a.scala a.hs a.ex a.exs a.erl a.clj a.fs a.vb a.zig a.nim a.sol a.asm a.f90 a.cu a.glsl a.wgsl
a.sh a.bash a.zsh a.fish a.ps1 a.bat a.cmd a.awk a.vim a.groovy a.gradle a.tf a.hcl a.nix a.ml a.elm a.coffee
package.json package-lock.json yarn.lock pnpm-lock.yaml bun.lockb .npmrc .nvmrc tsconfig.json jsconfig.json
.eslintrc .eslintrc.json eslint.config.js eslint.config.mjs .prettierrc prettier.config.js .editorconfig
.gitignore .gitattributes .gitmodules .gitkeep Dockerfile docker-compose.yml compose.yaml .dockerignore Makefile CMakeLists.txt
vite.config.ts vite.config.js webpack.config.js rollup.config.js next.config.js next.config.ts next.config.mjs nuxt.config.ts
tailwind.config.js tailwind.config.ts postcss.config.js postcss.config.mjs babel.config.js .babelrc jest.config.js
vitest.config.ts playwright.config.ts cypress.config.ts .travis.yml .gitlab-ci.yml Jenkinsfile netlify.toml vercel.json
firebase.json nodemon.json .browserslistrc renovate.json turbo.json nx.json lerna.json svelte.config.js astro.config.mjs
angular.json Procfile .prettierignore .eslintignore robots.txt favicon.ico a.http openapi.yaml swagger.json .htaccess nginx.conf
a.key a.pem a.crt a.cert a.lock a.patch a.diff a.code-workspace settings.json a.snap schema.prisma a.prisma a.tfvars
`.split(/\s+/).filter(Boolean);

const SAMPLE_FOLDERS = `
src source lib libs dist build out target bin obj node_modules .git .github .vscode .idea public static assets images img
icons fonts styles css scss components pages app views layouts routes router api server client services controllers models
model middleware hooks utils helpers tools scripts config configs settings constants types typings interfaces store stores
state redux context providers test tests __tests__ spec e2e cypress coverage mocks __mocks__ fixtures docs doc documentation
examples samples demo data dataset datasets database db migrations sql prisma notebooks experiments checkpoints logs log
tmp temp cache .cache vendor packages modules plugins extensions core common shared features functions lambda serverless
docker kubernetes k8s terraform infra ci .husky .circleci workflows venv .venv env __pycache__ python java android ios mobile
desktop web website templates template themes theme i18n locales lang content posts blog admin auth security private keys
download downloads upload uploads backup archive resources res include generated .next .nuxt .svelte-kit .output .turbo
.yarn .storybook stories storybook benchmark benchmarks proto graphql queries schemas schema entities dto jobs tasks workers
queue events messages mail emails notifications animations audio video videos media svg pdf json wasm rust c cpp
src-tauri electron firebase supabase netlify vercel aws azure gcp pipelines pipeline research papers reports results output
outputs artifacts releases plans design ui
`.split(/\s+/).filter(Boolean);

// A theme may name an icon for a language instead of for its extensions; VS Code knows which
// extensions a language has, a JSON file does not. These are baked into the pack's extension table.
const EXTENSION_LANGUAGE = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascriptreact', ts: 'typescript', mts: 'typescript', cts: 'typescript',
  tsx: 'typescriptreact', py: 'python', pyw: 'python', pyi: 'python', ipynb: 'jupyter', json: 'json', jsonc: 'jsonc', json5: 'json5',
  jsonl: 'jsonl', md: 'markdown', markdown: 'markdown', mdx: 'mdx', html: 'html', htm: 'html', css: 'css', scss: 'scss', sass: 'sass',
  less: 'less', styl: 'stylus', yaml: 'yaml', yml: 'yaml', toml: 'toml', xml: 'xml', svg: 'svg', sh: 'shellscript', bash: 'shellscript',
  zsh: 'shellscript', fish: 'shellscript', ps1: 'powershell', bat: 'bat', cmd: 'bat', sql: 'sql', c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp',
  cxx: 'cpp', hpp: 'cpp', cs: 'csharp', java: 'java', kt: 'kotlin', go: 'go', rs: 'rust', rb: 'ruby', php: 'php', swift: 'swift',
  r: 'r', jl: 'julia', lua: 'lua', pl: 'perl', dart: 'dart', scala: 'scala', hs: 'haskell', ex: 'elixir', exs: 'elixir', erl: 'erlang',
  clj: 'clojure', fs: 'fsharp', vb: 'vb', tex: 'latex', bib: 'bibtex', ini: 'ini', properties: 'properties', txt: 'plaintext', log: 'log',
  diff: 'diff', patch: 'diff', vue: 'vue', svelte: 'svelte', graphql: 'graphql', gql: 'graphql', proto: 'proto', csv: 'csv', tsv: 'tsv',
  pdf: 'pdf', tf: 'terraform', hcl: 'hcl', nix: 'nix', coffee: 'coffeescript', groovy: 'groovy', m: 'matlab', sas: 'sas', glsl: 'glsl',
  wgsl: 'wgsl', pug: 'pug', hbs: 'handlebars', sol: 'solidity', nim: 'nim', elm: 'elm', awk: 'awk', vim: 'viml',
};
const FILENAME_LANGUAGE = {
  dockerfile: 'dockerfile', makefile: 'makefile', 'requirements.txt': 'pip-requirements', '.gitignore': 'ignore', '.dockerignore': 'ignore',
  '.gitattributes': 'git', '.gitmodules': 'git', '.editorconfig': 'editorconfig', 'docker-compose.yml': 'dockercompose',
  'docker-compose.yaml': 'dockercompose', 'compose.yaml': 'dockercompose', 'compose.yml': 'dockercompose',
};

// ─── Getting the extensions ──────────────────────────────────────────────────────────────────────

function unpack(archive, into) {
  mkdirSync(into, { recursive: true });
  // A .vsix is a zip. unzip where there is one; the tar that ships with Windows and macOS reads zips too.
  try {
    execFileSync('unzip', ['-q', '-o', archive, '-d', into], { stdio: 'ignore' });
  } catch {
    execFileSync('tar', ['-xf', archive, '-C', into], { stdio: 'ignore' });
  }
}

async function fetchSources() {
  const dir = mkdtempSync(join(tmpdir(), 'dlway-icon-packs-'));
  for (const [id, source] of Object.entries(SOURCES)) {
    const [namespace, name] = source.extension.split('/');
    const url = `https://open-vsx.org/api/${namespace}/${name}/${source.version}/file/${namespace}.${name}-${source.version}.vsix`;
    process.stdout.write(`· ${source.extension} ${source.version} … `);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url} answered ${response.status}`);
    const archive = join(dir, `${id}.zip`);
    writeFileSync(archive, Buffer.from(await response.arrayBuffer()));
    unpack(archive, join(dir, id));
    console.log('unpacked');
  }
  return dir;
}

// ─── Reading a theme the way VS Code does ────────────────────────────────────────────────────────

/** The part of a theme a lookup reads: the theme itself, or its `light` section. */
function iconForFile(section, name, languages = true) {
  const lower = name.toLowerCase();
  if (section.fileNames?.[lower]) return section.fileNames[lower];
  // The longest extension wins: "d.ts" before "ts".
  for (let dot = lower.indexOf('.'); dot !== -1; dot = lower.indexOf('.', dot + 1)) {
    const icon = section.fileExtensions?.[lower.slice(dot + 1)];
    if (icon) return icon;
  }
  if (!languages) return undefined;
  const language = FILENAME_LANGUAGE[lower] ?? EXTENSION_LANGUAGE[lower.slice(lower.lastIndexOf('.') + 1)];
  return language ? section.languageIds?.[language] : undefined;
}

/** `.name`, `_name` and `__name__` are the same folder to a theme; only `name` is kept, and the Explorer strips the decoration. */
function plainFolderName(name) {
  const wrapped = /^__(.+)__$/.exec(name);
  if (wrapped) return wrapped[1];
  return name.replace(/^[._]/, '');
}

function minify(svg) {
  return svg
    .replace(/<\?xml[\s\S]*?\?>/g, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/>\s+</g, '><')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function buildPack(pack, sourceDir) {
  const source = SOURCES[pack.source];
  const extensionDir = join(sourceDir, pack.source, 'extension');
  const themePath = join(extensionDir, pack.theme);
  const theme = JSON.parse(readFileSync(themePath, 'utf8'));
  const light = theme.light ?? {};

  // 1. The icons the samples resolve to.
  const kept = new Set([theme.file, theme.folder, theme.folderExpanded].filter(Boolean));
  for (const name of SAMPLE_FILES) {
    const icon = iconForFile(theme, name);
    if (icon) kept.add(icon);
  }
  const folderOpenOf = (name) => theme.folderNamesExpanded?.[name];
  for (const name of SAMPLE_FOLDERS) {
    const icon = theme.folderNames?.[name.toLowerCase()];
    if (icon) kept.add(icon);
  }

  // 2. Everything the theme gives those icons.
  const keepAll = (map) => Object.fromEntries(Object.entries(map ?? {}).filter(([, icon]) => kept.has(icon)).sort(([a], [b]) => a.localeCompare(b)));
  const fileNames = keepAll(theme.fileNames);
  const fileExtensions = keepAll(theme.fileExtensions);
  for (const [extension, language] of Object.entries(EXTENSION_LANGUAGE)) {
    const icon = theme.languageIds?.[language];
    if (icon && kept.has(icon) && !theme.fileExtensions?.[extension]) fileExtensions[extension] = icon;
  }
  for (const [name, language] of Object.entries(FILENAME_LANGUAGE)) {
    const icon = theme.languageIds?.[language];
    if (icon && kept.has(icon) && !theme.fileNames?.[name]) fileNames[name] = icon;
  }
  const folderNames = {};
  const folderNamesOpen = {};
  for (const [name, icon] of Object.entries(theme.folderNames ?? {})) {
    if (!kept.has(icon)) continue;
    const plain = plainFolderName(name);
    // A decorated spelling of a name that is already there with the same icon adds nothing.
    if (plain !== name && theme.folderNames[plain] === icon) continue;
    folderNames[name] = icon;
    const open = folderOpenOf(name);
    if (open && open !== icon) folderNamesOpen[name] = open;
  }

  // 3. What a light theme swaps: only for what was kept.
  const lightOut = { fileNames: {}, fileExtensions: {}, folderNames: {}, folderNamesOpen: {} };
  for (const name of Object.keys(fileNames)) if (light.fileNames?.[name]) lightOut.fileNames[name] = light.fileNames[name];
  for (const extension of Object.keys(fileExtensions)) {
    const icon = light.fileExtensions?.[extension] ?? (theme.fileExtensions?.[extension] ? undefined : light.languageIds?.[EXTENSION_LANGUAGE[extension]]);
    if (icon) lightOut.fileExtensions[extension] = icon;
  }
  for (const name of Object.keys(folderNames)) {
    if (light.folderNames?.[name]) lightOut.folderNames[name] = light.folderNames[name];
    if (light.folderNamesExpanded?.[name]) lightOut.folderNamesOpen[name] = light.folderNamesExpanded[name];
  }
  const lightDefaults = { file: light.file, folder: light.folder, folderOpen: light.folderExpanded };
  const hasLight = Object.values(lightOut).some((map) => Object.keys(map).length > 0) || Object.values(lightDefaults).some(Boolean);

  // 4. The drawings.
  const used = new Set([theme.file, theme.folder, theme.folderExpanded, ...Object.values(fileNames), ...Object.values(fileExtensions), ...Object.values(folderNames), ...Object.values(folderNamesOpen)].filter(Boolean));
  if (hasLight) for (const map of Object.values(lightOut)) for (const icon of Object.values(map)) used.add(icon);
  for (const icon of Object.values(lightDefaults)) if (icon) used.add(icon);
  const icons = {};
  for (const name of [...used].sort()) {
    const definition = theme.iconDefinitions?.[name];
    if (!definition?.iconPath) continue;
    const file = resolve(dirname(themePath), definition.iconPath);
    if (!existsSync(file) || !file.toLowerCase().endsWith('.svg')) continue;
    icons[name] = minify(readFileSync(file, 'utf8'));
  }
  // An association whose drawing is missing would show nothing: drop it.
  const drawn = (map) => Object.fromEntries(Object.entries(map).filter(([, icon]) => icons[icon]));

  const licenceFile = ['LICENSE.txt', 'LICENSE', 'LICENSE.md'].map((name) => join(extensionDir, name)).find(existsSync);
  const out = {
    name: pack.name,
    version: source.version,
    source: source.homepage,
    license: 'MIT',
    licenseText: licenceFile ? readFileSync(licenceFile, 'utf8').replace(/\r\n/g, '\n').trim() : '',
    file: theme.file,
    folder: theme.folder,
    folderOpen: theme.folderExpanded ?? theme.folder,
    fileNames: drawn(fileNames),
    fileExtensions: drawn(fileExtensions),
    folderNames: drawn(folderNames),
    folderNamesOpen: drawn(folderNamesOpen),
    ...(hasLight
      ? {
          light: {
            ...Object.fromEntries(Object.entries(lightDefaults).filter(([, icon]) => icon && icons[icon])),
            fileNames: drawn(lightOut.fileNames),
            fileExtensions: drawn(lightOut.fileExtensions),
            folderNames: drawn(lightOut.folderNames),
            folderNamesOpen: drawn(lightOut.folderNamesOpen),
          },
        }
      : {}),
    icons,
  };
  const json = JSON.stringify(out);
  writeFileSync(join(OUT, `${pack.file}.json`), json);
  const count = (map) => Object.keys(map).length;
  console.log(
    `${pack.file.padEnd(18)} ${String(count(icons)).padStart(4)} icons · ${count(out.fileExtensions)} extensions · ${count(out.fileNames)} file names · ${count(out.folderNames)} folders · ${(json.length / 1024).toFixed(0)} KB (${(gzipSync(json).length / 1024).toFixed(0)} KB gzipped)`,
  );
  return out;
}

// ─── Run ─────────────────────────────────────────────────────────────────────────────────────────

const srcFlag = process.argv.indexOf('--src');
const sourceDir = srcFlag !== -1 ? resolve(process.argv[srcFlag + 1]) : await fetchSources();
mkdirSync(OUT, { recursive: true });
const built = PACKS.map((pack) => ({ pack, out: buildPack(pack, sourceDir) }));

const notice = [
  '# File icon packs',
  '',
  'The JSON files in this folder are subsets of VS Code file icon themes, built by `scripts/build-icon-packs.mjs`.',
  'They are the work of their authors and are used under the MIT licence; each file carries the full licence text in its `licenseText` field.',
  '',
  ...Object.entries(SOURCES).flatMap(([id, source]) => {
    const files = built.filter(({ pack }) => pack.source === id);
    const copyright = (files[0]?.out.licenseText.match(/^Copyright.*$/gm) ?? []).join('; ');
    return [`- **${files.map(({ pack }) => pack.name).join(', ')}** — \`${files.map(({ pack }) => `${pack.file}.json`).join('`, `')}\` — ${source.extension} ${source.version}, MIT. ${copyright}. ${source.homepage}`];
  }),
  '',
].join('\n');
writeFileSync(join(OUT, 'NOTICE.md'), notice);
console.log(`Wrote ${built.length} packs and NOTICE.md to ${OUT}`);
