import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";

export function Cargando({ bloques = 3 }: { bloques?: number }) {
  return (
    <div className="flex flex-col gap-3" aria-busy="true" aria-label="Cargando">
      <Skeleton className="h-44 rounded-[24px]" />
      {Array.from({ length: bloques - 1 }, (_, i) => (
        <Skeleton key={i} className="h-24 rounded-[24px]" />
      ))}
    </div>
  );
}

export function ErrorCarga({ error, reintentar }: { error: unknown; reintentar: () => void }) {
  return (
    <Empty className="rounded-[24px] bg-surface-lowest py-8 shadow-card">
      <EmptyHeader>
        <EmptyTitle className="text-title text-primary">No pudimos cargar tus datos</EmptyTitle>
        <EmptyDescription>{error instanceof Error ? error.message : "Revisa tu conexión e intenta de nuevo."}</EmptyDescription>
      </EmptyHeader>
      <Button roundness="full" onClick={reintentar}>
        Reintentar
      </Button>
    </Empty>
  );
}

export function Vacio({ titulo, texto, children }: { titulo: string; texto: string; children?: ReactNode }) {
  return (
    <Empty className="rounded-[24px] bg-surface-lowest py-8 shadow-card">
      <EmptyHeader>
        <EmptyTitle className="text-title text-primary">{titulo}</EmptyTitle>
        <EmptyDescription>{texto}</EmptyDescription>
      </EmptyHeader>
      {children}
    </Empty>
  );
}
