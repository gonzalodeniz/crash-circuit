// Pantalla de resultados (RF-054, RF-055, RF-056, RF-024, RF-027, RF-051). Solo interfaz: muestra los textos
// que recibe (ganador, puesto y tiempo del jugador, desglose de sus puntos y clasificación de todos) y avisa
// con `onRepeat`, `onNewRace` y `onMenu`; no decide nada de la competición. En Contrarreloj (`showTimeTrial`,
// RF-066, RF-067, RF-072) muestra el estado final, el tiempo total, los tramos, la distancia y el desglose de sus
// puntos, sin ganador, puesto, clasificación ni leyenda de estimaciones, con los mismos botones.

const LEGEND_LINES = 2; // «estimado» y «provisional»

export class ResultsScreen {
  #root;
  #texts;
  #title;
  #timeLabel;
  #banner;
  #winner;
  #position;
  #time;
  #sections;
  #distance;
  #scoreTitle;
  #scoreRows;
  #scoreTotalLabel;
  #scoreTotal;
  #legend;
  #legendLines;
  #classification;
  #classificationRows;
  #repeatButton; // recibe el foco al mostrar la pantalla
  #actions = []; // cada botón con su escucha, para quitarlos al destruir la pantalla

  /**
   * @param {HTMLElement} container elemento donde se inserta la pantalla
   * @param {object} resultsConfig sección `ui.results` de CONFIG
   * @param {{onRepeat: () => void, onNewRace: () => void, onMenu: () => void}} callbacks acciones que el
   *   jugador puede elegir: repetir la carrera (RF-057), elegir otra (RF-058) o volver al menú (RF-008)
   */
  constructor(container, resultsConfig, { onRepeat, onNewRace, onMenu }) {
    this.#root = document.createElement('div');
    this.#root.id = 'results-screen';
    this.#root.className = 'results';
    this.#root.hidden = true;
    this.#texts = resultsConfig;

    const title = document.createElement('h2');
    title.className = 'results__title';
    title.textContent = resultsConfig.title;
    this.#title = title;

    // Aviso destacado: solo se ve si gana el jugador.
    this.#banner = document.createElement('div');
    this.#banner.className = 'results__banner';
    this.#banner.textContent = resultsConfig.playerWinsMessage;
    this.#banner.hidden = true;

    this.#winner = this.#createSummaryLine(resultsConfig.winnerLabel);
    this.#position = this.#createSummaryLine(resultsConfig.positionLabel);
    // Solo de la contrarreloj: sus etiquetas llegan con los textos de `showTimeTrial`.
    this.#sections = this.#createSummaryLine('');
    this.#distance = this.#createSummaryLine('');

    const timeLabel = document.createElement('div');
    timeLabel.className = 'results__label';
    timeLabel.textContent = resultsConfig.timeLabel;
    this.#timeLabel = timeLabel;

    this.#time = document.createElement('div');
    this.#time.className = 'results__time';
    this.#time.setAttribute('aria-live', 'polite');

    // Puntos del jugador: una fila por componente y el total al final (RF-051, RN-06).
    const scoreSection = document.createElement('div');
    scoreSection.className = 'results__score';
    const scoreTitle = document.createElement('div');
    scoreTitle.className = 'results__label';
    scoreTitle.textContent = resultsConfig.score.title;
    this.#scoreTitle = scoreTitle;
    this.#scoreRows = document.createElement('ul');
    this.#scoreRows.className = 'results__list';
    const totalLine = this.#createSummaryLine(resultsConfig.score.totalLabel);
    totalLine.line.className = 'results__line results__total';
    this.#scoreTotalLabel = totalLine.label;
    this.#scoreTotal = totalLine.value;
    // Leyenda de «estimado» y «provisional», bajo los puntos para que se vea sin desplazar la pantalla.
    const legend = document.createElement('div');
    legend.className = 'results__legend';
    const legendTitle = document.createElement('div');
    legendTitle.className = 'results__legend-title';
    legendTitle.textContent = resultsConfig.legend.title;
    this.#legendLines = document.createElement('ul');
    this.#legendLines.className = 'results__legend-list';
    // Elementos fijos, reutilizados en cada carrera (RNF-04): hay como mucho una línea por marca.
    for (let i = 0; i < LEGEND_LINES; i++) this.#legendLines.append(document.createElement('li'));
    legend.append(legendTitle, this.#legendLines);
    this.#legend = legend;
    scoreSection.append(scoreTitle, this.#scoreRows, totalLine.line, legend);

    // La tabla y los puntos van uno al lado del otro, para que todo quepa en ventanas bajas.
    const details = document.createElement('div');
    details.className = 'results__details';
    this.#classification = this.#createClassification(resultsConfig.classification);
    details.append(this.#classification, scoreSection);

    // Los <button> se activan con el ratón y con Intro/Espacio sin código extra; con Tab se pasa de uno a otro.
    const actions = document.createElement('div');
    actions.className = 'results__actions';
    this.#repeatButton = this.#createButton(resultsConfig.repeatLabel, onRepeat);
    actions.append(
      this.#repeatButton,
      this.#createButton(resultsConfig.newRaceLabel, onNewRace),
      this.#createButton(resultsConfig.menuLabel, onMenu),
    );

    this.#root.append(
      title,
      this.#banner,
      this.#winner.line,
      this.#position.line,
      timeLabel,
      this.#time,
      this.#sections.line,
      this.#distance.line,
      details,
      actions,
    );
    container.append(this.#root);
  }

  // Línea «Etiqueta: valor»; devuelve la línea y los elementos de la etiqueta y del valor.
  #createSummaryLine(label) {
    const line = document.createElement('div');
    line.className = 'results__line';
    const name = document.createElement('span');
    name.className = 'results__label';
    name.textContent = label;
    const value = document.createElement('span');
    value.className = 'results__value';
    line.append(name, value);
    return { line, label: name, value };
  }

  // Fila de una lista o de una tabla: una celda por texto.
  #createRow(rowTag, cellTag, className, texts) {
    const row = document.createElement(rowTag);
    row.className = className;
    for (const text of texts) {
      const cell = document.createElement(cellTag);
      cell.textContent = text;
      row.append(cell);
    }
    return row;
  }

  // Tabla de todos los participantes (RF-054): puesto, nombre, tiempo con la marca de «estimado» (RF-055) y
  // puntos con la marca de «provisional»; cada marca lleva un símbolo además de la palabra.
  #createClassification(texts) {
    const table = document.createElement('table');
    table.className = 'results__classification';
    const caption = document.createElement('caption');
    caption.className = 'results__label';
    caption.textContent = texts.title;
    const head = document.createElement('thead');
    // Las columnas de las marcas no llevan título: así cada título queda alineado sobre sus valores.
    const headings = [texts.positionHeader, texts.nameHeader, texts.timeHeader, '', texts.pointsHeader, ''];
    head.append(this.#createRow('tr', 'th', 'results__headings', headings));
    this.#classificationRows = document.createElement('tbody');
    table.append(caption, head, this.#classificationRows);
    return table;
  }

  #createButton(label, action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'results__button';
    button.textContent = label;
    const onClick = () => action();
    button.addEventListener('click', onClick);
    this.#actions.push({ button, onClick });
    return button;
  }

  /**
   * Muestra la pantalla con los textos ya preparados y da el foco a «Repetir».
   * @param {{playerWon: boolean, winnerName: string, winnerTime: string, positionText: string, timeText: string,
   *   classification: Array<{positionText: string, name: string, timeText: string, estimatedMarkText: string,
   *     estimated: boolean, pointsText: string, provisionalMarkText: string, isPlayer: boolean}>,
   *   legend: {title: string, lines: string[]},
   *   score: {rows: Array<{label: string, valueText: string}>, totalText: string}}} view
   */
  show(view) {
    this.#setCircuitParts(true);
    this.#title.textContent = this.#texts.title;
    this.#timeLabel.textContent = this.#texts.timeLabel;
    this.#scoreTitle.textContent = this.#texts.score.title;
    this.#scoreTotalLabel.textContent = this.#texts.score.totalLabel;
    this.#banner.textContent = this.#texts.playerWinsMessage;
    this.#banner.hidden = !view.playerWon;
    this.#winner.value.textContent = `${view.winnerName} · ${view.winnerTime}`;
    this.#position.value.textContent = view.positionText;
    this.#time.textContent = view.timeText;
    this.#showScore(view.score);
    [...this.#legendLines.children].forEach((item, index) => {
      item.textContent = view.legend.lines[index] ?? '';
      item.hidden = index >= view.legend.lines.length;
    });
    this.#classificationRows.replaceChildren(
      ...view.classification.map((row) => {
        const classes = ['results__row'];
        if (row.isPlayer) classes.push('results__row--player');
        if (row.estimated) classes.push('results__row--estimated');
        const texts = [row.positionText, row.name, row.timeText, row.estimatedMarkText, row.pointsText, row.provisionalMarkText];
        return this.#createRow('tr', 'td', classes.join(' '), texts);
      }),
    );
    this.#root.hidden = false;
    this.#repeatButton.focus();
  }

  // Filas del desglose de puntos y total, en los dos modos.
  #showScore(score) {
    this.#scoreRows.replaceChildren(
      ...score.rows.map((row) => this.#createRow('li', 'span', 'results__score-row', [row.label, row.valueText])),
    );
    this.#scoreTotal.textContent = score.totalText;
  }

  /**
   * Muestra los resultados de una contrarreloj: el estado final destacado, el tiempo total, los tramos completados,
   * la distancia recorrida y el desglose de los puntos (RF-066, RF-067, RF-072, RN-10), sin ganador, puesto,
   * clasificación ni leyenda de estimados y provisionales. Da el foco a «Repetir».
   * @param {{title: string, outcomeText: string, timeLabel: string, timeText: string, sectionsLabel: string,
   *   sectionsText: string, distanceLabel: string, distanceText: string,
   *   score: {title: string, rows: Array<{label: string, valueText: string}>, totalLabel: string, totalText: string}}} view
   */
  showTimeTrial(view) {
    this.#setCircuitParts(false);
    this.#title.textContent = view.title;
    this.#banner.textContent = view.outcomeText;
    this.#banner.hidden = false;
    this.#timeLabel.textContent = view.timeLabel;
    this.#time.textContent = view.timeText;
    this.#sections.label.textContent = view.sectionsLabel;
    this.#sections.value.textContent = view.sectionsText;
    this.#distance.label.textContent = view.distanceLabel;
    this.#distance.value.textContent = view.distanceText;
    this.#scoreTitle.textContent = view.score.title;
    this.#scoreTotalLabel.textContent = view.score.totalLabel;
    this.#showScore(view.score);
    this.#root.hidden = false;
    this.#repeatButton.focus();
  }

  // Lo propio de cada modo: el ganador, el puesto, la clasificación y su leyenda solo en un circuito; los tramos y
  // la distancia solo en contrarreloj. Los puntos se ven en los dos.
  #setCircuitParts(circuit) {
    for (const element of [this.#winner.line, this.#position.line, this.#classification, this.#legend]) element.hidden = !circuit;
    for (const element of [this.#sections.line, this.#distance.line]) element.hidden = circuit;
  }

  hide() {
    this.#root.hidden = true;
  }

  /** Quita la pantalla y sus escuchas. */
  dispose() {
    for (const { button, onClick } of this.#actions) button.removeEventListener('click', onClick);
    this.#actions = [];
    this.#root.remove();
  }
}
