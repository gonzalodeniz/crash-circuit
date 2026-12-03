// Mantener Intro pulsada repite la pulsación de los botones. Sin esto, una sola pulsación larga encadenaría
// pantallas: la nueva da el foco a un botón y la repetición lo activaría. Solo interfaz.

/**
 * Escucha de `keydown` para el elemento raíz de una pantalla: anula las repeticiones de Intro.
 * @param {KeyboardEvent} event
 */
export function ignoreRepeatedEnter(event) {
  if (event.key === 'Enter' && event.repeat) event.preventDefault();
}
