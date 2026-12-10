import { useEffect, useState } from "react";
import { X, Upload, Loader2, Check, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { comprimirImagen } from "@/lib/comprimirImagen";

export interface MediaItem {
  id: number;
  url: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  altText?: string | null;
}

interface Props {
  onPick: (item: MediaItem) => void;
  onClose: () => void;
}

/**
 * Selector de archivos de la biblioteca.
 * Trae su propio botón de subida para no obligar a salir del formulario.
 */
export default function MediaPickerModal({ onPick, onClose }: Props) {
  const { data: items = [], isLoading, refetch } = trpc.media.list.useQuery();
  const upload = trpc.media.upload.useMutation();
  const utils = trpc.useUtils();
  const [uploading, setUploading] = useState(false);

  const borrarAsset = trpc.media.delete.useMutation();
  // Esc cierra la biblioteca
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  /** Borra un archivo de la biblioteca, avisando si está en uso */
  const borrar = async (m: any) => {
    try {
      const uso = await utils.client.media.usage.query({ id: m.id }).catch(() => null);
      const enUso = uso && (uso as any).keys?.length > 0;
      const aviso = enUso
        ? `"${m.fileName}" está en uso en: ${(uso as any).keys.join(", ")}.\n\n¿Borrarlo igualmente? Esos sitios quedarán sin imagen.`
        : `¿Borrar "${m.fileName}" de forma permanente?`;
      if (!confirm(aviso)) return;

      await borrarAsset.mutateAsync({ id: m.id });
      await utils.media.list.invalidate();
      toast.success("Archivo eliminado");
    } catch (e: any) {
      setError(e?.message ?? "No se pudo borrar");
    }
  };
  const [error, setError] = useState("");

  const handleUpload = async (file: File | null) => {
    if (!file) return;
    const esVideo = /^video\//.test(file.type);
    const tope = esVideo ? 20 : 10;
    if (file.size > tope * 1024 * 1024) {
      setError(`El archivo no puede superar ${tope} MB`);
      return;
    }
    setUploading(true);
    setError("");
    try {
      // Se reduce antes de enviarla: sube más rápido y se ve igual
      const archivo = await comprimirImagen(file);
      const base64 = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
        r.onerror = () => reject(new Error("read"));
        r.readAsDataURL(archivo);
      });
      await upload.mutateAsync({ fileName: archivo.name, contentType: archivo.type, base64Data: base64 });
      await refetch();
      toast.success("Archivo subido a la biblioteca");
    } catch (e: any) {
      setError(e?.message ?? "No se pudo subir el archivo");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[300] flex items-end justify-center bg-black/70 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Elegir de la biblioteca"
        onClick={e => e.stopPropagation()}
        className="rounded-2xl flex w-full max-w-4xl flex-col bg-white shadow-2xl"
        style={{
          // En teléfono ocupa casi toda la pantalla y respeta las zonas del
          // sistema: antes quedaba bajo la cabecera y el botón de subir no
          // se alcanzaba.
          maxHeight: "calc(100dvh - env(safe-area-inset-top) - 1rem)",
          marginTop: "env(safe-area-inset-top)",
          paddingBottom: "env(safe-area-inset-bottom)",
        }}
      >
        {/* Cabecera fija */}
        <div className="shrink-0 border-b border-[#e8e8ea] px-5 py-4">
          <div className="mb-3 flex items-center justify-between gap-4">
            <h3 className="ev-display text-base uppercase tracking-tight">Elegir archivo</h3>
            <button onClick={onClose} className="rounded-full p-2 hover:bg-[#f0f0f0]" aria-label="Cerrar">
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex items-center gap-2">
            <label className={`rounded-full ev-press flex flex-1 cursor-pointer items-center justify-center gap-2 bg-[#e5007d] px-4 py-3.5 text-sm font-bold text-white ${uploading ? "opacity-60" : ""}`}>
              {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              {uploading ? "Subiendo..." : "Subir archivo"}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm"
                className="hidden"
                disabled={uploading}
                onChange={e => handleUpload(e.target.files?.[0] ?? null)}
              />
            </label>
          </div>
        </div>

        {/* Cuerpo con scroll */}
        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {error && (
            <div className="mb-4 rounded-xl border border-[#e5007d]/40 bg-[#e5007d]/5 p-3">
              <p className="text-xs font-bold text-[#e5007d]">No se pudo subir</p>
              <p className="mt-0.5 text-xs text-[#555]">{error}</p>
            </div>
          )}

          {isLoading ? (
            <p className="py-10 text-center text-sm text-[#888]">Cargando biblioteca...</p>
          ) : items.length === 0 ? (
            <p className="rounded-xl border border-[#e8e8ea] p-10 text-center text-sm text-[#888]">
              La biblioteca está vacía. Sube un archivo con el botón de arriba.
            </p>
          ) : (
            <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-6">
              {items.map((m: any) => (
                <button
                  key={m.id}
                  onClick={() => onPick(m)}
                  className="group flex flex-col overflow-hidden rounded-xl border border-[#e8e8ea] bg-white text-left transition-colors hover:border-[#e5007d]"
                >
                  <div className="iw-preview-alpha relative aspect-square w-full shrink-0">
                    {/* Borrar desde aquí: antes solo se podía desde el panel
                        de escritorio, y en el teléfono no había forma. */}
                    <button
                      onClick={(ev) => { ev.stopPropagation(); borrar(m); }}
                      className="absolute right-1 top-1 z-10 flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-white/80 backdrop-blur transition-colors hover:bg-red-600 hover:text-white"
                      aria-label={`Borrar ${m.fileName}`}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                    {/* Los videos se muestran con su primer fotograma */}
                    {/\.(mp4|webm)$/i.test(m.url) ? (
                      <video
                        src={m.url}
                        muted
                        playsInline
                        preload="metadata"
                        className="absolute inset-0 h-full w-full object-cover"
                      />
                    ) : (
                      <img src={m.url} alt={m.altText ?? m.fileName} loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
                    )}
                    <span className="absolute inset-0 hidden items-center justify-center bg-[#e5007d]/70 group-hover:flex">
                      <Check className="h-6 w-6 text-white" />
                    </span>
                  </div>
                  <div className="truncate p-1.5 text-[10px] font-bold" title={m.fileName}>{m.fileName}</div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
