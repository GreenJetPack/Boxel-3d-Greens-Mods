// ==UserScript==
// @name         Boxel 3d Lighting Mod
// @namespace    http://tampermonkey.net/
// @version      1.0.0
// @description  Adds sky color, ground color and brightness controls to the level editor. Each level saves its lighting and applies it when played.
// @author       GreenJetPack
// @match        *://*.github.io/Boxel-3d-Greens-Mods/*
// @grant        none
// ==/UserScript==

// This file works two ways:
//  1. Injected into boxel-3d-modded/index.html with a <script> tag (for GitHub Pages).
//  2. Loaded by Tampermonkey (change @match to where your game runs).

(function () {
  'use strict';

  // The game's normal lighting
  const DEFAULT = { sky: '#ffffff', ground: '#000000', brightness: 1 };

  // The lighting the current level is using
  let lighting = { ...DEFAULT };

  let panel, skyInput, groundInput, brightInput;
  let wasVisible = false;

  // The game sets up `app` after this script may run, so wait for it
  const waiter = setInterval(function () {
    if (window.app && app.level && app.light && app.levelEditor) {
      clearInterval(waiter);
      init();
    }
  }, 100);

  function isDefault(l) {
    return l.sky === DEFAULT.sky && l.ground === DEFAULT.ground && l.brightness === DEFAULT.brightness;
  }

  // Apply lighting to the game's real scene light
  function applyLighting(l) {
    lighting = { ...DEFAULT, ...(l || {}) };
    app.light.color.set(lighting.sky);
    app.light.groundColor.set(lighting.ground);
    // The game multiplies intensity by PI, so brightness 1 matches the default
    app.light.intensity = lighting.brightness * Math.PI;
  }

  function init() {
    // 1. SAVE: add the lighting to the level file when it is exported
    const originalExport = app.level.exportToJSON;
    app.level.exportToJSON = function (...args) {
      const json = originalExport.apply(this, args);
      if (json && json.properties && !isDefault(lighting)) {
        json.properties.lighting = { ...lighting };
      }
      return json;
    };

    // 2. LOAD: when a level loads, use its lighting
    const originalImport = app.level.importFromJSON;
    app.level.importFromJSON = function (json) {
      originalImport.call(this, json);
      applyLighting(json && json.properties ? json.properties.lighting : null);
    };

    // 3. RESET: going back to a fresh level restores the normal lighting
    const originalClear = app.level.clearLevel;
    app.level.clearLevel = function (...args) {
      applyLighting(null);
      return originalClear.apply(this, args);
    };

    buildPanel();
    setInterval(updatePanelVisibility, 200);
  }

  function buildPanel() {
    const style = document.createElement('style');
    style.textContent = `
      #lighting-mod {
        position: fixed; top: 70px; right: 12px; z-index: 1000;
        display: none; gap: 10px; padding: 12px; border-radius: 8px;
        background: #222; color: #fff; font: 14px sans-serif;
        grid-template-columns: auto auto; align-items: center;
      }
      #lighting-mod input[type=color] {
        all: revert; width: 48px; height: 28px; cursor: pointer;
      }
      #lighting-mod input[type=range] { width: 120px; }
      #lighting-mod button {
        grid-column: span 2; padding: 6px; cursor: pointer;
      }
    `;
    document.head.appendChild(style);

    panel = document.createElement('div');
    panel.id = 'lighting-mod';
    panel.innerHTML = `
      <label for="lm-sky">Sky color</label>
      <input id="lm-sky" type="color">
      <label for="lm-ground">Ground color</label>
      <input id="lm-ground" type="color">
      <label for="lm-bright">Brightness</label>
      <input id="lm-bright" type="range" min="0" max="3" step="0.1">
      <button id="lm-reset">Reset lighting</button>
    `;
    document.body.appendChild(panel);

    skyInput = document.getElementById('lm-sky');
    groundInput = document.getElementById('lm-ground');
    brightInput = document.getElementById('lm-bright');

    // Preview while dragging, then save an undo step when done
    skyInput.addEventListener('input', changeLighting);
    groundInput.addEventListener('input', changeLighting);
    brightInput.addEventListener('input', changeLighting);
    skyInput.addEventListener('change', saveStep);
    groundInput.addEventListener('change', saveStep);
    brightInput.addEventListener('change', saveStep);

    document.getElementById('lm-reset').addEventListener('click', function () {
      applyLighting(null);
      showValues();
      saveStep();
    });
  }

  function changeLighting() {
    applyLighting({
      sky: skyInput.value,
      ground: groundInput.value,
      brightness: parseFloat(brightInput.value)
    });
    if (app.graphics) app.graphics.render(); // redraw right away
  }

  function saveStep() {
    if (app.levelHistory) app.levelHistory.save('Updated level lighting');
  }

  // Copy the current lighting into the inputs
  function showValues() {
    skyInput.value = lighting.sky;
    groundInput.value = lighting.ground;
    brightInput.value = lighting.brightness;
  }

  // Only show the panel while editing (not while playing a level)
  function updatePanelVisibility() {
    const visible = app.state == 'level-editor' && !app.play;
    if (visible && !wasVisible) showValues();
    panel.style.display = visible ? 'grid' : 'none';
    wasVisible = visible;
  }
})();
