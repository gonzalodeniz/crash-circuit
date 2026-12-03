// Punto de entrada: arranca el juego solo si el navegador puede mostrar gráficos 3D (RNF-01). Si no puede, el
// jugador ve un aviso que lo explica en lugar de una pantalla en blanco, y el juego no arranca.
import { WebGLRenderer } from 'three';
import { CONFIG } from './config/config.js';
import { startGame } from './game.js';
import { showWebglNotice } from './ui/webglNotice.js';

/** El renderizador WebGL sobre `canvas`, o `null` si el navegador no puede crearlo. */
function createWebglRenderer(canvas) {
  try {
    return new WebGLRenderer({ canvas, antialias: true });
  } catch {
    // Three.js lanza un error si no consigue el contexto WebGL 2 (navegador sin WebGL, WebGL desactivado o sin
    // aceleración por hardware) y ya lo anota en la consola.
    return null;
  }
}

const webglRenderer = createWebglRenderer(document.getElementById('game-canvas'));
if (webglRenderer) startGame(webglRenderer);
else showWebglNotice(document.body, CONFIG.ui.webglNotice);
