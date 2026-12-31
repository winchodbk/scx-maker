import type { StateService } from '../../core/services/state.service';

export interface TutorialStep {
  readonly title: string;
  readonly text: readonly string[];
  /** `id` del apartado del panel al que se refiere. */
  readonly target?: string;
  /** Aviso según cómo esté el coche en ese momento. */
  readonly tip?: (state: StateService) => string | null;
}

export const TUTORIAL_STEPS: readonly TutorialStep[] = [
  {
    title: 'Abre el modelo',
    target: 'archivo',
    text: [
      'Elige el archivo .stl de un coche. Vale con ruedas o sin ellas, y no sale de tu ordenador.',
      'Si no tienes ninguno, prueba con uno de los coches de ejemplo.',
      'Gira la vista arrastrando con el ratón y acércate con la rueda.',
    ],
    tip: (state) => (state.source() ? 'Modelo abierto. Pasa al siguiente.' : null),
  },
  {
    title: 'Comprueba la postura',
    target: 'orientacion',
    text: [
      'El coche se coloca solo. Tiene que estar apoyado sobre las ruedas, sin volcar.',
      'Si no lo está, gíralo con los botones X, Y y Z hasta que quede bien.',
    ],
  },
  {
    title: 'Pon el tamaño',
    target: 'escala',
    text: [
      'Escribe la longitud del coche real en milímetros: viene en su ficha técnica. Si no la sabes, prueba con «Buscar longitud».',
      'Deja 1:32, la escala habitual de Scalextric, salvo que quieras otra.',
    ],
  },
  {
    title: 'Revisa las ruedas',
    target: 'ruedas',
    text: [
      'El cilindro naranja va en el eje delantero y el azul en el trasero. Si están al revés, pulsa «Intercambiar delante y detrás».',
      'Comprueba que cada uno coincide con su rueda y que el tipo es el correcto: en paso de rueda, carenada o descubierta.',
    ],
    tip: (state) => {
      const { front, rear } = state.wheels();
      if (!state.detected()) return 'No he reconocido las ruedas: coloca los dos ejes a mano.';
      if (state.openWheels()) return 'He reconocido un coche con las ruedas descubiertas.';
      return front.mount === 'covered' || rear.mount === 'covered'
        ? 'He reconocido ruedas carenadas: la aleta no se corta.'
        : null;
    },
  },
  {
    title: 'Corta los bajos y vacía',
    target: 'base',
    text: [
      'La carrocería se corta por abajo y se vacía para que quepa la mecánica.',
      'El corte debe quedar justo por encima del borde inferior de los costados. Una pared de 1,2 mm va bien con boquilla de 0,4.',
    ],
    tip: (state) =>
      state.shell().rebuild ? 'Este modelo se va a reconstruir, así que tardará algo más.' : null,
  },
  {
    title: 'Separa lunas y luces',
    target: 'piezas',
    text: [
      'Pulsa «Buscar lunas y luces» y repasa la lista: quita lo que sobre y corrige el tipo.',
      'Lo que falte puedes señalarlo tú con un clic o dibujando su borde. También puedes saltarte este paso.',
    ],
  },
  {
    title: 'Elige chasis y guía',
    target: 'chasis',
    text: [
      'Escoge el motor que tengas y la guía. La estándar sirve para casi todo.',
      'El hueco para imán es opcional: da más agarre en pistas con carril metálico.',
    ],
  },
  {
    title: 'Interior y luces',
    target: 'interior',
    text: [
      'Añade una bandeja con piloto, que se ve a través de las lunas. Elige el tipo: de calle, de rally con o sin copiloto o de circuito.',
      'Si vas a poner LED, activa los alojamientos detrás de faros y pilotos.',
    ],
    tip: (state) =>
      state.openWheels()
        ? 'En un fórmula solo se genera el piloto, dentro del habitáculo del modelo.'
        : null,
  },
  {
    title: 'Elige las llantas',
    target: 'llantas',
    text: ['Se generan las cuatro. Los neumáticos no: usa los de goma de Scalextric.'],
  },
  {
    title: 'Prueba el encaje',
    target: 'medidas',
    text: [
      'Las medidas de motor, ejes y guía son aproximadas. Antes del coche entero, imprime la prueba de encaje: es pequeña.',
      'Mete tus piezas en ella. Si algo aprieta o baila, cambia su medida en «Ajustar medidas».',
    ],
  },
  {
    title: 'Genera el coche',
    target: 'acciones',
    text: [
      'Pulsa «Generar coche» y espera: puede tardar desde unos segundos hasta más de un minuto.',
      'Lee los avisos que salgan. Si cambias algún ajuste después, tendrás que generarlo otra vez.',
    ],
    tip: (state) => (state.result() ? 'Coche generado.' : null),
  },
  {
    title: 'Elige colores y descarga',
    target: 'acciones',
    text: [
      'Pulsa el cuadro de color de cada parte para cambiarlo.',
      'El 3MF lleva todas las piezas separadas y con su color. Si prefieres imprimirlas una a una, descarga cada STL.',
      'Con «Guardar proyecto» te llevas el modelo y los ajustes en un solo archivo.',
    ],
    tip: (state) => (state.result() ? null : 'Primero tienes que generar el coche.'),
  },
  {
    title: 'Imprime y monta',
    text: [
      'Imprime la carrocería con soportes por dentro, y las lunas en filamento transparente. Las llantas van con la cara vista contra la cama.',
      'Pega las lunas y las luces desde dentro. Encaja el motor en el chasis, mete los ejes con su corona y monta las ruedas.',
      'Pon las trencillas en la guía, conecta los cables al motor y mete la guía en su agujero.',
      'Atornilla el chasis a la carrocería sin apretar del todo, para que tenga un poco de juego.',
    ],
  },
];
