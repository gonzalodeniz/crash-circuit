// Pantalla de resultados (RF-054, RF-055, RF-056, RF-024, RF-027, RF-051). Solo interfaz: muestra los textos
// que recibe (ganador, puesto y tiempo del jugador, desglose de sus puntos y clasificación de todos) y avisa
// con `onRepeat`, `onNewRace` y `onMenu`; no decide nada de la competición. En Contrarreloj (`showTimeTrial`,
// RF-066, RF-067) muestra solo el estado final y el tiempo total, con los mismos botones.

const LEGEND_LINES = 2; // «estimado» y «provisional»

export class ResultsScreen {
  #root;
  #texts;
  #title;
  #timeLabel;
  #details;
  #banner;
  #winner;
  #position;
  #time;
  #scoreRows;
  #scoreTotal;
  #legendLines;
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
    this.#scoreRows = document.createElement('ul');
    this.#scoreRows.className = 'results__list';
    const totalLine = this.#createSummaryLine(resultsConfig.score.totalLabel);
    totalLine.line.className = 'results__line results__total';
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
    scoreSection.append(scoreTitle, this.#scoreRows, totalLine.line, legend);

    // La tabla y los puntos van uno al lado del otro, para que todo quepa en ventanas bajas.
    const details = document.createElement('div');
    details.className = 'results__details';
    details.append(this.#createClassification(resultsConfig.classification), scoreSection);
    this.#details = details;

    // Los <button> se activan con el ratón y con Intro/Espacio sin código extra; con Tab se pasa de uno a otro.
    const actions = document.createElement('div');
    actions.className = 'results__actions';
    this.#repeatButton = this.#createButton(resultsConfig.repeatLabel, onRepeat);
    actions.append(
      this.#repeatButton,
      this.#createButton(resultsConfig.newRaceLabel, onNewRace),
      this.#createButton(resultsConfig.menuLabel, onMenu),
    );

    this.#root.append(title, this.#banner, this.#winner.line, this.#position.line, timeLabel, this.#time, details, actions);
    container.append(this.#root);
  }

  // Línea «Etiqueta: valor»; devuelve la línea y el elemento del valor.
  #createSummaryLine(label) {
    const line = document.createElement('div');
    line.className = 'results__line';
    const name = document.createElement('span');
    name.className = 'results__label';
    name.textContent = label;
    const value = document.createElement('span');
    value.className = 'results__value';
    line.append(name, value);
    return { line, value };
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
    this.#banner.textContent = this.#texts.playerWinsMessage;
    this.#banner.hidden = !view.playerWon;
    this.#winner.value.textContent = `${view.winnerName} · ${view.winnerTime}`;
    this.#position.value.textContent = view.positionText;
    this.#time.textContent = view.timeText;
    this.#scoreRows.replaceChildren(
      ...view.score.rows.map((row) => this.#createRow('li', 'span', 'results__score-row', [row.label, row.valueText])),
    );
    this.#scoreTotal.textContent = view.score.totalText;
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

  /**
   * Muestra los resultados de una contrarreloj: el estado final destacado y el tiempo total, sin ganador, puesto,
   * clasificación ni puntos (RF-066, RF-067). Da el foco a «Repetir».
   * @param {{title: string, outcomeText: string, timeLabel: string, timeText: string}} view
   */
  showTimeTrial(view) {
    this.#setCircuitParts(false);
    this.#title.textContent = view.title;
    this.#banner.textContent = view.outcomeText;
    this.#banner.hidden = false;
    this.#timeLabel.textContent = view.timeLabel;
    this.#time.textContent = view.timeText;
    this.#root.hidden = false;
    this.#repeatButton.focus();
  }

  // Las líneas del ganador y del puesto, la clasificación y los puntos: solo en los resultados de un circuito.
  #setCircuitParts(visible) {
    for (const element of [this.#winner.line, this.#position.line, this.#details]) element.hidden = !visible;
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
