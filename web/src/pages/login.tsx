import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { PasswordInput } from "@/components/ui/password-input";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { Destello, Icono, Marca, OlaSuperior, TituloIntegra } from "@/components/integra/marca";
import { ErrorApi } from "@/lib/api";
import { useSesion } from "@/lib/sesion";

// Usuarios demo de la base sintética (ver api/README.md). Todos usan la contraseña integra-demo.
const DEMO = [
  { email: "rosa.vasquez41@demo.integra.test", nombre: "Rosa Elena Vásquez", rol: "Analista · Virú" },
  { email: "raul.mendoza42@demo.integra.test", nombre: "Raúl Mendoza", rol: "Analista · Virú" },
  { email: "jhon.vasquez48@demo.integra.test", nombre: "Jhon Vásquez", rol: "Analista · Virú (meta cumplida)" },
  { email: "diego.cruz11@demo.integra.test", nombre: "Diego Cruz", rol: "Analista · Trujillo Centro" },
  { email: "martin.salazar8@demo.integra.test", nombre: "Martín Salazar", rol: "Jefatura · Virú (informes con IA)" },
  { email: "carlos.gutierrez9@demo.integra.test", nombre: "Carlos Gutiérrez", rol: "Jefatura · Virú" },
  { email: "ana.bazan0@demo.integra.test", nombre: "Ana Lucía Bazán", rol: "Gerencia · todas las agencias" },
];

function Montanas() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-20 overflow-hidden">
      <svg viewBox="0 0 390 80" fill="none" preserveAspectRatio="none" className="size-full">
        <path d="M0 80L0 58C45 45 95 45 150 66L220 80H0Z" className="text-brand-red" fill="currentColor" opacity="0.85" />
        <path d="M210 80L275 26L315 52L345 20L390 58V80H210Z" className="text-primary" fill="currentColor" />
        <path d="M295 80L345 20L390 58V80H295Z" className="text-brand-red" fill="currentColor" opacity="0.7" />
      </svg>
    </div>
  );
}

export function Login() {
  const { entrar } = useSesion();
  const navegar = useNavigate();
  const [email, setEmail] = useState("");
  const [clave, setClave] = useState("");
  const [recordar, setRecordar] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [demoAbierto, setDemoAbierto] = useState(false);
  const [ayuda, setAyuda] = useState(false);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setEnviando(true);
    try {
      await entrar(email.trim(), clave, recordar);
      navegar("/", { replace: true });
    } catch (err) {
      setError(err instanceof ErrorApi ? err.message : "No pudimos conectar con el servidor. Revisa que la API esté encendida.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="relative mx-auto flex min-h-dvh w-full max-w-[430px] flex-col overflow-hidden bg-surface md:max-w-none">
      <OlaSuperior alto="h-72" doble />
      <Montanas />

      <main className="relative z-10 mx-auto flex w-full flex-col items-center px-page pt-8 pb-24 md:max-w-[480px] md:justify-center md:pt-12 md:pb-32 lg:min-h-dvh">
        <header className="mb-4">
          <Marca grande />
        </header>

        <section aria-label="Ilustración de bienvenida" className="relative -mb-[18px] flex h-44 w-full items-center justify-center">
          <div aria-hidden="true" className="absolute bottom-2 h-28 w-64 rounded-t-full bg-primary-container opacity-80" />
          <div className="absolute top-5 left-5 z-20 flex size-12 -rotate-6 items-center justify-center rounded-[16px] bg-surface-lowest shadow-card-strong">
            <Icono nombre="emoji_events" relleno className="text-[26px] text-gold" />
          </div>
          <div aria-hidden="true" className="absolute top-2 right-6 z-10 flex items-end gap-1.5 opacity-90">
            <div className="h-5 w-2.5 rounded-t-sm bg-brand-rose-soft" />
            <div className="h-8 w-2.5 rounded-t-sm bg-brand-rose-soft" />
            <div className="h-12 w-2.5 rounded-t-sm bg-brand-red" />
            <Icono nombre="trending_up" className="-mt-8 -ml-6 rotate-[-12deg] text-[24px] text-brand-red" />
          </div>
          <div className="relative z-10 flex h-40 w-36 items-end justify-center overflow-hidden rounded-t-full">
            <img src="/img/avatar-ruta.png" alt="Analista de Caja Trujillo con su tablet" className="h-44 w-36 object-cover object-top mix-blend-multiply" />
          </div>
          <div className="absolute right-7 bottom-7 z-20 flex size-12 rotate-6 items-center justify-center rounded-[16px] bg-surface-lowest shadow-card-strong">
            <div className="flex size-7 items-center justify-center rounded-full bg-success">
              <Icono nombre="check" className="text-[18px] text-white" />
            </div>
          </div>
        </section>

        <article className="relative z-20 flex w-full flex-col gap-4 rounded-[24px] bg-surface-lowest px-5 pt-7 pb-6 shadow-[0_12px_32px_-8px_rgb(139_0_41/0.12)]">
          <header className="flex flex-col items-center gap-1 text-center">
            <h1 className="inline-flex items-center text-headline text-primary">
              <TituloIntegra>¡Bienvenido a Integra</TituloIntegra>
              <Destello className="-mt-4 ml-0.5 size-5" />
            </h1>
            <p className="max-w-[260px] text-body-sm text-on-surface-variant text-pretty">
              Tu plataforma de metas, desarrollo y reconocimiento en Caja Trujillo.
            </p>
          </header>

          <form onSubmit={enviar} className="flex flex-col gap-3" noValidate>
            <InputGroup size="lg" className="rounded-[12px]">
              <InputGroupAddon>
                <Icono nombre="person" className="text-on-surface-variant" />
              </InputGroupAddon>
              <InputGroupInput
                id="email"
                type="email"
                autoComplete="username"
                placeholder="Correo corporativo"
                aria-label="Correo corporativo"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </InputGroup>

            <PasswordInput
              id="clave"
              label="Contraseña"
              placeholder="Contraseña"
              autoComplete="current-password"
              size="lg"
              value={clave}
              onValueChange={(v) => setClave(v)}
              showLabel="Mostrar contraseña"
              hideLabel="Ocultar contraseña"
              className="rounded-[12px]"
            />

            <div className="flex items-center justify-between gap-2 pt-0.5">
              <Checkbox checked={recordar} onCheckedChange={setRecordar} label="Recordarme" size="sm" />
              <button type="button" onClick={() => setAyuda(true)} className="text-label text-primary underline underline-offset-2 hover:text-brand-red">
                ¿Olvidaste tu contraseña?
              </button>
            </div>

            {error && (
              <p role="alert" className="rounded-[12px] bg-primary-container px-3 py-2 text-body-sm text-on-primary-container">
                {error}
              </p>
            )}

            <Button type="submit" size="xl" roundness="full" loading={enviando} loadingLabel="Ingresando…" className="mt-1 w-full text-label-lg">
              Iniciar sesión
              <Icono nombre="arrow_forward" className="text-[18px]" />
            </Button>
          </form>

          <div className="flex items-center gap-3">
            <div className="h-px flex-1 bg-outline-variant" />
            <span className="text-body-sm text-on-surface-variant">o ingresa con</span>
            <div className="h-px flex-1 bg-outline-variant" />
          </div>

          <Button type="button" variant="secondary" size="xl" roundness="full" className="w-full text-label-lg" onClick={() => setDemoAbierto(true)}>
            <Icono nombre="badge" className="text-[22px] text-primary" />
            Usuario de demostración
          </Button>
        </article>
      </main>

      <Drawer open={demoAbierto} onOpenChange={setDemoAbierto}>
        <DrawerContent className="mx-auto max-w-[430px] md:max-w-xl">
          <DrawerHeader>
            <DrawerTitle className="text-title-lg text-primary">Usuarios de demostración</DrawerTitle>
            <DrawerDescription>
              Elige un usuario. La contraseña es la misma para todos: integra-demo.
            </DrawerDescription>
          </DrawerHeader>
          <ul className="flex flex-col gap-2 px-4 pb-6">
            {DEMO.map((d) => (
              <li key={d.email}>
                <button
                  type="button"
                  onClick={() => {
                    setEmail(d.email);
                    setDemoAbierto(false);
                    setTimeout(() => document.getElementById("clave")?.focus(), 250);
                  }}
                  className="flex w-full items-center justify-between gap-3 rounded-[20px] border border-outline-variant bg-surface-lowest px-4 py-3 text-left transition-colors hover:bg-primary-container/60"
                >
                  <span className="flex flex-col">
                    <span className="text-title text-primary">{d.nombre}</span>
                    <span className="text-body-sm text-on-surface-variant">{d.rol}</span>
                  </span>
                  <Icono nombre="chevron_right" className="text-on-surface-variant" />
                </button>
              </li>
            ))}
          </ul>
        </DrawerContent>
      </Drawer>

      <Drawer open={ayuda} onOpenChange={setAyuda}>
        <DrawerContent className="mx-auto max-w-[430px] md:max-w-xl">
          <DrawerHeader>
            <DrawerTitle className="text-title-lg text-primary">Recuperar contraseña</DrawerTitle>
            <DrawerDescription>
              La restablece Mesa de Ayuda de TI. En esta demo, la contraseña es integra-demo.
            </DrawerDescription>
          </DrawerHeader>
          <div className="px-4 pb-6">
            <Button variant="secondary" roundness="full" size="lg" className="w-full" onClick={() => setAyuda(false)}>
              Entendido
            </Button>
          </div>
        </DrawerContent>
      </Drawer>
    </div>
  );
}
