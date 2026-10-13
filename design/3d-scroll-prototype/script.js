/* ==================================================================
   DLWΛY — "The Forward Pass"

   One fixed WebGL corridor. Scrolling flies the camera forward through
   it: past a portal, through a cloud of raw data, into a structured
   lattice, through the layers of a network, into the training core,
   and out the far side into deployment endpoints.

   Chapters are pinned with native `position: sticky` (no scroll
   library) and the camera position is a pure function of scroll, with
   a damped follow so it feels weighted rather than glued.
   ================================================================== */

(function () {
  "use strict";

  var root = document.documentElement;
  var reduceMotion = root.classList.contains("reduce-motion");

  /* ---------------- math helpers ---------------- */

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smoothstep(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }

  /** Park–Miller PRNG so every layout is identical across reloads. */
  function makeRng(seed) {
    var s = seed % 2147483647;
    if (s <= 0) s += 2147483646;
    return function () {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };
  }

  /* ---------------- palettes ----------------
     Mirrors the token values in app/globals.css. Additive blending is
     dark-only: on a white page it blows every glow out to pure white,
     so light mode composites normally at lower opacity instead. */

  var PALETTES = {
    dark: {
      bg: "hsl(240, 10%, 4%)",
      primary: "hsl(252, 92%, 70%)",
      accent: "hsl(292, 84%, 70%)",
      dim: "hsl(240, 8%, 34%)",
      additive: true,
      fogNear: 14,
      fogFar: 84,
      op: { dust: 0.5, edge: 0.3, frame: 0.28, halo: 0.5, pulse: 0.95, ring: 0.55, orbit: 0.6 },
      emissive: 0.75,
      hemiSky: 0xffffff, hemiGround: 0x0a0a12, hemi: 0.6,
      key: 1.25, fill: 0.5
    },
    light: {
      bg: "hsl(0, 0%, 100%)",
      primary: "hsl(252, 78%, 56%)",
      accent: "hsl(292, 70%, 52%)",
      dim: "hsl(240, 8%, 72%)",
      additive: false,
      fogNear: 16,
      fogFar: 92,
      op: { dust: 0.34, edge: 0.22, frame: 0.2, halo: 0.22, pulse: 0.85, ring: 0.4, orbit: 0.45 },
      emissive: 0.16,
      hemiSky: 0xffffff, hemiGround: 0xc9c9d6, hemi: 1.15,
      key: 1.0, fill: 0.3
    }
  };

  /* ---------------- world layout ----------------
     One station per chapter, plus a final exit station. The camera is
     parked at station i while chapter i is being read, then travels to
     station i+1 as that chapter scrolls out. */

  var STATION_Z = [14, -18, -62, -96, -172, -206, -246];
  var STATION_X = [-1.6, -1.8, 2.0, -2.0, 2.2, -1.6, 0];
  var STATION_Y = [0.3, -0.5, 0.6, -0.6, 0.5, -0.3, 0];

  var LAYER_Z = [-100, -113, -126, -139, -150, -160];
  var LAYER_GRID = [[7, 5], [8, 6], [8, 6], [7, 5], [5, 4], [3, 3]];
  var LAYER_HW = [5.5, 5.5, 5.2, 4.6, 3.6, 2.4];
  var LAYER_HH = [3.6, 3.6, 3.4, 3.0, 2.4, 1.6];

  var CORE_Z = -186;
  var HUB_Z = -212;
  var ENDPOINT_Z = -226;

  var SEED = 20260819;

  /* ---------------- renderer ---------------- */

  var canvas = document.getElementById("scene");
  var renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas: canvas,
      antialias: true,
      alpha: true,
      // Straight (non-premultiplied) alpha so translucent glow composites
      // correctly over the real page background in both themes.
      premultipliedAlpha: false,
      powerPreference: "low-power"
    });
  } catch (e) {
    canvas.style.display = "none";
    return;
  }
  renderer.setClearColor(0x000000, 0);

  var scene = new THREE.Scene();
  var camera = new THREE.PerspectiveCamera(46, 1, 0.1, 260);
  scene.fog = new THREE.Fog(0x000000, 14, 84);

  var PRIMARY = new THREE.Color();
  var ACCENT = new THREE.Color();
  var DIM = new THREE.Color();
  var WHITE = new THREE.Color(1, 1, 1);
  var scratch = new THREE.Color();

  var hemi = new THREE.HemisphereLight(0xffffff, 0x0a0a12, 0.6);
  var keyLight = new THREE.DirectionalLight(0xffffff, 1.25);
  keyLight.position.set(4, 5, 6);
  var fillLight = new THREE.DirectionalLight(0xffffff, 0.5);
  fillLight.position.set(-5, -3, -4);
  scene.add(hemi, keyLight, fillLight);

  /* ---------------- theming registries ----------------
     Materials register the opacity key they read; geometry registers a
     repaint closure so colors can be recomputed when the theme flips. */

  var themedMats = [];
  var repaints = [];
  var nodeMaterials = [];

  function themeMat(mat, opKey, additiveCapable) {
    themedMats.push({ mat: mat, key: opKey, additive: additiveCapable !== false });
    return mat;
  }

  function rampColor(t, mix, out) {
    out = out || scratch;
    out.copy(PRIMARY).lerp(ACCENT, clamp(t, 0, 1));
    if (mix > 0) out.lerp(DIM, mix);
    return out;
  }

  /* ---------------- shared glow sprite ---------------- */

  var GLOW = (function () {
    var size = 128;
    var c = document.createElement("canvas");
    c.width = c.height = size;
    var ctx = c.getContext("2d");
    var g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.18, "rgba(255,255,255,0.82)");
    g.addColorStop(0.45, "rgba(255,255,255,0.2)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    var tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  })();

  /* ---------------- generic builders ---------------- */

  /** Points cloud. `items` = [{p: Vector3, t: number, mix: number}] */
  function buildPoints(items, size, opKey, useGlow) {
    var n = items.length;
    var pos = new Float32Array(n * 3);
    var col = new Float32Array(n * 3);
    var tv = new Float32Array(n);
    var mv = new Float32Array(n);
    for (var i = 0; i < n; i++) {
      pos[i * 3] = items[i].p.x;
      pos[i * 3 + 1] = items[i].p.y;
      pos[i * 3 + 2] = items[i].p.z;
      tv[i] = items[i].t;
      mv[i] = items[i].mix || 0;
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    var colAttr = new THREE.BufferAttribute(col, 3);
    geo.setAttribute("color", colAttr);

    var mat = themeMat(new THREE.PointsMaterial({
      size: size,
      map: useGlow === false ? null : GLOW,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      sizeAttenuation: true
    }), opKey);

    repaints.push(function () {
      for (var i = 0; i < n; i++) {
        var c = rampColor(tv[i], mv[i]);
        col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
      }
      colAttr.needsUpdate = true;
    });

    var obj = new THREE.Points(geo, mat);
    scene.add(obj);
    return obj;
  }

  /** Line set. `pairs` = [{a: Vector3, b: Vector3, ta, tb, mix}] */
  function buildLines(pairs, opKey) {
    var n = pairs.length;
    var pos = new Float32Array(n * 6);
    var col = new Float32Array(n * 6);
    var tv = new Float32Array(n * 2);
    var mv = new Float32Array(n * 2);
    for (var i = 0; i < n; i++) {
      var p = pairs[i];
      pos.set([p.a.x, p.a.y, p.a.z, p.b.x, p.b.y, p.b.z], i * 6);
      tv[i * 2] = p.ta; tv[i * 2 + 1] = p.tb;
      mv[i * 2] = p.mix || 0; mv[i * 2 + 1] = p.mix || 0;
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    var colAttr = new THREE.BufferAttribute(col, 3);
    geo.setAttribute("color", colAttr);

    var mat = themeMat(new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false
    }), opKey);

    repaints.push(function () {
      for (var i = 0; i < n * 2; i++) {
        var c = rampColor(tv[i], mv[i]);
        col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
      }
      colAttr.needsUpdate = true;
    });

    var obj = new THREE.LineSegments(geo, mat);
    scene.add(obj);
    return obj;
  }

  /** Lit instanced spheres. `items` = [{p: Vector3, t, mix, s}] */
  function buildNodes(items, radius) {
    var n = items.length;
    var geo = new THREE.IcosahedronGeometry(radius, 1);
    var mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.42,
      metalness: 0.1
    });
    nodeMaterials.push(mat);

    var mesh = new THREE.InstancedMesh(geo, mat, n);
    var dummy = new THREE.Object3D();
    for (var i = 0; i < n; i++) {
      dummy.position.copy(items[i].p);
      var s = items[i].s || 1;
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, rampColor(items[i].t, items[i].mix || 0));
    }

    repaints.push(function () {
      for (var i = 0; i < n; i++) {
        mesh.setColorAt(i, rampColor(items[i].t, items[i].mix || 0));
      }
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    });

    scene.add(mesh);
    return mesh;
  }

  function roundedRectPairs(hw, hh, r, z, t, seg) {
    var pts = [];
    var corners = [
      [hw - r, hh - r, 0],
      [-hw + r, hh - r, Math.PI / 2],
      [-hw + r, -hh + r, Math.PI],
      [hw - r, -hh + r, Math.PI * 1.5]
    ];
    for (var c = 0; c < 4; c++) {
      var cx = corners[c][0], cy = corners[c][1], a0 = corners[c][2];
      for (var i = 0; i <= seg; i++) {
        var a = a0 + (i / seg) * (Math.PI / 2);
        pts.push(new THREE.Vector3(cx + Math.cos(a) * r, cy + Math.sin(a) * r, z));
      }
    }
    var pairs = [];
    for (var j = 0; j < pts.length; j++) {
      pairs.push({ a: pts[j], b: pts[(j + 1) % pts.length], ta: t, tb: t, mix: 0.35 });
    }
    return pairs;
  }

  /* ==================================================================
     WORLD
     ================================================================== */

  var rng = makeRng(SEED);
  var pulseSegments = [];

  /* --- ambient dust: the thing that actually sells forward motion --- */
  (function buildDust() {
    var items = [];
    for (var i = 0; i < 1700; i++) {
      var a = rng() * Math.PI * 2;
      var r = 3 + rng() * 20;
      items.push({
        p: new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r * 0.62, 24 - rng() * 296),
        t: rng(),
        mix: 0.45 + rng() * 0.4
      });
    }
    buildPoints(items, 0.13, "dust");
  })();

  /* --- 00 portal: a helical tunnel of nodes you are about to enter --- */
  (function buildPortal() {
    var rings = 10, per = 18, radius = 3.7;
    var grid = [];
    for (var i = 0; i < rings; i++) {
      var z = 2 - i * 2.8;
      var twist = i * 0.16;
      var row = [];
      for (var j = 0; j < per; j++) {
        var a = twist + (j / per) * Math.PI * 2;
        row.push({
          p: new THREE.Vector3(Math.cos(a) * radius, Math.sin(a) * radius, z),
          t: i / (rings - 1),
          mix: 0,
          s: 0.85 + rng() * 0.5
        });
      }
      grid.push(row);
    }

    var flat = [];
    var pairs = [];
    for (var ri = 0; ri < rings; ri++) {
      for (var ci = 0; ci < per; ci++) {
        flat.push(grid[ri][ci]);
        pairs.push({
          a: grid[ri][ci].p, b: grid[ri][(ci + 1) % per].p,
          ta: grid[ri][ci].t, tb: grid[ri][ci].t, mix: 0.15
        });
        if (ri < rings - 1) {
          pairs.push({
            a: grid[ri][ci].p, b: grid[ri + 1][ci].p,
            ta: grid[ri][ci].t, tb: grid[ri + 1][ci].t, mix: 0.15
          });
        }
      }
    }
    buildLines(pairs, "edge");
    buildNodes(flat, 0.1);
    buildPoints(flat, 0.62, "halo");
  })();

  /* --- 01 raw data: unstructured, unlabeled, scattered --- */
  (function buildCloud() {
    var big = [], small = [];
    for (var i = 0; i < 1250; i++) {
      var a = rng() * Math.PI * 2;
      var r = 14 * Math.pow(rng(), 0.65);
      var item = {
        p: new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r * 0.72, -16 - rng() * 36),
        t: rng(),
        // Most points read as "unlabeled" grey; a minority carry brand color.
        mix: rng() < 0.42 ? 0 : 0.55 + rng() * 0.35
      };
      (i % 7 === 0 ? big : small).push(item);
    }
    buildPoints(small, 0.2, "dust");
    buildPoints(big, 0.5, "halo");
  })();

  /* --- 02 lattice: the same volume, now on a grid --- */
  (function buildLattice() {
    var cols = 6, rows = 4, slices = 8;
    var hw = 9, hh = 5, z0 = -56, z1 = -84;
    var nodes = [], grid = [];
    for (var s = 0; s < slices; s++) {
      var z = lerp(z0, z1, s / (slices - 1));
      var plane = [];
      for (var y = 0; y < rows; y++) {
        var line = [];
        for (var x = 0; x < cols; x++) {
          var lit = rng() < 0.18;
          var item = {
            p: new THREE.Vector3(
              lerp(-hw, hw, x / (cols - 1)),
              lerp(-hh, hh, y / (rows - 1)),
              z
            ),
            t: s / (slices - 1),
            mix: lit ? 0 : 0.72,
            s: lit ? 1.5 : 0.9
          };
          line.push(item);
          nodes.push(item);
        }
        plane.push(line);
      }
      grid.push(plane);
    }

    var pairs = [];
    for (var si = 0; si < slices; si++) {
      for (var yi = 0; yi < rows; yi++) {
        for (var xi = 0; xi < cols; xi++) {
          if (xi < cols - 1) pairs.push(link(grid[si][yi][xi], grid[si][yi][xi + 1]));
          if (yi < rows - 1) pairs.push(link(grid[si][yi][xi], grid[si][yi + 1][xi]));
        }
      }
    }
    function link(a, b) {
      return { a: a.p, b: b.p, ta: a.t, tb: b.t, mix: 0.6 };
    }

    buildLines(pairs, "edge");
    buildNodes(nodes, 0.09);
  })();

  /* --- 03 the network: six layers you physically fly through --- */
  (function buildStack() {
    var layers = [];
    var allNodes = [];

    for (var li = 0; li < LAYER_Z.length; li++) {
      var cols = LAYER_GRID[li][0], rows = LAYER_GRID[li][1];
      var hw = LAYER_HW[li], hh = LAYER_HH[li];
      var t = li / (LAYER_Z.length - 1);
      var layer = [];
      for (var y = 0; y < rows; y++) {
        for (var x = 0; x < cols; x++) {
          var item = {
            p: new THREE.Vector3(
              cols === 1 ? 0 : lerp(-hw, hw, x / (cols - 1)),
              rows === 1 ? 0 : lerp(-hh, hh, y / (rows - 1)),
              LAYER_Z[li] + (rng() - 0.5) * 0.5
            ),
            t: t,
            mix: 0,
            s: 0.9 + rng() * 0.45
          };
          layer.push(item);
          allNodes.push(item);
        }
      }
      layers.push(layer);
    }

    var pairs = [];
    for (var i = 0; i < layers.length - 1; i++) {
      var next = layers[i + 1];
      for (var n = 0; n < layers[i].length; n++) {
        for (var k = 0; k < 3; k++) {
          var target = next[Math.floor(rng() * next.length)];
          var seg = {
            a: layers[i][n].p, b: target.p,
            ta: layers[i][n].t, tb: target.t, mix: 0.1
          };
          pairs.push(seg);
          if (rng() < 0.05) pulseSegments.push(seg);
        }
      }
    }
    buildLines(pairs, "edge");

    var frames = [];
    for (var f = 0; f < LAYER_Z.length; f++) {
      frames = frames.concat(
        roundedRectPairs(LAYER_HW[f] + 0.85, LAYER_HH[f] + 0.85, 0.6, LAYER_Z[f], f / (LAYER_Z.length - 1), 5)
      );
    }
    buildLines(frames, "frame");

    buildNodes(allNodes, 0.13);
    buildPoints(allNodes, 0.7, "halo");
  })();

  /* --- 04 the training core --- */
  var coreGroup = new THREE.Group();
  var coreRings = [];
  var coreMesh, coreWire, coreHalo;
  (function buildCore() {
    coreGroup.position.set(0, 0, CORE_Z);
    scene.add(coreGroup);

    var geo = new THREE.IcosahedronGeometry(1.7, 1);
    var mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.3,
      metalness: 0.2,
      transparent: true,
      opacity: 0.9
    });
    nodeMaterials.push(mat);
    coreMesh = new THREE.Mesh(geo, mat);
    coreGroup.add(coreMesh);

    var wireMat = themeMat(new THREE.LineBasicMaterial({ transparent: true, depthWrite: false }), "ring");
    coreWire = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(2.05, 1)), wireMat);
    coreGroup.add(coreWire);
    repaints.push(function () { wireMat.color.copy(rampColor(0.35, 0)); });

    var axes = [
      [0, 0, 0], [Math.PI / 2.2, 0.4, 0], [0.5, Math.PI / 2.4, 0.9]
    ];
    for (var i = 0; i < 3; i++) {
      var rMat = themeMat(new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }), "ring");
      (function (m, tt) { repaints.push(function () { m.color.copy(rampColor(tt, 0)); }); })(rMat, 0.4 + i * 0.28);
      var ring = new THREE.Mesh(new THREE.TorusGeometry(3.0 + i * 1.25, 0.035, 6, 120), rMat);
      ring.rotation.set(axes[i][0], axes[i][1], axes[i][2]);
      ring.userData.spin = 0.18 - i * 0.055;
      coreRings.push(ring);
      coreGroup.add(ring);
    }

    var orbit = [];
    for (var o = 0; o < 90; o++) {
      var a = rng() * Math.PI * 2;
      var b = Math.acos(2 * rng() - 1);
      var rr = 2.4 + rng() * 3.8;
      orbit.push({
        p: new THREE.Vector3(
          rr * Math.sin(b) * Math.cos(a),
          rr * Math.sin(b) * Math.sin(a),
          rr * Math.cos(b) * 0.5
        ),
        t: 0.45 + rng() * 0.55,
        mix: 0
      });
    }
    var orbitPoints = buildPoints(orbit, 0.42, "orbit");
    scene.remove(orbitPoints);
    coreGroup.add(orbitPoints);
    coreGroup.userData.orbit = orbitPoints;

    var haloMat = themeMat(new THREE.PointsMaterial({
      size: 6,
      map: GLOW,
      transparent: true,
      depthWrite: false,
      sizeAttenuation: true
    }), "halo");
    repaints.push(function () { haloMat.color.copy(rampColor(0.5, 0)); });
    var haloGeo = new THREE.BufferGeometry();
    haloGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([0, 0, 0]), 3));
    coreHalo = new THREE.Points(haloGeo, haloMat);
    coreGroup.add(coreHalo);
  })();

  /* --- 05 deployment: one model fanning out to many destinations --- */
  (function buildDeploy() {
    var hub = { p: new THREE.Vector3(0, 0, HUB_Z), t: 0.55, mix: 0, s: 2.4 };
    var nodes = [hub];
    var pairs = [];
    var count = 9;

    for (var i = 0; i < count; i++) {
      var a = (i / count) * Math.PI * 2 + 0.2;
      var r = 8.5;
      var end = {
        p: new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r * 0.7, ENDPOINT_Z + (rng() - 0.5) * 6),
        t: 0.75 + rng() * 0.25,
        mix: 0,
        s: 1.7
      };
      nodes.push(end);
      var seg = { a: hub.p, b: end.p, ta: hub.t, tb: end.t, mix: 0.12 };
      pairs.push(seg);
      pulseSegments.push(seg);

      for (var s = 0; s < 3; s++) {
        var sat = {
          p: new THREE.Vector3(
            end.p.x + (rng() - 0.5) * 5,
            end.p.y + (rng() - 0.5) * 4,
            end.p.z - 6 - rng() * 8
          ),
          t: 0.85 + rng() * 0.15,
          mix: 0.25,
          s: 0.85
        };
        nodes.push(sat);
        pairs.push({ a: end.p, b: sat.p, ta: end.t, tb: sat.t, mix: 0.4 });
      }
    }

    buildLines(pairs, "edge");
    buildNodes(nodes, 0.16);
    buildPoints(nodes, 0.95, "halo");
  })();

  /* --- data pulses riding the edges --- */
  var PULSE_COUNT = Math.min(30, pulseSegments.length);
  var pulses = [];
  var pulsePos = new Float32Array(PULSE_COUNT * 3);
  var pulseCol = new Float32Array(PULSE_COUNT * 3);
  var pulseGeo = new THREE.BufferGeometry();
  pulseGeo.setAttribute("position", new THREE.BufferAttribute(pulsePos, 3));
  pulseGeo.setAttribute("color", new THREE.BufferAttribute(pulseCol, 3));
  var pulseMat = new THREE.PointsMaterial({
    size: 0.6,
    map: GLOW,
    vertexColors: true,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    sizeAttenuation: true
  });
  var pulsePoints = new THREE.Points(pulseGeo, pulseMat);
  scene.add(pulsePoints);
  for (var pi = 0; pi < PULSE_COUNT; pi++) {
    pulses.push({
      seg: pulseSegments[Math.floor(rng() * pulseSegments.length)],
      t: rng(),
      speed: 0.35 + rng() * 0.5
    });
  }

  /* ==================================================================
     THEME
     ================================================================== */

  var palette = PALETTES.dark;

  function applyPalette(name) {
    palette = PALETTES[name] || PALETTES.dark;

    PRIMARY.setStyle(palette.primary);
    ACCENT.setStyle(palette.accent);
    DIM.setStyle(palette.dim);

    scene.fog.color.setStyle(palette.bg);
    scene.fog.near = palette.fogNear;
    scene.fog.far = palette.fogFar;

    var blend = palette.additive ? THREE.AdditiveBlending : THREE.NormalBlending;
    for (var i = 0; i < themedMats.length; i++) {
      var entry = themedMats[i];
      entry.mat.opacity = palette.op[entry.key];
      if (entry.additive) entry.mat.blending = blend;
      entry.mat.needsUpdate = true;
    }
    pulseMat.blending = blend;
    pulseMat.needsUpdate = true;

    for (var m = 0; m < nodeMaterials.length; m++) {
      nodeMaterials[m].emissive.copy(PRIMARY).lerp(ACCENT, 0.5);
      nodeMaterials[m].emissiveIntensity = palette.emissive;
      nodeMaterials[m].needsUpdate = true;
    }

    hemi.color.setHex(palette.hemiSky);
    hemi.groundColor.setHex(palette.hemiGround);
    hemi.intensity = palette.hemi;
    keyLight.intensity = palette.key;
    fillLight.color.copy(ACCENT);
    fillLight.intensity = palette.fill;

    for (var r = 0; r < repaints.length; r++) repaints[r]();

    if (reduceMotion) renderOnce();
  }

  /* ==================================================================
     SCROLL → CAMERA
     ================================================================== */

  var chapters = [].slice.call(document.querySelectorAll(".chapter"));
  var blocks = chapters.map(function (c) { return c.querySelector("[data-block]"); });
  var railButtons = [].slice.call(document.querySelectorAll("#rail button"));
  var rail = document.getElementById("rail");
  var progressBar = document.getElementById("progress-bar");
  var mEpoch = document.getElementById("m-epoch");
  var mLoss = document.getElementById("m-loss");
  var mAcc = document.getElementById("m-acc");
  var sparkLine = document.getElementById("spark-line");

  var TRAIN_INDEX = chapters.indexOf(document.getElementById("ch-train"));
  var layout = [];

  /* Each chapter owns exactly one unit of stage, split into two spans that
     mirror what `position: sticky` is physically doing to its block:

       [i, i+HOLD]    the block is pinned and readable; the camera drifts
       [i+HOLD, i+1]  the block hands off to the next one; the camera flies

     HOLD is the pinned share of the unit; DRIFT is the share of the leg the
     camera covers during it. Keeping the two spans on one continuous ramp is
     the whole point — mapping only the sticky travel (as this used to) leaves
     a flat plateau one viewport long between chapters, where the camera is
     parked and neither headline is on screen. */
  var HOLD = 0.55;
  var DRIFT = 0.14;

  function measure() {
    var y = window.scrollY;
    layout = chapters.map(function (el) {
      var r = el.getBoundingClientRect();
      return { top: r.top + y, height: el.offsetHeight };
    });
  }

  /** Continuous position through the story: 0 = station 0, 6 = exit. */
  function stageFromScroll() {
    var y = window.scrollY;
    var vh = window.innerHeight;
    var n = layout.length;
    if (!n) return 0;
    if (y <= layout[0].top) return 0;

    for (var i = 0; i < n; i++) {
      var h = Math.max(1, layout[i].height);
      var local = y - layout[i].top;
      if (local >= h) continue;
      // `pin` is how long sticky actually holds the block; the remainder is
      // the hand-off. Clamped so a chapter shorter than the viewport still
      // spans a full unit instead of jumping at the boundary.
      var pin = Math.max(1, Math.min(h - 1, h - vh));
      return local <= pin
        ? i + (local / pin) * HOLD
        : i + HOLD + ((local - pin) / (h - pin)) * (1 - HOLD);
    }
    return n;
  }

  var targetStage = 0;
  var smoothStage = 0;
  var pointer = { x: 0, y: 0, tx: 0, ty: 0 };

  function updateOverlays(stage) {
    // Text: fade in fast at the top of a chapter, hold for the whole pinned
    // span, then release into the hand-off so the block is gone before sticky
    // drags it off the top of the screen.
    for (var i = 0; i < chapters.length; i++) {
      var t = clamp(stage - i, 0, 1);
      var visible = stage > i - 0.02 && stage < i + 1;
      var fin = i === 0 ? 1 : smoothstep(t / 0.12);
      var fout = 1 - smoothstep((t - HOLD) / 0.2);
      var o = visible ? fin * fout : 0;
      var block = blocks[i];
      if (!block) continue;
      block.style.opacity = o.toFixed(3);
      block.style.transform = "translate3d(0," + ((1 - fin) * 30 - (1 - fout) * 26).toFixed(2) + "px,0)";
      block.style.visibility = o < 0.01 ? "hidden" : "visible";
    }

    // Live training readout, driven by the train chapter's own progress.
    // Reaches 40/40 exactly as the card starts to leave.
    if (TRAIN_INDEX >= 0) {
      var tp = clamp((stage - TRAIN_INDEX) / HOLD, 0, 1);
      if (mEpoch) mEpoch.textContent = String(Math.round(tp * 40)).padStart(2, "0") + " / 40";
      if (mLoss) mLoss.textContent = (0.148 + 2.253 * Math.exp(-3.3 * tp)).toFixed(3);
      if (mAcc) mAcc.textContent = (94.1 * Math.pow(tp, 0.55)).toFixed(1) + "%";
      if (sparkLine) sparkLine.style.strokeDashoffset = String(320 - tp * 320);
    }

    // Flip mid-hand-off, when the outgoing headline has finished fading.
    var active = clamp(Math.floor(stage + (1 - HOLD) * 0.55), 0, railButtons.length - 1);
    for (var b = 0; b < railButtons.length; b++) {
      railButtons[b].classList.toggle("is-active", b === active);
    }
    if (rail) rail.classList.toggle("is-visible", stage > 0.4);

    var doc = document.documentElement.scrollHeight - window.innerHeight;
    if (progressBar) {
      progressBar.style.width = (doc > 0 ? (window.scrollY / doc) * 100 : 0).toFixed(2) + "%";
    }
  }

  function placeCamera(stage) {
    var i = clamp(Math.floor(stage), 0, STATION_Z.length - 2);
    var t = clamp(stage - i, 0, 1);
    // A slow drift across DRIFT of the leg while the chapter is pinned and
    // being read, then the real flight during the hand-off — so arriving at
    // the next station and the next headline appearing are the same moment.
    var e = DRIFT * smoothstep(t / HOLD) +
            (1 - DRIFT) * smoothstep((t - HOLD) / (1 - HOLD));

    camera.position.set(
      lerp(STATION_X[i], STATION_X[i + 1], e) + pointer.x * 0.9,
      lerp(STATION_Y[i], STATION_Y[i + 1], e) + pointer.y * 0.6,
      lerp(STATION_Z[i], STATION_Z[i + 1], e)
    );
    camera.lookAt(camera.position.x * 0.3, camera.position.y * 0.3, camera.position.z - 26);
    camera.rotation.z += pointer.x * 0.025;
  }

  function resize() {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    measure();
  }

  function renderOnce() {
    renderer.render(scene, camera);
  }

  /* ---------------- loop ---------------- */

  var last = performance.now();
  var clock = 0;

  function frame(now) {
    var dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    clock += dt;

    targetStage = stageFromScroll();
    // Frame-rate independent damping — the weight in the camera.
    var k = 1 - Math.exp(-dt * 6.5);
    smoothStage += (targetStage - smoothStage) * k;

    pointer.x += (pointer.tx - pointer.x) * (1 - Math.exp(-dt * 3.5));
    pointer.y += (pointer.ty - pointer.y) * (1 - Math.exp(-dt * 3.5));

    placeCamera(smoothStage);
    // Same value the camera is using, so a headline never lands before the
    // camera has finished arriving at the station it belongs to.
    updateOverlays(smoothStage);

    for (var r = 0; r < coreRings.length; r++) {
      coreRings[r].rotation.z += dt * coreRings[r].userData.spin;
      coreRings[r].rotation.x += dt * coreRings[r].userData.spin * 0.4;
    }
    if (coreGroup.userData.orbit) coreGroup.userData.orbit.rotation.y += dt * 0.12;
    if (coreMesh) {
      var breathe = 1 + Math.sin(clock * 1.1) * 0.035;
      coreMesh.scale.set(breathe, breathe, breathe);
    }
    if (coreWire) coreWire.rotation.y -= dt * 0.09;

    // Pulses only exist once you are inside the network.
    var energy = smoothstep((smoothStage - 2.5) / 0.9);
    pulseMat.opacity = palette.op.pulse * energy;
    if (energy > 0.01) {
      for (var p = 0; p < pulses.length; p++) {
        var pu = pulses[p];
        pu.t += dt * pu.speed;
        if (pu.t > 1) {
          pu.t = 0;
          pu.seg = pulseSegments[Math.floor(rng() * pulseSegments.length)];
        }
        var o = p * 3;
        pulsePos[o] = lerp(pu.seg.a.x, pu.seg.b.x, pu.t);
        pulsePos[o + 1] = lerp(pu.seg.a.y, pu.seg.b.y, pu.t);
        pulsePos[o + 2] = lerp(pu.seg.a.z, pu.seg.b.z, pu.t);
        var c = rampColor(pu.seg.tb, 0).lerp(WHITE, palette.additive ? 0.35 : 0.05);
        pulseCol[o] = c.r; pulseCol[o + 1] = c.g; pulseCol[o + 2] = c.b;
      }
      pulseGeo.attributes.position.needsUpdate = true;
      pulseGeo.attributes.color.needsUpdate = true;
    }

    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }

  /* ==================================================================
     WIRING
     ================================================================== */

  window.addEventListener("resize", resize);
  window.addEventListener("orientationchange", resize);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure);

  // Any late layout shift silently invalidates `layout`, and a stale map is
  // exactly what produces stalls and jumps in the flight.
  if (window.ResizeObserver) new ResizeObserver(measure).observe(document.body);

  if (!reduceMotion) {
    window.addEventListener("pointermove", function (e) {
      pointer.tx = (e.clientX / window.innerWidth) * 2 - 1;
      pointer.ty = -((e.clientY / window.innerHeight) * 2 - 1);
    }, { passive: true });
  }

  railButtons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      var el = document.getElementById(btn.getAttribute("data-go"));
      if (el) el.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
    });
  });

  var toggle = document.getElementById("theme-toggle");
  if (toggle) {
    toggle.addEventListener("click", function () {
      var next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
      root.setAttribute("data-theme", next);
      try { localStorage.setItem("dlway-theme", next); } catch (e) {}
      applyPalette(next);
    });
  }

  applyPalette(root.getAttribute("data-theme") || "dark");
  resize();

  if (reduceMotion) {
    // No flight: hold one composed frame and let the page scroll normally.
    camera.position.set(STATION_X[0], STATION_Y[0], STATION_Z[0]);
    camera.lookAt(camera.position.x * 0.3, camera.position.y * 0.3, camera.position.z - 26);
    renderOnce();
    if (rail) rail.classList.add("is-visible");
    // Nothing will ever advance the readout, so show a finished run rather
    // than a zeroed one that reads as "training never started".
    if (mEpoch) mEpoch.textContent = "40 / 40";
    if (mLoss) mLoss.textContent = "0.231";
    if (mAcc) mAcc.textContent = "94.1%";
    if (sparkLine) sparkLine.style.strokeDashoffset = "0";
  } else {
    measure();
    smoothStage = targetStage = stageFromScroll();
    requestAnimationFrame(frame);
  }
})();
