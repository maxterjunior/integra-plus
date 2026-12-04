-- Solo hay dos metas para el analista: la Segura (oferta RETADORA, obligatoria) y la Retadora (oferta AMBICIOSA,
-- con compromiso). Los informes ya guardados llamaban "meta Retadora" a la obligatoria: se renombra a "meta Segura".
-- Solo cambia el texto (las cifras y sus marcas [T1], [T2]… quedan igual). Se puede volver a ejecutar.
UPDATE inf.informe_version
SET contenido = replace(replace(contenido::text, 'meta Retadora', 'meta Segura'), 'Meta Retadora', 'Meta Segura')::jsonb
WHERE contenido::text LIKE '%meta Retadora%' OR contenido::text LIKE '%Meta Retadora%';
