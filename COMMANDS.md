# COMMANDS.md

Comandos útiles para los agentes. Solo se listan comandos que existen y han sido verificados en este repositorio; no se inventan.

Requisitos: Node >= 20 y npm (verificado con Node 22.23 y npm 12). Todos los comandos se ejecutan desde la raíz del repositorio.

## Instalación de dependencias

- `npm install`: instala `three` y `vite` según `package-lock.json`. Verificado.

## Build

- `npm run build`: genera la aplicación estática en `dist/` (no se versiona); inserta la Content Security Policy en `dist/index.html`. Comprobación: `grep -o "Content-Security-Policy[^>]*" dist/index.html`. Verificado.

## Lint

_Pendiente: no hay linter configurado._

## Test

- `npm test`: ejecuta las pruebas automáticas de `tests/` con el ejecutor integrado de Node, sin navegador. Verificado (1075 pruebas, unos 175 s con dos núcleos; la matriz de las 64 combinaciones, `tests/combinationMatrixCar*.test.js`, ocupa unos 60 s, y la de las 16 de contrarreloj, `tests/timeTrialMatrix.test.js`, unos 2 s). Una parte suelta: `node --test tests/combinationMatrixCar1.test.js` o `node --test tests/timeTrialMatrix.test.js`. Verificado.
- `node --test tests/performance.test.js`: solo las pruebas de rendimiento (RNF-03, y RNF-10 con el escenario de la contrarreloj), unos 5 s; informan (`#` en la salida) del coste medido de un paso de la lógica frente al presupuesto y de las llamadas de dibujo del escenario. Incluye un build en memoria de Vite, que no escribe `dist/`. Verificado.

## Ejecución local

- `npm run dev`: servidor local con recarga en <http://127.0.0.1:5190/>. Verificado (responde 200).
- Escenario de medición del rendimiento (RNF-03): con `npm run dev` en marcha, abrir <http://127.0.0.1:5190/?medicion> en el navegador. Arranca directamente una carrera de 5 vueltas en el circuito difícil, con el jugador conducido por un piloto automático y tres coches destruidos a la vez cada 6 s, y muestra abajo a la izquierda los FPS, el tiempo por fotograma, el coste de la lógica y las llamadas de dibujo (detalles en `docs/technical/ARQUITECTURA.md`, «Rendimiento»). Solo existe en desarrollo: `npm run build` no lo incluye. Verificado (la página responde 200 y el panel aparece con sus medidas en Chrome sin interfaz).
- Escenario de medición de la contrarreloj (RNF-10): con `npm run dev` en marcha, abrir <http://127.0.0.1:5190/?medicion=contrarreloj>. Arranca directamente la ruta difícil (la de más tráfico) con el jugador conducido por un piloto de ruta que esquiva el tráfico y se destruye cada 20 s, hasta la meta (unos 115 s); el panel añade los coches de tráfico y sus restos. Procedimiento y resultados en `docs/technical/ARQUITECTURA.md`, «Rendimiento». Verificado (en Chrome sin interfaz con WebGL por software, `google-chrome --headless=new --no-sandbox --use-angle=swiftshader --enable-unsafe-swiftshader --user-data-dir=<dir> --window-size=1280,720 --virtual-time-budget=40000 --dump-dom "http://127.0.0.1:5190/?medicion=contrarreloj"`, el panel sale con la línea «Tráfico»).
- `npm run preview`: sirve `dist/` (tras `npm run build`) en <http://127.0.0.1:5191/>. Verificado (responde 200).
- Prueba de humo del build en Chrome sin interfaz (RNF-01), con `npm run preview` en marcha y `<dir>` una carpeta temporal de perfil:
  - Sin WebGL, debe salir el aviso (`id="webgl-notice"`): `google-chrome --headless=new --no-sandbox --disable-3d-apis --user-data-dir=<dir> --virtual-time-budget=5000 --dump-dom http://127.0.0.1:5191/ | grep -o 'id="webgl-notice"'`. Verificado (Chrome 158).
  - Con WebGL por software, debe salir el menú (`id="main-menu"`): `google-chrome --headless=new --no-sandbox --use-angle=swiftshader --enable-unsafe-swiftshader --user-data-dir=<dir> --virtual-time-budget=5000 --dump-dom http://127.0.0.1:5191/ | grep -o 'id="main-menu"'`. Verificado (Chrome 158).
  - Captura de pantalla del aviso: los mismos argumentos que sin WebGL, con `--window-size=1280,720 --screenshot=<fichero>.png` en lugar de `--dump-dom`. Verificado.

Los puertos están fijados en `vite.config.js`; si están ocupados, el comando falla en vez de cambiar de puerto.
