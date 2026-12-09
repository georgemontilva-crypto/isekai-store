import type { ChangeEvent } from "react";
import { Camera, ImagePlus, Loader2, Plus, Trash2 } from "lucide-react";

/**
 * Editar el perfil público del cosplayer.
 *
 * Antes repetía arriba la portada, la foto, el nombre y el rango, que ya están
 * en el Inicio. Aquí queda solo lo que se edita, por bloques:
 *   · Imágenes (foto y portada, con vista previa pequeña)
 *   · Tus datos (nombre artístico y biografía)
 *   · Redes sociales
 *   · Galería
 *
 * La foto, la portada y la galería se guardan al momento. Los textos se guardan
 * con «Guardar cambios», que aparece fijo abajo mientras haya algo sin guardar.
 */

export type FormaPerfil = {
  artisticName: string; bio: string; photo: string; bannerImage: string;
  instagram: string; tiktok: string; youtube: string; facebook: string; twitter: string;
  gallery: string[];
};

type Props = {
  form: FormaPerfil;
  cambiar: (cambios: Partial<FormaPerfil>) => void;
  tierColor: string;
  subiendo: "perfil" | "portada" | null;
  onCambiarImagen: (cual: "perfil" | "portada") => void;
  onAgregarGaleria: (e: ChangeEvent<HTMLInputElement>) => void;
  onQuitarGaleria: (i: number) => void;
  guardar: () => void;
  guardando: boolean;
  hayCambios: boolean;
  urlPerfilPublico: string | null;
};

const tarjeta = "rounded-2xl border border-white/10 bg-[#16191f] p-4 sm:p-6";
const campo = "min-h-[46px] w-full rounded-xl border border-white/10 bg-[#0a0a0a] px-4 text-sm text-white outline-none transition-colors placeholder:text-[#555] focus:border-[#e5007d]";
const titulo = "mb-4 text-[11px] font-bold uppercase tracking-[0.12em] text-[#8a8a96]";
const MAX_BIO = 1000;
const MAX_GALERIA = 9;

const REDES = [
  { key: "instagram", label: "Instagram", placeholder: "https://instagram.com/tunombre" },
  { key: "tiktok", label: "TikTok", placeholder: "https://tiktok.com/@tunombre" },
  { key: "youtube", label: "YouTube", placeholder: "https://youtube.com/@tucanal" },
  { key: "facebook", label: "Facebook", placeholder: "https://facebook.com/tuperfil" },
  { key: "twitter", label: "X (Twitter)", placeholder: "https://x.com/tunombre" },
] as const;

export default function PerfilGuild(p: Props) {
  const f = p.form;
  const nombreCorto = f.artisticName.trim().length > 0 && f.artisticName.trim().length < 2;
  const redMala = (v: string) => v.trim().length > 0 && !/^https?:\/\//i.test(v.trim());

  return (
    <div className="flex flex-col gap-5 pb-24 md:pb-0">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-black tracking-tight text-white">Mi perfil</h2>
          <p className="mt-1 text-sm text-[#8a8a96]">Así te ven en el directorio del Guild y en tu enlace público.</p>
        </div>
        {p.urlPerfilPublico && (
          <a href={p.urlPerfilPublico} target="_blank" rel="noopener noreferrer" className="shrink-0 text-sm font-semibold text-[#ff5fb0] hover:underline">Ver público</a>
        )}
      </div>

      {/* Imágenes */}
      <section className={tarjeta} aria-labelledby="perfil-imagenes">
        <h3 id="perfil-imagenes" className={titulo}>Imágenes</h3>
        <div className="grid gap-3 sm:grid-cols-[auto_1fr]">
          <button type="button" onClick={() => p.onCambiarImagen("perfil")} disabled={p.subiendo !== null}
            className="flex items-center gap-3 rounded-xl border border-white/10 bg-[#0a0a0a] p-3 text-left transition-colors hover:border-white/25 disabled:opacity-60">
            <span className="relative block h-16 w-16 shrink-0 overflow-hidden rounded-full border-2" style={{ borderColor: p.tierColor }}>
              {f.photo ? <img src={f.photo} alt="" className="h-full w-full object-cover" /> : <span className="flex h-full w-full items-center justify-center bg-[#1b1e25]"><Camera className="h-5 w-5 text-[#555]" aria-hidden /></span>}
              {p.subiendo === "perfil" && <span className="absolute inset-0 flex items-center justify-center bg-black/60"><Loader2 className="h-5 w-5 animate-spin text-white" aria-hidden /></span>}
            </span>
            <span>
              <span className="block text-sm font-bold text-white">{f.photo ? "Cambiar foto" : "Subir foto"}</span>
              <span className="block text-xs text-[#8a8a96]">Cuadrada, se ve en círculo</span>
            </span>
          </button>
          <button type="button" onClick={() => p.onCambiarImagen("portada")} disabled={p.subiendo !== null}
            className="flex items-center gap-3 rounded-xl border border-white/10 bg-[#0a0a0a] p-3 text-left transition-colors hover:border-white/25 disabled:opacity-60">
            <span className="relative block h-16 w-32 shrink-0 overflow-hidden rounded-lg sm:w-40">
              {f.bannerImage ? <img src={f.bannerImage} alt="" className="h-full w-full object-cover" /> : <span className="flex h-full w-full items-center justify-center bg-[#1b1e25]"><ImagePlus className="h-5 w-5 text-[#555]" aria-hidden /></span>}
              {p.subiendo === "portada" && <span className="absolute inset-0 flex items-center justify-center bg-black/60"><Loader2 className="h-5 w-5 animate-spin text-white" aria-hidden /></span>}
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-bold text-white">{f.bannerImage ? "Cambiar portada" : "Subir portada"}</span>
              <span className="block text-xs text-[#8a8a96]">Horizontal, 3 a 1</span>
            </span>
          </button>
        </div>
        <p className="mt-3 text-xs text-[#6f6f7a]">Se guardan en cuanto las eliges.</p>
      </section>

      {/* Datos */}
      <section className={tarjeta} aria-labelledby="perfil-datos">
        <h3 id="perfil-datos" className={titulo}>Tus datos</h3>
        <div className="flex flex-col gap-4">
          <div>
            <label htmlFor="perfil-nombre" className="mb-1.5 block text-sm font-semibold text-[#d6d6de]">Nombre artístico</label>
            <input id="perfil-nombre" value={f.artisticName} maxLength={100} onChange={e => p.cambiar({ artisticName: e.target.value })}
              placeholder="Cómo quieres que te conozcan" className={campo}
              aria-invalid={nombreCorto || undefined} aria-describedby="perfil-nombre-ayuda" />
            <p id="perfil-nombre-ayuda" className={`mt-1.5 text-xs ${nombreCorto ? "text-red-300" : "text-[#6f6f7a]"}`}>
              {nombreCorto ? "Usa al menos 2 caracteres." : "Aparece en el directorio y en tu enlace público."}
            </p>
          </div>
          <div>
            <div className="mb-1.5 flex items-baseline justify-between">
              <label htmlFor="perfil-bio" className="text-sm font-semibold text-[#d6d6de]">Biografía</label>
              <span className="text-xs tabular-nums text-[#6f6f7a]" aria-live="polite">{f.bio.length}/{MAX_BIO}</span>
            </div>
            <textarea id="perfil-bio" value={f.bio} maxLength={MAX_BIO} rows={4} onChange={e => p.cambiar({ bio: e.target.value })}
              placeholder="Cuéntale al mundo quién eres como cosplayer…" className={`${campo} resize-none py-3`} />
          </div>
        </div>
      </section>

      {/* Redes */}
      <section className={tarjeta} aria-labelledby="perfil-redes">
        <h3 id="perfil-redes" className={titulo}>Redes sociales</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          {REDES.map(r => {
            const v = f[r.key];
            const mala = redMala(v);
            return (
              <div key={r.key}>
                <label htmlFor={`red-${r.key}`} className="mb-1.5 block text-xs font-semibold text-[#b4b4c2]">{r.label}</label>
                <input id={`red-${r.key}`} type="url" inputMode="url" value={v} onChange={e => p.cambiar({ [r.key]: e.target.value } as Partial<FormaPerfil>)}
                  placeholder={r.placeholder} className={campo} style={mala ? { borderColor: "#f87171" } : undefined}
                  aria-invalid={mala || undefined} aria-describedby={mala ? `red-${r.key}-err` : undefined} />
                {mala && <p id={`red-${r.key}-err`} className="mt-1 text-xs text-red-300">Pega el enlace completo, empezando por https://</p>}
              </div>
            );
          })}
        </div>
      </section>

      {/* Galería */}
      <section className={tarjeta} aria-labelledby="perfil-galeria">
        <div className="mb-4 flex items-baseline justify-between">
          <h3 id="perfil-galeria" className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#8a8a96]">Galería de cosplays</h3>
          <span className="text-xs tabular-nums text-[#6f6f7a]">{f.gallery.length}/{MAX_GALERIA}</span>
        </div>
        <ul className="grid grid-cols-3 gap-2 sm:gap-3">
          {f.gallery.map((img, i) => (
            <li key={img + i} className="relative aspect-square overflow-hidden rounded-xl bg-[#0a0a0a]">
              <img src={img} alt={`Foto ${i + 1} de tu galería`} className="h-full w-full object-cover" loading="lazy" />
              {/* Visible siempre: en el teléfono no hay «pasar el ratón por encima» */}
              <button type="button" onClick={() => p.onQuitarGaleria(i)} aria-label={`Quitar la foto ${i + 1}`}
                className="absolute right-1.5 top-1.5 flex h-8 w-8 items-center justify-center rounded-full bg-black/70 text-white backdrop-blur transition-colors hover:bg-red-500/90">
                <Trash2 className="h-3.5 w-3.5" aria-hidden />
              </button>
            </li>
          ))}
          {f.gallery.length < MAX_GALERIA && (
            <li>
              <label className="flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-white/10 text-[#8a8a96] transition-colors hover:border-[#e5007d] hover:text-white focus-within:border-[#e5007d]">
                <Plus className="h-5 w-5" aria-hidden />
                <span className="text-xs font-semibold">Agregar</span>
                <input type="file" accept="image/*" className="sr-only" onChange={p.onAgregarGaleria} />
              </label>
            </li>
          )}
        </ul>
        <p className="mt-3 text-xs text-[#6f6f7a]">Las fotos se guardan al agregarlas o quitarlas.</p>
      </section>

      {/* Guardar: fijo abajo mientras haya cambios (en teléfono, sobre la barra) */}
      <div className={`fixed inset-x-0 z-30 px-4 transition-all md:static md:px-0 ${p.hayCambios ? "bottom-[72px] opacity-100" : "pointer-events-none bottom-[56px] opacity-0 md:pointer-events-auto md:opacity-100"}`}
        style={{ marginBottom: "env(safe-area-inset-bottom)" }}>
        <div className="mx-auto flex max-w-xl items-center gap-3 rounded-2xl border border-white/10 bg-[#1b1e25]/95 p-2 pl-4 shadow-2xl backdrop-blur md:max-w-none md:border-0 md:bg-transparent md:p-0 md:shadow-none">
          <span className="flex-1 text-sm text-[#b4b4c2] md:hidden">{p.hayCambios ? "Tienes cambios sin guardar" : ""}</span>
          <button type="button" onClick={p.guardar} disabled={!p.hayCambios || p.guardando || nombreCorto}
            className="min-h-[46px] rounded-xl px-6 text-sm font-bold transition-colors disabled:cursor-not-allowed md:w-full"
            style={p.hayCambios && !nombreCorto ? { background: "#e5007d", color: "#fff" } : { background: "rgba(255,255,255,0.06)", color: "#6f6f7a" }}>
            {p.guardando ? "Guardando…" : p.hayCambios ? "Guardar cambios" : "Sin cambios"}
          </button>
        </div>
      </div>
    </div>
  );
}
