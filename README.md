# Crash Circuit

Crash Circuit es un juego de carreras arcade en 3D para el navegador de escritorio. Compites con una cámara de seguimiento contra 9 pilotos controlados por el ordenador en circuitos cerrados. También puedes jugar al modo Contrarreloj, en rutas abiertas de la salida a la meta (en desarrollo).

## Estado actual

El juego está en desarrollo. Ahora mismo están disponibles la base técnica, el menú principal, la selección de coche entre cuatro modelos, la selección de circuito entre cuatro trazados de dificultad creciente, la elección de 1, 3, 5 o 10 vueltas, el resumen antes de correr, tu coche en el circuito elegido y su conducción con las flechas, la pérdida de velocidad al salirte de la calzada, el muro exterior y los obstáculos contra los que puedes chocar, los choques entre coches, la cuenta atrás de salida, el cronómetro, el contador de vueltas y la pantalla de resultados, con el ganador, tu puesto y la clasificación de los diez. Al abrir el juego aparece el menú con el botón «Empezar». Al pulsarlo eliges el modo: «Circuito» (carrera por vueltas contra nueve rivales) o «Contrarreloj» (una ruta abierta, sin rivales; ver más abajo). Después eliges uno de los cuatro coches, que se diferencian en el aspecto pero se conducen igual. Después eliges uno de los cuatro circuitos (muy fácil, fácil, medio o difícil) y cuántas vueltas dura la carrera (1, 3, 5 o 10). Después ves un resumen con tu elección: «Volver» retrocede un paso y «¡A correr!» empieza la carrera. Entonces ves el circuito y puedes conducir tu coche con las flechas (arriba acelera, abajo frena y da marcha atrás, izquierda y derecha giran). Antes de salir hay una cuenta atrás 3, 2, 1. Se oyen la cuenta atrás, la salida, el motor y los derrapes de tu coche, los choques y las explosiones; no hay música. Durante la carrera puedes pausar con Esc o P y, desde la pausa, reanudar donde estabas, reiniciar la carrera o abandonarla y volver al menú. En pantalla ves tu posición, tus puntos (los de tu puesto, más un extra al adelantar a un rival y mantenerte delante y otro al mejorar tu mejor vuelta, menos una penalización cada vez que tu coche queda destruido), tu diferencia de tiempo con el líder, la vuelta, el tiempo y la velocidad. Arriba a la derecha, un minimapa muestra el circuito entero y los diez coches, con el tuyo en amarillo y más grande. Al empezar, el cronómetro cuenta el tiempo y el contador «Vuelta X/Y» avanza cuando completas una vuelta válida, pasando por todos los puntos de control. Al completar la carrera ves tu tiempo, la clasificación de los diez pilotos (con los puntos de cada uno; quienes seguían en pista tienen tiempo «estimado» y puntos marcados como «provisional») y el desglose de tus puntos, y puedes repetir la carrera, elegir otra (con tu elección anterior ya marcada) o volver al menú. Tu coche sale último en una parrilla con nueve rivales con nombre propio. Tras la señal de salida, los rivales conducen solos por el circuito, con pequeñas variaciones y más exigentes cuanto más difícil es el circuito. Los diez coches son sólidos: al tocarse cambian de velocidad y dirección. Los golpes dejan daños visibles, y uno fuerte destruye el coche, que salta en piezas entre chispas y humo. A los 3 segundos, el coche destruido vuelve a la pista como nuevo, sin perder las vueltas, y queda protegido un momento. Vale igual para ti y para los nueve rivales.

En el modo Contrarreloj, tras el coche eliges una de cuatro rutas abiertas (Bahía, Pinar, Acantilado y Cumbre, de muy fácil a difícil), sin vueltas. Tras la cuenta atrás conduces solo de la salida a la meta contra el reloj: empiezas con un tiempo que depende de la ruta, que baja mientras conduces (también con el coche destruido, pero no en pausa), y cada punto de control que cruzas en orden te da tiempo extra una sola vez. Si llegas a la meta a tiempo, ves «Ruta completada»; si el reloj llega a cero, «Tiempo agotado». En los dos casos se abren los resultados con tu tiempo total. Mientras conduces ves arriba en el centro el tiempo que te queda, que se pone en rojo y late cuando bajas de 10 segundos, y a la izquierda el tramo en el que vas y el tiempo total. Arriba a la derecha, un minimapa muestra la ruta entera, los puntos de control, la meta y tu coche. Por la carretera circula tráfico en tu mismo sentido, más lento que tú, que tienes que esquivar; hay más cuanto más difícil es la ruta y siempre deja un hueco para pasar. El tráfico no es un rival y no sale en los marcadores, el minimapa ni los resultados. Es sólido: un golpe leve te frena y uno fuerte destruye tu coche, que reaparece a los 3 segundos con el tramo que llevabas, mientras el reloj sigue bajando. Este modo aún no tiene puntos.

## Requisitos

- Un ordenador de escritorio con teclado. No funciona en móviles ni tabletas.
- Un navegador de escritorio con los gráficos 3D (WebGL) activados. El juego se prueba en la versión actual de:
  - Google Chrome
  - Microsoft Edge
  - Mozilla Firefox

  Safari no está incluido. Las versiones de referencia quedan anotadas al aceptar la entrega E8 y pueden cambiar.
- Si el navegador no puede mostrar gráficos 3D, el juego no arranca y muestra el aviso «No se puede jugar en este navegador». En ese caso, prueba con la versión actual de Chrome, Edge o Firefox, activa la aceleración por hardware en sus ajustes y vuelve a cargar la página.
- Para arrancarlo en local: Node 20 o superior y npm.

## Cómo arrancarlo en local

Desde la carpeta del proyecto:

1. Instala las dependencias: `npm install`
2. Arranca el servidor local: `npm run dev`
3. Abre <http://127.0.0.1:5190/> en el navegador.

Para probar la versión final empaquetada: `npm run build` y después `npm run preview`, y abre <http://127.0.0.1:5191/>.

El juego no guarda nada ni usa servidores: al recargar la página todo vuelve al principio.

## Entregas disponibles

- E1 (terminada): base técnica, menú principal, selección de coche (cuatro modelos de aspecto distinto), selección de circuito (cuatro trazados), conducción con las flechas, cuenta atrás, cronómetro, vueltas válidas y fin de carrera con resultados (repetir o volver al menú) disponibles. Consulta el [changelog](CHANGELOG.md) para ver qué se ha terminado.
- E2 (terminada): puedes elegir entre cuatro coches, cuatro circuitos y 1, 3, 5 o 10 vueltas, ver un resumen y jugar cualquiera de las 64 combinaciones. Al volver al menú, la selección vuelve a los valores por defecto.
- E3 (terminada): cada carrera tiene diez participantes. Sales el último de la parrilla junto a nueve pilotos con nombre propio (provisional). Tras la señal de salida los rivales conducen solos, con trayectoria propia y variaciones, y más exigentes en los circuitos difíciles. Gana el primero en llegar, aunque sea un rival, y tú sigues hasta cruzar tu meta; los resultados muestran el ganador y tu puesto sobre diez.
- E4 (terminada): salirse de la calzada hace perder velocidad, a ti y a los rivales, y atajar por fuera no hace ganar posiciones. Cada circuito tiene además un muro exterior y obstáculos (neumáticos y rocas) fuera de la calzada, que no se pueden atravesar. Los diez coches chocan entre sí en lugar de atravesarse, y un empujón puede hacer ganar o perder posiciones. Los golpes pueden ser leves (pequeñas marcas y pocas chispas) o fuertes, con consecuencias mayores.
- E5 (terminada): un golpe fuerte destruye el coche, con piezas, chispas y humo, y a los 3 segundos reaparece en la pista, con las mismas reglas para los diez coches, también con varios accidentes a la vez (ver «Coche destruido» en el [manual](docs/user/MANUAL_USUARIO.md)).
- E6 (terminada): durante la carrera se ven la posición, los puntos, la diferencia de tiempo con el líder, la vuelta, el tiempo y la velocidad, y un minimapa con el circuito entero y los diez coches. Los puntos suman los del puesto y los extra por adelantar y por mejorar tu vuelta, y restan los accidentes. Al terminar, los resultados muestran su desglose (ver «Fin de carrera y resultados» en el [manual](docs/user/MANUAL_USUARIO.md)).
- E7 (terminada): puedes pausar la carrera y, desde la pausa, reanudarla, reiniciarla o abandonarla (ver «Pausa» en el [manual](docs/user/MANUAL_USUARIO.md)). Además, los resultados muestran la clasificación de los diez pilotos, con tiempos reales o estimados y los puntos de cada uno, marcados como «provisional» si el tiempo es estimado (ver «Clasificación de los diez» en el manual). También se oyen la cuenta atrás, la salida, el motor y los derrapes de tu coche, los choques y las explosiones, más bajos cuanto más lejos ocurren (ver «Sonido» en el manual). Desde los resultados puedes repetir la carrera, elegir otra sin pasar por el menú o volver al menú.
- E8 (terminada): versión completa del juego. Está revisado que las 64 combinaciones de coche, circuito y vueltas llegan a los resultados y que el juego no guarda nada. Además, se ha comprobado que no se vuelve lento tras muchas carreras seguidas y que va fluido con varios accidentes a la vez. Funciona en Chrome, Edge y Firefox de escritorio, y si el navegador no puede mostrar gráficos 3D, avisa (ver «Requisitos»). El HUD, el minimapa, la pausa y los resultados se leen bien en las pantallas de escritorio habituales. Los resultados marcan los tiempos «≈ estimado» y los puntos «* provisional», con una leyenda que lo explica.
- E9 (en curso): modo Contrarreloj y estilo arcade. Ya puedes elegir el modo Circuito o Contrarreloj y recorrer una de las cuatro rutas abiertas, sin rivales (ver «Modo Contrarreloj» en el [manual](docs/user/MANUAL_USUARIO.md)). El modo Circuito no cambia. También tiene ya reloj, tiempo extra en cada punto de control, final por «Ruta completada» o «Tiempo agotado», y en pantalla el tiempo que queda, el tramo y un minimapa de la ruta. Ya circula tráfico por las rutas y se puede chocar con él. Faltan los puntos y los resultados completos de Contrarreloj, y el nuevo estilo visual.

## Más documentación

- [Manual de usuario](docs/user/MANUAL_USUARIO.md)
- [Changelog](CHANGELOG.md)
- [Visión del producto](docs/product/01_VISION_DEL_PRODUCTO.md)
- [Roadmap](docs/product/03_ROADMAP.md)
