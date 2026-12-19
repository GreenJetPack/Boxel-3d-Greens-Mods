// ==UserScript==
// @name         Boxel 3d Light Block Mod
// @namespace    http://tampermonkey.net/
// @version      1.0.0
// @description  Adds a Light block to the level editor. It lights up the blocks and space around it. Its color is the block color, and its size sets how far the light reaches.
// @author       GreenJetPack
// @match        *://*.github.io/Boxel-3d-Greens-Mods/*
// @grant        none
// ==/UserScript==

// Works two ways:
//  1. Injected into boxel-3d-modded/index.html with a <script> tag (GitHub Pages).
//  2. Loaded by Tampermonkey (change @match to where your game runs).

(function () {
  'use strict';

  const LIGHT_CLASS = 'light';           // saved in the level file as the block's class
  const DEFAULT_COLOR = '#ffe6a8';       // warm white
  const INTENSITY = 60000;               // same strength as the player's glow
  const REFERENCE_DISTANCE = 500;        // the distance INTENSITY was tuned for

  let palette;

  const waiter = setInterval(function () {
    if (window.app && app.level && app.level.entityFactory && app.levelEditor && app.player) {
      clearInterval(waiter);
      init();
    }
  }, 100);

  function init() {
    addStyles();

    // 1. Make the factory create light blocks
    const factory = app.level.entityFactory;
    const originalCreate = factory.createObject;
    factory.createObject = function (type, options) {
      if (type !== LIGHT_CLASS) return originalCreate.call(this, type, options);

      // Build it as a normal cube, then mark it as a light
      const block = originalCreate.call(this, 'cube', options || { color: DEFAULT_COLOR });
      block.body.class = LIGHT_CLASS;
      addBlockLight(block);
      return block;
    };

    // 2. Keep every light block's light in sync with its color and size
    setInterval(syncLights, 100);

    // 3. Add a button to the block palette
    buildPaletteButton();
    setInterval(refreshPalette, 200);
  }

  function isLightBlock(obj) {
    return obj && obj.body && obj.body.class === LIGHT_CLASS;
  }

  function addBlockLight(block) {
    if (!block.light) block.addLight(DEFAULT_COLOR, INTENSITY, REFERENCE_DISTANCE, false);
  }

  // Reach grows with block size (a 16 unit block reaches about 400 units)
  function reachFor(block) {
    const size = Math.max(block.scale.x, block.scale.y, block.scale.z);
    return Math.max(100, size * 25);
  }

  function syncLights() {
    if (!app.level) return;
    app.level.children.forEach(function (child) {
      if (!isLightBlock(child)) return;
      addBlockLight(child);

      const distance = reachFor(child);
      child.light.color.set(child.color);
      child.light.distance = distance;
      // Keep the same strength at any reach
      child.light.intensity = INTENSITY * Math.pow(distance / REFERENCE_DISTANCE, 2);
    });
  }

  function shield(el) {
    ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'touchstart', 'touchend', 'wheel', 'keydown', 'keyup'].forEach(function (type) {
      el.addEventListener(type, function (e) { e.stopPropagation(); });
    });
  }

  function addStyles() {
    const style = document.createElement('style');
    style.textContent = `
      #lb-palette-button.selected { background: #eb2b6d; }
    `;
    document.head.appendChild(style);
  }

  function buildPaletteButton() {
    palette = document.createElement('a');
    palette.className = 'item';
    palette.id = 'lb-palette-button';
    palette.title = 'Light block (lights up the area around it)';
    palette.innerHTML = '<span class="icon-mask" style="mask-image: url(\'./svg/light.svg\'); -webkit-mask-image: url(\'./svg/light.svg\');"></span>';
    shield(palette);
    palette.addEventListener('click', function () {
      // Same event the other palette buttons use
      window.dispatchEvent(new CustomEvent('selectObjectType', { detail: { type: LIGHT_CLASS, checkNull: true } }));
    });
  }

  function refreshPalette() {
    const row = document.querySelector('.level-editor .object-type');
    if (row && !document.getElementById('lb-palette-button')) row.appendChild(palette);
    if (!row && palette.parentNode) palette.parentNode.removeChild(palette);
    palette.classList.toggle('selected', app.levelEditor.selectedObjectType === LIGHT_CLASS);
  }
})();
