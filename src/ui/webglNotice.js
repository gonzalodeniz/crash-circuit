// Aviso de navegador sin gráficos 3D (RNF-01): lo muestra `main.js` en lugar del juego si no se ha podido crear el
// renderizador WebGL, para que el jugador no vea una pantalla en blanco. Solo interfaz.

/**
 * Inserta el aviso en `container` y lo devuelve.
 * @param {HTMLElement} container elemento donde se inserta el aviso
 * @param {{title: string, message: string, hint: string}} texts sección `ui.webglNotice` de CONFIG
 * @returns {HTMLElement} el elemento del aviso
 */
export function showWebglNotice(container, texts) {
  const root = document.createElement('div');
  root.id = 'webgl-notice';
  root.className = 'webgl-notice';
  // `alert`: los lectores de pantalla lo anuncian nada más aparecer.
  root.setAttribute('role', 'alert');

  const title = document.createElement('h1');
  title.className = 'webgl-notice__title';
  title.textContent = texts.title;

  const message = document.createElement('p');
  message.className = 'webgl-notice__message';
  message.textContent = texts.message;

  const hint = document.createElement('p');
  hint.className = 'webgl-notice__hint';
  hint.textContent = texts.hint;

  root.append(title, message, hint);
  container.append(root);
  return root;
}
