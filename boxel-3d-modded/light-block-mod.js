// ==UserScript==
// @name         Boxel 3d Light Block Mod
// @namespace    http://tampermonkey.net/
// @version      1.1.0
// @description  Light blocks for the level editor. Each block has its own brightness, reach, flicker, and color settings.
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
  const BASE_INTENSITY = 60000;         // strength at the reference distance
  const REFERENCE_DISTANCE = 500;

  // Each block uses 4 small lights, one near each corner of its middle plane.
  // Together they spread the light across the whole block instead of one point.
  // Offsets are in block units (the block is 1 unit wide before scaling).
  const GLOW_CORNERS = [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]];

  let palette, panel, shownBlock = null;
  let brightInput, reachInput, flickerInput, colorInput;
  let brightValue, reachValue;

  // Wait until the game has started
  const waiter = setInterval(function () {
    if (window.app && app.level && app.level.entityFactory && app.levelEditor && app.player) {
      clearInterval(waiter);
      init();
    }
  }, 100);

  function init() {
    addStyles();
    buildPalette();
    buildPanel();

    // 1. Make the factory create light blocks.
    //    Settings are stored in the class name, e.g. "light_200_300_1":
    //    brightness 200%, reach 300 (0 = automatic), flicker on (1 = on, 0 = off).
    //    The level file saves the class name, so the settings save and load with the level.
    const factory = app.level.entityFactory;
    const originalCreate = factory.createObject;
    factory.createObject = function (type, options) {
      if (!isLightType(type)) return originalCreate.call(this, type, options);

      const block = originalCreate.call(this, 'cube', options || { color: DEFAULT_COLOR });
      block.body.class = type;
      addBlockLight(block);
      return block;
    };

    // 2. Keep every light updated every frame (this makes flicker smooth)
    function loop() {
      syncLights();
      requestAnimationFrame(loop);
    }
    requestAnimationFrame(loop);

    // 3. Keep the palette button and settings panel in the right state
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

  // Read the settings from the class name
  function readSettings(block) {
    const parts = block.body.class.split('_');
    return {
      brightness: toNumber(parts[1], 100) / 100, // 1 = normal
      reach: toNumber(parts[2], 0),              // 0 = automatic (based on size)
      flicker: parts[3] === '1'
    };
  }

  // Save the settings into the class name
  function writeSettings(block, s) {
    block.body.class = BASE + '_' + Math.round(s.brightness * 100) + '_' + Math.round(s.reach) + '_' + (s.flicker ? 1 : 0);
  }

  // How far the light reaches, in game units
  function reachFor(block, s) {
    if (s.reach > 0) return s.reach;
    const size = Math.max(block.scale.x, block.scale.y, block.scale.z);
    return Math.max(100, size * 25);
  }

  // Create the corner lights once per block
  function addBlockLight(block) {
    if (block.glowLights) return;

    // Remove the single center light from the earlier version, if present
    if (block.light) {
      block.remove(block.light);
      block.light = null;
    }

    const PointLightClass = app.player.light.constructor; // the game's PointLight
    block.glowLights = [];
    GLOW_CORNERS.forEach(function (corner) {
      const light = new PointLightClass(DEFAULT_COLOR, 0, REFERENCE_DISTANCE);
      light.position.set(corner[0], corner[1], 0); // middle plane of the block
      block.add(light);
      block.glowLights.push(light);
    });
  }

  // Update every light block's light from its settings
  function syncLights() {
    if (!app.level) return;
    const now = performance.now();

    app.level.children.forEach(function (block) {
      if (!isLightBlock(block)) return;
      addBlockLight(block);

      const s = readSettings(block);
      const distance = reachFor(block, s);

      // Flicker: a gentle wobble, each block offset by its position
      let wobble = 1;
      if (s.flicker) wobble = 0.75 + 0.25 * Math.sin(now * 0.012 + block.position.x * 0.1 + block.position.y * 0.07);

      // Keep the same total strength at any reach. The corner lights share it,
      // so from far away the block still looks like one light of the same strength.
      const count = block.glowLights.length;
      const intensity = BASE_INTENSITY * Math.pow(distance / REFERENCE_DISTANCE, 2) * s.brightness * wobble / count;

      block.glowLights.forEach(function (light) {
        light.color.set(block.color);
        light.distance = distance;
        light.intensity = intensity;
      });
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

    // Live preview while dragging, one undo step when released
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

  // Copy the selected block's settings into the controls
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

  // Write the controls into the selected block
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
