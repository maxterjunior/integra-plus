-- Datos de referencia de colaboración y aprendizaje: catálogo de cursos (mis.curso) y base normativa que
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

INSERT INTO mis.curso (codigo, nombre, tipo, tema, minutos, descripcion) VALUES
 ('MC-COBRANZA-PREV', 'Cobranza preventiva y reprogramación responsable', 'MINICURSO', 'Cobranza', 25,
  'Cómo llamar antes del vencimiento, qué ofrecer y cuándo una reprogramación esconde un problema mayor.'),
 ('MC-TRANSPARENCIA', 'Hoja resumen, TCEA y pago anticipado', 'MINICURSO', 'Transparencia', 20,
  'Qué debe recibir y entender el cliente antes de firmar, y cómo atender un prepago.'),
 ('MC-LAFT', 'Señales de alerta de lavado de activos', 'MINICURSO', 'Cumplimiento', 30,
  'Debida diligencia, operaciones inusuales y a quién reportarlas sin alertar al cliente.'),
 ('MC-FLUJO-MYPE', 'Flujo de caja de la microempresa en campo', 'MINICURSO', 'Evaluación', 35,
  'Estimar ventas, costos y capacidad de pago cuando el negocio no lleva registros.'),
 ('MC-CLIENTE-VULNERABLE', 'Atención a clientes en situación vulnerable', 'MINICURSO', 'Atención', 20,
  'Adultos mayores, clientes con baja educación financiera y clientes afectados por emergencias.'),
 ('CU-SOBREENDEUDAMIENTO', 'Gestión del riesgo de sobreendeudamiento', 'CURSO', 'Riesgos', 120,
  'Deuda total en el sistema, capacidad de pago y señales tempranas de sobreendeudamiento.'),
 ('CU-CLASIFICACION', 'Clasificación del deudor y provisiones SBS', 'CURSO', 'Riesgos', 90,
  'Categorías por días de atraso, provisiones y cómo afecta la mora de tu cartera a la Caja.'),
 ('CU-AGRO', 'Crédito agropecuario y riesgo climático', 'CURSO', 'Evaluación', 150,
  'Ciclo productivo, cronogramas a la medida de la cosecha y qué hacer ante El Niño Costero.')
ON CONFLICT (codigo) DO UPDATE SET nombre = EXCLUDED.nombre, tipo = EXCLUDED.tipo, tema = EXCLUDED.tema,
    minutos = EXCLUDED.minutos, descripcion = EXCLUDED.descripcion;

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
  'Guía de gestión de cartera INTEGRA+ (demo)', 'GESTION',
  'Llama en los primeros días de atraso: la mayoría de atrasos cortos son olvido o un descalce de caja. Pregunta qué pasó antes de '
  'hablar de montos, acuerda una fecha concreta y confírmala por escrito. Si el atraso pasa de 8 días el cliente ya cae a CPP: '
  'visítalo, revisa el negocio y evalúa si el problema es temporal (reprogramación) o estructural (refinanciación con nueva '
  'evaluación). Registra cada gestión en la visita.'),
 ('GUIA-RENOVACION', 'Guía: renovación responsable de un buen cliente',
  'Guía de gestión de cartera INTEGRA+ (demo)', 'GESTION',
  'Un cliente con 60 % o más de cuotas pagadas y buen historial es candidato a renovar. Antes de ofrecer más monto revisa su deuda '
  'total en el sistema y actualiza la evaluación si no lo visitas hace más de 90 días. Renueva por la necesidad real del negocio, '
  'no por la meta: una renovación sobredimensionada es la mora de dentro de seis meses.'),
 ('GUIA-RECUPERAR', 'Guía: recuperar a un cliente que se fue',
  'Guía de gestión de cartera INTEGRA+ (demo)', 'GESTION',
  'Un cliente que canceló con buen historial y no volvió suele haber recibido una oferta de otra entidad. Llámalo para saber cómo '
  'le fue, compara con transparencia la TCEA (no solo la cuota) y ofrécele lo que valoró de la Caja: rapidez, trato y '
  'acompañamiento. No insistas si no tiene una necesidad real de crédito.')
ON CONFLICT (codigo) DO UPDATE SET titulo = EXCLUDED.titulo, fuente = EXCLUDED.fuente, tema = EXCLUDED.tema, texto = EXCLUDED.texto;

END
$datos$;
