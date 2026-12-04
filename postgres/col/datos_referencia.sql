-- Datos de referencia de colaboración y aprendizaje: microcursos de la academia (mis.curso) y base normativa que
-- consulta la IA del buzón de dudas (col.documento). Se aplican con instalar-funciones.ts en cada arranque para
-- que la base normativa quede igual que el código; son upserts por código, así que es reejecutable.
-- Si las tablas aún no existen (falta postgres/migracion_colaboracion.sql) no hace nada.
CREATE SCHEMA IF NOT EXISTS col;

DO $datos$
BEGIN
IF to_regclass('mis.curso') IS NULL OR to_regclass('col.documento') IS NULL THEN
    RAISE NOTICE 'Falta postgres/migracion_colaboracion.sql: no se cargan cursos ni base normativa';
    RETURN;
END IF;

-- Academia Caja360: microcursos de 5 min con caso real, técnica clave y reto. Necesita postgres/migracion_aprende.sql;
-- sin esas columnas se deja el catálogo como está. Los cursos que ya no están en la academia se desactivan
-- (no se borran: los completados siguen contando en el libro de puntos).
IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'mis' AND table_name = 'curso' AND column_name = 'contenido')
   AND to_regclass('mis.curso_nivel') IS NOT NULL THEN
    -- umbrales alcanzables solo con la academia: los cursos del nivel 1 dan 45 pts y los del nivel 2, 60 más
    INSERT INTO mis.curso_nivel (nivel, nombre, puntos_min, desbloquea) VALUES
     (1, 'Base', 0, 'Ventas y cobranza preventiva'),
     (2, 'Asesor Consolidado', 40, 'Autoliderazgo y flujo de caja'),
     (3, 'Mentor de Agencia', 100, 'Mentoría y Tickets Altos')
    ON CONFLICT (nivel) DO UPDATE SET nombre = EXCLUDED.nombre, puntos_min = EXCLUDED.puntos_min, desbloquea = EXCLUDED.desbloquea;

    INSERT INTO mis.curso (codigo, nombre, tipo, tema, minutos, descripcion, categoria, nivel, puntos, resumen, contenido) VALUES
 ('AC-CIERRE-CONSULTIVO', 'Cierre consultivo en campo', 'MINICURSO', 'Ventas y Colocación', 5, 'Detecta la necesidad real del microempresario antes de proponer monto, cuota y plazo.', 'VENTAS', 1, 25, '3 pasos · Caso bodega Virú + reto',
  '{"caso": "Visitas una bodega en Valle Virú. El dueño pide S/ 8.000 para mercadería, pero notas que sus ventas fuertes son viernes y sábado.", "tecnica": ["Pregunta primero por sus días pico de venta antes de definir el calendario de cuotas.", "Traduce la cuota mensual a ahorro diario («son S/ 14 al día de tus ventas»).", "Valida DNI y recibo de luz en esa misma visita para evitar reprocesos."], "pregunta": "¿Qué propones primero para cerrar sin presionar?", "opciones": [{"texto": "Mostrar la cuota mensual total y pedir firma rápida", "ok": false, "feedback": "Hablar solo del monto total asusta al cliente; tradúcelo a su flujo diario."}, {"texto": "Traducir la cuota a ahorro diario según sus días pico", "ok": true, "feedback": "¡Exacto! Conectar la cuota con sus ventas de viernes y sábado da confianza."}, {"texto": "Ofrecer el monto máximo aprobado sin preguntar uso", "ok": false, "feedback": "Sobreendeudar al cliente eleva el riesgo de mora en los primeros meses."}]}'::jsonb),
 ('AC-COBRANZA-PREVENTIVA', 'Cobranza preventiva sin fricción', 'MINICURSO', 'Gestión de Mora', 4, 'Guiones prácticos de llamada y visita para anticipar vencimientos y cuidar tu cartera.', 'MORA', 1, 20, '3 pasos · Guion de llamada + reto',
  '{"caso": "Un cliente de comercio tiene 3 días de atraso. Nunca había fallado una cuota, pero esta semana bajó su movimiento.", "tecnica": ["Inicia reconociendo su buen historial antes de mencionar el atraso.", "Pregunta qué fecha exacta ingresa su próximo cobro o venta fuerte.", "Cierra con un compromiso concreto de hora y canal de pago."], "pregunta": "¿Cómo abres la llamada preventiva?", "opciones": [{"texto": "Recordando su buen historial y preguntando cómo va su semana", "ok": true, "feedback": "¡Correcto! Cuidar la relación evita que el cliente evite tus llamadas."}, {"texto": "Advirtiendo penalidades desde el primer segundo", "ok": false, "feedback": "A los 3 días de atraso, un tono punitivo genera rechazo innecesario."}, {"texto": "Esperar a que cumpla 15 días de atraso para visitarlo", "ok": false, "feedback": "Esperar 15 días complica la recuperación; la preventiva temprana es clave."}]}'::jsonb),
 ('AC-AUTOLIDERAZGO', 'Autoliderazgo y ruta diaria', 'MINICURSO', 'Liderazgo', 5, 'Cómo organizar bloques de prospección, renovaciones y seguimiento sin saturar tu jornada.', 'LIDERAZGO', 2, 30, '3 pasos · Bloques en Valle Virú',
  '{"caso": "Tienes 17 visitas y 3 llamadas en Valle Virú hoy. Si sales sin orden, cruzarás la zona dos veces y perderás 2 horas en traslado.", "tecnica": ["Agrupa las visitas por cercanía geográfica antes de salir de agencia.", "Haz las 3 llamadas preventivas entre 8:30 y 9:00 a.m. antes de entrar a campo.", "Reserva 20 min al cierre del día para actualizar fichas y evitar olvidos."], "pregunta": "¿Qué bloque ejecutas primero a las 8:30 a.m.?", "opciones": [{"texto": "Las 3 llamadas preventivas antes de salir a ruta", "ok": true, "feedback": "¡Bien! Resuelves las llamadas en 15 min y sales a campo con la ruta limpia."}, {"texto": "Ir primero al cliente más lejano sin confirmar si está", "ok": false, "feedback": "Sin confirmar ni agrupar por zona pierdes horas clave de la mañana."}, {"texto": "Dejar todas las fichas para llenarlas el viernes", "ok": false, "feedback": "Acumular fichas genera errores y devoluciones de expediente."}]}'::jsonb),
 ('AC-FLUJO-CAJA', 'Evaluación ágil de flujo de caja', 'MINICURSO', 'Ventas y Colocación', 6, 'Checklist de 4 preguntas clave para reducir devoluciones de expediente en comité.', 'VENTAS', 2, 30, '3 pasos · Checklist comité + reto',
  '{"caso": "Tu expediente anterior fue devuelto en comité por inconsistencia en flujo de caja. Hoy evalúas un taller de carpintería.", "tecnica": ["Verifica compras con boletas o cuaderno de apuntes, no solo monto declarado.", "Separa gastos del negocio de gastos familiares antes de calcular excedente.", "Adjunta foto del stock actual y dirección verificada en la misma visita."], "pregunta": "¿Qué evita casi el 80% de devoluciones en comité?", "opciones": [{"texto": "Respaldar ingresos con cuaderno/boletas y separar gastos familiares", "ok": true, "feedback": "¡Exacto! Un flujo de caja claro y separado pasa comité a la primera."}, {"texto": "Redondear las ventas hacia arriba para que califique", "ok": false, "feedback": "Inflar ingresos provoca observaciones en comité y riesgo de mora."}, {"texto": "Subir solo la foto de fachada sin validar inventario", "ok": false, "feedback": "El comité necesita evidencia de actividad e inventario real."}]}'::jsonb),
 ('AC-MENTORIA', 'Mentoría a nuevos analistas', 'MINICURSO', 'Liderazgo', 5, 'Cómo acompañar en campo a un analista junior sin descuidar tu propia cartera.', 'LIDERAZGO', 3, 40, '3 pasos · Acompañamiento en ruta',
  '{"caso": "Acompañas a un analista nuevo en sus primeras 3 visitas en campo. En la primera visita, el analista habla más que el cliente.", "tecnica": ["No interrumpas frente al cliente; toma nota para el feedback al salir.", "Modela la segunda visita haciendo solo 3 preguntas abiertas clave.", "Cierra la jornada definiendo un solo hábito a mejorar mañana."], "pregunta": "¿Qué haces tras la primera visita?", "opciones": [{"texto": "Dar feedback breve al salir y modelar la siguiente visita", "ok": true, "feedback": "¡Excelente liderazgo! Modelar en campo acelera el aprendizaje."}, {"texto": "Corregirlo delante del cliente", "ok": false, "feedback": "Corregir frente al cliente resta autoridad al analista nuevo."}, {"texto": "Hacer todas las visitas tú solo", "ok": false, "feedback": "Si no practica en campo, no desarrolla autonomía."}]}'::jsonb),
 ('AC-TICKETS-ALTOS', 'Negociación de tickets altos MYPE', 'MINICURSO', 'Ventas y Colocación', 6, 'Argumentos de valor frente a ofertas de competencia para retener clientes top.', 'VENTAS', 3, 45, '3 pasos · Defensa de tasa + reto',
  '{"caso": "Un cliente top con S/ 25.000 de saldo recibió una oferta de otro banco con 1% menos de tasa.", "tecnica": ["Compara desembolso total y rapidez de atención, no solo tasa nominal.", "Destaca la cercanía de agencia y cero costos ocultos de mantenimiento.", "Propón una línea ágil para su próxima campaña estacional."], "pregunta": "¿Cuál es tu mejor argumento de retención?", "opciones": [{"texto": "Valorar rapidez de desembolso, cero costos ocultos y relación cercana", "ok": true, "feedback": "¡Exacto! En MYPE el tiempo de respuesta y confianza pesan más que 1%."}, {"texto": "Decirle que no se puede hacer nada y despedirse", "ok": false, "feedback": "Un cliente top merece una propuesta de valor completa antes de rendirse."}, {"texto": "Prometer una tasa sin autorización de jefatura", "ok": false, "feedback": "Nunca prometas condiciones fuera de política sin aprobación."}]}'::jsonb)
    ON CONFLICT (codigo) DO UPDATE SET nombre = EXCLUDED.nombre, tipo = EXCLUDED.tipo, tema = EXCLUDED.tema,
        minutos = EXCLUDED.minutos, descripcion = EXCLUDED.descripcion, categoria = EXCLUDED.categoria, nivel = EXCLUDED.nivel,
        puntos = EXCLUDED.puntos, resumen = EXCLUDED.resumen, contenido = EXCLUDED.contenido, activo = true;

    UPDATE mis.curso SET activo = false WHERE activo AND codigo NOT IN ('AC-CIERRE-CONSULTIVO', 'AC-COBRANZA-PREVENTIVA', 'AC-AUTOLIDERAZGO', 'AC-FLUJO-CAJA', 'AC-MENTORIA', 'AC-TICKETS-ALTOS');
ELSE
    RAISE NOTICE 'Falta postgres/migracion_aprende.sql: no se carga la Academia Caja360';
END IF;

-- Resúmenes para la demo, escritos para el analista. No reemplazan el texto oficial de cada norma: la IA
-- los cita y la pantalla recuerda consultar con Riesgos, Cumplimiento o Legal antes de decidir.
INSERT INTO col.documento (codigo, titulo, fuente, tema, texto) VALUES
 ('SBS-11356-CATEGORIAS', 'Clasificación del deudor minorista por días de atraso',
  'Res. SBS N.° 11356-2008, Reglamento para la Evaluación y Clasificación del Deudor y la Exigencia de Provisiones', 'CLASIFICACION',
  'Los deudores de créditos de microempresa, pequeña empresa y consumo se clasifican según los días de atraso en sus pagos: '
  'Normal hasta 8 días; Con Problemas Potenciales (CPP) de 9 a 30 días; Deficiente de 31 a 60 días; Dudoso de 61 a 120 días; '
  'Pérdida más de 120 días. La clasificación se revisa cada mes y se reporta a la central de riesgos de la SBS, por lo que un '
  'atraso en la Caja puede afectar el acceso del cliente al crédito en todo el sistema.'),
 ('SBS-11356-PROVISIONES', 'Provisiones por categoría de riesgo',
  'Res. SBS N.° 11356-2008, Reglamento para la Evaluación y Clasificación del Deudor y la Exigencia de Provisiones', 'PROVISIONES',
  'Por cada crédito la Caja separa una provisión según la categoría del deudor. Para créditos sin garantías preferidas las tasas '
  'de referencia son: Normal 1 % (provisión genérica), CPP 5 %, Deficiente 25 %, Dudoso 60 % y Pérdida 100 %. Cuando un cliente '
  'pasa de Normal a Deficiente, la provisión de ese saldo sube de 1 % a 25 %: es dinero que la Caja deja de poder prestar y que '
  'reduce su utilidad. Por eso la mora temprana de tu cartera pesa tanto en el bono.'),
 ('SBS-11356-REFINANCIACION', 'Refinanciación y reprogramación de créditos',
  'Res. SBS N.° 11356-2008, Reglamento para la Evaluación y Clasificación del Deudor y la Exigencia de Provisiones', 'REFINANCIACION',
  'Refinanciar es cambiar plazo, monto o condiciones porque el cliente tiene dificultades para pagar; el crédito se registra como '
  'refinanciado y la clasificación del deudor no mejora solo por refinanciar. Reprogramar es cambiar el cronograma de un cliente '
  'que está al día por una causa justificada y temporal. Reprogramar a un cliente que en realidad no puede pagar oculta el '
  'deterioro y está observado: evalúa su capacidad de pago y documenta la causa antes de proponerlo.'),
 ('SBS-6941-SOBREENDEUDAMIENTO', 'Evaluación del riesgo de sobreendeudamiento',
  'Res. SBS N.° 6941-2008, Reglamento para la Administración del Riesgo de Sobreendeudamiento de Deudores Minoristas', 'SOBREENDEUDAMIENTO',
  'Antes de otorgar o ampliar un crédito minorista se evalúa la capacidad de pago del cliente considerando su deuda total en el '
  'sistema financiero (central de riesgos), no solo la que tiene con la Caja. Señales de alerta: varias entidades nuevas en pocos '
  'meses, uso de un crédito para pagar otro, cuotas que superan su excedente mensual. La entidad debe dar seguimiento a la cartera '
  'expuesta a este riesgo; renovar sin revisar la deuda total es una mala práctica aunque el cliente esté al día con la Caja.'),
 ('SBS-3274-TRANSPARENCIA', 'Transparencia: hoja resumen, TCEA y cronograma',
  'Res. SBS N.° 3274-2017, Reglamento de Gestión de Conducta de Mercado del Sistema Financiero', 'TRANSPARENCIA',
  'Antes de contratar, el cliente debe recibir la hoja resumen con la tasa de costo efectivo anual (TCEA), la tasa de interés, '
  'comisiones, gastos y seguros, y el cronograma de pagos. La TCEA es la que permite comparar entre entidades. Explícale el total '
  'que pagará y resuelve sus dudas antes de la firma; no condiciones el crédito a productos que no pidió.'),
 ('SBS-3274-PAGO-ANTICIPADO', 'Pago anticipado y adelanto de cuotas',
  'Res. SBS N.° 3274-2017, Reglamento de Gestión de Conducta de Mercado del Sistema Financiero', 'TRANSPARENCIA',
  'El cliente tiene derecho a pagar por adelantado, total o parcialmente, sin penalidades ni comisiones, y con reducción de los '
  'intereses. Un pago mayor a dos cuotas (incluida la del mes) se trata como pago anticipado y el cliente elige si reduce el monto '
  'de las cuotas o el plazo; un pago de hasta dos cuotas es adelanto de cuotas. Un cliente que prepaga y no renueva suele estar '
  'migrando a otra entidad: es buen momento para conversar sobre su próxima necesidad.'),
 ('LEY-29571-COBRANZA', 'Cobranza: prácticas prohibidas',
  'Ley N.° 29571, Código de Protección y Defensa del Consumidor (art. 62, métodos abusivos de cobranza)', 'COBRANZA',
  'Al cobrar a clientes morosos o con cuotas atrasadas está prohibido: informar de la deuda a terceros que no son garantes (vecinos, familiares, empleador), '
  'enviar documentos que aparenten ser judiciales, colocar carteles o avisos en el domicilio o negocio, y hacer visitas o llamadas '
  'en horarios no permitidos (por la noche, y sábados, domingos o feriados). La cobranza debe ser respetuosa y dirigida al '
  'titular o a sus garantes. Ofrece alternativas reales de pago y deja constancia de cada gestión.'),
 ('LEY-29733-DATOS', 'Protección de datos personales del cliente',
  'Ley N.° 29733, Ley de Protección de Datos Personales, y su reglamento', 'DATOS_PERSONALES',
  'Los datos del cliente se usan solo para la finalidad para la que los dio y con su consentimiento. No compartas fotos de '
  'documentos, deudas ni direcciones por canales personales (chats, redes) ni con colegas que no necesitan esa información. '
  'Al pedir ayuda a otro analista describe el caso sin datos que identifiquen al cliente.'),
 ('SBS-2660-LAFT', 'Prevención del lavado de activos: conocimiento del cliente',
  'Res. SBS N.° 2660-2015, Reglamento de Gestión de Riesgos de Lavado de Activos y del Financiamiento del Terrorismo', 'CUMPLIMIENTO',
  'Debes conocer al cliente: identidad, actividad, origen de los fondos y si sus operaciones son coherentes con su negocio. Ante '
  'una operación inusual (pagos en efectivo que no calzan con sus ventas, terceros que pagan por él, prepagos grandes sin '
  'explicación) repórtala al oficial de cumplimiento por el canal interno. Está prohibido avisarle al cliente que fue reportado.'),
 ('GUIA-MORA-TEMPRANA', 'Guía: cliente con atraso de 1 a 30 días',
  'Guía de gestión de cartera INTEGRA 360 (demo)', 'GESTION',
  'Llama en los primeros días de atraso: la mayoría de atrasos cortos son olvido o un descalce de caja. Pregunta qué pasó antes de '
  'hablar de montos, acuerda una fecha concreta y confírmala por escrito. Si el atraso pasa de 8 días el cliente ya cae a CPP: '
  'visítalo, revisa el negocio y evalúa si el problema es temporal (reprogramación) o estructural (refinanciación con nueva '
  'evaluación). Registra cada gestión en la visita.'),
 ('GUIA-RENOVACION', 'Guía: renovación responsable de un buen cliente',
  'Guía de gestión de cartera INTEGRA 360 (demo)', 'GESTION',
  'Un cliente con 60 % o más de cuotas pagadas y buen historial es candidato a renovar. Antes de ofrecer más monto revisa su deuda '
  'total en el sistema y actualiza la evaluación si no lo visitas hace más de 90 días. Renueva por la necesidad real del negocio, '
  'no por la meta: una renovación sobredimensionada es la mora de dentro de seis meses.'),
 ('GUIA-RECUPERAR', 'Guía: recuperar a un cliente que se fue',
  'Guía de gestión de cartera INTEGRA 360 (demo)', 'GESTION',
  'Un cliente que canceló con buen historial y no volvió suele haber recibido una oferta de otra entidad. Llámalo para saber cómo '
  'le fue, compara con transparencia la TCEA (no solo la cuota) y ofrécele lo que valoró de la Caja: rapidez, trato y '
  'acompañamiento. No insistas si no tiene una necesidad real de crédito.')
ON CONFLICT (codigo) DO UPDATE SET titulo = EXCLUDED.titulo, fuente = EXCLUDED.fuente, tema = EXCLUDED.tema, texto = EXCLUDED.texto;

END
$datos$;
