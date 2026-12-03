import { useEffect, useState } from "react";
import { useNavigate } from "react-router";

/** Valor que se actualiza recién cuando deja de cambiar por `ms` milisegundos. */
export function useDebounce<T>(valor: T, ms = 350): T {
  const [v, setV] = useState(valor);
  useEffect(() => {
    const t = setTimeout(() => setV(valor), ms);
    return () => clearTimeout(t);
  }, [valor, ms]);
  return v;
}

/** Navegación SPA para botones de baby-ui (su `href` haría una recarga completa). */
export function useIr() {
  const navegar = useNavigate();
  return (a: string) => () => navegar(a);
}
