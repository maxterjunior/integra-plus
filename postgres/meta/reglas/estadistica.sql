-- Normal estándar para las probabilidades de las metas (auxiliares, inmutables).

-- Función de distribución acumulada: erf de Abramowitz & Stegun 7.1.26 (error < 1.5e-7).
CREATE OR REPLACE FUNCTION meta.normal_cdf(z double precision)
RETURNS double precision
LANGUAGE plpgsql IMMUTABLE
AS $function$
DECLARE
    x double precision := z / sqrt(2.0);
    s double precision := sign(x);
    a double precision := abs(x);
    t double precision := 1 / (1 + 0.3275911 * a);
    y double precision;
BEGIN
    y := 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * exp(-a * a);
    RETURN 0.5 * (1 + s * y);
END
$function$;

-- Inversa (Acklam), error relativo < 1.2e-9.
CREATE OR REPLACE FUNCTION meta.normal_inv(p double precision)
RETURNS double precision
LANGUAGE plpgsql IMMUTABLE
AS $function$
DECLARE
    a double precision[] := ARRAY[-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
    b double precision[] := ARRAY[-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
    c double precision[] := ARRAY[-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
    d double precision[] := ARRAY[0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
    pl double precision := 0.02425;
    q double precision;
    r double precision;
BEGIN
    IF p <= 0 THEN RETURN '-Infinity'; END IF;
    IF p >= 1 THEN RETURN 'Infinity'; END IF;
    IF p < pl THEN
        q := sqrt(-2 * ln(p));
        RETURN (((((c[1] * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) * q + c[6]) / ((((d[1] * q + d[2]) * q + d[3]) * q + d[4]) * q + 1);
    END IF;
    IF p > 1 - pl THEN
        q := sqrt(-2 * ln(1 - p));
        RETURN -(((((c[1] * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) * q + c[6]) / ((((d[1] * q + d[2]) * q + d[3]) * q + d[4]) * q + 1);
    END IF;
    q := p - 0.5;
    r := q * q;
    RETURN (((((a[1] * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * r + a[6]) * q / (((((b[1] * r + b[2]) * r + b[3]) * r + b[4]) * r + b[5]) * r + 1);
END
$function$;

-- Desviación estándar implícita en los percentiles 10 y 90 ({p10, p50, p90}); 15% del monto si no hay.
CREATE OR REPLACE FUNCTION meta.sd_desde(p_percentiles jsonb, p_monto double precision)
RETURNS double precision
LANGUAGE sql IMMUTABLE
AS $function$
    SELECT CASE WHEN p_percentiles ? 'p10' AND p_percentiles ? 'p90'
                THEN greatest(((p_percentiles->>'p90')::float8 - (p_percentiles->>'p10')::float8) / (2 * 1.2815515655), 1)
                ELSE 0.15 * p_monto END;
$function$;

-- Probabilidad de superar un monto nuevo, anclada en una probabilidad conocida: conserva la
-- calibración del modelo (bandas RN-01) y usa la dispersión para medir cuánto cambia.
CREATE OR REPLACE FUNCTION meta.prob_desplazada(p_prob double precision, p_ancla double precision,
                                                p_nuevo double precision, p_sd double precision)
RETURNS double precision
LANGUAGE sql IMMUTABLE
AS $function$
    SELECT 1 - meta.normal_cdf(meta.normal_inv(1 - least(greatest(p_prob, 1e-4), 1 - 1e-4)) + (p_nuevo - p_ancla) / p_sd);
$function$;
