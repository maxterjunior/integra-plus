-- Verificador de cifras de los informes. Cada cifra del texto debe citar su fila de la tabla de
-- entrada con una marca [Tn]; se compara el número escrito (formato peruano: S/ 104.200 · 4,3%)
-- con el valor de la tabla. También detecta lenguaje punitivo, que la propuesta excluye.
-- Así un informe del LLM (o una edición humana) no puede aprobarse con cifras inventadas.
--
-- req: contenido (json del informe), tabla (tabla_entrada)
-- devuelve: {cifras: [{orden, texto, ref, indicador, valorTabla, coincide}], total, ok, terminosProhibidos}
CREATE OR REPLACE FUNCTION inf.verificar_informe(req json)
RETURNS json
LANGUAGE plpgsql IMMUTABLE
AS $function$
DECLARE
    v_contenido jsonb := (req->'contenido')::jsonb;
    v_tabla     jsonb := (req->'tabla')::jsonb;
    v_prohibidos text[] := ARRAY['despido', 'despedir', 'sanción', 'sancionar', 'castigo', 'flojo',
                                 'incompetente', 'mediocre', 'ranking', 'el peor', 'la peor'];
    v_patron    text := '((?:S/\s?)?-?\d{1,3}(?:\.\d{3})*(?:,\d+)?|\d+(?:,\d+)?)\s*(%?)\s*\[(T\d+)\]';
    v_texto     text;
    v_todo      text := '';
    m           text[];
    v_fila      jsonb;
    v_escrito   numeric;
    v_valor     numeric;
    v_ok        boolean;
    v_orden     integer := 0;
    v_cifras    jsonb := '[]';
BEGIN
    FOR v_texto IN
        SELECT s #>> '{}' FROM jsonb_path_query(v_contenido, 'strict $.** ? (@.type() == "string")') s
    LOOP
        v_todo := v_todo || ' ' || v_texto;
        FOR m IN SELECT regexp_matches(v_texto, v_patron, 'g') LOOP
            v_orden := v_orden + 1;
            v_fila := v_tabla -> m[3];
            v_valor := CASE WHEN jsonb_typeof(v_fila) = 'array' AND jsonb_typeof(v_fila -> 1) = 'number'
                            THEN (v_fila ->> 1)::numeric END;
            BEGIN
                v_escrito := replace(replace(regexp_replace(m[1], 'S/\s?', ''), '.', ''), ',', '.')::numeric;
            EXCEPTION WHEN others THEN
                v_escrito := NULL;
            END;
            v_ok := v_valor IS NOT NULL AND v_escrito IS NOT NULL
                    AND abs(v_escrito - v_valor) <= greatest(0.05, abs(v_valor) * 0.0005);
            v_cifras := v_cifras || jsonb_build_object(
                'orden', v_orden, 'texto', trim(m[1] || m[2]), 'ref', m[3],
                'indicador', CASE WHEN jsonb_typeof(v_fila) = 'array' THEN v_fila ->> 0 END,
                'valorTabla', v_valor, 'coincide', v_ok);
        END LOOP;
    END LOOP;

    RETURN json_build_object(
        'cifras', v_cifras,
        'total', v_orden,
        'ok', (SELECT count(*) FROM jsonb_array_elements(v_cifras) c WHERE (c->>'coincide')::boolean),
        'terminosProhibidos', (SELECT COALESCE(json_agg(t), '[]'::json) FROM unnest(v_prohibidos) t
                               WHERE position(t IN lower(v_todo)) > 0)
    );
END
$function$;
