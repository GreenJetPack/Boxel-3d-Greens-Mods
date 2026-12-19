// ==UserScript==
// @name         Boxel 3d Lighting Mod
// @namespace    http://tampermonkey.net/
// @version      1.1.0
// @description  Level editor lighting: sky color, ground color, brightness, and player glow. Each level saves its lighting and applies it when played.
// @author       GreenJetPack
// @match        *://*.github.io/Boxel-3d-Greens-Mods/*
// @grant        none
// ==/UserScript==

// Works two ways:
//  1. Injected into boxel-3d-modded/index.html with a <script> tag (GitHub Pages).
//  2. Loaded by Tampermonkey (change @match to where your game runs).

(function () {
  'use strict';

  // Normal game values
  const WORLD_DEFAULT = { sky: '#ffffff', ground: '#000000', brightness: 1 };
  const PLAYER_DEFAULT = { color: '#dc265a', intensity: 16000, distance: 500 };

  // What the current level is using
  let world = { ...WORLD_DEFAULT };
  let player = { ...PLAYER_DEFAULT };

  let button, panel;
  let inputs = {};

  // Wait until the game has started
  const waiter = setInterval(function () {
    if (window.app && app.level && app.light && app.player && app.player.light && app.levelEditor) {
      clearInterval(waiter);
      init();
    }
  }, 100);

  function init() {
    addStyles();
    buildPanel();
    buildButton();

    // SAVE: add lighting to the level file
    const originalExport = app.level.exportToJSON;
    app.level.exportToJSON = function (...args) {
      const json = originalExport.apply(this, args);
      if (json && json.properties) {
        if (!isWorldDefault()) json.properties.lighting = { ...world };
        if (!isPlayerDefault()) json.properties.playerLighting = { ...player };
      }
      return json;
    };

    // LOAD: apply a level's lighting when it loads
    const originalImport = app.level.importFromJSON;
    app.level.importFromJSON = function (json) {
      originalImport.call(this, json);
      const props = (json && json.properties) || {};
      applyWorld(props.lighting);
      applyPlayer(props.playerLighting);
    };

    // RESET: a fresh or cleared level uses normal lighting
    const originalClear = app.level.clearLevel;
    app.level.clearLevel = function (...args) {
      applyWorld(null);
      applyPlayer(null);
      return originalClear.apply(this, args);
    };

    // Keep the button in the top bar and hide the panel when not editing
    setInterval(refreshUI, 200);
  }

  function isWorldDefault() {
    return world.sky === WORLD_DEFAULT.sky && world.ground === WORLD_DEFAULT.ground && world.brightness === WORLD_DEFAULT.brightness;
  }

  function isPlayerDefault() {
    return player.color === PLAYER_DEFAULT.color && player.intensity === PLAYER_DEFAULT.intensity && player.distance === PLAYER_DEFAULT.distance;
  }

  function applyWorld(l) {
    world = { ...WORLD_DEFAULT, ...(l || {}) };
    app.light.color.set(world.sky);
    app.light.groundColor.set(world.ground);
    app.light.intensity = world.brightness * Math.PI; // the game multiplies by PI
  }

  function applyPlayer(p) {
    player = { ...PLAYER_DEFAULT, ...(p || {}) };
    const light = app.player.light;
    if (!light) return;
    light.color.set(player.color);
    light.intensity = player.intensity;
    app.player.lightIntensity = player.intensity; // the game reads this value to restore the light
    light.distance = player.distance;
  }

  function redraw() {
    if (app.graphics) app.graphics.render();
  }

  function saveStep(label) {
    if (app.levelHistory) app.levelHistory.save(label);
  }

  // Stop clicks and keys on the mod from reaching the editor
  function shield(el) {
    ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'touchstart', 'touchend', 'wheel', 'keydown', 'keyup'].forEach(function (type) {
      el.addEventListener(type, function (e) { e.stopPropagation(); });
    });
  }

  function addStyles() {
    const style = document.createElement('style');
    style.id = 'lm-styles';
    style.textContent = `
      #lm-panel {
        position: fixed; top: 70px; right: 16px; z-index: 1000; width: 330px;
        box-sizing: border-box; padding: 14px; border-radius: 14.4px;
        background: #ff8a4c; color: #fff; font-family: 'Comfortaa-Bold', sans-serif;
        box-shadow: 0 7.2px 0 rgba(0, 0, 0, 0.15);
        display: none; flex-direction: column; gap: 10px;
      }
      #lm-panel .lm-header {
        display: flex; justify-content: space-between; align-items: center;
        font-size: 26px; text-shadow: 0 3px 0 rgba(0, 0, 0, 0.15);
      }
      #lm-panel .lm-close {
        width: 40px; height: 40px; border: 0; border-radius: 12px; cursor: pointer;
        background: #ffc44d; color: #eb2b6d; font-family: 'Material Symbols Rounded';
        font-size: 26px; box-shadow: 0 4px 0 rgba(0, 0, 0, 0.15);
      }
      #lm-panel .lm-section {
        display: flex; flex-direction: column; gap: 8px; padding: 10px;
        border-radius: 12px; background: rgba(255, 255, 255, 0.18);
      }
      #lm-panel .lm-title { font-size: 16px; opacity: 0.9; text-transform: uppercase; letter-spacing: 1px; }
      #lm-panel .lm-row { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 17px; white-space: nowrap; }
      #lm-panel .lm-value { width: 52px; text-align: right; font-size: 15px; opacity: 0.9; }
      #lm-panel input[type=color] {
        -webkit-appearance: none; appearance: none; width: 56px; height: 30px;
        padding: 0; border: 0; border-radius: 8px; background: none; cursor: pointer;
      }
      #lm-panel input[type=color]::-webkit-color-swatch-wrapper { padding: 0; }
      #lm-panel input[type=color]::-webkit-color-swatch { border: 3px solid #fff; border-radius: 8px; }
      #lm-panel input[type=color]::-moz-color-swatch { border: 3px solid #fff; border-radius: 8px; }
      #lm-panel input[type=range] { width: 110px; accent-color: #eb2b6d; cursor: pointer; }
      #lm-panel .lm-reset {
        padding: 10px; border: 0; border-radius: 14.4px; cursor: pointer;
        background: #eb2b6d; color: #fff; font-family: 'Comfortaa-Bold', sans-serif;
        font-size: 18px; box-shadow: 0 5px 0 rgba(0, 0, 0, 0.2);
      }
      #lm-panel .lm-reset:active { transform: translateY(3px); box-shadow: 0 2px 0 rgba(0, 0, 0, 0.2); }
    `;
    document.head.appendChild(style);
  }

  function row(label, control, valueId) {
    return `<div class="lm-row"><span>${label}</span>${control}${valueId ? `<span class="lm-value" id="${valueId}"></span>` : ''}</div>`;
  }

  function buildPanel() {
    panel = document.createElement('div');
    panel.id = 'lm-panel';
    panel.innerHTML = `
      <div class="lm-header">
        <span>Lighting</span>
        <button class="lm-close" id="lm-close" title="Close">close</button>
      </div>
      <div class="lm-section">
        <div class="lm-title">World</div>
        ${row('Sky', '<input id="lm-sky" type="color">')}
        ${row('Ground', '<input id="lm-ground" type="color">')}
        ${row('Brightness', '<input id="lm-bright" type="range" min="0" max="3" step="0.1">', 'lm-bright-v')}
      </div>
      <div class="lm-section">
        <div class="lm-title">Player glow</div>
        ${row('Color', '<input id="lm-pcolor" type="color">')}
        ${row('Intensity', '<input id="lm-pint" type="range" min="0" max="100000" step="500">', 'lm-pint-v')}
        ${row('Distance', '<input id="lm-pdist" type="range" min="0" max="1000" step="10">', 'lm-pdist-v')}
      </div>
      <button class="lm-reset" id="lm-reset">Reset lighting</button>
    `;
    document.body.appendChild(panel);
    shield(panel);

    inputs = {
      sky: document.getElementById('lm-sky'),
      ground: document.getElementById('lm-ground'),
      bright: document.getElementById('lm-bright'),
      pcolor: document.getElementById('lm-pcolor'),
      pint: document.getElementById('lm-pint'),
      pdist: document.getElementById('lm-pdist')
    };

    // Live preview while dragging, one undo step when released
    ['sky', 'ground', 'bright', 'pcolor', 'pint', 'pdist'].forEach(function (key) {
      inputs[key].addEventListener('input', changeFromPanel);
      inputs[key].addEventListener('change', function () { saveStep('Updated level lighting'); });
    });

    document.getElementById('lm-close').addEventListener('click', togglePanel);
    document.getElementById('lm-reset').addEventListener('click', function () {
      applyWorld(null);
      applyPlayer(null);
      showValues();
      redraw();
      saveStep('Reset level lighting');
    });
  }

  function changeFromPanel() {
    applyWorld({
      sky: inputs.sky.value,
      ground: inputs.ground.value,
      brightness: parseFloat(inputs.bright.value)
    });
    applyPlayer({
      color: inputs.pcolor.value,
      intensity: parseFloat(inputs.pint.value),
      distance: parseFloat(inputs.pdist.value)
    });
    showValues();
    redraw();
  }

  // Copy current values into the controls
  function showValues() {
    inputs.sky.value = world.sky;
    inputs.ground.value = world.ground;
    inputs.bright.value = world.brightness;
    inputs.pcolor.value = player.color;
    inputs.pint.value = player.intensity;
    inputs.pdist.value = player.distance;
    document.getElementById('lm-bright-v').textContent = Number(world.brightness).toFixed(1);
    document.getElementById('lm-pint-v').textContent = Math.round(player.intensity);
    document.getElementById('lm-pdist-v').textContent = Math.round(player.distance);
  }

  function togglePanel() {
    const open = panel.style.display !== 'flex';
    if (open) showValues();
    panel.style.display = open ? 'flex' : 'none';
    button.classList.toggle('selected', open);
  }

  function buildButton() {
    button = document.createElement('a');
    button.className = 'item';
    button.id = 'lm-button';
    button.title = 'Lighting';
    button.innerHTML = '<span class="icon-mask" style="mask-image: url(\'./svg/light.svg\'); -webkit-mask-image: url(\'./svg/light.svg\');"></span>';
    shield(button);
    button.addEventListener('click', togglePanel);
  }

  function refreshUI() {
    const editing = app.state == 'level-editor';
    const playing = !!app.play;

    // Put the button in the editor top bar (re-add it if the editor redrew)
    if (editing && !document.getElementById('lm-button')) {
      const bar = document.querySelector('.level-editor .options-level');
      const last = bar && bar.querySelector('.item.last');
      if (bar) bar.insertBefore(button, last || null);
    }
    if (!editing && button.parentNode) button.parentNode.removeChild(button);

    // Panel only while editing and not playing
    if (!editing || playing) {
      if (panel.style.display === 'flex') togglePanel();
    }
  }
})();
