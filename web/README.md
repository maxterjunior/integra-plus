# INTEGRA+ Web

App móvil (PWA en el navegador) del analista y vista de jefatura para informes, en **React 19 + Vite + Tailwind v4**
con componentes de **baby-ui**. Implementa el diseño de Stitch (`diseno/stitch/*.html`, proyecto
"Mobile Screen Poppins Redesign"): Poppins, guinda Caja Trujillo `#8B0029`, ámbar `#F5B71A` e íconos Material Symbols.

## Arranque

```bash
# 1. base de datos y API
podman start integra-pg
cd api && bun run dev            # http://localhost:3000

# 2. web
cd web && bun install && bun run dev   # http://localhost:5173  (Vite redirige /api → :3000)
```

Entra con **Usuario de demostración**: Rosa, Raúl o Diego (analistas) o Martín y Carlos (jefatura de Virú).
La contraseña es `DEMO_PASSWORD` de `api/.env`.

## Pantallas

| Ruta | Pantalla de Stitch | Datos |
|---|---|---|
| `/login` | Iniciar Sesión | `POST /auth/login` |
| `/` | Inicio v4 | meta Retadora y avance, misión activa, último reconocimiento, avisos |
| `/metas` | Metas (Mi Meta · Simulador · Contexto) | ofertas, compromiso con la Ambiciosa, "Tu yo del futuro" en vivo, factores y coyuntura |
| `/ruta` | Mi Ruta v2 | hitos: Segura, misión, Retadora y la Ambiciosa como cima |
| `/premios` | Premios | saldo, nivel, catálogo por categoría y canje con confirmación |
| `/mas` | (barra "Más") | informes publicados, liquidaciones, cerrar sesión |
| `/equipo`, `/equipo/:id` | — (vista de jefatura) | informes del equipo: borrador con IA, verificador de cifras, aprobar y publicar |

## baby-ui

Instalado con `@baby-ui/cli` (components.json compatible con shadcn). Componentes usados: Button, InputGroup,
PasswordInput, Checkbox, Tabs, Progress, Badge, Drawer (hojas inferiores), AlertDialog, Toast, Skeleton, Empty,
Spinner y RollingDigits (montos animados).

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
