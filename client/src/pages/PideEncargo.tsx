import { useState, type FormEvent } from "react";
import { Link } from "wouter";
import { Check, ImagePlus, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { useSEO } from "@/hooks/useSEO";
import { urlDeTienda } from "@/lib/appActual";
import { comprimirImagen } from "@/lib/comprimirImagen";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/**
 * Pide tu encargo: una pieza a medida (impresión 3D, prop, figura pintada…).
 *
 * La persona cuenta qué quiere, deja sus datos y fotos de referencia. Si no
 * tiene cuenta, se le crea una con su correo cuando acepta (no se le abre la
 * sesión: le llega un enlace al correo). La solicitud llega al panel sin
 * precio; el equipo se lo pone y se lo envía.
 */
const enBase64 = (f: Blob) => new Promise<string>((ok, mal) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(",")[1] ?? "");
  r.onerror = () => mal(new Error("No se pudo leer la imagen"));
  r.readAsDataURL(f);
});
type Foto = { url: string; tipo: string; base64: string };

export default function PideEncargo() {
  useSEO({ title: "Pide tu encargo", description: "Cuéntanos la pieza que quieres —figura, prop o impresión 3D— y te enviamos el precio.", url: urlDeTienda("/encargo") });
  const { user, isAuthenticated } = useAuth();
  const ajustes = trpc.settings.getAll.useQuery().data as Record<string, string> | undefined;
  const tasa = parseFloat(ajustes?.["bs_rate"] ?? "");
  const tasaFecha = ajustes?.["bs_rate_updated"];
  const [d, setD] = useState({ nombre: "", correo: "", telefono: "", titulo: "", detalles: "" });
  const [acepta, setAcepta] = useState(false);
  const [fotos, setFotos] = useState<Foto[]>([]);
  const [leyendo, setLeyendo] = useState(false);
  const [listo, setListo] = useState<{ numero: string; cuentaNueva: boolean; cuentaExistente: boolean } | null>(null);
  const enviar = trpc.encargos.solicitar.useMutation({ onSuccess: r => { setListo(r); window.scrollTo({ top: 0 }); }, onError: e => toast.error(e.message) });

  const nombre = d.nombre || user?.name || "";
  const correo = isAuthenticated ? user?.email ?? "" : d.correo;

  const agregarFotos = async (lista: FileList | null) => {
    const nuevas = Array.from(lista ?? []).slice(0, 4 - fotos.length);
    if (!nuevas.length) return;
    setLeyendo(true);
    try {
      for (const f of nuevas) {
        if (!f.type.startsWith("image/")) { toast.error(`${f.name} no es una imagen`); continue; }
        const c = await comprimirImagen(f);
        const tipo = ["image/jpeg", "image/png", "image/webp"].includes(c.type) ? c.type : "image/jpeg";
        if (c.size > 6 * 1024 * 1024) { toast.error(`${f.name} es muy pesada (máximo 6 MB)`); continue; }
        const base64 = await enBase64(c);
        setFotos(v => [...v, { url: URL.createObjectURL(c), tipo, base64 }]);
      }
    } catch (e: any) { toast.error(e?.message ?? "No se pudo leer la imagen"); }
    finally { setLeyendo(false); }
  };

  const mandar = (ev: FormEvent) => {
    ev.preventDefault();
    if (!isAuthenticated && !acepta) { toast.error("Marca la casilla para crear tu cuenta con ese correo"); return; }
    enviar.mutate({
      nombre: nombre.trim(), correo: correo.trim(), telefono: d.telefono.trim(), titulo: d.titulo.trim(),
      ...(d.detalles.trim() ? { detalles: d.detalles.trim() } : {}),
      fotos: fotos.map(f => ({ tipo: f.tipo, base64: f.base64 })), acepta: isAuthenticated || acepta,
    });
  };

  if (listo) {
    return (
      <div className="flex min-h-[70vh] items-center justify-center px-4 py-10">
        <div className="mx-auto max-w-md text-center" role="status">
          <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-full bg-[#e5007d]/10"><Check className="h-7 w-7 text-[#e5007d]" aria-hidden /></div>
          <h1 className="mb-3 text-3xl font-black">¡Recibimos tu solicitud!</h1>
          <p className="mb-2 text-muted-foreground">Tu número es <strong className="text-foreground">{listo.numero}</strong>. La revisamos y te enviamos el precio por WhatsApp o por correo.</p>
          {listo.cuentaNueva && <p className="mb-2 text-muted-foreground">Creamos tu cuenta con <strong className="text-foreground">{correo}</strong>. Te enviamos un correo con el enlace para entrar y seguir tu encargo.</p>}
          {listo.cuentaExistente && <p className="mb-2 text-muted-foreground">Ya tenías cuenta con ese correo: te enviamos un enlace para entrar y seguir tu encargo.</p>}
          {isAuthenticated && <p className="mb-2 text-muted-foreground">Puedes seguirlo en «Mi cuenta».</p>}
          <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
            {isAuthenticated && <Button asChild className="bg-[#e5007d] font-semibold text-white hover:bg-[#c4006b]"><Link href="/account">Ver mis encargos</Link></Button>}
            <Button asChild variant="outline"><Link href="/catalog">Seguir viendo la tienda</Link></Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen pb-16 pt-6 sm:pt-8">
      <div className="container max-w-3xl px-4">
        <p className="mb-2 text-xs font-semibold uppercase tracking-[0.2em] text-[#e5007d]">Encargos a medida</p>
        <h1 className="mb-3 text-3xl font-black sm:text-4xl">Pide tu encargo</h1>
        <p className="mb-6 max-w-2xl text-muted-foreground">¿Una figura, un prop, una pieza impresa en 3D o pintada a mano? Cuéntanos qué quieres y te enviamos el precio. Se paga una inicial para empezar y el resto al entregar.</p>

        <ol className="mb-6 grid gap-3 sm:grid-cols-3">
          {[["1", "Cuéntanos", "Qué quieres, medidas y fotos de referencia."], ["2", "Te damos precio", "Te lo enviamos por WhatsApp o correo."], ["3", "Lo fabricamos", "Con la inicial empezamos; el resto al entregar."]].map(([n, t, x]) => (
            <li key={n} className="flex gap-3 rounded-xl border border-border p-4">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#e5007d] text-sm font-bold text-white" aria-hidden>{n}</span>
              <span><strong className="block text-sm">{t}</strong><span className="text-sm text-muted-foreground">{x}</span></span>
            </li>
          ))}
        </ol>

        {Number.isFinite(tasa) && tasa > 0 && (
          <div className="mb-8 flex flex-wrap items-baseline justify-between gap-2 rounded-xl border border-border px-4 py-3" aria-label="Tasa del día">
            <span className="text-sm text-muted-foreground">Tasa del día</span>
            <span className="text-lg font-bold tabular-nums">1 USD = Bs {tasa.toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
            {tasaFecha && <span className="w-full text-xs text-muted-foreground">Actualizada {new Date(tasaFecha).toLocaleString("es-VE", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}. Los precios se dan en dólares; puedes pagar en bolívares a la tasa del día del pago.</span>}
          </div>
        )}

        <form onSubmit={mandar} className="space-y-5" aria-label="Solicitud de encargo">
          <div>
            <Label htmlFor="enc-titulo">¿Qué quieres que te hagamos?</Label>
            <Input id="enc-titulo" className="mt-1" value={d.titulo} onChange={e => setD({ ...d, titulo: e.target.value })} placeholder="Ej.: Casco de Mandaloriano pintado, talla adulto" maxLength={200} required minLength={3} />
          </div>
          <div>
            <Label htmlFor="enc-detalles">Detalles <span className="font-normal text-muted-foreground">(opcional)</span></Label>
            <Textarea id="enc-detalles" className="mt-1" rows={4} value={d.detalles} onChange={e => setD({ ...d, detalles: e.target.value })} placeholder="Medidas, colores, material, para cuándo lo necesitas…" maxLength={3000} />
          </div>

          <fieldset>
            <legend className="text-sm font-medium">Fotos de referencia <span className="font-normal text-muted-foreground">(hasta 4, opcional)</span></legend>
            <div className="mt-2 flex flex-wrap gap-3">
              {fotos.map((f, i) => (
                <div key={f.url} className="relative h-24 w-24 overflow-hidden rounded-lg border border-border">
                  <img src={f.url} alt={`Referencia ${i + 1}`} className="h-full w-full object-cover" />
                  <button type="button" onClick={() => setFotos(v => v.filter(x => x !== f))} className="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-full bg-black/70 text-white" aria-label={`Quitar la foto ${i + 1}`}><X className="h-4 w-4" aria-hidden /></button>
                </div>
              ))}
              {fotos.length < 4 && (
                <label className="flex h-24 w-24 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border text-xs text-muted-foreground transition-colors hover:border-[#e5007d] hover:text-[#e5007d] focus-within:border-[#e5007d]">
                  {leyendo ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> : <ImagePlus className="h-5 w-5" aria-hidden />}
                  {leyendo ? "Cargando…" : "Agregar"}
                  <input type="file" accept="image/*" multiple className="sr-only" onChange={e => { void agregarFotos(e.target.files); e.target.value = ""; }} disabled={leyendo} />
                </label>
              )}
            </div>
          </fieldset>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="enc-nombre">Tu nombre</Label>
              <Input id="enc-nombre" className="mt-1" value={nombre} onChange={e => setD({ ...d, nombre: e.target.value })} autoComplete="name" maxLength={120} required minLength={2} />
            </div>
            <div>
              <Label htmlFor="enc-tel">WhatsApp</Label>
              <Input id="enc-tel" className="mt-1" type="tel" inputMode="tel" value={d.telefono} onChange={e => setD({ ...d, telefono: e.target.value })} autoComplete="tel" placeholder="0414 555 1234" maxLength={40} required minLength={7} />
            </div>
          </div>
          <div>
            <Label htmlFor="enc-correo">Correo</Label>
            <Input id="enc-correo" className="mt-1" type="email" value={correo} onChange={e => setD({ ...d, correo: e.target.value })} autoComplete="email" required readOnly={isAuthenticated} aria-describedby="enc-correo-ayuda" />
            <p id="enc-correo-ayuda" className="mt-1 text-xs text-muted-foreground">{isAuthenticated ? "Lo seguirás desde tu cuenta." : "Ahí te llega el precio y el enlace para seguir tu encargo."}</p>
          </div>

          {!isAuthenticated && (
            <div className="rounded-xl border border-[#e5007d]/30 bg-[#e5007d]/5 p-4">
              <p className="mb-3 text-sm"><strong>Necesitas una cuenta para pedir un encargo.</strong> Así ves el precio, pagas y sigues el avance. Si no tienes una, la creamos con tu correo; no necesitas clave: entras con el enlace que te llega al correo.</p>
              <label className="flex cursor-pointer items-start gap-3 text-sm">
                <input type="checkbox" checked={acepta} onChange={e => setAcepta(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-[#e5007d]" required />
                <span>Acepto que se cree mi cuenta de Isekai World con este correo y que me contacten por WhatsApp o correo sobre esta solicitud. Lee las <Link href="/politicas" className="underline">políticas</Link>.</span>
              </label>
            </div>
          )}

          <Button type="submit" size="lg" disabled={enviar.isPending || leyendo} className="w-full bg-[#e5007d] font-semibold text-white hover:bg-[#c4006b] sm:w-auto">
            {enviar.isPending ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />Enviando…</> : "Enviar solicitud"}
          </Button>
        </form>
      </div>
    </div>
  );
}
