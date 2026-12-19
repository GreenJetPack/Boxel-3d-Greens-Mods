// ==UserScript==
// @name         Boxel 3d Light Block Mod
// @namespace    http://tampermonkey.net/
// @version      2.0.0
// @description  Light blocks for the level editor. Each block lights its surroundings from its whole box, with its own brightness, reach, flicker, and color.
// @author       GreenJetPack
// @match        *://*.github.io/Boxel-3d-Greens-Mods/*
// @grant        none
// ==/UserScript==

// Works two ways:
//  1. Injected into boxel-3d-modded/index.html with a <script> tag (GitHub Pages).
//  2. Loaded by Tampermonkey (change @match to where your game runs).

(function () {
  'use strict';

  const BASE = 'light';                 // the block's class starts with this word
  const DEFAULT_COLOR = '#ffe6a8';      // warm white
  const MAX_LIGHTS = 16;                // light blocks per level that the shader can handle
  const STRENGTH = 1.0;                 // light strength at brightness 1
  const SELF_GAP = 0.01;                // ignore surfaces this close to the light box (the block itself)

  let palette, panel, shownBlock = null;
  let brightInput, reachInput, flickerInput, colorInput, brightValue, reachValue;
  let Vec3, Col;                        // three.js classes from the game
  let lights = [];                      // light blocks currently in the level

  // Values shared by every patched material. Changing these updates all of them.
  const shared = {
    uBoxCount: { value: 0 },
    uBoxMin: { value: [] },
    uBoxMax: { value: [] },
    uBoxColor: { value: [] },
    uBoxStrength: { value: [] },
    uBoxReach: { value: [] }
  };

  // Wait until the game has started
  const waiter = setInterval(function () {
    if (window.app && app.level && app.level.entityFactory && app.levelEditor && app.player && app.light) {
      clearInterval(waiter);
      init();
    }
  }, 100);

  function init() {
    Vec3 = app.light.position.constructor;
    Col = app.light.color.constructor;
    for (let i = 0; i < MAX_LIGHTS; i++) {
      shared.uBoxMin.value.push(new Vec3());
      shared.uBoxMax.value.push(new Vec3());
      shared.uBoxColor.value.push(new Vec3());
      shared.uBoxStrength.value.push(0);
      shared.uBoxReach.value.push(100);
    }

    addStyles();
    buildPalette();
    buildPanel();

    // Make the factory create light blocks.
    // Settings are stored in the class name, e.g. "light_200_300_1":
    // brightness 200%, reach 300 (0 = automatic), flicker on (1 = on, 0 = off).
    const factory = app.level.entityFactory;
    const originalCreate = factory.createObject;
    factory.createObject = function (type, options) {
      if (!isLightType(type)) return originalCreate.call(this, type, options);

      const block = originalCreate.call(this, 'cube', options || { color: DEFAULT_COLOR });
      block.body.class = type;
      return block;
    };

    // Every frame: update the light values for the shader
    function loop() {
      updateLights();
      requestAnimationFrame(loop);
    }
    requestAnimationFrame(loop);

    // Regularly: patch new block materials and keep the palette and panel right
    setInterval(patchLevelMaterials, 200);
    setInterval(refreshPalette, 200);
    setInterval(refreshPanel, 100);
  }

  // ---------- Settings ----------

  function isLightType(type) {
    return typeof type === 'string' && (type === BASE || type.indexOf(BASE + '_') === 0);
  }

  function isLightBlock(obj) {
    return !!(obj && obj.body && isLightType(obj.body.class));
  }

  function toNumber(text, fallback) {
    const n = parseFloat(text);
    return isNaN(n) ? fallback : n;
  }

  function readSettings(block) {
    const parts = block.body.class.split('_');
    return {
      brightness: toNumber(parts[1], 100) / 100, // 1 = normal
      reach: toNumber(parts[2], 0),              // 0 = automatic (based on size)
      flicker: parts[3] === '1'
    };
  }

  function writeSettings(block, s) {
    block.body.class = BASE + '_' + Math.round(s.brightness * 100) + '_' + Math.round(s.reach) + '_' + (s.flicker ? 1 : 0);
  }

  // How far the light reaches, in game units
  function reachFor(block, s) {
    if (s.reach > 0) return s.reach;
    const size = Math.max(block.scale.x, block.scale.y, block.scale.z);
    return Math.max(100, size * 25);
  }

  // ---------- Shader ----------

  // Added to the top of every block's fragment shader
  const FRAGMENT_HEADER = `
    #define LB_MAX 16
    uniform int uBoxCount;
    uniform vec3 uBoxMin[LB_MAX];
    uniform vec3 uBoxMax[LB_MAX];
    uniform vec3 uBoxColor[LB_MAX];
    uniform float uBoxStrength[LB_MAX];
    uniform float uBoxReach[LB_MAX];
    varying vec3 vBoxWorldPos;
    varying vec3 vBoxWorldNormal;

    // Light from every light block box, spread across the whole box
    vec3 boxLight(vec3 albedo) {
      vec3 total = vec3(0.0);
      vec3 n = normalize(vBoxWorldNormal);
      for (int i = 0; i < LB_MAX; i++) {
        if (i >= uBoxCount) break;

        // Closest point on the light box to this pixel
        vec3 closest = clamp(vBoxWorldPos, uBoxMin[i], uBoxMax[i]);
        vec3 toLight = closest - vBoxWorldPos;
        float d = length(toLight);
        if (d < ${SELF_GAP}) continue; // skip the light's own block

        float falloff = pow(clamp(1.0 - d / uBoxReach[i], 0.0, 1.0), 2.0) * uBoxStrength[i];
        vec3 L = toLight / d;
        float facing = clamp((dot(n, L) + 0.5) / 1.5, 0.0, 1.0); // soft lighting
        total += uBoxColor[i] * falloff * facing;
      }
      return total * albedo;
    }
  `;

  // Added to the top of every block's vertex shader
  const VERTEX_HEADER = `
    varying vec3 vBoxWorldPos;
    varying vec3 vBoxWorldNormal;
  `;

  // Connect a block material to the shared light values
  function patchMaterial(material) {
    if (material.userData.lightBlockPatched) return;
    material.userData.lightBlockPatched = true;

    // Each material gets its own compiled program, so each one runs the patch above
    material.customProgramCacheKey = function () { return 'light-block-box-' + material.uuid; };

    material.onBeforeCompile = function (shader) {
      Object.assign(shader.uniforms, shared);

      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\n' + VERTEX_HEADER)
        .replace('#include <project_vertex>', '#include <project_vertex>\n' +
          'vBoxWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\n' +
          'vBoxWorldNormal = normalize(transpose(inverse(mat3(modelMatrix))) * objectNormal);');

      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\n' + FRAGMENT_HEADER)
        .replace('#include <opaque_fragment>', 'outgoingLight += boxLight(diffuseColor.rgb);\n#include <opaque_fragment>');
    };
    material.needsUpdate = true;
  }

  // Find every block mesh in the level and patch its material
  function patchLevelMaterials() {
    if (!app.level) return;
    app.level.children.forEach(function (child) {
      if (!child.traverse) return;
      child.traverse(function (obj) {
        if (obj.isMesh && obj.material && obj.material.isMeshPhongMaterial) patchMaterial(obj.material);
      });
    });
  }

  // Light values for the shader, every frame
  function updateLights() {
    if (!app.level) return;

    lights = app.level.children.filter(isLightBlock).slice(0, MAX_LIGHTS);
    shared.uBoxCount.value = lights.length;

    const now = performance.now();
    lights.forEach(function (block, i) {
      const s = readSettings(block);
      const half = { x: block.scale.x * 0.5, y: block.scale.y * 0.5, z: block.scale.z * 0.5 };

      // Flicker: a gentle wobble, each block offset by its position
      let wobble = 1;
      if (s.flicker) wobble = 0.75 + 0.25 * Math.sin(now * 0.012 + block.position.x * 0.1 + block.position.y * 0.07);

      shared.uBoxMin.value[i].set(block.position.x - half.x, block.position.y - half.y, block.position.z - half.z);
      shared.uBoxMax.value[i].set(block.position.x + half.x, block.position.y + half.y, block.position.z + half.z);

      const c = new Col(block.color);
      shared.uBoxColor.value[i].set(c.r, c.g, c.b);
      shared.uBoxStrength.value[i] = STRENGTH * s.brightness * wobble;
      shared.uBoxReach.value[i] = Math.max(1, reachFor(block, s));
    });
  }

  // ---------- Save helpers ----------

  function saveStep(label) {
    if (app.levelHistory) app.levelHistory.save(label);
  }

  function shield(el) {
    ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'touchstart', 'touchend', 'wheel', 'keydown', 'keyup'].forEach(function (type) {
      el.addEventListener(type, function (e) { e.stopPropagation(); });
    });
  }

  // ---------- Styles ----------

  function addStyles() {
    const style = document.createElement('style');
    style.textContent = `
      #lb-palette-button.selected { background: #eb2b6d; }
      #lb-panel {
        position: fixed; bottom: 16px; right: 16px; z-index: 1000; width: 330px;
        box-sizing: border-box; padding: 14px; border-radius: 14.4px;
        background: #ff8a4c; color: #fff; font-family: 'Comfortaa-Bold', sans-serif;
        box-shadow: 0 7.2px 0 rgba(0, 0, 0, 0.15);
        display: none; flex-direction: column; gap: 10px;
      }
      #lb-panel .lb-header { font-size: 26px; text-shadow: 0 3px 0 rgba(0, 0, 0, 0.15); }
      #lb-panel .lb-section {
        display: flex; flex-direction: column; gap: 8px; padding: 10px;
        border-radius: 12px; background: rgba(255, 255, 255, 0.18);
      }
      #lb-panel .lb-row { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 17px; white-space: nowrap; }
      #lb-panel .lb-value { width: 52px; text-align: right; font-size: 15px; opacity: 0.9; }
      #lb-panel input[type=range] { width: 110px; accent-color: #eb2b6d; cursor: pointer; }
      #lb-panel input[type=checkbox] { width: 22px; height: 22px; accent-color: #eb2b6d; cursor: pointer; }
      #lb-panel input[type=color] {
        -webkit-appearance: none; appearance: none; width: 56px; height: 30px;
        padding: 0; border: 0; border-radius: 8px; background: none; cursor: pointer;
      }
      #lb-panel input[type=color]::-webkit-color-swatch-wrapper { padding: 0; }
      #lb-panel input[type=color]::-webkit-color-swatch { border: 3px solid #fff; border-radius: 8px; }
      #lb-panel input[type=color]::-moz-color-swatch { border: 3px solid #fff; border-radius: 8px; }
    `;
    document.head.appendChild(style);
  }

  // ---------- Palette button ----------

  function buildPalette() {
    palette = document.createElement('a');
    palette.className = 'item';
    palette.id = 'lb-palette-button';
    palette.title = 'Light block (lights up the area around it)';
    palette.innerHTML = '<span class="icon-mask" style="mask-image: url(\'./svg/light.svg\'); -webkit-mask-image: url(\'./svg/light.svg\');"></span>';
    shield(palette);
    palette.addEventListener('click', function () {
      window.dispatchEvent(new CustomEvent('selectObjectType', { detail: { type: BASE, checkNull: true } }));
    });
  }

  function refreshPalette() {
    const row = document.querySelector('.level-editor .object-type');
    // Put it second in the list (under the basic cube) so it stays near the top of the screen
    if (row && !document.getElementById('lb-palette-button')) row.insertBefore(palette, row.children[1] || null);
    if (!row && palette.parentNode) palette.parentNode.removeChild(palette);
    palette.classList.toggle('selected', app.levelEditor.selectedObjectType === BASE);
  }

  // ---------- Settings panel ----------

  function row(label, control, valueId) {
    return '<div class="lb-row"><span>' + label + '</span>' + control + (valueId ? '<span class="lb-value" id="' + valueId + '"></span>' : '') + '</div>';
  }

  function buildPanel() {
    panel = document.createElement('div');
    panel.id = 'lb-panel';
    panel.innerHTML =
      '<div class="lb-header">Light block</div>' +
      '<div class="lb-section">' +
        row('Brightness', '<input id="lb-bright" type="range" min="0" max="3" step="0.1">', 'lb-bright-v') +
        row('Reach', '<input id="lb-reach" type="range" min="50" max="1000" step="10">', 'lb-reach-v') +
        row('Flicker', '<input id="lb-flicker" type="checkbox">') +
        row('Color', '<input id="lb-color" type="color">') +
      '</div>';
    document.body.appendChild(panel);
    shield(panel);

    brightInput = document.getElementById('lb-bright');
    reachInput = document.getElementById('lb-reach');
    flickerInput = document.getElementById('lb-flicker');
    colorInput = document.getElementById('lb-color');
    brightValue = document.getElementById('lb-bright-v');
    reachValue = document.getElementById('lb-reach-v');

    // Brightness and color keep the current reach. Moving reach sets it by hand.
    [brightInput, colorInput].forEach(function (el) {
      el.addEventListener('input', applyToBlock);
      el.addEventListener('change', function () { saveStep('Updated light block'); });
    });
    reachInput.addEventListener('input', setReach);
    reachInput.addEventListener('change', function () { saveStep('Updated light block'); });
    flickerInput.addEventListener('change', function () {
      applyToBlock();
      saveStep('Updated light block');
    });
  }

  function showValues(block) {
    const s = readSettings(block);
    brightInput.value = s.brightness;
    // When reach is automatic, show the reach it is actually using
    reachInput.value = Math.round(reachFor(block, s) / 10) * 10;
    flickerInput.checked = s.flicker;
    colorInput.value = block.color;
    updateLabels();
  }

  function updateLabels() {
    brightValue.textContent = Number(brightInput.value).toFixed(1) + 'x';
    reachValue.textContent = Math.round(reachInput.value);
  }

  function applyToBlock() {
    const block = shownBlock;
    if (!block) return;
    updateLabels();

    const s = readSettings(block); // keeps the current reach
    s.brightness = parseFloat(brightInput.value);
    s.flicker = flickerInput.checked;
    writeSettings(block, s);
    if (block.color !== colorInput.value) block.setColors(colorInput.value);
    if (app.graphics) app.graphics.render();
  }

  // Moving the reach slider fixes the reach to that value
  function setReach() {
    const block = shownBlock;
    if (!block) return;
    updateLabels();
    const s = readSettings(block);
    s.reach = parseFloat(reachInput.value);
    writeSettings(block, s);
  }

  function refreshPanel() {
    const editing = app.state == 'level-editor' && !app.play;
    const block = editing && isLightBlock(app.selectedObject) ? app.selectedObject : null;

    if (block !== shownBlock) {
      shownBlock = block;
      if (block) showValues(block);
    }
    panel.style.display = block ? 'flex' : 'none';
  }
})();
