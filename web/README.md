# INTEGRA 360 Web

App móvil (PWA en el navegador) del analista, más las vistas de jefatura, gerencia y perfilado, en
**React 19 + Vite + Tailwind v4** con componentes de **baby-ui**. Las pantallas se adaptan a tablet y escritorio.
Implementa el diseño de Stitch (`diseno/stitch/*.html`, proyecto "Mobile Screen Poppins Redesign"): Poppins,
guinda Caja Trujillo `#8B0029`, ámbar `#F5B71A` e íconos Material Symbols.

## Arranque

```bash
# 1. base de datos y API
podman start integra-pg
cd api && bun run dev            # http://localhost:3000/api

# 2. web
cd web && bun install && bun run dev   # http://localhost:5173  (Vite redirige /api → :3000)
```

Entra con **Usuario de demostración**. La contraseña de todos es `integra-demo`. Al iniciar sesión, cada rol
llega a su propia pantalla de inicio:

| Usuario | Rol | Inicio |
|---|---|---|
| Rosa, Raúl o Diego | Analista | `/` |
| Martín o Carlos | Jefatura de Virú | `/equipo` |
| Ana Lucía | Gerencia y Comité | `/gerencia` |
| Patricia | RRHH y Comité | `/perfilado` |

Un rol sin pantalla propia, como Auditoría, ve un aviso y puede cerrar la sesión.

## Pantallas

| Ruta | Rol | Pantalla de Stitch | Datos |
|---|---|---|---|
| `/login` | — | Iniciar Sesión | `POST /auth/login` |
| `/` | Analista | Inicio v4 | meta Retadora y avance, misión activa, último reconocimiento, avisos |
| `/metas` | Analista | Metas (Mi Meta · Simulador · Contexto) | ofertas, compromiso con la Ambiciosa, "Tu yo del futuro" en vivo, factores y coyuntura |
| `/ruta` | Analista | Mi Ruta v2 | hitos (Segura, misión, Retadora y la Ambiciosa como cima) y clientes sugeridos con plan de visitas y llamadas, por reglas o con IA (`/ruta`, `/ruta/ia`) |
| `/premios` | Analista | Premios | saldo, nivel, catálogo por categoría, canje con confirmación e historial de canjes |
| `/mas` | Analista | (barra "Más") | informes publicados, liquidaciones, cerrar sesión |
| `/equipo` | Jefatura | — | metas del equipo: revisión de ofertas, ajustes con motivo, envío del ciclo y confirmación de compromisos |
| `/equipo/informes`, `/equipo/informes/:id` | Jefatura | — | informes del equipo: borrador con IA, verificador de cifras, aprobar y publicar |
| `/gerencia` | Gerencia, Admin | — | tablero gerencial con el avance de todas las agencias (`/gerencia/tablero`) |
| `/perfilado` | Jefatura, Gerencia, RRHH, Comité, Auditoría | — | rankings de desempeño y de riesgo de fuga, ficha del analista con costo si se va y prioridad de retención; Gerencia, RRHH y Comité editan las reglas en vivo (`/perfil/*`) |

Las tablas tienen un filtro rápido (`components/integra/filtro-rapido.tsx`).

## baby-ui

Instalado con `@baby-ui/cli` (components.json compatible con shadcn). Componentes usados: Button, InputGroup,
PasswordInput, Input, Textarea, Checkbox, Tabs, Progress, Badge, Drawer (hojas inferiores), Dialog, AlertDialog,
Toast, Skeleton, Empty, Spinner y RollingDigits (montos animados).

El tema de baby-ui se apunta a la marca al final de `src/index.css` (`--primary`, `--success`, `--radius`…), y los
tokens propios del diseño (`primary-container`, `on-surface`, `tile-*`…) se agregan como colores de Tailwind.
El "accent" ámbar de Stitch se llama `gold` para no chocar con el `--accent` de baby-ui.

Dos ajustes necesarios:
- `src/lib/utils.ts` registra la escala tipográfica (`text-label-lg`, `text-headline`…) en tailwind-merge; sin eso
  la confundía con colores y borraba el color del texto de los botones.
- `Icono` aplica el tamaño en línea porque la hoja de Material Symbols de Google fija `font-size` fuera de las capas.

## Imágenes

`public/img` tiene las ilustraciones que venían embebidas en el export de Stitch (analista, trofeo, medalla,
regalo, brote). Las fotos alojadas en Google (`lh3.googleusercontent.com/aida/…`) requieren la sesión de Stitch y no
se pudieron descargar; en su lugar las tarjetas de premios usan íconos sobre los fondos `tile-*` del diseño.
Para usar esas fotos, expórtalas desde Stitch (Export → .zip) y ponlas en `public/img`.
