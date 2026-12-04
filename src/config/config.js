// Módulo ÚNICO de configuración del juego.
// Todos los valores marcados como «propuesta» en la sección 4 de
// docs/product/02_REQUISITOS_FUNCIONALES.md viven aquí y nunca fijos en el resto del código.
// Para añadir un parámetro: agrégalo a este objeto (se congela en profundidad al cargarse)
// y léelo desde el resto de módulos importando `CONFIG`.

function deepFreeze(obj) {
  for (const value of Object.values(obj)) {
    if (value !== null && typeof value === 'object') deepFreeze(value);
  }
  return Object.freeze(obj);
}

export const CONFIG = deepFreeze({
  // Controles (propuesta: convención por validar con prueba de juego).
  controls: {
    steerLeft: 'ArrowLeft',
    steerRight: 'ArrowRight',
    accelerate: 'ArrowUp',
    brakeReverse: 'ArrowDown',
    // Propuesta: pausa y reanudación con Esc o P (códigos `KeyboardEvent.code`).
    pause: ['Escape', 'KeyP'],
  },

  // Puntuación (RN-06, `logic/scoring.js`): vale igual para los diez. Propuestas iniciales, pendientes de
  // calibrar. `accidentPenalty` son los puntos que resta cada destrucción (RF-053). El texto del HUD está en
  // `ui.hud.pointsFormat`.
  scoring: {
    // Puntos por llegada: índice 0 = 1.º puesto ... índice 9 = 10.º.
    positionPoints: [100, 80, 65, 55, 45, 35, 25, 15, 10, 5],
    overtakeBonus: 5,
    // Adelantamientos (RF-052, `logic/overtakes.js`): s de carrera que hay que mantener el puesto ganado y
    // veces que se puede puntuar por adelantar al mismo rival en toda la carrera (regla antiabuso).
    overtakeHoldTime: 2,
    overtakeMaxPerRival: 1,
    // Vueltas rápidas (RF-051, `logic/lapTimes.js`): puntos por cada vuelta válida que mejora la mejor
    // personal (la primera no puntúa) y s que hay que rebajarla como mínimo (regla antifraude).
    fastLapBonus: 10,
    fastLapMinImprovement: 0.01,
    accidentPenalty: 10,
  },

  // Diferencia del jugador con el líder (RF-048): el tiempo desde que el líder pasó por donde está ahora el
  // jugador. Valores iniciales (propuestas: la visión deja abierta su tolerancia), pendientes de calibrar
  // jugando. El redondeo y el formato están en `ui.hud.gap`. No tiene tope.
  leaderGap: {
    sampleSpacing: 5, // metros entre las marcas del recorrido en las que se anota la hora de paso
    smoothingTime: 0.3, // s: constante del suavizado del valor mostrado (0 lo desactiva)
  },

  // Tiempos estimados de quienes siguen en pista cuando termina el jugador (RF-055, RN-05,
  // `logic/estimation.js`). El algoritmo y estos valores son propuestas iniciales, pendientes de calibrar (E8).
  estimation: {
    smoothingTime: 8, // s: constante de la media exponencial del ritmo reciente
    minPace: 10, // m/s: ritmo mínimo con el que se proyecta (coche parado o destruido)
    maxPace: 45, // m/s: ritmo máximo con el que se proyecta
    minRemainingTime: 0.01, // s: lo mínimo que se le suma al cronómetro, para no igualar a una llegada real
  },

  // Rendimiento: objetivo, no garantía (RNF-03).
  performance: {
    targetFps: 60,
    // Propuesta: fracción del tiempo de un fotograma (1 / `targetFps`) que puede gastar un paso de la lógica de
    // la carrera; el resto queda para dibujar y para el sonido. Con 60 FPS y 0,25, unos 4,2 ms. Es el
    // presupuesto que comprueba `tests/performance.test.js` (`logicStepBudgetMs` de `dev/perfScenario.js`).
    logicBudgetShare: 0.25,
    // Escenario de medición (solo en desarrollo: `npm run dev` y `?medicion` en la dirección, o
    // `?medicion=contrarreloj` para la variante de la contrarreloj, `timeTrial`; el build publicado no lo incluye).
    // Carrera en el circuito de dificultad `difficulty` con los diez participantes, el jugador
    // conducido por un piloto automático y, cada `crashInterval` s de carrera desde `firstCrashAt`, los
    // `simultaneousCrashes` coches más cercanos al jugador (él incluido) destruidos a la vez. `seed` fija el
    // azar de los rivales y del piloto. `crash` es cómo se provoca cada destrucción: una roca de `rockRadius`
    // metros aparece a `rockGap` metros del morro durante un solo paso y el coche llega a ella a `extraSpeed` m/s
    // por encima del umbral de golpe fuerte (`impact.strongSpeed`). El panel de medición se actualiza cada
    // `refreshInterval` s con lo medido en los últimos `sampleWindow` s.
    scenario: {
      urlParam: 'medicion',
      difficulty: 'hard',
      laps: 5,
      seed: 136,
      firstCrashAt: 3,
      crashInterval: 6,
      simultaneousCrashes: 3,
      crash: { rockRadius: 1, rockGap: 0.1, extraSpeed: 10 },
      refreshInterval: 0.5,
      sampleWindow: 2,
      // Variante de la contrarreloj (RNF-10, #164): con `?medicion=contrarreloj` (`urlValue`) el escenario es la
      // ruta de dificultad `difficulty` (la de más tráfico), con su tráfico, el estilo arcade y los efectos, y el
      // jugador conducido por un piloto de ruta (`pilot`). Solo está el jugador, así que cada destrucción es la
      // suya: la primera a los `firstCrashAt` s y después cada `crashInterval` s, con la misma roca de `crash`.
      // `pilot`: mira `lookahead` m por delante, va a `topSpeed` m/s (a `cornerSpeed` si el rumbo se desvía más de
      // `tightCorner` rad), gira con zona muerta `deadZone` rad y frena si se pasa `brakeMargin` m/s. Elige el carril
      // con el coche de tráfico más lejano entre `scanBehind` m por detrás y `scanAhead` m por delante (un coche
      // ocupa un carril si está a menos de `laneTolerance` m de él), con `laneChangeCost` m de penalización por
      // metro de cambio; si el más cercano de su carril está a menos de `followDistance` m, va `followMargin` m/s
      // más despacio que él.
      timeTrial: {
        urlValue: 'contrarreloj',
        difficulty: 'hard',
        firstCrashAt: 5,
        crashInterval: 20,
        pilot: {
          lookahead: 15,
          topSpeed: 40,
          cornerSpeed: 20,
          tightCorner: 0.25,
          deadZone: 0.03,
          brakeMargin: 4,
          scanAhead: 70,
          scanBehind: 6,
          laneTolerance: 3,
          laneChangeCost: 0.5,
          followDistance: 25,
          followMargin: 2,
        },
      },
    },
  },

  // Sonido (RF-059): efectos sintetizados con la Web Audio API (sin ficheros de sonido ni música). Valores
  // iniciales (propuestas), pendientes de calibrar en E8. Volúmenes de 0 a 1, frecuencias en Hz, tiempos en s.
  audio: {
    masterVolume: 0.7, // volumen general
    // Pitido de cada número de la cuenta atrás y sonido de la salida (más agudo y largo). `wave` es la forma
    // de onda del oscilador y `fade`, lo que tarda en entrar y en salir (menos de la mitad de `duration`).
    countdown: { wave: 'square', frequency: 440, duration: 0.18, volume: 0.2, fade: 0.01 },
    go: { wave: 'square', frequency: 880, duration: 0.6, volume: 0.25, fade: 0.02 },
    // Aviso de checkpoint válido en Contrarreloj (RF-065): un pitido agudo y corto, distinto de la cuenta atrás.
    checkpoint: { wave: 'triangle', frequency: 1320, duration: 0.25, volume: 0.25, fade: 0.02 },
    // Motor del coche del jugador: cada rango va de parado (`idle`) a la velocidad máxima (`max`).
    engine: {
      wave: 'sawtooth',
      subWave: 'square', // segundo oscilador, más grave
      subRatio: 0.5, // su frecuencia respecto a la del principal
      frequency: { idle: 55, max: 220 },
      volume: { idle: 0.08, max: 0.18 },
      cutoff: { idle: 400, max: 2000 }, // corte del filtro: más brillante cuanto más rápido
      smoothing: 0.08, // constante de tiempo con la que el tono sigue a la velocidad
    },
    // Los derrapes, golpes y explosiones salen de un ruido generado al activar el sonido, de estos segundos,
    // que se repite en bucle.
    noiseDuration: 1,
    // Derrape del coche del jugador. Empieza al girar con la dirección de al menos `minSteer` (de 0 a 1) a
    // `minSpeed` m/s o más, o al deslizarse de costado a `minSlide` m/s (golpe de otro coche), y termina al
    // bajar de la fracción `releaseRatio` de esos umbrales, para que no se corte y vuelva en cada paso.
    skid: {
      minSteer: 0.9,
      minSpeed: 28,
      minSlide: 5,
      releaseRatio: 0.8,
      frequency: 1700, // filtro de paso de banda: da el chirrido de los neumáticos
      q: 6, // lo estrecha que es esa banda
      volume: 0.22,
      attack: 0.03, // constante de tiempo con la que entra
      release: 0.12, // s que tarda en apagarse
    },
    // Golpes contra coches, límites y obstáculos. Leve o fuerte según `impact`. El volumen va de `min` (el
    // golpe más flojo) a `max` (en el umbral de colisión; el fuerte siempre suena en `max`) y `cutoff` es el
    // corte del filtro: cuanto más bajo, más grave.
    hit: {
      cooldown: 0.25, // s de carrera antes de que el mismo coche vuelva a sonar (roces seguidos)
      mergeDistance: 6, // m: golpes del mismo paso a esta distancia o menos son un solo choque y suenan una vez
      light: { cutoff: 1400, duration: 0.12, attack: 0.005, volume: { min: 0.12, max: 0.3 } },
      strong: { cutoff: 500, duration: 0.4, attack: 0.005, volume: { min: 0.6, max: 0.6 } },
    },
    // Explosión de un coche destruido: ruido que se va apagando y un golpe grave que cae de tono.
    explosion: {
      duration: 1.4,
      attack: 0.01,
      volume: 0.8,
      cutoff: { start: 2400, end: 80 },
      thump: { wave: 'sine', frequency: { start: 90, end: 30 }, volume: 0.7 },
    },
    // Golpes y explosiones de los rivales: a todo volumen hasta `full` metros del coche del jugador y, desde
    // ahí, cada vez menos, hasta no oírse a `silent` metros.
    distance: { full: 10, silent: 180 },
    maxCrashSounds: 8, // golpes y explosiones sonando a la vez; si no caben, quedan los que más se oyen
  },

  // Rendimiento del coche, compartido por todos los modelos y pilotos (RF-003, RN-07):
  // la dificultad nunca sale de aquí. Valores iniciales de la conducción arcade (RF-011),
  // pendientes de calibrar jugando. Unidades: metros, segundos y radianes.
  carPerformance: {
    maxSpeed: 45, // m/s hacia delante
    maxReverseSpeed: 12, // m/s marcha atrás
    acceleration: 20, // m/s² con la flecha arriba
    reverseAcceleration: 10, // m/s² en marcha atrás
    brakeDeceleration: 40, // m/s² al frenar (mayor que la inercia, para detener antes)
    coastDeceleration: 8, // m/s² sin pedal (inercia)
    steerRate: 1.9, // rad/s de giro con la dirección a fondo
    steerResponse: 6, // variación máxima de la dirección por segundo (de -1 a 1): suaviza el volante
    fullSteerSpeed: 8, // m/s a partir de los cuales el coche gira con toda su capacidad
    highSpeedSteerLoss: 0.35, // fracción de giro que se pierde a velocidad máxima (de 0 a 1)
    stopSpeedEpsilon: 0.05, // m/s por debajo de los cuales se considera que el coche está parado
    maxStep: 1 / 30, // s: paso de tiempo máximo por actualización, para evitar saltos
  },

  // Circular fuera de la calzada (RF-013): vale igual para los diez coches y para cualquier modelo (RN-07).
  // Reduce la velocidad y no suma progreso. Valores iniciales (propuestas), pendientes de calibrar jugando.
  offRoad: {
    margin: 0, // metros que el centro del coche puede rebasar el borde de la calzada sin penalización
    maxSpeedFactor: 0.4, // fracción de la velocidad máxima (hacia delante y marcha atrás) alcanzable fuera
    accelerationFactor: 0.5, // fracción de la aceleración (hacia delante y marcha atrás) disponible fuera
    deceleration: 25, // m/s²: ritmo mínimo al que pierde velocidad quien va por encima del máximo de fuera
    // Metros de trazado que se reconocen de golpe al volver a la calzada (RN-01): perdona pisar fuera un
    // momento. Con un salto mayor, el progreso no avanza hasta regresar o cruzar el checkpoint pendiente.
    // Debe superar de sobra lo que avanza un coche en un paso (`maxSpeed * maxStep`, 1,5 m).
    maxRejoinAdvance: 10,
  },

  // Golpes contra los límites y obstáculos del escenario (RF-015, RF-033): valen igual para los diez
  // coches. Valores iniciales (propuestas), pendientes de calibrar jugando.
  collision: {
    headOnCos: 0.8, // coseno del ángulo con la perpendicular desde el que el golpe es de frente (unos 37 grados)
    bounce: 0.25, // fracción de la velocidad con la que se sale rebotado tras un golpe de frente
    scrapeSpeedLoss: 0.25, // fracción de velocidad que quita un golpe de refilón, ponderada por su ángulo
    deflectionStep: 0.2, // rad que como mucho se desvía el rumbo en cada contacto de refilón
    // Precisión de la detección: el movimiento de un paso se comprueba en tramos de como mucho estos
    // metros (menos que la anchura de un coche), así nada se atraviesa a ninguna velocidad.
    maxSweepStep: 0.5,
    maxPushIterations: 4, // pasadas para separar un coche que toca varios objetos a la vez
  },

  // Contacto entre coches (RF-033): los diez son sólidos entre sí y reaccionan igual, con cualquier modelo
  // (RN-07). El tamaño con el que chocan es el rectángulo de `race.car`. Valores iniciales (propuestas),
  // pendientes de calibrar jugando.
  carContact: {
    // Rebote: con 0 salen a la misma velocidad y con 1 la intercambian por completo. Es también la fracción
    // de velocidad que conserva un coche encajonado que no puede avanzar.
    restitution: 0.3,
    speedLoss: 0.2, // fracción de velocidad que además pierden los dos, ponderada por la violencia del golpe
    spinFactor: 0.01, // rad que gira un coche por cada m/s de golpe y metro de descentrado
    maxSpin: 0.12, // rad: giro máximo que provoca un contacto
    slideDeceleration: 20, // m/s²: ritmo al que se apaga el deslizamiento lateral de un golpe
    maxSlideSpeed: 12, // m/s: deslizamiento lateral máximo
    maxSweepStep: 0.5, // m: precisión de la detección (menos que medio coche), para que no se atraviesen
    maxPushIterations: 4, // pasadas para separar varios coches amontonados
  },

  // Intensidad de los golpes (RF-034) contra coches, límites y obstáculos: valen igual para los diez coches.
  // La intensidad es la velocidad de impacto: la de acercamiento en la dirección del choque. Valores
  // iniciales (propuestas), pendientes de calibrar jugando.
  impact: {
    // Umbral de colisión (propuesta): desde esta velocidad de impacto el golpe es fuerte y destruye el coche
    // (RF-035, RF-036).
    strongSpeed: 20, // m/s
    minSpeed: 2, // m/s: por debajo es un simple contacto (coches apoyados en el pelotón), sin daño
    // Consecuencias de cada clase de golpe. `damage` es el daño visual que suma (de 0 a 1) sin pasar de
    // `maxDamage`, y `effectDuration`, los segundos que dura la reacción (chispas, humo). La pérdida de
    // velocidad de un golpe leve es la de `collision` y `carContact`; el fuerte destruye el coche, que se
    // queda parado donde ha chocado (véase `destruction`).
    light: { damage: 0.1, maxDamage: 0.3, effectDuration: 0.25 },
    strong: { damage: 0.7, maxDamage: 1, effectDuration: 0.9 },
  },

  // Coche destruido (RF-038, RN-04): vale igual para los diez.
  destruction: {
    lockDuration: 3, // s de tiempo activo de simulación sin poder conducirlo
  },

  // Reaparición tras la destrucción (RF-039, RF-042, RN-04): vale igual para los diez. Valores iniciales
  // (propuestas), pendientes de calibrar jugando.
  respawn: {
    exitSpeed: 0, // m/s hacia delante con los que sale el coche nuevo
    // Protección tras la reaparición (propuesta de la sección 4 de los requisitos): s de tiempo activo en
    // los que ningún golpe destruye el coche.
    protectionDuration: 2,
    // Búsqueda del sitio: se parte del último avance válido y, si está ocupado, se prueba a los lados y más
    // atrás, nunca más adelante.
    searchStep: 2, // m entre dos intentos hacia atrás
    maxSearchDistance: 150, // m que como mucho se retrocede; si no hay sitio, se reintenta en el paso siguiente
    lateralStep: 3, // m entre dos intentos hacia los lados, sin sacar el coche de la calzada
    clearance: 1, // m libres que como mínimo quedan hasta otro coche o un objeto
    // s hacia delante en los que se mira por dónde pasarán los coches en marcha, para no reaparecer delante de
    // uno que llega lanzado. Con 1 s, quien venga de más lejos alcanza al coche ya en marcha sin golpe fuerte.
    approachTime: 1,
    gateClearance: 3, // m que como mínimo queda por detrás del checkpoint o la meta que tiene pendiente
  },

  // Catálogo de modelos de coche (RF-002). Los cuatro comparten el rendimiento de `carPerformance`
  // y las dimensiones de `race.car`: solo cambia el aspecto (RF-003, RN-07). Los nombres son
  // provisionales y el aspecto se genera con formas simples, a la espera de assets definitivos.
  // `appearance`: colores (hex) y proporciones de la carrocería y la cabina respecto a
  // `render.car.height` y a las dimensiones del coche; `stripe` y `spoiler` activan los adornos.
  cars: {
    defaultModelId: 'rayo', // modelo preseleccionado al abrir la selección
    models: [
      {
        id: 'rayo',
        name: 'Rayo',
        appearance: {
          bodyColor: 0xd62828, cabinColor: 0x222831, accentColor: 0xf2f2f2,
          bodyHeightRatio: 0.5, cabinWidthRatio: 0.8, cabinHeightRatio: 0.45,
          cabinLengthRatio: 0.45, cabinOffsetRatio: 0.08, stripe: false, spoiler: false,
        },
      },
      {
        id: 'bruma',
        name: 'Bruma',
        appearance: {
          bodyColor: 0x1d6fd8, cabinColor: 0x0b1b33, accentColor: 0xf2f2f2,
          bodyHeightRatio: 0.38, cabinWidthRatio: 0.7, cabinHeightRatio: 0.38,
          cabinLengthRatio: 0.55, cabinOffsetRatio: 0.02, stripe: true, spoiler: false,
        },
      },
      {
        id: 'trueno',
        name: 'Trueno',
        appearance: {
          bodyColor: 0xf6c90e, cabinColor: 0x3b2a14, accentColor: 0x222831,
          bodyHeightRatio: 0.62, cabinWidthRatio: 0.9, cabinHeightRatio: 0.55,
          cabinLengthRatio: 0.32, cabinOffsetRatio: 0.16, stripe: false, spoiler: true,
        },
      },
      {
        id: 'jade',
        name: 'Jade',
        appearance: {
          bodyColor: 0x2bb673, cabinColor: 0x10281c, accentColor: 0xff7f11,
          bodyHeightRatio: 0.44, cabinWidthRatio: 0.6, cabinHeightRatio: 0.36,
          cabinLengthRatio: 0.28, cabinOffsetRatio: -0.1, stripe: true, spoiler: true,
        },
      },
    ],
  },

  // Textos de la interfaz (no son «propuesta» de producto; nombres finales pendientes de calibrar).
  ui: {
    menu: {
      title: 'Crash Circuit',
      startLabel: 'Empezar',
    },
    // Aviso que sustituye al juego si el navegador no puede mostrar gráficos 3D (RNF-01, `ui/webglNotice.js`).
    webglNotice: {
      title: 'No se puede jugar en este navegador',
      message: 'Crash Circuit necesita un navegador de escritorio con los gráficos 3D (WebGL) activados.',
      hint: 'Prueba con la versión actual de Chrome, Edge o Firefox y comprueba que la aceleración por hardware '
        + 'está activada en sus ajustes. Después, vuelve a cargar la página.',
    },
    // Elección del modo de juego (RF-061): primer paso de la selección, antes del coche. `modes` tiene el nombre y
    // la descripción de cada modo, por su identificador (`GameMode` de `logic/gameMode.js`).
    modeSelection: {
      title: 'Elige el modo',
      confirmLabel: 'Siguiente',
      backLabel: 'Volver',
      groupLabel: 'Modos de juego',
      modes: {
        CIRCUITO: { name: 'Circuito', description: 'Carrera por vueltas contra nueve rivales.' },
        CONTRARRELOJ: { name: 'Contrarreloj', description: 'Ruta de la salida a la meta, sin rivales.' },
      },
    },
    // Pantalla de selección de coche (RF-002): segundo paso, al que sigue el del circuito o el de la ruta.
    selection: {
      title: 'Elige tu coche',
      confirmLabel: 'Siguiente',
      backLabel: 'Volver',
      groupLabel: 'Modelos de coche',
    },
    // Pantalla de selección de circuito y vueltas (RF-004, RF-005, RF-006): segundo paso; al confirmar
    // se pasa al resumen.
    trackSelection: {
      title: 'Elige tu circuito',
      confirmLabel: 'Siguiente',
      backLabel: 'Volver',
      groupLabel: 'Circuitos',
      difficultyLabel: 'Dificultad',
      lengthLabel: 'Longitud',
      lengthUnit: 'm',
      curvesLabel: 'Curvas',
      lapsTitle: 'Vueltas',
      lapsGroupLabel: 'Número de vueltas',
      difficultyLabels: { veryEasy: 'Muy fácil', easy: 'Fácil', medium: 'Medio', hard: 'Difícil' },
    },
    // Pantalla de selección de ruta del modo Contrarreloj (RF-062): en lugar del circuito, sin vueltas; al
    // confirmar se pasa al resumen. La dificultad se muestra con `trackSelection.difficultyLabels`.
    routeSelection: {
      title: 'Elige tu ruta',
      confirmLabel: 'Siguiente',
      backLabel: 'Volver',
      groupLabel: 'Rutas',
      difficultyLabel: 'Dificultad',
      lengthLabel: 'Longitud',
      lengthUnit: 'm',
      sectionsLabel: 'Tramos',
    },
    // Resumen de la selección (RF-007): último paso; al confirmar empieza la partida. La dificultad se
    // muestra con las etiquetas de `trackSelection.difficultyLabels`. En Contrarreloj se muestra la ruta en lugar
    // del circuito y no hay vueltas.
    summary: {
      title: 'Tu carrera',
      modeLabel: 'Modo',
      carLabel: 'Coche',
      trackLabel: 'Circuito',
      routeLabel: 'Ruta',
      difficultyLabel: 'Dificultad',
      lapsLabel: 'Vueltas',
      confirmLabel: '¡A correr!',
      backLabel: 'Volver',
    },
    // Pantalla de resultados al terminar la carrera (RF-054, RF-056). `{position}`, `{total}` se sustituyen.
    results: {
      title: 'Carrera terminada',
      timeLabel: 'Tu tiempo',
      repeatLabel: 'Repetir',
      newRaceLabel: 'Elegir otra carrera', // va a la selección sin pasar por el menú (RF-058)
      menuLabel: 'Menú',
      playerWinsMessage: '¡Has ganado la carrera!', // aviso destacado si gana el jugador (RF-024)
      winnerLabel: 'Ganador',
      positionLabel: 'Tu puesto',
      // Misma forma que en el HUD (`ui.hud.positionFormat`): «puesto/total», sin la palabra «Pos».
      positionFormat: '{position}/{total}',
      // Tabla de los diez (RF-054, RF-055). `estimatedLabel` acompaña a cada tiempo que no es real y
      // `provisionalLabel`, a los puntos que dependen de uno (RN-05). Cada palabra va con un símbolo
      // (`estimatedSymbol`, `provisionalSymbol`) para que no dependan solo del color ni de la cursiva.
      classification: {
        title: 'Clasificación',
        positionHeader: 'Puesto',
        nameHeader: 'Piloto',
        timeHeader: 'Tiempo',
        estimatedLabel: 'estimado',
        estimatedSymbol: '≈',
        pointsHeader: 'Puntos',
        provisionalLabel: 'provisional',
        provisionalSymbol: '*',
      },
      // Leyenda junto a la tabla: explica cada marca con su símbolo (`{symbol} {label}: {text}`), solo las que
      // aparecen en la tabla; si todos los tiempos son reales, muestra `allRealText`.
      legend: {
        title: 'Cómo leer la tabla',
        format: '{mark}: {text}',
        estimatedText: 'tiempo calculado de un rival que seguía en pista. No es un tiempo real.',
        provisionalText: 'puntos de un puesto estimado. Pueden no ser los definitivos.',
        allRealText: 'Todos los tiempos son reales y los puntos, definitivos.',
      },
      // Desglose de la puntuación del jugador (RF-051, RN-06). `{label}` y `{count}` (veces que ha ocurrido)
      // se sustituyen en `countFormat`; `{points}`, en los formatos de bonificación y penalización. Un
      // componente a cero se muestra sin signo, y el total, igual que en el HUD.
      score: {
        title: 'Tus puntos',
        positionLabel: 'Por tu puesto',
        overtakesLabel: 'Adelantamientos',
        fastLapsLabel: 'Vueltas rápidas',
        accidentsLabel: 'Accidentes',
        totalLabel: 'Total',
        countFormat: '{label} ({count})',
        bonusFormat: '+{points}',
        penaltyFormat: '-{points}',
      },
    },
    // Resultados de la contrarreloj (RF-066, RF-067, RF-072): el estado final, el tiempo total, los tramos
    // completados sobre el total, la distancia válida recorrida y la puntuación desglosada (RN-10). Se muestran en la
    // misma pantalla de resultados, con sus botones, sin clasificación, estimaciones ni puntos provisionales.
    timeTrialResults: {
      title: 'Contrarreloj terminada',
      outcomeLabels: { ROUTE_COMPLETED: 'Ruta completada', TIME_UP: 'Tiempo agotado' },
      timeLabel: 'Tiempo total',
      sectionsLabel: 'Tramos completados',
      sectionsFormat: '{sections}/{total}',
      // Distancia (supuesto de la issue #158: la misma familia de unidades que la velocidad del HUD, km/h → km).
      // `factor` convierte los metros de la simulación a `unit`; se redondea a `decimals` decimales.
      distanceLabel: 'Distancia recorrida',
      distance: { unit: 'km', factor: 0.001, decimals: 2, decimalSeparator: ',', format: '{distance} {unit}' },
      // Desglose de la puntuación (RN-10), en el orden de la fórmula. `{label}` y `{count}` (tramos o accidentes) se
      // sustituyen en `countFormat`; `{label}` y `{seconds}` (segundos enteros que puntúan), en
      // `remainingTimeFormat`; `{points}`, en los formatos de bonificación y penalización. Un componente a cero se
      // muestra sin signo, como en los resultados de un circuito.
      score: {
        title: 'Tus puntos',
        sectionsLabel: 'Tramos',
        remainingTimeLabel: 'Tiempo restante',
        accidentsLabel: 'Accidentes',
        totalLabel: 'Total',
        countFormat: '{label} ({count})',
        remainingTimeFormat: '{label} ({seconds} s)',
        bonusFormat: '+{points}',
        penaltyFormat: '-{points}',
      },
    },
    // Menú de pausa (RF-026).
    pause: {
      title: 'Pausa',
      resumeLabel: 'Reanudar',
      restartLabel: 'Reiniciar',
      abandonLabel: 'Abandonar',
    },
    // Señal de salida que sustituye al número al terminar la cuenta atrás.
    hud: {
      goLabel: '¡YA!',
      lapLabel: 'Vuelta', // contador «Vuelta X/Y» (RF-044)
      positionFormat: 'Pos {position}/{total}', // posición en la clasificación en vivo (RF-043)
      // Puntuación del jugador (RF-047; en contrarreloj, RF-070 y RN-10); puede ser negativa. Es provisional hasta
      // terminar: en un circuito sube y baja con el puesto y en contrarreloj aún falta la bonificación por tiempo
      // restante, así que el HUD lo avisa.
      pointsFormat: 'Puntos {points} (provisional)',
      // Velocidad del jugador (RF-046), redondeada a entero. Propuesta: km/h. `factor` convierte los m/s
      // de la simulación a la unidad que se muestra.
      speed: { unit: 'km/h', factor: 3.6, format: '{speed} {unit}' },
      // Diferencia con el líder (RF-048). Propuesta: en segundos con un decimal, con coma.
      gap: { format: 'Líder +{gap} s', decimals: 1, decimalSeparator: ',' },
      // Aviso de checkpoint válido en Contrarreloj (RF-065): se muestra en el sitio de la señal de salida durante
      // `duration` segundos de tiempo activo (la pausa no lo consume). `{bonus}` son los segundos sumados.
      checkpointNotice: { format: 'Checkpoint +{bonus} s', duration: 1.5 },
      // HUD de la contrarreloj (RF-070, RF-063 parcial). El tiempo restante es el dato más destacado: se muestra
      // truncado a `decimals` decimales (nunca enseña más tiempo del que queda) y cambia de aspecto por debajo de
      // `timeTrial.lowTimeThreshold`. El tramo es «tramos completados + 1» sobre el total. El tiempo total es el
      // tiempo activo desde la salida, en `mm:ss.cc`. Los puntos usan `pointsFormat`.
      timeTrial: {
        remaining: { format: 'Tiempo {seconds} s', decimals: 1, decimalSeparator: ',' },
        sectionFormat: 'Tramo {section}/{total}',
        totalTimeFormat: 'Total {time}',
      },
    },
    // Minimapa (RF-049, RF-050, RNF-08): arriba a la derecha, con el circuito entero y los diez coches.
    // Valores iniciales (propuestas), pendientes de calibrar jugando; el pulido final es de E8.
    minimap: {
      label: 'Minimapa del circuito', // texto accesible
      // Dibujo: un cuadrado de `size` unidades que encaja el límite exterior del circuito, con `padding`
      // unidades libres por lado (no menos que el radio y el borde del marcador del jugador).
      size: 200,
      padding: 10,
      // Pantalla: lado del cuadrado y separación de la esquina (valores CSS). Siguen a la ventana con la misma escala
      // que el HUD (`--hud-unit`, `--hud-edge` y `--hud-side` de `:root` en `styles.css`), para que encojan con él y
      // no se le monten encima (#182).
      screenSize: 'calc(32 * var(--hud-unit))',
      top: 'var(--hud-edge)',
      right: 'var(--hud-side)',
      // Colores (RNF-08): `tests/contrast.test.js` comprueba un contraste de 3:1 entre la calzada y el fondo,
      // entre cada marcador y el fondo y entre el borde de cada marcador y la calzada, con el fondo
      // semitransparente sobre la escena más clara y la más oscura.
      // Fondo del mismo índigo que las placas del HUD (`--panel-bg` de `styles.css`, RF-076), más opaco.
      background: 'rgba(22, 14, 58, 0.85)',
      // Calzada: a escala, pero nunca más fina que `minWidth` unidades en los circuitos grandes.
      road: { color: '#a4a8b5', minWidth: 5 },
      // Marcadores (radio y borde en unidades del dibujo): el del jugador es mayor, de otro color y va encima.
      // Los dos llevan borde oscuro para destacar sobre la calzada, que es clara.
      rival: { color: '#4cc9f0', radius: 4, outlineColor: '#06121f', outlineWidth: 1 },
      player: { color: '#ffd400', radius: 7, outlineColor: '#06121f', outlineWidth: 2 },
      // Contrarreloj (RF-071, RF-063 parcial): la ruta entera, abierta, con sus checkpoints y la meta, dibujados
      // como rayas que cruzan la calzada y sobresalen `overhang` unidades por cada lado. Cada raya lleva debajo
      // otra más ancha y oscura (`outlineColor`, `outlineWidth` unidades más por lado) para destacar sobre la
      // calzada clara; la de la meta es más ancha y de otro color. Sus colores pasan `tests/contrast.test.js`.
      routeLabel: 'Minimapa de la ruta', // texto accesible en contrarreloj
      gates: {
        overhang: 4,
        checkpoint: { color: '#ffffff', width: 2, outlineColor: '#06121f', outlineWidth: 1 },
        finish: { color: '#ff7b9c', width: 3.5, outlineColor: '#06121f', outlineWidth: 1 },
      },
    },
  },

  // Carrera (no son «propuesta» de producto).
  race: {
    // Contenido fijo: 10 participantes (RF-016): el jugador y nueve pilotos IA.
    maxParticipants: 10,
    player: { id: 'player', name: 'Jugador', isPlayer: true },
    // Los nueve pilotos IA, con identidad fija entre carreras (RF-017). Cada uno conduce un modelo del
    // catálogo `cars.models` (RF-018); el reparto es fijo para que sea el mismo en cada carrera y con
    // cualquier coche del jugador. Los nombres son provisionales, a la espera de los definitivos (E8).
    aiDrivers: [
      { id: 'ai-1', name: 'Marcos Vela', carModelId: 'bruma' },
      { id: 'ai-2', name: 'Lucía Ferrer', carModelId: 'trueno' },
      { id: 'ai-3', name: 'Iker Salas', carModelId: 'jade' },
      { id: 'ai-4', name: 'Nuria Costa', carModelId: 'rayo' },
      { id: 'ai-5', name: 'Dani Roca', carModelId: 'trueno' },
      { id: 'ai-6', name: 'Alma Reyes', carModelId: 'bruma' },
      { id: 'ai-7', name: 'Hugo Brandt', carModelId: 'rayo' },
      { id: 'ai-8', name: 'Sofía Nieto', carModelId: 'jade' },
      { id: 'ai-9', name: 'Bruno Lazo', carModelId: 'trueno' },
    ],
    // Dimensiones del coche en metros (el rendimiento es idéntico para todos los modelos, RN-07).
    car: { length: 4.4, width: 2 },
    // Vueltas de la carrera (RF-006): exactamente estas cuatro opciones, contenido fijo. La elegida
    // se aplica como `totalLaps`. La preseleccionada es la de E1, para no alargar el camino a la carrera.
    lapOptions: [1, 3, 5, 10],
    defaultLaps: 1,
    // Cuenta atrás de salida «3, 2, 1» (RF-020). Duraciones iniciales, pendientes de calibrar jugando.
    countdown: {
      steps: 3, // números de la cuenta (3, 2, 1)
      stepDuration: 1, // s que dura cada número
      goDisplayDuration: 1, // s que se muestra la señal de salida tras la cuenta
    },
  },

  // Catálogo de circuitos (RF-004, RF-005, RF-014): exactamente cuatro, uno por dificultad. La
  // dificultad sale del trazado (longitud, número de curvas y anchura) y nunca de las estadísticas del
  // coche (RN-07). Los nombres son provisionales, a la espera de los definitivos (E8).
  // Coordenadas [x, z] en metros; la meta es el primer punto y el sentido de la carrera es el orden
  // de los puntos. Cada trazado debe tener una recta antes de la meta para alojar la parrilla.
  tracks: {
    defaultId: 'ribera', // circuito preseleccionado al abrir la selección (el de E1)
    // Valores comunes a todos los circuitos: se combinan con cada entrada de `circuits`.
    common: {
      samplesPerSegment: 16,
      // Los checkpoints invisibles intermedios (RF-022) se reparten a igual distancia a lo largo de
      // la vuelta; la meta es el punto de inicio. Cada uno es una puerta que cruza toda la calzada.
      checkpointMargin: 6, // metros que la puerta sobresale a cada lado de la calzada
      // Límite exterior (RF-015): un muro rectangular que rodea el circuito, a estos metros del borde de la
      // calzada en sus puntos extremos.
      limitMargin: 35,
      // Obstáculos (RF-015): cada tipo es un círculo sólido de este radio en metros. Su aspecto está en
      // `render.obstacles`.
      obstacleTypes: { tyres: { radius: 0.9 }, rock: { radius: 1.6 } },
      // Metros libres que, como mínimo, deja cualquier obstáculo hasta el borde de la calzada (las pruebas lo
      // comprueban en los cuatro circuitos).
      minObstacleGap: 4,
    },
    // Qué cuenta como «curva» en los datos básicos de la selección (RF-004): tramo seguido de la línea
    // central que gira hacia el mismo lado con un radio de, como mucho, `1 / minTurnRate` metros y que
    // acumula al menos `minAngle` radianes.
    curveDetection: { minTurnRate: 0.01, minAngle: 0.6 },
    // `difficulty` es el identificador de la etiqueta (`ui.trackSelection.difficultyLabels`).
    // `obstacles` (véase `logic/scenery.js`): `type` (`obstacleTypes`), `at` (fracción de la vuelta desde
    // la meta), `side` (1 a la derecha del sentido de la carrera, -1 a la izquierda), `gap` (metros libres
    // hasta el borde de la calzada) y `count` (elementos seguidos que forman una barrera; 1 por defecto).
    // Se sitúan donde una salida de pista es probable, sobre todo en el exterior de las curvas.
    circuits: [
      {
        id: 'llanura',
        name: 'Llanura',
        difficulty: 'veryEasy',
        width: 20,
        checkpointCount: 6,
        controlPoints: [
          [0, -70], [60, -70], [110, -50], [130, 0], [110, 50], [60, 70],
          [0, 70], [-60, 70], [-110, 50], [-130, 0], [-110, -50], [-60, -70],
        ],
        obstacles: [
          { type: 'tyres', at: 0.22, side: -1, gap: 8, count: 10 },
          { type: 'rock', at: 0.4, side: -1, gap: 6 },
          { type: 'rock', at: 0.52, side: 1, gap: 7 },
          { type: 'tyres', at: 0.72, side: -1, gap: 8, count: 10 },
          { type: 'rock', at: 0.94, side: -1, gap: 7 },
        ],
      },
      {
        // Circuito de E1, conservado.
        id: 'ribera',
        name: 'Ribera',
        difficulty: 'easy',
        width: 16,
        checkpointCount: 8,
        controlPoints: [
          [0, -100], [60, -100], [130, -80], [170, -20], [150, 50], [90, 80], [40, 50],
          [0, 70], [-60, 100], [-130, 70], [-150, 0], [-120, -60], [-60, -100],
        ],
        obstacles: [
          { type: 'rock', at: 0.14, side: 1, gap: 6 },
          { type: 'tyres', at: 0.23, side: -1, gap: 7, count: 8 },
          { type: 'tyres', at: 0.39, side: -1, gap: 6, count: 8 },
          { type: 'tyres', at: 0.46, side: 1, gap: 6, count: 8 },
          { type: 'rock', at: 0.54, side: -1, gap: 6 },
          { type: 'tyres', at: 0.68, side: -1, gap: 6, count: 8 },
          { type: 'rock', at: 0.82, side: 1, gap: 6 },
        ],
      },
      {
        id: 'sierra',
        name: 'Sierra',
        difficulty: 'medium',
        width: 14,
        checkpointCount: 10,
        controlPoints: [
          [0, -120], [80, -120], [160, -110], [210, -70], [220, -10], [190, 40], [130, 60],
          [90, 100], [100, 150], [60, 190], [-10, 190], [-60, 150], [-50, 100], [-90, 60],
          [-150, 70], [-200, 30], [-210, -30], [-180, -80], [-120, -100], [-60, -120],
        ],
        obstacles: [
          { type: 'rock', at: 0.08, side: -1, gap: 6 },
          { type: 'tyres', at: 0.17, side: -1, gap: 6, count: 8 },
          { type: 'tyres', at: 0.25, side: -1, gap: 6, count: 10 },
          { type: 'tyres', at: 0.36, side: 1, gap: 5, count: 8 },
          { type: 'tyres', at: 0.43, side: -1, gap: 6, count: 10 },
          { type: 'rock', at: 0.52, side: 1, gap: 5 },
          { type: 'tyres', at: 0.56, side: -1, gap: 5, count: 8 },
          { type: 'tyres', at: 0.63, side: 1, gap: 5, count: 10 },
          { type: 'rock', at: 0.75, side: -1, gap: 5 },
          { type: 'tyres', at: 0.82, side: -1, gap: 5, count: 10 },
          { type: 'rock', at: 0.94, side: 1, gap: 6 },
        ],
      },
      {
        id: 'abismo',
        name: 'Abismo',
        difficulty: 'hard',
        width: 12,
        checkpointCount: 14,
        controlPoints: [
          [0, -150], [90, -150], [140, -180], [190, -130], [250, -110], [270, -50], [230, 0],
          [160, 10], [120, 50], [150, 100], [230, 120], [270, 170], [240, 230], [170, 250],
          [100, 230], [60, 180], [0, 200], [-60, 250], [-110, 215], [-170, 250], [-230, 215],
          [-220, 150], [-180, 110], [-120, 70], [-170, 30], [-240, 20], [-280, -30], [-260, -90],
          [-200, -130], [-120, -150], [-60, -150],
        ],
        obstacles: [
          { type: 'rock', at: 0.04, side: 1, gap: 5 },
          { type: 'tyres', at: 0.07, side: -1, gap: 5, count: 6 },
          { type: 'rock', at: 0.105, side: 1, gap: 4.5 },
          { type: 'tyres', at: 0.16, side: -1, gap: 4.5, count: 10 },
          { type: 'tyres', at: 0.26, side: 1, gap: 4.5, count: 10 },
          { type: 'rock', at: 0.31, side: -1, gap: 4.5 },
          { type: 'tyres', at: 0.35, side: -1, gap: 4.5, count: 8 },
          { type: 'rock', at: 0.43, side: 1, gap: 4.5 },
          { type: 'tyres', at: 0.485, side: 1, gap: 4.5, count: 6 },
          { type: 'tyres', at: 0.55, side: -1, gap: 4.5, count: 6 },
          { type: 'rock', at: 0.585, side: 1, gap: 4.5 },
          { type: 'tyres', at: 0.645, side: -1, gap: 4.5, count: 8 },
          { type: 'rock', at: 0.7, side: 1, gap: 4.5 },
          { type: 'tyres', at: 0.745, side: 1, gap: 4.5, count: 6 },
          { type: 'tyres', at: 0.825, side: -1, gap: 4.5, count: 10 },
          { type: 'rock', at: 0.9, side: 1, gap: 4.5 },
          { type: 'rock', at: 0.97, side: -1, gap: 5 },
        ],
      },
    ],
  },

  // Modo Contrarreloj (E9, RF-061…RF-063, RN-11): rutas abiertas de punto a punto, sin vueltas ni rivales. La
  // dificultad sale de la ruta (trazado, anchura, tiempos y densidad de tráfico), nunca del coche
  // (RN-07, RN-11). Los nombres de las rutas son provisionales, como los de los circuitos.
  timeTrial: {
    defaultRouteId: 'bahia', // ruta preseleccionada al elegir el modo Contrarreloj
    // Propuesta (sección 4 de los requisitos): tramos de cada ruta. La salida y la meta los limitan y entre ellos
    // hay `sectionCount - 1` checkpoints visibles, a igual distancia (RF-063).
    sectionCount: 5,
    // Reloj de tiempo restante (RF-064…RF-067, RN-09, RN-11). Propuestas (sección 4 de los requisitos), por id de
    // ruta: segundos con los que arranca el reloj tras la cuenta atrás (`initialTime`) y que suma el primer cruce
    // válido de cada checkpoint (`checkpointBonus`; la meta no suma, termina la ruta). El tiempo restante nunca
    // pasa de `maxRemainingTime` segundos: lo que sobra de una bonificación se pierde.
    initialTime: { bahia: 75, pinar: 65, acantilado: 60, cumbre: 55 },
    checkpointBonus: { bahia: 30, pinar: 25, acantilado: 20, cumbre: 18 },
    maxRemainingTime: 99,
    // Propuesta (sección 4 de los requisitos): por debajo de estos segundos de tiempo restante el HUD avisa de que
    // queda poco tiempo (RF-070). Sin aviso con el reloj justo en el umbral.
    lowTimeThreshold: 10,
    // Puntuación de la contrarreloj (RN-10, `logic/timeTrialScoring.js`): `points = sectionPoints +
    // remainingTimeBonus - accidentPenalty`. Propuestas (sección 4 de los requisitos): puntos por tramo completado,
    // puntos por segundo entero que quede al completar la ruta (con «Tiempo agotado» no hay bonificación) y puntos que
    // resta cada destrucción del jugador. Esquivar o golpear tráfico no da puntos. Sus textos están en
    // `ui.hud.pointsFormat` (HUD) y `ui.timeTrialResults.score` (resultados).
    scoring: {
      sectionPoints: 100,
      remainingTimeBonus: 5,
      accidentPenalty: 10,
    },
    // Tráfico neutral de las rutas (RF-068, RN-11, RN-12; véase `logic/traffic.js`). No es participante: no tiene
    // nombre ni aparece en el HUD, el minimapa ni los resultados. Circula en el mismo sentido que el jugador, por
    // carriles de la calzada y más despacio que la velocidad máxima de su coche (supuesto de la issue #156).
    // Distancias en metros por la ruta, velocidades en m/s y tiempos en s de tiempo activo.
    traffic: {
      // Propuesta (sección 4 de los requisitos: «creciente con la dificultad de la ruta»), por id de ruta: coches de
      // tráfico por kilómetro de ruta alrededor del jugador.
      density: { bahia: 4, pinar: 7, acantilado: 10, cumbre: 13 },
      // Una ruta tiene tantos carriles de esta anchura como caben en su calzada, centrados. Un carril libre deja
      // pasar de sobra al coche del jugador (`race.car.width`).
      laneWidth: 4,
      speed: { min: 14, max: 24 }, // velocidad de crucero de cada coche, al azar entre estos valores
      acceleration: 3, // m/s² con los que un coche cambia de velocidad (al frenar tras otro o al cambiar de crucero)
      // Cambios de carril: cada coche lo intenta a intervalos al azar entre `minInterval` y `maxInterval`; si no puede
      // (cerraría la calzada o no cabe), lo reintenta a los `retryDelay`. Se desplaza de lado a `lateralSpeed`.
      laneChange: { minInterval: 5, maxInterval: 12, retryDelay: 1, lateralSpeed: 1.5 },
      minHeadway: 14, // distancia mínima entre dos coches que comparten carril
      // Dos coches a menos de esta distancia por la ruta van «a la par»: entre todos los que lo están nunca ocupan
      // todos los carriles, así que siempre queda uno libre para el jugador (RN-12).
      passSpan: 24,
      // Zona alrededor del jugador en la que se mantiene la densidad: por delante y por detrás de él en la ruta.
      zone: { ahead: 900, behind: 200 },
      startClearance: 60, // al empezar, metros libres de tráfico por delante de la salida
      endMargin: 10, // los coches no pasan de estos metros antes del final de la ruta
      // Un coche solo aparece o se retira fuera de la vista del jugador: a más de `depth` metros por delante de la
      // cámara (ocultos por la niebla de las rutas, `render.routeFog`) o a más de `angle` rad de su dirección (fuera
      // del campo de visión). `tests/traffic.test.js` comprueba que estos valores cubren la niebla y la cámara.
      hidden: { depth: 480, angle: 1.23 },
      maxVehicles: 24, // coches de tráfico como mucho a la vez, contando los restos de los destruidos (reserva fija del dibujo)
      // Choques (RF-069): los golpes leves y fuertes son los de `impact`, como en los circuitos. Un coche de tráfico
      // destruido queda como restos, que no son sólidos y se retiran cuando el jugador deja de verlos; el que lo
      // sustituye aparece fuera de su vista y nunca a menos de estos metros por la ruta de unos restos.
      wreckClearance: 80,
      spawnAttempts: 4, // sitios que se prueban en cada paso para reponer un coche
      headingSpan: 3, // metros por delante y por detrás con los que se calcula el rumbo de un coche (curvas suaves)
    },
    // Valores comunes a todas las rutas: se combinan con cada entrada de `routes` (y con `tracks.common`, del que
    // se toman `obstacleTypes` y `minObstacleGap`).
    common: {
      samplesPerSegment: 12,
      checkpointMargin: 6, // metros que cada puerta sobresale a cada lado de la calzada
      startDistance: 12, // metros desde el principio de la ruta hasta el coche en la salida
      finishRunoff: 80, // metros de carretera que quedan después de la meta
      limitMargin: 35, // límite exterior: metros desde el borde de la calzada en sus puntos extremos
    },
    // Coordenadas [x, z] en metros; la salida es el primer punto y la meta está cerca del último. `difficulty` es
    // el identificador de la etiqueta (`ui.trackSelection.difficultyLabels`). `obstacles` como en los circuitos,
    // con `at` como fracción de la ruta desde su principio.
    routes: [
      {
        id: 'bahia',
        name: 'Bahía',
        difficulty: 'veryEasy',
        width: 20,
        controlPoints: [
          [0, -2300], [0, -2000], [80, -1700], [250, -1450], [300, -1150], [180, -850], [0, -600], [-80, -300],
          [0, 0], [200, 250], [300, 550], [250, 850], [100, 1100], [50, 1400], [150, 1700], [350, 1900], [450, 2200],
        ],
        obstacles: [
          { type: 'rock', at: 0.12, side: -1, gap: 8 },
          { type: 'tyres', at: 0.27, side: 1, gap: 8, count: 10 },
          { type: 'rock', at: 0.41, side: 1, gap: 7 },
          { type: 'tyres', at: 0.55, side: -1, gap: 8, count: 10 },
          { type: 'rock', at: 0.7, side: -1, gap: 7 },
          { type: 'tyres', at: 0.86, side: 1, gap: 8, count: 10 },
        ],
      },
      {
        id: 'pinar',
        name: 'Pinar',
        difficulty: 'easy',
        width: 16,
        controlPoints: [
          [-600, -1700], [-600, -1450], [-500, -1200], [-250, -1100], [0, -1150], [200, -1000], [200, -750],
          [50, -550], [-150, -400], [-200, -150], [-50, 50], [200, 50], [400, 200], [450, 450], [350, 700],
          [150, 850], [100, 1100], [250, 1300], [450, 1350],
        ],
        obstacles: [
          { type: 'rock', at: 0.08, side: 1, gap: 6 },
          { type: 'tyres', at: 0.19, side: -1, gap: 7, count: 8 },
          { type: 'rock', at: 0.3, side: 1, gap: 6 },
          { type: 'tyres', at: 0.42, side: 1, gap: 6, count: 8 },
          { type: 'rock', at: 0.53, side: -1, gap: 6 },
          { type: 'tyres', at: 0.64, side: -1, gap: 6, count: 8 },
          { type: 'rock', at: 0.76, side: 1, gap: 6 },
          { type: 'tyres', at: 0.88, side: -1, gap: 6, count: 8 },
        ],
      },
      {
        id: 'acantilado',
        name: 'Acantilado',
        difficulty: 'medium',
        width: 14,
        controlPoints: [
          [600, -1100], [600, -900], [500, -700], [300, -700], [150, -800], [0, -700], [0, -500], [150, -350],
          [350, -300], [400, -100], [250, 50], [50, 0], [-150, 50], [-250, 250], [-150, 450], [50, 450], [200, 600],
          [150, 800], [0, 900],
        ],
        obstacles: [
          { type: 'rock', at: 0.06, side: -1, gap: 5 },
          { type: 'tyres', at: 0.14, side: -1, gap: 6, count: 8 },
          { type: 'tyres', at: 0.24, side: 1, gap: 5, count: 8 },
          { type: 'rock', at: 0.33, side: -1, gap: 5 },
          { type: 'tyres', at: 0.42, side: -1, gap: 5, count: 10 },
          { type: 'rock', at: 0.5, side: 1, gap: 5 },
          { type: 'tyres', at: 0.59, side: -1, gap: 5, count: 8 },
          { type: 'rock', at: 0.68, side: 1, gap: 5 },
          { type: 'tyres', at: 0.78, side: 1, gap: 5, count: 10 },
          { type: 'rock', at: 0.9, side: -1, gap: 5 },
        ],
      },
      {
        id: 'cumbre',
        name: 'Cumbre',
        difficulty: 'hard',
        width: 12,
        controlPoints: [
          [-500, -900], [-500, -750], [-420, -650], [-300, -690], [-220, -780], [-100, -760], [-90, -640],
          [-200, -560], [-260, -440], [-160, -350], [-40, -390], [60, -470], [180, -430], [190, -300], [80, -220],
          [-20, -100], [20, 20], [150, 20], [260, -60], [380, -20], [390, 110], [270, 170], [150, 230], [120, 360],
          [240, 440], [360, 410], [450, 500],
        ],
        obstacles: [
          { type: 'rock', at: 0.05, side: 1, gap: 4.5 },
          { type: 'tyres', at: 0.11, side: -1, gap: 4.5, count: 8 },
          { type: 'rock', at: 0.18, side: 1, gap: 4.5 },
          { type: 'tyres', at: 0.25, side: 1, gap: 4.5, count: 8 },
          { type: 'rock', at: 0.33, side: -1, gap: 4.5 },
          { type: 'tyres', at: 0.41, side: -1, gap: 4.5, count: 8 },
          { type: 'rock', at: 0.49, side: 1, gap: 4.5 },
          { type: 'tyres', at: 0.57, side: 1, gap: 4.5, count: 8 },
          { type: 'rock', at: 0.65, side: -1, gap: 4.5 },
          { type: 'tyres', at: 0.73, side: -1, gap: 4.5, count: 8 },
          { type: 'rock', at: 0.81, side: 1, gap: 4.5 },
          { type: 'tyres', at: 0.9, side: 1, gap: 4.5, count: 8 },
        ],
      },
    ],
  },

  // Parrilla de salida: posiciones por detrás de la meta, en filas de dos coches (RF-019).
  grid: {
    // Hueco del jugador en la parrilla (0 = pole, 9 = último). Propuesta: sale el último, para tener
    // rivales que adelantar desde el principio. Los pilotos IA ocupan los demás huecos, en el orden de
    // `race.aiDrivers`.
    playerSlotIndex: 9,
    firstSlotDistance: 8, // metros desde la meta hasta la primera fila
    slotSpacing: 9, // metros entre filas
    lateralOffset: 3.5, // metros a cada lado de la línea central
  },

  // Pilotos IA (RF-028, RF-029, RF-031). Conducen con las mismas entradas que el jugador (acelerar,
  // frenar, izquierda, derecha) y el mismo `carPerformance`: aquí solo se decide con qué exigencia
  // conducen, nunca cuánto rinde el coche (RN-07). Todos los valores son propuestas iniciales,
  // pendientes de calibrar jugando (el equilibrio fino llega en E8).
  ai: {
    // Trayectoria predefinida: la línea central de cada circuito con un desplazamiento lateral
    // aleatorio y acotado (RF-029), muestreada en puntos de ruta.
    waypointSpacing: 6, // metros entre puntos de ruta
    variationWavelength: 90, // metros entre dos valores aleatorios del desplazamiento lateral
    edgeMargin: 1.5, // metros que la trayectoria deja libres entre el lado del coche y el borde de la calzada
    curvatureReach: 2, // puntos de ruta a cada lado que se miran para estimar la curva (se toma la más cerrada)
    // Seguimiento de la trayectoria: el punto al que apunta el piloto está a `base + perSpeed * velocidad`
    // metros por delante.
    lookahead: { base: 6, perSpeed: 0.35 },
    steerDeadZone: 0.04, // rad de error de rumbo por debajo de los cuales no gira
    speedTolerance: 1.5, // m/s por encima de la velocidad objetivo antes de frenar
    minTargetSpeed: 9, // m/s: velocidad objetivo mínima (el coche gira bien a partir de `fullSteerSpeed`)
    // Margen de comprobación de las pruebas: metros que el centro de un rival puede rebasar el borde de
    // la calzada sin que se considere una salida de pista (RF-029).
    offRoadTolerance: 1,
    // Un rival que se queda parado contra un obstáculo o un límite da marcha atrás, avanza un trecho en
    // paralelo a la pista para rebasarlo y sigue, con las mismas entradas que el jugador.
    recovery: {
      stuckSpeed: 2, // m/s: por debajo se considera que no avanza
      stuckAfter: 0.8, // s seguidos sin avanzar antes de dar marcha atrás
      reverseDuration: 1.2, // s que mantiene el freno para ir marcha atrás
      detourDuration: 3, // s que después avanza en paralelo a la pista antes de volver a su trayectoria
      detourAngle: 0.7, // rad que se inclina ese avance, a un lado y a otro, si en paralelo no ha salido
      alignedError: 0.3, // rad: si ya está casi paralelo a la pista, retrocede girando a un lado alterno
    },
    // Un nivel por dificultad del circuito (`tracks.circuits[].difficulty`), de menor a mayor exigencia:
    // - cornerGrip: fracción del giro máximo del coche que usa en las curvas (marca la velocidad en curva).
    // - topSpeedFraction: fracción de la velocidad máxima que se permite en las rectas.
    // - brakeFraction: fracción de la frenada máxima que usa al llegar a una curva.
    // - lateralVariation: amplitud máxima del desplazamiento lateral, como fracción del margen libre de la calzada.
    // - paceSpread: cuánto puede reducir cada piloto, al azar, su ritmo de esa carrera (fracción de 0 a 1).
    levels: {
      veryEasy: { cornerGrip: 0.45, topSpeedFraction: 0.55, brakeFraction: 0.5, lateralVariation: 0.8, paceSpread: 0.08 },
      easy: { cornerGrip: 0.55, topSpeedFraction: 0.68, brakeFraction: 0.6, lateralVariation: 0.75, paceSpread: 0.07 },
      medium: { cornerGrip: 0.65, topSpeedFraction: 0.8, brakeFraction: 0.7, lateralVariation: 0.7, paceSpread: 0.06 },
      hard: { cornerGrip: 0.75, topSpeedFraction: 0.92, brakeFraction: 0.8, lateralVariation: 0.6, paceSpread: 0.05 },
    },
  },

  // Parámetros de la escena de arranque y de la carrera (no son «propuesta» de producto).
  render: {
    camera: { fov: 60, near: 0.1, far: 1000, position: [0, 8, 14], lookAt: [0, 0, 0] },
    // Cámara de seguimiento (RF-009): detrás y por encima del coche, mirando hacia delante.
    chaseCamera: { distance: 9, height: 4, lookAhead: 6, lookHeight: 1 },
    // Sensación de velocidad (E9, RF-075; `render/speedFeel.js` y `render/roadMarks.js`), en los dos modos. Es solo
    // cámara y dibujo: no cambia la física, la velocidad máxima ni el rendimiento de los coches (RN-07), ni nada de
    // la partida, y la lógica no la conoce (RNF-05). Las velocidades son fracciones de `carPerformance.maxSpeed`, la
    // misma para los cuatro coches. No son «propuesta» de producto; se calibran jugando.
    speedFeel: {
      // Campo de visión vertical (grados) de la cámara de seguimiento: `min` parado y hasta `fromSpeed`; desde ahí se
      // abre con una curva suave hasta `max` en `toSpeed`. La cámara se acerca a ese valor con el tiempo de respuesta
      // `response` (segundos; exponencial, igual a cualquier FPS), así que nunca salta. `max` no debe pasar de lo que
      // cubre la zona oculta del tráfico (`timeTrial.traffic.hidden.angle`; lo comprueba `tests/traffic.test.js`).
      fov: { min: 60, max: 66, fromSpeed: 0.2, toSpeed: 1, response: 0.35 },
      // Vibración suave de la cámara a alta velocidad (#179): desde `fromSpeed` crece hasta `side` metros de lado y
      // `up` en vertical a la velocidad máxima, como suma de dos ondas de `frequencies` Hz. Las frecuencias son
      // bajas, de balanceo y no de temblor, y no pasan de `maxFrequency` Hz (lo comprueba `tests/speedFeel.test.js`).
      // La cámara y su punto de mira se desplazan lo mismo, así que la imagen no gira; el HUD no se mueve. Con
      // amplitudes 0 no hay vibración. Avanza con el tiempo de la partida: igual a cualquier FPS y quieta en la pausa.
      shake: { fromSpeed: 0.85, side: 0.04, up: 0.025, frequencies: [1.1, 1.7], maxFrequency: 3 },
      // Marcas repetidas en la calzada, en circuitos y rutas, que pasan rápido bajo la cámara. Son planas (pintura),
      // así que no se pueden atravesar ni tapan la carretera, y no tienen colisión. Bordillo: bloques de `length`
      // metros del color `color`, alternos con el borde blanco (`road.borderExtra` de ancho), a los dos lados.
      // Línea central discontinua: trazos de `length` metros, con `gap` metros entre ellos y `width` de ancho.
      kerb: { length: 3, color: 0xd8342c },
      centerDash: { length: 4, gap: 8, width: 0.3, color: 0xf2f2f2 },
    },
    // Estilo arcade soleado y costero (E9, RF-074; `render/arcadeWorld.js` y `render/worldLayout.js`): paleta, cielo,
    // sol, luz, costa y vegetación, los mismos en los cuatro circuitos y las cuatro rutas, y el paisaje propio de cada
    // tramo de las rutas (`landscapes`, `render/routeLandscape.js`). Todo se genera con código
    // (sin imágenes ni modelos de terceros, RNF-11) y es solo decoración: no cambia trazados, colisiones ni dificultad.
    // No son «propuesta» de producto; se calibran mirando el juego.
    style: {
      // Colores saturados de todo el mundo. `skyHorizon` es también el color de la niebla de las rutas y del fondo:
      // lo que la niebla tapa se funde con el horizonte.
      palette: {
        skyZenith: 0x1e88f0,
        skyHorizon: 0xb4e6ff,
        sun: 0xfff7c8,
        sunHalo: 0xffe07a,
        grass: 0x3fbf3a,
        sand: 0xf6d77e,
        seabed: 0xd9b96a, // arena bajo el agua, en la orilla
        sea: 0x12aee0,
        palmTrunk: 0xa86a32,
        palmLeaves: 0x1fbf4f,
        bush: 0x2a9e35,
      },
      // Cúpula del cielo que acompaña a la cámara, con un degradado de `skyHorizon` (en el horizonte y por debajo) a
      // `skyZenith` (en lo alto); `exponent` < 1 hace que el azul intenso llegue antes. Su radio queda dentro del
      // plano lejano de la cámara (`camera.far`) y no le afecta la niebla.
      sky: { radius: 900, widthSegments: 32, heightSegments: 16, exponent: 0.6 },
      // Sol visible en el cielo: rumbo (`azimuth`, rad, con la convención de `heading`: 0 mira a +Z, hacia donde
      // avanzan las rutas) y altura sobre el horizonte (`elevation`, rad), bajo para que entre en la vista de la cámara
      // de seguimiento. Un disco `radius` con un halo `haloRadius`, a `distance` metros de la cámara.
      sun: { azimuth: 0.35, elevation: 0.15, distance: 820, radius: 34, haloRadius: 62, segments: 24 },
      // Luz: la del sol llega desde el mismo rumbo que el sol visible, pero más alta (`elevation`), para que el suelo
      // y los coches queden bien iluminados.
      light: {
        sunColor: 0xfff1d6,
        sunIntensity: 2.6,
        elevation: 0.95,
        distance: 30,
        ambientColor: 0xffffff,
        ambientIntensity: 0.75,
      },
      // Costa: tierra firme hasta `landReach` metros de la línea central (y, en los circuitos, también hasta
      // `boundsMargin` metros fuera del muro exterior, así que todo lo que se puede recorrer es tierra); a partir de
      // ahí, la orilla, que baja `shoreDrop` metros en `slopeWidth` metros hasta quedar bajo el mar (`seaLevel`, altura
      // de su superficie). La playa es la arena de los últimos `sandWidth` metros de tierra firme y de la orilla hasta
      // el agua. El terreno es una malla de celdas de `cellSize` metros, con su color en cada vértice; el mar llega
      // hasta `seaReach` metros más allá del terreno (no menos que `camera.far`: detrás de lo que tapa la niebla de las
      // rutas siempre hay mar con niebla, nunca un hueco).
      coast: {
        landReach: 140,
        boundsMargin: 70,
        sandWidth: 26,
        slopeWidth: 40,
        shoreDrop: 3,
        seaLevel: -0.8,
        cellSize: 20,
        seaReach: 1200,
      },
      // Vegetación (palmeras y arbustos), colocada con la semilla `seed` en una rejilla de `spacing` metros (una
      // planta por celda con probabilidad `density`; `palmShare`, la parte de palmeras) y escalada entre `scale.min`
      // y `scale.max`. Solo decoración, sin colisiones. Midiendo desde el borde de cada planta (su copa vista desde
      // arriba), nunca queda a menos de `roadClearance` metros del borde de la calzada, de `obstacleClearance` de un
      // obstáculo ni de `shoreClearance` de la orilla (sí puede haber palmeras en la playa); en las rutas, a menos de
      // `wallGap` metros del muro y nunca a más de `maxRoadDistance` metros de la línea central (su centro); en los
      // circuitos, solo por fuera del muro exterior y a más de
      // `boundsClearance` metros de él (dentro no se pone nada que se pueda atravesar, y fuera queda más lejos de lo
      // que puede alejarse la cámara de seguimiento). Nunca tapa la carretera a la cámara (`sight`): con el coche cada
      // `step` metros del trazado, en los desplazamientos laterales `lanes` (fracciones de media calzada), nada se pone
      // en lo que la cámara ve de la calzada en los `distance` metros siguientes (secciones cada `targetStep` metros),
      // con `margin` metros de holgura.
      vegetation: {
        seed: 160,
        spacing: 24,
        density: 0.55,
        palmShare: 0.6,
        scale: { min: 0.8, max: 1.25 },
        roadClearance: 8,
        obstacleClearance: 6,
        shoreClearance: 6,
        maxRoadDistance: 120,
        boundsClearance: 14,
        wallGap: 4,
        sight: { step: 5, lanes: [-0.75, 0, 0.75], distance: 60, targetStep: 10, margin: 2 },
        // Palmera: tronco inclinado `lean` rad (cilindro de `trunkSegments` lados) y copa de `leaves` hojas que
        // caen `leafDroop` metros en su punta. Arbusto: poliedro de `radius` y `height`. Medidas en metros.
        palm: {
          trunkHeight: 7, trunkRadiusTop: 0.22, trunkRadiusBottom: 0.38, trunkSegments: 6, lean: 0.12,
          leaves: 8, leafLength: 3.6, leafWidth: 0.9, leafLift: 0.5, leafDroop: 1.4,
        },
        bush: { radius: 1.6, height: 1.2 },
      },
      // Paisaje de las rutas de contrarreloj por tramos (E9, RF-077; `render/routeLandscape.js`). Cada ruta tiene su
      // propia sucesión de paisajes, uno por tramo, en `routes` (si hubiera más tramos que paisajes, la lista vuelve a
      // empezar), y dos tramos seguidos nunca comparten decoración ni color del suelo (tampoco el último y el primero
      // de la lista). El cambio es gradual y en el checkpoint: en los `transition` metros de carretera centrados en
      // cada checkpoint el suelo funde los colores de los dos paisajes y la decoración los mezcla. El paisaje se
      // genera una vez al empezar la ruta y no cambia durante la partida, así que nada aparece ni desaparece delante
      // de la cámara. Los circuitos no tienen paisajes: solo el estilo general (`palette` y `vegetation`). Todo se
      // genera con código (RNF-11) y es solo decoración, sin colisiones, colocada con las reglas de `vegetation` (no
      // pisa ni tapa la calzada). No son «propuesta» de producto; se calibran mirando el juego.
      landscapes: {
        transition: 80,
        // Cada paisaje: forma de su decoración (`decoration`: `palm` y `bush`, de `vegetation`; las demás, de
        // `shapes`), parte de las celdas de `vegetation.spacing` que tienen una pieza (`density`), colores del suelo
        // (`ground`, la tierra firme, y `sand`, la playa) y de cada parte de la decoración (`colors`: `trunk` y
        // `crown` en palmeras y pinos, `crown` en arbustos y cipreses, `walls` y `roof` en las casas, `rock` en las
        // peñas). El fondo de la orilla (`palette.seabed`) y el mar son los mismos en todos.
        themes: {
          // Playa de palmeras.
          palmBeach: { decoration: 'palm', density: 0.55, ground: 0x4cc23f, sand: 0xf6d77e, colors: { trunk: 0xa86a32, crown: 0x1fbf4f } },
          // Dunas doradas con matas secas.
          dunes: { decoration: 'bush', density: 0.45, ground: 0xeec35e, sand: 0xfae6a0, colors: { crown: 0x8fa83a } },
          // Pueblo costero: casas blancas de tejado azul sobre suelo de barro cocido.
          coastalVillage: { decoration: 'house', density: 0.3, ground: 0xe8836b, sand: 0xf6d77e, colors: { walls: 0xf8f4ec, roof: 0x2f7fd0 } },
          // Pinar.
          pineForest: { decoration: 'pine', density: 0.6, ground: 0x268a3a, sand: 0xf2cf72, colors: { trunk: 0x7a4a26, crown: 0x145c2e } },
          // Acantilado: tierra roja con peñas.
          cliffs: { decoration: 'crag', density: 0.35, ground: 0xc4572d, sand: 0xe0b070, colors: { rock: 0xb07a4f } },
          // Pradera con cipreses.
          meadow: { decoration: 'cypress', density: 0.4, ground: 0xa6d93b, sand: 0xf6d77e, colors: { crown: 0x2f7a32 } },
          // Campo de lavanda.
          lavender: { decoration: 'bush', density: 0.6, ground: 0x7d9b2f, sand: 0xf2cf72, colors: { crown: 0x9b6fd6 } },
        },
        // Paisajes de cada ruta (por id de `timeTrial.routes`), del primer tramo al último.
        routes: {
          bahia: ['palmBeach', 'coastalVillage', 'dunes', 'palmBeach', 'meadow'],
          pinar: ['pineForest', 'meadow', 'pineForest', 'lavender', 'coastalVillage'],
          acantilado: ['cliffs', 'palmBeach', 'cliffs', 'pineForest', 'dunes'],
          cumbre: ['pineForest', 'cliffs', 'lavender', 'cliffs', 'meadow'],
        },
        // Formas de la decoración que no está en `vegetation`, en metros. Pino: tronco y copa en cono. Ciprés: huso
        // alto y estrecho. Casa: paredes de `width` × `depth` × `height` y tejado a cuatro aguas que sobresale
        // `roofOverhang`, siempre de cara a la carretera (`faceRoad`). Peña: poliedro de `radius` y `height`.
        shapes: {
          pine: { trunkHeight: 3, trunkRadius: 0.32, crownRadius: 2.6, crownHeight: 6.5, segments: 7 },
          cypress: { radius: 1.1, height: 8, segments: 6 },
          house: { width: 7, depth: 6, height: 4, roofHeight: 2.6, roofOverhang: 0.6, faceRoad: true },
          crag: { radius: 3.2, height: 5 },
        },
      },
    },
    // Suelo de la vista previa de la selección (cuadrado de `size` metros, del color `style.palette.grass`). En la
    // carrera, el suelo es el terreno de la costa (`style.coast`).
    ground: { size: 1200 },
    // Alturas (metros sobre el plano y = 0) de las capas del suelo, de menor a mayor. La
    // separación entre ellas evita que parpadeen al solaparse (z-fighting).
    // `kerb` (bordillo, sobre el borde) y `roadMarks` (línea central, sobre la calzada) son las marcas de la sensación
    // de velocidad (`speedFeel`).
    layers: { ground: -0.1, border: 0, kerb: 0.025, road: 0.05, roadMarks: 0.075, finishLine: 0.1 },
    road: {
      color: 0x3a3a3f,
      borderColor: 0xf2f2f2,
      borderExtra: 1, // metros de borde blanco a cada lado de la calzada
      finishLine: {
        depth: 2, // metros de fondo
        checkerColumns: 16, // casillas a lo ancho
        checkerRows: 2, // casillas a lo largo
        lightShade: 255, // tono de las casillas claras (0-255)
        darkShade: 20, // tono de las casillas oscuras (0-255)
      },
    },
    // Puertas visibles de las rutas de contrarreloj (RF-063): una franja pintada de lado a lado de la calzada y un
    // arco encima (dos postes y una pancarta). Los checkpoints van de `checkpointColor` y la meta, con las casillas
    // de `road.finishLine` en la franja y en la pancarta. Medidas en metros. En los circuitos los checkpoints no se
    // ven (RF-022).
    routeGates: {
      checkpointColor: 0xff7f11,
      postColor: 0xf2f2f2,
      stripeDepth: 1.5, // fondo de la franja pintada de un checkpoint
      postWidth: 0.6,
      postHeight: 6, // alto de los postes; la pancarta queda en lo alto
      bannerHeight: 1.4,
      bannerThickness: 0.3,
    },
    // Niebla de las rutas de contrarreloj: desde `near` metros de profundidad ante la cámara se va fundiendo con el
    // color del horizonte (`style.palette.skyHorizon`) y desde `far` ya no se ve nada. Esconde la aparición y la retirada del
    // tráfico (`timeTrial.traffic.hidden`). Los circuitos no tienen niebla.
    routeFog: { near: 250, far: 450 },
    // Aspecto de los coches de tráfico (RF-068, RNF-11): formas genéricas y originales, sin marcas, dibujadas con
    // mallas instanciadas (una por pieza). Cada coche toma una forma de `kinds` y un color de `colors` según su
    // `look` (de la lógica). Medidas: alturas en metros y el resto, fracciones del largo o del ancho del coche.
    traffic: {
      colors: [0xe8e4d8, 0x2f5d8a, 0x9c2f2f, 0x4f7f4a, 0xd9a13b, 0x6b6b70],
      cabinColor: 0x1d2a33,
      kinds: [
        // Turismo: carrocería baja y cabina corta.
        { bodyHeight: 0.55, cabinHeight: 0.45, cabinLengthRatio: 0.5, cabinWidthRatio: 0.85, cabinOffsetRatio: 0.05 },
        // Furgoneta: carrocería alta y cabina larga.
        { bodyHeight: 0.8, cabinHeight: 0.75, cabinLengthRatio: 0.72, cabinWidthRatio: 0.95, cabinOffsetRatio: 0.1 },
      ],
    },
    // Aspecto de los obstáculos por tipo (su radio es `tracks.common.obstacleTypes`) y del límite exterior.
    obstacles: {
      // Pila de neumáticos: `layers` discos con una junta entre ellos y colores alternos por pila.
      tyres: { colors: [0x1b1b1b, 0xc62828], height: 1.4, layers: 3, layerGapRatio: 0.15, segments: 16 },
      rock: { color: 0x8d8a84, heightRatio: 0.8 }, // alto respecto al radio
    },
    limits: { color: 0xb8b8bd, height: 1.8, thickness: 1 }, // muro exterior (metros)
    car: {
      wheelColor: 0x111111,
      height: 1.1, // metros: altura total de referencia (carrocería + cabina)
      wheelRadius: 0.4, // metros
      wheelWidth: 0.4, // metros: grosor de cada rueda
      wheelSegments: 16, // lados del cilindro de cada rueda
      wheelInset: 0.9, // metros: separación de cada eje respecto a la punta del coche
      // Franja decorativa sobre la carrocería (`appearance.stripe`).
      stripe: { widthRatio: 0.2, thickness: 0.03 }, // proporción del ancho del coche; metros
      // Alerón trasero (`appearance.spoiler`): ala sobre un soporte central.
      spoiler: { widthRatio: 0.95, depth: 0.7, thickness: 0.1, lift: 0.45, postWidth: 0.15 }, // metros salvo la proporción
    },
    // Aspecto del daño (RF-034). La carrocería se oscurece hacia `sootColor` según el nivel de daño (hasta la
    // fracción `maxDarkening`). Las marcas `light` aparecen con cualquier golpe y las `strong`, con uno
    // fuerte; en cada una, `at` es [x en anchos, y en alturas de carrocería desde su base, z en largos],
    // `size` son metros [ancho, alto, fondo] y `turn` su giro en rad respecto a la vertical.
    damage: {
      sootColor: 0x151515,
      maxDarkening: 0.65,
      markColor: 0x0d0d0d,
      marks: {
        light: [
          { at: [0.18, 0.55, -0.505], size: [0.55, 0.07, 0.04], turn: 0 },
          { at: [-0.51, 0.65, -0.05], size: [0.04, 0.07, 0.9], turn: 0 },
          { at: [0.51, 0.5, 0.08], size: [0.04, 0.07, 0.9], turn: 0 },
          { at: [-0.2, 1.04, 0.32], size: [0.07, 0.04, 0.8], turn: 0.5 },
        ],
        strong: [
          { at: [-0.22, 1.05, -0.38], size: [0.8, 0.07, 0.8], turn: 0.4 },
          { at: [0.24, 1.05, 0.34], size: [0.75, 0.07, 0.9], turn: -0.6 },
          { at: [-0.52, 0.6, 0.18], size: [0.08, 0.35, 1.1], turn: 0.08 },
          { at: [0.52, 0.5, -0.2], size: [0.08, 0.35, 1.1], turn: -0.08 },
          { at: [0.08, 0.2, -0.54], size: [1.9, 0.2, 0.2], turn: 0.22 }, // parachoques suelto
        ],
      },
      // Chispas de la reacción: cuántas, su tamaño (m) y hasta dónde se alejan del coche (m) según el golpe.
      sparks: {
        color: 0xffd23f,
        rise: 1.4, // m: altura que alcanzan
        light: { count: 6, size: 0.12, spread: 0.7 },
        strong: { count: 20, size: 0.26, spread: 2.6 },
      },
      // Bocanadas de humo de un golpe fuerte: crecen y suben mientras dura la reacción.
      smoke: { color: 0x4a4a4a, opacity: 0.55, count: 4, radius: 0.45, rise: 2.4, growth: 1.6 },
      // Coche destruido: aplastado a esta fracción de su altura y con la carrocería casi negra (fracción de
      // 0 a 1 hacia `sootColor`), para distinguirlo a simple vista de los dañados.
      wreck: { heightScale: 0.5, darkening: 0.95 },
    },
    // Efecto de destrucción (RF-037): piezas que salen despedidas, chispas y humo, solo visual. Valores
    // iniciales, pendientes de calibrar jugando. `duration` son los segundos de tiempo activo que dura; se
    // retira antes si el coche reaparece (`destruction.lockDuration`). En cada clase, `perWreck` es el máximo
    // de elementos por destrucción y `maxTotal`, el máximo entre todas: cuando no hay para todas, se reparten
    // a partes iguales (`maxTotal` no debe ser menor que `race.maxParticipants`). Distancias en metros,
    // velocidades en m/s y giros en rad/s.
    destructionEffect: {
      duration: 3,
      gravity: 14, // m/s² con la que caen las piezas y las chispas
      // Piezas con los colores del modelo: lados entre `minSize` y `maxSize`, con `thickness` de grosor;
      // salen con hasta `speed` hacia fuera y `lift` hacia arriba, girando, y se quedan en el suelo.
      fragments: { perWreck: 16, maxTotal: 80, minSize: 0.3, maxSize: 0.9, thickness: 0.18, speed: 7, lift: 8, spin: 9 },
      // Estallido de chispas que se apagan a los `life` segundos.
      sparks: { perWreck: 40, maxTotal: 200, color: 0xffa21f, size: 0.18, speed: 11, lift: 8, life: 0.9 },
      // Columna de humo: cada bocanada sube `rise`, se abre `drift` y crece `growth` veces su `radius` en
      // `period` segundos, y vuelve a salir mientras dura el efecto.
      smoke: { perWreck: 8, maxTotal: 48, color: 0x333333, opacity: 0.5, radius: 0.5, rise: 4.5, drift: 0.9, growth: 2.2, period: 1.6 },
    },
    // Coche protegido tras reaparecer (RF-042): parpadea. `blinkPeriod` son los segundos de cada ciclo y
    // `visibleFraction`, la parte del ciclo (de 0 a 1) en la que se ve.
    protection: { blinkPeriod: 0.2, visibleFraction: 0.6 },
    // Vista previa del coche en la selección (RF-002): plataforma giratoria y cámara fija.
    carPreview: {
      cameraPosition: [0, 2.6, 8],
      cameraTarget: [0, 0.6, 0],
      spinSpeed: 0.8, // rad/s
      platformRadius: 3.4, // metros
      platformHeight: 0.1, // metros
      platformSegments: 48, // lados del cilindro de la plataforma
      platformColor: 0x55555c,
    },
    maxPixelRatio: 2,
  },
});
