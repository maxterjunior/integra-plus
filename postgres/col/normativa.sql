-- Recuperación (la "R" del RAG) del buzón de dudas: busca en col.documento los fragmentos de normativa y guías
-- que más se parecen a la pregunta. Es búsqueda de texto completo de PostgreSQL en español y sin tildes, con un
-- puntaje tipo BM25 simplificado:
--   * la pregunta se reduce a lexemas (sin palabras vacías: "puedo llamar el domingo" → pued, llam, doming);
--   * cada lexema que aparece en un documento suma su rareza, idf = ln(1 + (N − df + 0,5) / (df + 0,5)), así
--     "domingo" pesa mucho más que "cliente", que está en casi todos;
--   * si el lexema está en el título suma el doble.
-- Basta con que coincida un lexema: una pregunta natural casi nunca trae todas las palabras del documento.
-- La IA solo puede citar lo que devuelve esta función (lo comprueba api/src/servicios/dudas.ts).
CREATE SCHEMA IF NOT EXISTS col;

CREATE OR REPLACE FUNCTION col.buscar_normativa(p_texto text, p_limite integer DEFAULT 4)
RETURNS TABLE (codigo text, titulo text, fuente text, tema text, texto text, relevancia float8)
LANGUAGE sql STABLE
AS $function$
    WITH lex AS (
        SELECT DISTINCT l FROM unnest(tsvector_to_array(to_tsvector('spanish', col.normalizar(p_texto)))) l
    ),
    docs AS (SELECT * FROM col.documento WHERE activo),
    n AS (SELECT count(*)::float8 AS n FROM docs),
    idf AS (
        SELECT lex.l, quote_literal(lex.l)::tsquery AS q, (quote_literal(lex.l) || ':A')::tsquery AS qa,
               ln(1 + (n.n - count(d.documento_id) + 0.5) / (count(d.documento_id) + 0.5)) AS peso
        FROM lex CROSS JOIN n
        LEFT JOIN docs d ON d.tsv @@ quote_literal(lex.l)::tsquery
        GROUP BY lex.l, n.n
    )
    SELECT d.codigo, d.titulo, d.fuente, d.tema, d.texto,
           round(sum(i.peso * CASE WHEN d.tsv @@ i.qa THEN 2 ELSE 1 END)::numeric, 3)::float8 AS relevancia
    FROM docs d JOIN idf i ON d.tsv @@ i.q
    GROUP BY d.documento_id, d.codigo, d.titulo, d.fuente, d.tema, d.texto
    ORDER BY relevancia DESC, d.codigo
    LIMIT p_limite;
$function$;
