import type { ReactNode } from "react";
import { Link } from "wouter";
import { rutaDeArticulo } from "@shared/rutas";

/** Tarjeta de un artículo del blog. Si su slug no tiene una dirección segura se ve igual, pero sin enlace */
export function EnlaceArticulo({ slug, children }: { slug: string; children: ReactNode }) {
  const ruta = rutaDeArticulo(slug);
  return ruta ? <Link href={ruta}>{children}</Link> : <div className="pointer-events-none">{children}</div>;
}
