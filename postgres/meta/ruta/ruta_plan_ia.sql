-- Plan de "Mi Ruta" armado con IA (tabla meta.ruta_plan_ia): uno por analista y día, el último que se pidió.
-- El plan lo arma y verifica api/src/servicios/ruta.ts; aquí solo se guarda y se lee con el mismo control de acceso
-- que meta.get_ruta_clientes.

-- req: usuario_id, hoy, analista_id?
-- Devuelve el plan guardado o null.
CREATE OR REPLACE FUNCTION meta.get_ruta_plan_ia(req json)
RETURNS json
LANGUAGE plpgsql
STABLE
AS $function$
DECLARE
    v_usuario  uuid := (req->>'usuario_id')::uuid;
    v_hoy      date := (req->>'hoy')::date;
    v_analista uuid := COALESCE((req->>'analista_id')::uuid, v_usuario);
BEGIN
    PERFORM org.exigir_acceso_analista(v_usuario, v_analista, v_hoy);
    RETURN (SELECT plan::json FROM meta.ruta_plan_ia WHERE analista_id = v_analista AND fecha = v_hoy);
END;
$function$;

-- req: usuario_id, hoy, analista_id?, plan
-- Guarda (o reemplaza) el plan del día. Devuelve { ok: true }.
CREATE OR REPLACE FUNCTION meta.save_ruta_plan_ia(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario  uuid := (req->>'usuario_id')::uuid;
    v_hoy      date := (req->>'hoy')::date;
    v_analista uuid := COALESCE((req->>'analista_id')::uuid, v_usuario);
BEGIN
    PERFORM org.exigir_acceso_analista(v_usuario, v_analista, v_hoy);
    IF json_typeof(req->'plan') IS DISTINCT FROM 'object' THEN
        PERFORM aud.fallar('VALIDACION', 400, 'Falta el plan de la ruta.');
    END IF;
    INSERT INTO meta.ruta_plan_ia (analista_id, fecha, plan, creado_por)
    VALUES (v_analista, v_hoy, (req->'plan')::jsonb, v_usuario)
    ON CONFLICT (analista_id, fecha) DO UPDATE
        SET plan = EXCLUDED.plan, creado_por = EXCLUDED.creado_por, creado_en = now();
    RETURN json_build_object('ok', true);
END;
$function$;
