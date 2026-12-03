# INDEX.md

Índice de todos los ficheros del proyecto, para que los agentes los localicen rápidamente. Actualízalo cuando se cree, mueva o elimine un fichero.

## Raíz

- `CLAUDE.md`: punto de entrada de los agentes (kit). Importa el perfil del proyecto y el flujo de trabajo. Solo se modifica con autorización del usuario.
- `COMMANDS.md`: comandos útiles para los agentes (build, lint, test, ejecución local). Solo comandos verificados.
- `INDEX.md`: este índice.
- `README.md`: descripción del juego y cómo arrancarlo. Lo mantiene `doc-teams`.
- `CHANGELOG.md`: resumen de cada issue terminada, agrupado por entrega. Lo mantiene `doc-teams`.
- `.gitignore`: ficheros excluidos de git (`.env`, copias de seguridad `*.bak.*`, `logs/`, `node_modules/`, `dist/` y la caché de Python `__pycache__/` que genera el hook).
- `package.json` y `package-lock.json`: dependencias (`three`, `vite`) y scripts npm (`dev`, `build`, `preview`, `test`).
- `vite.config.js`: configuración de Vite (raíz `src/`, salida `dist/`, puertos locales, navegadores mínimos del build `BROWSER_TARGETS`) y plugin que inserta la Content Security Policy en el build.

## `src/` (código del juego)

- `src/index.html`: página de arranque con el lienzo `#game-canvas`.
- `src/styles.css`: estilos; el lienzo ocupa toda la ventana, la letra crece en pantallas grandes y los colores del HUD, la pausa, los resultados, el menú y los botones están en `:root` (RNF-08).
- `src/main.js`: punto de entrada; crea el renderizador WebGL y, si el navegador no puede, muestra el aviso de `ui/webglNotice.js` en lugar del juego; si puede, arranca el juego con `startGame` de `game.js`.
- `src/game.js`: cableado del juego (`startGame`); traduce eventos del DOM y dibuja, sin decidir el flujo de la partida (de eso se encarga `raceSession.js`); arranca el bucle y, solo en desarrollo y con `?medicion`, el modo de medición del rendimiento.
- `src/config/config.js`: módulo único de configuración (valores «propuesta» incluidos, también los de la IA de los rivales, los de los choques, los del contacto entre coches, los de la intensidad de los golpes y el daño, los de la destrucción, los de la reaparición, los del sonido y los del rendimiento: objetivo de FPS, presupuesto de la lógica y escenario de medición).
- `src/logic/gameState.js`: estados del juego y máquina de estados, con el flujo `MENU -> SELECCION -> PARRILLA` (sin Three.js ni DOM).
- `src/logic/trackCatalog.js`: consulta del catálogo de circuitos de la configuración (`trackDefinitions`, `findTrackDefinition`, `requireTrackDefinition`) y datos básicos para la selección (`trackSummary`, `trackSummaries`, `countCurves`) (sin Three.js ni DOM).
- `src/logic/carModels.js`: consulta del catálogo de modelos de coche de la configuración (`carModels`, `findCarModel`, `requireCarModel`) (sin Three.js ni DOM).
- `src/logic/track.js`: trazado del circuito como dato (línea central cerrada, anchura, meta, checkpoints, parrilla) y funciones geométricas (sin Three.js ni DOM).
- `src/logic/lapOptions.js`: opciones de vueltas de la carrera (`lapOptions`, `requireLapOption`): solo 1, 3, 5 o 10, tomadas de la configuración (sin Three.js ni DOM).
- `src/logic/raceSetup.js`: configuración confirmada de la carrera (`createRaceSetup`, `defaultRaceSetup`, `createRaceFromSetup`, `raceSetupSummary`): valida coche, circuito y vueltas y es la única fuente de la que se crea la carrera (sin Three.js ni DOM).
- `src/logic/startingGrid.js`: los diez participantes de la parrilla en orden de salida (`createGridEntries`, `aiDrivers`): el jugador en el hueco de la configuración y los nueve pilotos IA con nombre y modelo fijos (sin Three.js ni DOM).
- `src/logic/random.js`: fuente de aleatoriedad inyectable con semilla (`createSeededRandom`) para que las carreras con rivales sean reproducibles en las pruebas (sin Three.js ni DOM).
- `src/logic/aiDriver.js`: pilotos IA (`createRacingLine`, `createAiDriver`, `aiInput`, `aiLevel`): trayectoria predefinida de cada circuito con variaciones aleatorias acotadas, perfil de velocidades por nivel de dificultad, maniobra para salir de un atasco contra un objeto (`aiDrive`, `createAiRecovery`) y las cuatro entradas del jugador como única salida (sin Three.js ni DOM).
- `src/logic/race.js`: crea la carrera (en el circuito y con las vueltas elegidos) con su lista de participantes colocados en la parrilla y el piloto IA de cada rival (`drivers`), define `ParticipantStatus` (estado de cada participante, distinto de `GameState`), `stepRace` (secuencia de pasos privados: reloj y salida, cada participante, ganador, clasificación y diferencia con el líder; avanza reloj y coches, con las entradas de la IA para los rivales, marca la llegada al completar las vueltas y registra el ganador en `race.winner`) y `raceTimeOf` (sin Three.js ni DOM).
- `src/logic/scoring.js`: puntuación de cada participante (`createScore`, `scorePosition`, `penalizeAccident`, `updateScores`): puntos por puesto en vivo y de llegada, bonificaciones por adelantamiento y vuelta rápida, penalización por destrucción y componentes por separado (sin Three.js ni DOM).
- `src/logic/raceSoundCues.js`: lo que la carrera pide que suene (`RaceSoundCues`, `SoundCue`): un aviso por cada número de la cuenta atrás y otro de salida, el valor del motor según la velocidad del jugador, el inicio y el fin de sus derrapes y los golpes y explosiones de los diez con su distancia al jugador (sin Three.js, DOM ni audio).
- `src/audio/gameAudio.js`: sonido con la Web Audio API (`GameAudio`, `engineTone`, `distanceGain`): efectos sintetizados (pitidos, motor, derrape, golpes y explosiones), volumen según la distancia, máximo de choques a la vez, activación con la primera interacción, silencio en pausa y liberación de los sonidos.
- `src/logic/lapTimes.js`: tiempos por vuelta (`createLapTimes`, `stepLapTimes`): vuelta en curso, mejor vuelta válida y si mejora la anterior, con las reglas antifraude (sin Three.js ni DOM).
- `src/logic/overtakes.js`: adelantamientos puntuables (`createOvertakeTracker`, `stepOvertakes`): puesto ganado frente a un rival y mantenido un intervalo, con la regla antiabuso por rival (sin Three.js ni DOM).
- `src/logic/hudData.js`: datos y textos del HUD de la carrera (`buildHudData`, `hudTexts`, `groundSpeed`): posición en la clasificación en vivo, puntos, diferencia con el líder, vuelta, tiempo de carrera y velocidad real del jugador en la unidad de `CONFIG.ui.hud` (sin Three.js ni DOM).
- `src/logic/leaderGap.js`: diferencia temporal del jugador con el líder (`createLeaderGap`, `stepLeaderGap`): historial de paso de cada participante por el recorrido válido y tiempo desde que el líder pasó por donde va el jugador (sin Three.js ni DOM).
- `src/logic/minimap.js`: datos del minimapa (`createMinimapTransform`, `buildMinimapLayout`, `minimapMarkers`): paso de las coordenadas del circuito a las del dibujo, trazado y un marcador por coche, con el del jugador encima (sin Three.js ni DOM).
- `src/logic/textFormat.js`: sustitución de `{clave}` en las plantillas de textos (`fillTemplate`) (sin Three.js ni DOM).
- `src/logic/standings.js`: clasificación en vivo de los diez participantes (`compareParticipants`, `rankParticipants`, `standingsOf`, `positionOf`): llegados por instante de llegada y por delante de los demás, el resto por progreso válido, desempate por hueco de parrilla (sin Three.js ni DOM).
- `src/logic/estimation.js`: ritmo reciente de cada participante (`createPace`, `stepPace`, `stepPaces`) y clasificación final de los diez al terminar el jugador (`estimateFinishTime`, `buildFinalClassification`): tiempos reales de los llegados y proyectados del resto, y los puntos de cada uno en ese puesto (sin Three.js ni DOM).
- `src/logic/raceResults.js`: resultados para el jugador (`buildRaceResults`, `resultsTexts`): ganador, puesto del jugador sobre diez, su tiempo, la clasificación de los diez con tiempos reales o estimados y sus puntos (provisionales si el tiempo es estimado) y el desglose de los del jugador, los textos de la pantalla desde `CONFIG.ui.results`, con las marcas «≈ estimado» y «* provisional» y la leyenda que las explica (sin Three.js ni DOM).
- `src/logic/raceSession.js`: flujo de la partida (`RaceSession`): guarda el coche, el circuito y las vueltas elegidos, los pasos de la selección (coche, circuito y resumen; `confirmSelection`, `backSelection`) y la configuración confirmada, crea y descarta la carrera según el estado, avanza con `step` y aplica `beginCountdown`, `startGo` y `finishRace`, pausa y reanuda (`pause`, `resume`, `togglePause`) y, desde la pausa, reinicia o abandona (`restart`, `abandon`) (sin Three.js ni DOM).
- `src/logic/raceClock.js`: cuenta atrás «3, 2, 1», señal de salida y cronómetro de carrera, avanzados con el paso de tiempo simulado (sin Three.js ni DOM).
- `src/logic/scenery.js`: límite exterior y obstáculos sólidos de cada circuito (`buildScenery`): rectángulo que rodea el trazado y círculos colocados fuera de la calzada según la definición del circuito (sin Three.js ni DOM).
- `src/logic/collisions.js`: colisiones de un coche con el límite y los obstáculos (`resolveSceneryCollision`, `touchesScenery`): detección continua y respuesta al golpe (rebote o desvío con pérdida de velocidad) (sin Three.js ni DOM).
- `src/logic/carContacts.js`: contacto entre coches (`resolveCarContacts`, `applySlide`, `carsOverlap`): detección continua, separación sin solapes y respuesta al golpe (intercambio de velocidad, deslizamiento y cambio de rumbo) (sin Three.js ni DOM).
- `src/logic/impact.js`: intensidad de los golpes y daño de un coche (`ImpactSeverity`, `classifyImpact`, `applyImpact`, `createDamage`, `stepDamage`): leve o fuerte según la velocidad de impacto, pérdida de velocidad del golpe fuerte y estado del daño visual (sin Three.js ni DOM).
- `src/logic/destruction.js`: bloqueo del coche destruido (`createWreck`, `stepWreck`): temporizador en tiempo de simulación hasta quedar listo para reaparecer (sin Three.js ni DOM).
- `src/logic/respawn.js`: reaparición y protección (`findRespawnSpot`, `createProtection`, `stepProtection`): sitio libre sobre la calzada junto al último avance válido, fuera del paso de los coches que llegan (al borde para quien ya ha terminado), sin buscar hacia delante, y temporizador de la protección (sin Three.js ni DOM).
- `src/logic/progress.js`: progreso de carrera de un participante (RN-01): vueltas válidas, checkpoints en orden, distancia válida y contador «Vuelta X/Y» (sin Three.js ni DOM).
- `src/logic/chaseCamera.js`: posición y punto de mira de la cámara de seguimiento a partir de la pose del coche (sin Three.js ni DOM).
- `src/logic/driving.js`: modelo de conducción arcade (`createCarState`, `stepCar`, `inputFromKeys`); recibe entradas y un paso de tiempo (sin Three.js ni DOM).
- `src/ui/keyboardInput.js`: captura de las flechas y de las teclas de pausa (DOM); evita las acciones del navegador mientras dura la carrera.
- `src/ui/pauseMenu.js`: menú de pausa (DOM) con las opciones «Reanudar», «Reiniciar» y «Abandonar».
- `src/ui/raceHud.js`: HUD de la carrera (DOM); muestra la señal de la cuenta atrás, la posición, los puntos, la diferencia con el líder, la vuelta, el cronómetro y la velocidad con los textos que recibe, y oculta la señal con la pausa abierta (`setPaused`).
- `src/ui/raceMinimap.js`: minimapa de la carrera (DOM, SVG), arriba a la derecha; dibuja el circuito y los marcadores que recibe y reutiliza sus elementos entre carreras.
- `src/ui/resultsScreen.js`: pantalla de resultados (DOM); muestra «Carrera terminada» con el ganador, el puesto y el tiempo del jugador, la tabla de los diez con tiempos reales o «estimado» y puntos (con la marca «provisional»), el desglose de sus puntos, la leyenda de esas marcas y las opciones «Repetir», «Elegir otra carrera» y «Menú».
- `src/ui/optionSelectionScreen.js`: pantalla genérica de selección (DOM); muestra opciones (ratón y flechas) en uno o dos grupos, marca la elegida, ignora la repetición de Intro y avisa con funciones de retorno.
- `src/ui/carSelectionScreen.js`: primer paso de la selección (DOM); los cuatro modelos de coche como opciones, con su muestra de colores.
- `src/ui/trackSelectionScreen.js`: segundo paso de la selección (DOM); los cuatro circuitos como opciones, con su dificultad, longitud y número de curvas, y debajo las opciones de vueltas (1, 3, 5, 10).
- `src/ui/summaryScreen.js`: tercer paso de la selección (DOM); muestra el resumen de coche, circuito, dificultad y vueltas con «Volver» y «¡A correr!».
- `src/ui/mainMenu.js`: menú principal (DOM); muestra el título y la opción «Empezar», ignora la repetición de Intro y avisa con una función de retorno.
- `src/ui/webglNotice.js`: aviso (DOM) que sustituye al juego si el navegador no puede mostrar gráficos 3D (WebGL), con los textos de `CONFIG.ui.webglNotice` (`showWebglNotice`).
- `src/ui/ignoreRepeatedEnter.js`: escucha común que anula la repetición de Intro, para que una pulsación mantenida no active los botones de la pantalla siguiente (menú principal, selección y resumen).
- `src/render/sceneRenderer.js`: escena y cámara de Three.js (recibe el renderizador, que crea `main.js`, y la ventana, que describe `game.js`; así se prueba sin WebGL); dibuja el circuito, la meta, el muro exterior, los obstáculos (con mallas instanciadas, una por material) y los coches de la carrera, muestra la vista previa giratoria del coche en la selección y libera sus recursos.
- `src/render/carMesh.js`: construye la malla de un coche a partir del aspecto de su modelo y devuelve los recursos que hay que liberar (no necesita WebGL).
- `src/render/damageVisuals.js`: daño visual de un coche (marcas, carrocería ennegrecida, chispas, humo y aspecto de destruido) a partir del daño que decide la lógica, con una malla instanciada por clase de pieza (no necesita WebGL).
- `src/render/destructionEffects.js`: efecto de destrucción (`createDestructionEffects`, `effectShare`): piezas, chispas y humo de los coches destruidos, con una reserva fija por carrera y máximos por destrucción y totales (no necesita WebGL).
- `src/dev/perfScenario.js`: escenario de medición del rendimiento, solo para desarrollo (`perfScenarioSetup`, `startPerfScenario`, `createAutopilot`, `crashIntoRocks`, `createCrashSchedule`, `logicStepBudgetMs`): circuito difícil, diez participantes, el jugador con piloto automático y varias destrucciones a la vez con semilla fija, y el presupuesto de un paso de la lógica (sin Three.js ni DOM).
- `src/dev/frameMeter.js`: medidor de fotogramas del modo de medición (`createFrameMeter`): FPS, tiempo entre fotogramas, trabajo por fotograma y coste de la lógica de los últimos segundos (sin DOM).
- `src/dev/perfMode.js`: modo de medición de desarrollo (`createPerfMode`, `perfPanelLines`): con `?medicion` arranca el escenario y muestra el panel con lo medido; `game.js` solo lo crea con `import.meta.env.DEV` y el build no lo incluye.

## `tests/` (pruebas automáticas, sin navegador)

- `tests/raceSoundCues.test.js`: pruebas de los avisos de sonido de la lógica: cuenta atrás y salida sin duplicados, valor del motor según la velocidad y silencio en pausa y fuera de la carrera.
- `tests/gameAudio.test.js`: pruebas del sonido con un Web Audio falso: activación, volúmenes y motor desde la configuración, derrape, golpes y explosiones, distancia y máximo de sonidos, pausa, liberación de nodos y audio bloqueado o ausente.
- `tests/crashSoundCues.test.js`: pruebas de los avisos de derrape, golpe y explosión de la lógica: un inicio y un fin por derrape, golpes leves y fuertes, una explosión por destrucción, choques entre coches sin duplicar, distancia al jugador y silencio en pausa.
- `tests/helpers/fakeAudioContext.js`: Web Audio mínimo para probar el sonido sin navegador (`createFakeAudioContext`), con nodos vivos (`live`) y reloj que se puede avanzar (`advance`) para que terminen los sonidos programados. No es una prueba.
- `tests/finalClassification.test.js`: pruebas de la clasificación final: estimación a partir del ritmo y sus límites, rival parado o destruido, orden y desempate, CA-08 con semilla, foto fija, carrera nueva a cero y la tabla de resultados.
- `tests/classificationPoints.test.js`: pruebas de los puntos de la clasificación final: fórmula de llegados y estimados, puesto proyectado, marca de «provisional», coincidencia con el desglose y el HUD, tabla fija, carrera a cero y columnas de la pantalla.
- `tests/helpers/finishedSession.js`: carrera completa con semilla hasta que termina el jugador, para las pruebas de resultados (`finishedSession`). No es una prueba.
- `tests/helpers/fakeDocument.js`: DOM y ventana mínimos para probar las pantallas y el teclado sin navegador, con escuchas que se pueden activar y contar (`withFakeDocument`, `withFakeWindow`, `findByClass`, `dispatch`, `listenerCount`). No es una prueba.
- `tests/helpers/sceneHarness.js`: `SceneRenderer` real con renderizador y ventana falsos, seguimiento de recursos liberados (`createHarness`, `resourcesOf`, `trackDisposals`), memoria de la GPU contada como `WebGLRenderer.info` (`log.memory`) y objetos de Three.js creados entre dos marcas (`creationMark`, `createdBetween`). No es una prueba.
- `tests/anotherRace.test.js`: pruebas de «Elegir otra carrera» y «Repetir» desde los resultados (nada de la carrera anterior), de las tres opciones de la pantalla y de la repetición de Intro.
- `tests/fullExperience.test.js`: prueba de extremo a extremo de E7: menú, selección, carreras, pausa, repetir, reiniciar, abandonar y elegir otra carrera, con sonidos y recursos liberados en cada cambio.
- `tests/versionOneJourney.test.js`: prueba de extremo a extremo de E8 (versión 1.0), con el juego conectado y semilla fija: carrera completa con cuenta atrás y checkpoints en orden (CA-01), pausa con el jugador y un rival destruidos y reaparición sin saltos (CA-06), reinicio, abandono al menú, otra carrera en otro circuito con un rival ganador (CA-07) y resultados con estimaciones (CA-08), elegir otra carrera y volver al menú, sin nada de la carrera anterior en ningún paso.
- `tests/performance.test.js`: pruebas de RNF-03: escenario de medición (circuito difícil, diez participantes, destrucciones simultáneas, reproducible), coste de un paso de la lógica frente al presupuesto de la configuración, bloqueos iguales a 30, 60 y 144 FPS, máximos de partículas y sonidos de choque con tres y con diez destrucciones a la vez, llamadas de dibujo que no crecen con los obstáculos ni con el daño, medidor y panel del modo de medición, y que el build publicado no lo incluye.
- `tests/longSession.test.js`: pruebas de RNF-04 con el juego conectado: 21 carreras seguidas (repetir, elegir otra, cambiar de circuito, reiniciar y abandonar desde la pausa) con destrucciones y reapariciones en todas, sin acumular recursos de la GPU, mallas de partículas, nodos de sonido, elementos ni escuchas; reiniciar o abandonar nada más dar la salida o con coches destruidos; y que `game.js` registra sus escuchas una sola vez.
- `tests/helpers/connectedGame.js`: el juego conectado como en `game.js` (sesión, menús, pausa, resultados, HUD, minimapa, teclado, sonido y escena reales sobre DOM, ventana, audio y renderizador falsos), con lo que tiene vivo en cada momento (`openGame`, `footprint`). No es una prueba.
- `tests/helpers/autopilot.js`: piloto automático compartido de las pruebas (`autopilot`, `CORNERING_AUTOPILOT`): sigue la línea central con dos variantes, sin freno o con frenada en curva. No es una prueba (no termina en `.test.js`).
- `tests/config.test.js`: pruebas del módulo de configuración.
- `tests/calibrationValues.test.js`: pruebas de los valores por calibrar de E8: todos están en `CONFIG`, la tabla de «Valores por calibrar» de `docs/technical/ARQUITECTURA.md` los describe con su valor actual, ningún valor «propuesta» está escrito en `src/` fuera de la configuración, `src/` solo tiene código (sonido sintetizado, sin assets de terceros) y existen las secciones de estimación, puntuación y licencias.
- `tests/track.test.js`: pruebas del trazado cerrado, la normalización de distancias (`wrapDistance`, `signedDistance`), la meta las posiciones de parrilla (los huecos no se solapan, comprobado con rectángulos de coche) y la búsqueda del punto más cercano con pista.
- `tests/carModels.test.js`: pruebas del catálogo (cuatro modelos únicos, sin rendimiento propio), de que la carrera guarda el modelo, de la misma trayectoria con los cuatro modelos (RF-003) y de la elección en la sesión (repetir la conserva).
- `tests/trackCatalog.test.js`: pruebas de los cuatro circuitos (trazado cerrado, parrilla, checkpoints, una vuelta válida, checkpoint omitido, longitudes, curvas y dificultades distintas).
- `tests/trackSelection.test.js`: pruebas de los pasos de la selección (coche y circuito), de que la carrera usa el circuito elegido y de que los 16 pares coche-circuito llegan a los resultados.
- `tests/lapSelection.test.js`: pruebas de las opciones de vueltas (solo 1/3/5/10), de la elección en la sesión (repetir la conserva) y de que con cada valor la carrera termina justo en la última vuelta, con el contador del HUD sin pasar del total y el tiempo congelado.
- `tests/raceSetup.test.js`: pruebas de la configuración confirmada (incompleta o fuera del catálogo no se confirma, la carrera usa esos valores, resumen, volver atrás, repetir, menú).
- `tests/helpers/combinationMatrix.js`: matriz de las 64 combinaciones de coche, circuito y vueltas (CA-10): registra una prueba por combinación que la juega hasta los resultados (checkpoints en orden, vueltas elegidas, diez entradas con tiempo real o estimado y puntos), la repite y la juega a 30 FPS y elige otra (`combinations`, `registerCombinationTests`, `MATRIX_PARTS`). No es una prueba.
- `tests/combinationMatrixCar1.test.js` … `tests/combinationMatrixCar4.test.js`: las 16 combinaciones de cada modelo de coche de la matriz de `tests/helpers/combinationMatrix.js`, una parte por fichero.
- `tests/startingGrid.test.js`: pruebas de la parrilla de diez: participantes únicos, nombres fijos de los rivales, modelos del catálogo, mismo rendimiento, hueco del jugador desde la configuración, huellas de los coches en los cuatro circuitos, salida simultánea y parrilla nueva al repetir.
- `tests/aiDriver.test.js`: pruebas de los rivales: cuatro niveles de IA ordenados, vuelta válida de los nueve en los cuatro circuitos, salida de calzada acotada, reproducibilidad con semilla, mismas entradas y rendimiento que el jugador, progreso con la misma lógica y niveles más rápidos con la dificultad.
- `tests/hudData.test.js`: pruebas del HUD: posición igual a la clasificación en vivo al adelantar, ser adelantado y con llegadas, sin mejorar con trampas ni reaparición, contador de vueltas, velocidad (cambios, destruido, factor y unidad de la configuración), tiempo solo con la simulación, que `raceHud.js` pinta lo que recibe y que la señal de salida se oculta con la pausa.
- `tests/contrast.test.js`: pruebas de RNF-08: contraste de cada texto del HUD, la pausa, los resultados, el menú y los botones con su fondo (4,5:1, 3:1 en textos grandes) y del minimapa (3:1), también sobre la escena clara y la oscura; todo color de `styles.css` con su pareja y sin colores sueltos en esas pantallas ni en el código de la interfaz.
- `tests/leaderGap.test.js`: pruebas de la diferencia con el líder: cero liderando, creciente y decreciente, líder ya llegado, jugador doblado, nunca negativa ni con saltos, carreras completas con accidentes, pausa y valores de la configuración.
- `tests/scoring.test.js`: pruebas de la puntuación: puntos por puesto, penalización única por destrucción, mismas reglas para los diez, cierre al llegar, puntos en el HUD y carrera nueva a cero.
- `tests/fastLaps.test.js`: pruebas de la bonificación por vueltas rápidas: primera vuelta sin puntos, mejoras, vueltas lentas, carrera de 1 vuelta, checkpoint omitido, destrucción, los diez participantes, valores de la configuración, HUD y carreras completas.
- `tests/overtakes.test.js`: pruebas de la bonificación por adelantamientos: mantenido o no, intercambio repetido, dos rivales, marcha atrás, checkpoint omitido, destrucción y reaparición, coche doblado, llegada, valores de la configuración, HUD y carreras completas.
- `tests/minimap.test.js`: pruebas del minimapa: los cuatro circuitos enteros dentro del dibujo, puntos y coches en su sitio, diez marcadores con el del jugador destacado, destrucción y reaparición, y que `raceMinimap.js` dibuja lo recibido sin acumular elementos.
- `tests/standings.test.js`: pruebas de la clasificación: orden por progreso, adelantamiento (intercambio de progreso y adelantar o ser adelantado en pista), checkpoint omitido y marcha atrás sin mejorar posición, llegados por delante y por instante de llegada, desempate estable y diez entradas únicas.
- `tests/raceWinner.test.js`: pruebas del ganador (un rival gana y el jugador sigue hasta su meta, tiempos reales de los llegados sin cambios, ganador jugador, puesto coherente, repetir sin restos), de los textos de resultados desde la configuración y de la carrera completa de CA-01.
- `tests/resultsClarity.test.js`: pruebas de la claridad de los resultados (E8): marcas con símbolo en tiempos estimados y puntos provisionales, leyenda en la pantalla (también con todos los tiempos reales), desglose que suma el total con signos, nombres iguales a los del manual, formato `mm:ss.cc`, misma forma de la posición en el HUD y en los resultados y aviso de provisional en los puntos del HUD.
- `tests/scoreBreakdown.test.js`: pruebas del desglose de puntos en los resultados: las cuatro partes y la fórmula, coincidencia con el HUD, textos desde la configuración, pantalla y puntos a cero en la carrera siguiente.
- `tests/raceInformation.test.js`: prueba de extremo a extremo de E6: carrera con semilla y eventos forzados, HUD coherente en cada paso y desglose final que cuadra con lo ocurrido.
- `tests/collisions.test.js`: pruebas de límites y obstáculos en los cuatro circuitos: colocación fuera de la calzada y de la parrilla, nada se atraviesa a velocidad máxima, rebote, desvío y pérdida de velocidad, salida del choque (jugador y rivales), mismas reglas para los diez y sin progreso por rebotar (RF-015, RF-033, RN-01).
- `tests/carContacts.test.js`: pruebas del contacto entre coches: sin solapes ni atravesarse a velocidad máxima, alcance, frente y costado, mismas reglas para los diez, montonera contra el muro, empujones (hacia atrás o saltando checkpoints no suman; el avance real cuenta para clasificación y vueltas), carreras completas con semilla y rivales que no se bloquean (RF-033, RF-032, RN-01).
- `tests/impact.test.js`: pruebas de la intensidad de los golpes: leve o fuerte según el umbral de la configuración contra coches, muro y obstáculos, consecuencias distintas e iguales para los diez, toques leves sin destrucción (CA-03), daño acotado y sin efecto en el rendimiento, y carreras nuevas sin daños.
- `tests/destruction.test.js`: pruebas de la destrucción por golpe fuerte y del bloqueo: umbral, sin control ni progreso, temporizador en tiempo de simulación, clasificación con diez participantes, restos no sólidos y mismas reglas para los diez (RF-035, RF-036, RF-038, RN-04).
- `tests/respawn.test.js`: pruebas de la reaparición y la protección: a los tres segundos, sitio seguro en los cuatro circuitos (también con el preferido ocupado), vueltas, checkpoints y llegada conservados, vuelta completa después, protección frente a golpes fuertes y mismas reglas para los diez (RF-039, RF-040, RF-042, RN-01, RN-04).
- `tests/rivalAccidents.test.js`: pruebas de los accidentes de los diez: rivales que vuelven y terminan, varias destrucciones a la vez sin solapes, reaparición fuera del paso de coches lanzados, quien ha terminado al borde y carreras completas con semilla y accidentes forzados en los cuatro circuitos (RF-032, RF-041, RF-027, RN-02, RN-04, CA-05).
- `tests/helpers/accidents.js`: utilidades compartidas de las pruebas de reaparición y accidentes (colocar coches, destruirlos, estrellarlos de verdad contra una roca en plena carrera con `crashIntoRocks` y `crashable` (si un coche tiene sitio para estrellarse), que usa la del escenario de medición y comprueba la destrucción, esperar la reaparición y comprobar el sitio). No es una prueba.
- `tests/helpers/playerPilot.js`: piloto IA que conduce al jugador en las carreras completas de las pruebas (el piloto automático de `src/dev/perfScenario.js` con un paso fijo). No es una prueba.
- `tests/helpers/withoutDestruction.js`: configuración sin golpes fuertes para las pruebas de la respuesta física de rebotes y contactos. No es una prueba.
- `tests/damageVisuals.test.js`: pruebas, sin WebGL, de lo que se muestra con cada daño, de que cada clase de pieza es una malla instanciada que no crea objetos al animarse y de que sus recursos se pueden liberar.
- `tests/destructionEffects.test.js`: pruebas, sin WebGL, del efecto de destrucción: cuándo aparece y desaparece, colores por modelo, máximos de piezas y partículas, pausa, que no cambia la carrera y liberación de sus recursos (RF-037, RNF-04, RNF-05).
- `tests/offRoad.test.js`: pruebas de la salida de calzada: detección dentro/fuera en los cuatro circuitos, menor velocidad fuera sin saltos, recuperación al volver, misma regla para los diez participantes y recortes sin vueltas, progreso ni posiciones (RN-01), con recuperación al cruzar el checkpoint pendiente.
- `tests/random.test.js`: pruebas de la fuente de aleatoriedad con semilla.
- `tests/sceneRenderer.test.js`: pruebas de la liberación de recursos del renderizado (RNF-04) con un renderizador falso: `dispose()` de todas las geometrías, materiales y texturas de la carrera anterior y de la vista previa, y grupos fuera de la escena; y que el muro y los obstáculos (instancias de una malla por material, con su giro y su color) se dibujan donde dice la lógica.
- `tests/carMesh.test.js`: pruebas de la malla de cada modelo (aspecto distinto, mismas dimensiones, recursos liberados).
- `tests/race.test.js`: pruebas de la lista de participantes y la cámara de seguimiento.
- `tests/driving.test.js`: pruebas de la conducción (aceleración, frenado, marcha atrás, también tras un golpe, giro, determinismo, paso de tiempo máximo) y del rendimiento compartido.
- `tests/raceClock.test.js`: pruebas de la cuenta atrás, la señal de salida simultánea, la inmovilidad previa a la salida y el cronómetro.
- `tests/progress.test.js`: pruebas de checkpoints y meta, vueltas válidas (CA-02), retroceso y zigzag sobre la meta, progreso monótono, contador de vueltas del HUD y una vuelta completa conduciendo con `stepRace` (con progreso exactamente quieto durante la cuenta atrás).
- `tests/raceFinish.test.js`: pruebas de la llegada del jugador (RF-025: tiempo y progreso congelados, vueltas sin pasar del total), de los estados de resultados, repetir y menú de la máquina de estados, y de que no hay persistencia.
- `tests/pause.test.js`: pruebas de pausar y reanudar: solo en `EN_CARRERA`, nada cambia en pausa, la carrera sigue como si no la hubiera habido, reaparición y protección congeladas, teclas de pausa y menú de pausa.
- `tests/restartAbandon.test.js`: pruebas de reiniciar y abandonar desde la pausa: carrera reiniciada igual a una nueva, vuelta al menú sin resultados ni restos, carrera siguiente limpia y solo en `PAUSA`.
- `tests/raceSession.test.js`: pruebas del flujo de la partida con la máquina de estados real (carrera creada al entrar en parrilla, nueva al repetir, descartada al volver al menú, salida y resultados una sola vez, sin avance en pausa) y de que `game.js` no repite esa lógica.
- `tests/noPersistence.test.js`: pruebas de que no se guarda ni se envía nada (RF-060, RNF-07, CA-09): recorre todo `src/` buscando APIs de almacenamiento, red, telemetría o *service workers* y direcciones externas, comprueba que el patrón detecta cada forma prohibida y que una sesión nueva (recargar) empieza en `MENU` sin resultados, puntos ni opciones de la partida anterior.
- `tests/browserSupport.test.js`: pruebas de RNF-01: textos del aviso sin WebGL, el aviso en el DOM, `main.js` real con un lienzo sin WebGL (aviso, sin errores sin capturar ni bucle de juego) y build para las versiones mínimas de Chrome, Edge y Firefox sin APIs más nuevas.
- `tests/contentSecurityPolicy.test.js`: pruebas de la CSP del build (directivas mínimas, solo en build, sin scripts ni estilos en línea).
- `tests/guardForks.test.js`: prueba del hook `.claude/hooks/guard.py` con un `gh` falso: bloquea `gh pr checkout` y `gh pr merge` de una PR de fork (o de origen no comprobable) y permite las del propio repositorio.
- `tests/guardRamas.test.js`: prueba del hook `.claude/hooks/guard.py` con un `gh` falso para el flujo de ramas: `developer-teams` no hace commit ni push en `develop` ni en `main` y solo abre y fusiona PR contra `develop`; `doc-teams` trabaja solo en `develop`; `product-manager` solo crea y fusiona (con `--merge`) la PR de la entrega `develop` → `main` si su issue de aceptación existe y no tiene `requiere-decision`.
- `tests/guardEnv.test.js`: prueba del hook `.claude/hooks/guard.py`: bloquea cualquier orden de Bash (para todos los roles) con un fichero `.env` o `.env.*` como argumento o redirección (`head .env`, `grep -r . .env`, `< .env`…) y permite `.env.example`.
- `tests/gameState.test.js`: pruebas de los estados del juego y de la máquina de estados.
- `tests/logicIsolation.test.js`: prueba única de la separación lógica/renderizado (RNF-05): recorre todos los ficheros de `src/logic/` y falla si dependen de Three.js, del DOM, de `render/`, de `ui/`, de `audio/`, de Web Audio o de relojes del navegador.

## `docs/user/`

- `docs/user/MANUAL_USUARIO.md`: manual del jugador (cómo jugar). Lo mantiene `doc-teams`.

## `docs/presentacion/`

- `docs/presentacion/agentes-crash-circuit.pptx`: presentación del sistema de agentes (qué hace cada agente, orquestador, subagentes frente a auditores, flujo completo de una issue, permisos, modelos y modos de `scripts/orquestador.sh`), para público técnico y de gestión.

## `docs/technical/`

- `docs/technical/ARQUITECTURA.md`: stack, estructura de carpetas, módulos, configuración, tabla de valores por calibrar, estimación de resultados, puntuación y reglas antiabuso, licencias y assets, pruebas y decisiones descartadas.

## `docs/project/` (contrato del proyecto)

- `docs/project/PERFIL.md`: reglas propias de Crash Circuit para todos los roles (producto, idioma, fuentes de verdad, restricciones, modelo de dominio, configuración, base técnica, comprobaciones obligatorias, verificación manual, documentación de usuario y entregas). Solo se modifica con autorización del usuario.
- `docs/project/proyecto.json`: datos del proyecto que leen el hook y los scripts (rutas protegidas, rutas de `doc-teams`, permisos del stack, términos no portables). Solo se modifica con autorización del usuario.

## `docs/product/` (fuente de verdad del producto, en español)

- `docs/product/01_VISION_DEL_PRODUCTO.md`: alcance, exclusiones, decisiones confirmadas vs. parámetros abiertos.
- `docs/product/02_REQUISITOS_FUNCIONALES.md`: requisitos `RF-001`..`RF-060`, reglas de negocio `RN-01`..`RN-07`, propuestas de configuración, requisitos no funcionales `RNF-01`..`RNF-09` y casos de aceptación `CA-01`..`CA-10`.
- `docs/product/03_ROADMAP.md`: orden de entrega E1 a E8, cada una jugable de forma independiente y con su línea `**Requisitos:**`.

<!-- indice-flujo-subagentes -->
## Kit de agentes (igual en todos los proyectos)

- `docs/process/FLUJO_DE_TRABAJO.md`: reglas comunes de los subagentes (roles, entregas y cobertura, funcionalidades nuevas, estados, ramas, plantillas, bloqueos). Solo se modifica con autorización del usuario.
- `.claude/agents/`: definiciones genéricas de los subagentes (orquestador, product-manager, developer-teams, qa-teams, doc-teams) y de los auditores `security-auditor` y `quality-auditor`, que se lanzan fuera del ciclo (manual o por cron).
- `.claude/hooks/guard.sh` y `.claude/hooks/guard.py`: hook que bloquea, por rol, comandos y ediciones de ficheros prohibidos. Lee las rutas del proyecto en `docs/project/proyecto.json`.
- `.claude/settings.json`: permisos de Claude Code. Lo genera `scripts/setup/02-permisos.sh`.
- `scripts/orquestador.sh`: lanza el orquestador (interactivo o `--auto`) o un subagente concreto; carga `.env`, impide ejecuciones simultáneas y guarda logs en `logs/`.
- `scripts/README.md`: manual de uso del sistema de subagentes (kit y proyecto, instalación, uso diario, funcionalidades nuevas, decisiones, aceptación de entregas, solución de problemas).
- `scripts/setup/`: scripts de instalación, numerados en orden de ejecución.
  - `scripts/setup/01-etiquetas.sh`: crea las etiquetas de GitHub del flujo de trabajo.
  - `scripts/setup/02-permisos.sh`: genera `.claude/settings.json` con los permisos base y los `permisos_extra` de `proyecto.json`.
  - `scripts/setup/03-kit.sh`: copia el kit a otro proyecto (`--destino`) y comprueba que no contiene nada del proyecto (`--comprobar`).
  - `scripts/setup/plantillas/`: `PERFIL.md`, `proyecto.json`, `INDEX.md` y `COMMANDS.md` de partida para un proyecto nuevo.
