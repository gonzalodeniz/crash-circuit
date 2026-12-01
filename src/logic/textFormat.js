// Plantillas de los textos que ve el jugador. Lógica pura (RNF-05).

/** Sustituye cada `{clave}` de la plantilla por su valor. */
export function fillTemplate(template, values) {
  return template.replace(/\{(\w+)\}/g, (_, key) => String(values[key]));
}
