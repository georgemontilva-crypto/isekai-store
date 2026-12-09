import { useState } from "react";
import { Check, ChevronRight, MapPin, QrCode, Repeat, Sparkles, Swords, Trophy, X, Zap } from "lucide-react";
import { Aviso, Chip, Encabezado, Pestanas, Vacio } from "@/components/portal";
import CarruselPatrocinantes from "@/components/fest/CarruselPatrocinantes";
import { COLOR_RANGO, Contador, NOMBRE_RANGO, RANGOS, SelloRango, colorDe, type EstadoPase, type Mision, type SeccionPass } from "./comun";

/**
 * El Level Pass de un boleto: rango, misiones e historial.
 *
 * Cada asistente empieza en rango E y sube completando misiones en el
 * evento: el personal escanea su QR en cada estación y la EXP llega al
 * instante. Quien llega a S entra al sorteo del cierre.
 */

// ── Una misión ───────────────────────────────────────────────────────────
export function TarjetaMision({ a, onCompletar }: { a: Mision; onCompletar?: () => void }) {
  const [abierta, setAbierta] = useState(false);
  const hecha = a.completada;
  const larga = (a.description ?? "").length > 110;
  const tocable = !!onCompletar && !hecha;
  const Icono = hecha ? Check : a.tope > 1 ? Repeat : Swords;
  const contenido = (
    <div className="flex items-start gap-3.5">
      <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-pt"
        style={hecha ? { background: "rgba(74,222,128,0.12)", color: "var(--pt-exito)" } : { background: "rgba(229,0,125,0.12)", color: "var(--pt-magenta-texto)" }}>
        <Icono className="h-[18px] w-[18px]" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <h3 className={`font-pt-display text-[16px] font-bold leading-snug ${hecha ? "text-pt-texto-2" : "text-pt-texto"}`} style={{ fontStretch: "104%" }}>{a.name}</h3>
          <Chip tono={hecha ? "exito" : "magenta"} className="pt-cifra shrink-0">+{a.xp}</Chip>
        </div>
        {a.description && <p className={`mt-1 text-[13.5px] leading-relaxed text-pt-texto-2 ${abierta ? "" : "line-clamp-2"}`}>{a.description}</p>}
        {larga && !tocable && (
          <button type="button" onClick={() => setAbierta(v => !v)} className="pt-boton pt-boton--fantasma pt-boton--chico !min-h-[32px] !px-0">{abierta ? "Ver menos" : "Ver más"}</button>
        )}
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {a.ubicacion && <Chip icono={<MapPin aria-hidden />}>{a.ubicacion}</Chip>}
          {a.tope > 1 && <Chip icono={<Repeat aria-hidden />}>{a.veces} de {a.tope}</Chip>}
          {hecha && <Chip tono="exito" icono={<Check aria-hidden />}>Completada</Chip>}
          {tocable && <Chip tono="oro">Toca para completar · demo</Chip>}
        </div>
      </div>
    </div>
  );
  return tocable ? (
    <li><button type="button" onClick={onCompletar} className="pt-tarjeta pt-tocable block w-full p-4 text-left sm:p-5">{contenido}</button></li>
  ) : (
    <li className={`pt-tarjeta p-4 sm:p-5 ${hecha ? "!bg-pt-fondo-2" : ""}`}>{contenido}</li>
  );
}

// ── Inicio del pase ──────────────────────────────────────────────────────
export function InicioPase({ d, progreso, activo, fechaActiva, demo, ir, alMostrarQR, alTocarMarca, hayMarcas, ensayo }: {
  d: EstadoPase;
  /** Avance hacia el siguiente rango (0–100), animado desde el padre */
  progreso: number;
  activo: boolean;
  fechaActiva: string | null;
  demo: boolean;
  ir: (s: SeccionPass) => void;
  alMostrarQR?: () => void;
  /** Tocar un banner abre el perfil de la marca */
  alTocarMarca?: (id: number) => void;
  hayMarcas?: boolean;
  ensayo?: React.ReactNode;
}) {
  const color = colorDe(d.rango);
  const pendientes = d.actividades.filter(a => !a.completada);
  const hechas = d.actividades.length - pendientes.length;
  const porGanar = pendientes.reduce((t, a) => t + a.xp * Math.max(1, a.tope - a.veces), 0);
  const idx = RANGOS.findIndex(r => r.rango === d.rango);
  const desde = RANGOS[Math.max(0, idx)]?.desde ?? 0;
  const hasta = RANGOS[idx + 1]?.desde ?? null;

  return (
    <div className="flex flex-col gap-4 sm:gap-5">
      {!activo && !demo && fechaActiva && (
        <Aviso tono="oro" icono={<Sparkles aria-hidden />}>
          <strong className="text-pt-texto">Tu Level Pass se activa el {fechaActiva}.</strong> Ese día cada misión que completes en el evento suma EXP. Mientras tanto, mira lo que te espera.
        </Aviso>
      )}
      {ensayo}

      {/* Ventana de estado del rango */}
      <section className="pt-tarjeta pt-tarjeta--portal overflow-hidden p-5 sm:p-7" aria-label="Tu rango">
        <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center sm:gap-8">
          <SelloRango rango={d.rango} progreso={progreso} />
          <div className="w-full min-w-0 flex-1 text-center sm:text-left">
            <p className="pt-eyebrow">Rango actual</p>
            <p className="pt-titulo mt-1.5 text-[26px]" style={{ color }}>{NOMBRE_RANGO[d.rango] ?? d.rango}</p>
            <p className="pt-cifra mt-4 text-[38px]">
              <Contador valor={d.xpTotal} /> <span className="text-[15px] text-pt-tenue">EXP</span>
            </p>
            <div className="mt-3">
              <div className="pt-progreso !h-2.5" role="progressbar" aria-label="Avance al siguiente rango" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progreso)}>
                <span style={{ width: `${Math.min(100, progreso)}%` }} />
              </div>
              <div className="mt-1.5 flex justify-between text-[11.5px] tabular-nums text-pt-tenue">
                <span>{desde} EXP</span><span>{hasta !== null ? `${hasta} EXP` : "Máximo"}</span>
              </div>
            </div>
            <p className="mt-3 text-[14px] text-pt-texto-2">
              {d.siguiente
                ? <>Te faltan <strong className="text-pt-texto">{d.siguiente.faltan} EXP</strong> para <strong style={{ color: colorDe(d.siguiente.rango) }}>{NOMBRE_RANGO[d.siguiente.rango]} ({d.siguiente.rango})</strong></>
                : <>Alcanzaste el <strong className="text-pt-texto">rango máximo</strong>.</>}
            </p>
          </div>
        </div>
        {d.esRangoS && (
          <div className="pt-aviso mt-5 !bg-[rgba(251,113,133,0.1)] !text-[#fecdd3]">
            <Trophy aria-hidden />
            <span>Estás dentro del <strong className="text-pt-texto">sorteo especial</strong> del cierre del evento.</span>
          </div>
        )}
        {alMostrarQR && (
          <button type="button" onClick={alMostrarQR} className="pt-boton pt-boton--primario pt-boton--grande pt-boton--bloque mt-6">
            <QrCode aria-hidden /> Mostrar mi QR
          </button>
        )}
      </section>

      <section aria-label="Resumen" className="grid grid-cols-3 gap-3">
        {[
          { n: `${hechas}/${d.actividades.length}`, t: "Misiones", hud: "" },
          { n: String(pendientes.length), t: "Pendientes", hud: "pt-hud--cian" },
          { n: `+${porGanar}`, t: "EXP por ganar", hud: "pt-hud--oro" },
        ].map(c => (
          <div key={c.t} className={`pt-tarjeta pt-hud ${c.hud} px-3 py-4 text-center sm:py-5`}>
            <p className="pt-cifra text-[22px] sm:text-[26px]">{c.n}</p>
            <p className="mt-1.5 text-[11.5px] text-pt-tenue">{c.t}</p>
          </div>
        ))}
      </section>

      <div>
        <CarruselPatrocinantes muestra={demo} alTocar={alTocarMarca} />
        {hayMarcas && (
          <button type="button" onClick={() => ir("marcas")} className="pt-boton pt-boton--fantasma pt-boton--chico mt-1 !px-0">
            Ver todas las marcas aliadas <ChevronRight aria-hidden />
          </button>
        )}
      </div>

      <section aria-labelledby="pase-proximas">
        <div className="mb-3 flex items-end justify-between gap-3">
          <h2 id="pase-proximas" className="pt-titulo text-[19px]">Tus próximas misiones</h2>
          {pendientes.length > 3 && <button type="button" onClick={() => ir("misiones")} className="pt-boton pt-boton--fantasma pt-boton--chico !px-0">Ver todas <ChevronRight aria-hidden /></button>}
        </div>
        {pendientes.length === 0 ? (
          <Vacio icono={<Zap aria-hidden />} titulo={d.actividades.length === 0 ? "Las misiones aún no se publican" : "¡Completaste todas las misiones!"}>
            {d.actividades.length === 0 ? "Aparecerán aquí antes del evento." : "Sigue atento: pueden aparecer nuevas durante el evento."}
          </Vacio>
        ) : (
          <ul className="flex flex-col gap-3">{pendientes.slice(0, 3).map(a => <TarjetaMision key={a.id} a={a} />)}</ul>
        )}
      </section>

      {/* El camino al rango S */}
      <section className="pt-tarjeta p-5 sm:p-6" aria-labelledby="pase-camino">
        <h2 id="pase-camino" className="pt-eyebrow mb-5">El camino al rango S</h2>
        <ol className="relative grid grid-cols-6">
          <span className="absolute left-[8%] right-[8%] top-[19px] h-[2px] rounded-full bg-pt-linea" aria-hidden />
          <span className="absolute left-[8%] top-[19px] h-[2px] rounded-full" aria-hidden
            style={{ width: `${(Math.max(0, idx) / (RANGOS.length - 1)) * 84}%`, background: "var(--pt-portal)" }} />
          {RANGOS.map((r, i) => {
            const alcanzado = d.xpTotal >= r.desde;
            const actual = d.rango === r.rango;
            const c = COLOR_RANGO[r.rango];
            return (
              <li key={r.rango} className="relative flex flex-col items-center" aria-current={actual ? "step" : undefined}>
                <span className="pt-cifra flex h-10 w-10 items-center justify-center rounded-full border-2 text-[15px]"
                  style={{ borderColor: alcanzado ? c : "var(--pt-linea-fuerte)", color: alcanzado ? c : "var(--pt-tenue)", background: actual ? `color-mix(in srgb, ${c} 18%, var(--pt-capa))` : "var(--pt-capa)", boxShadow: actual ? `0 0 22px -4px ${c}` : undefined }}>
                  {alcanzado && i < idx ? <Check className="h-4 w-4" strokeWidth={3} aria-label={`Rango ${r.rango} superado`} /> : r.rango}
                </span>
                <span className={`mt-1.5 text-[11px] tabular-nums ${alcanzado ? "text-pt-texto-2" : "text-pt-tenue"}`}>{r.desde}</span>
              </li>
            );
          })}
        </ol>
        <p className="mt-5 text-center text-[13px] leading-relaxed text-pt-tenue">
          Quien llegue al <strong style={{ color: COLOR_RANGO.S }}>rango S</strong> entra al sorteo especial del cierre.
        </p>
      </section>
    </div>
  );
}

// ── Misiones ─────────────────────────────────────────────────────────────
type Filtro = "pendientes" | "hechas" | "todas";

export function MisionesPase({ d, onCompletarDemo }: { d: EstadoPase; onCompletarDemo?: (id: number) => void }) {
  const [filtro, setFiltro] = useState<Filtro>("pendientes");
  const pendientes = d.actividades.filter(a => !a.completada);
  const hechas = d.actividades.filter(a => a.completada);
  const lista = filtro === "pendientes" ? pendientes : filtro === "hechas" ? hechas : d.actividades;
  const porGanar = pendientes.reduce((t, a) => t + a.xp * Math.max(1, a.tope - a.veces), 0);
  return (
    <div className="flex flex-col gap-5">
      <Encabezado eyebrow="Level Pass" titulo="Misiones" accion={
        <div className="pt-tarjeta pt-hud pt-hud--oro px-4 py-3 text-right">
          <p className="pt-eyebrow">Por ganar</p>
          <p className="pt-cifra mt-1.5 text-[22px] text-pt-oro">+{porGanar}</p>
        </div>
      }>Ve a la estación de cada misión y complétala allí. El personal escanea tu QR y tu EXP sube al instante.</Encabezado>

      <Pestanas etiqueta="Filtrar misiones" activa={filtro} alCambiar={setFiltro} pestanas={[
        { id: "pendientes", etiqueta: "Pendientes", n: pendientes.length, vivo: true },
        { id: "hechas", etiqueta: "Hechas", n: hechas.length },
        { id: "todas", etiqueta: "Todas" },
      ]} />

      {lista.length === 0 ? (
        <Vacio icono={<Swords aria-hidden />} titulo={
          d.actividades.length === 0 ? "Todavía no hay misiones publicadas"
            : filtro === "hechas" ? "Aún no completas ninguna" : "No te queda ninguna pendiente"}>
          {d.actividades.length === 0 ? "Vuelve pronto." : filtro === "hechas" ? "¡La primera está cerca!" : "¡Bien hecho, cazador!"}
        </Vacio>
      ) : (
        <ul className="flex flex-col gap-3">
          {lista.map(a => <TarjetaMision key={a.id} a={a} onCompletar={onCompletarDemo ? () => onCompletarDemo(a.id) : undefined} />)}
        </ul>
      )}
    </div>
  );
}

// ── Historial ────────────────────────────────────────────────────────────
export function HistorialPase({ d }: { d: EstadoPase }) {
  const fecha = (f: string | Date) => new Date(f).toLocaleString("es-VE", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  return (
    <div className="flex flex-col gap-5">
      <Encabezado eyebrow="Level Pass" titulo="Historial">Cada misión completada y la EXP que te dio.</Encabezado>
      {d.historial.length === 0 ? (
        <Vacio icono={<Sparkles aria-hidden />} titulo="Aún no ganas EXP">Cuando completes tu primera misión en el evento, aparecerá aquí.</Vacio>
      ) : (
        <ul className="pt-tarjeta pt-lista overflow-hidden">
          {d.historial.map((h, i) => (
            <li key={i} className="flex items-center gap-3 px-4 py-3.5 sm:px-5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-pt-s bg-pt-exito/12 text-pt-exito"><Check className="h-4 w-4" aria-hidden /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-pt-texto">{h.actividad}</span>
                <span className="block text-xs text-pt-tenue">{fecha(h.fecha)}</span>
              </span>
              <span className="pt-cifra shrink-0 text-[16px] text-pt-exito">+{h.xp}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ── Anuncio de ascenso ───────────────────────────────────────────────────
export function AnuncioAscenso({ rango, alCerrar }: { rango: string; alCerrar: () => void }) {
  const color = colorDe(rango);
  return (
    <div className="pt fixed inset-0 z-[130] flex items-center justify-center !bg-black/85 px-6 backdrop-blur-sm" onClick={alCerrar} role="dialog" aria-modal="true" aria-labelledby="ascenso-titulo"
      style={{ minHeight: "100dvh" }}>
      <span className="pointer-events-none absolute inset-0" aria-hidden style={{ background: `radial-gradient(circle at 50% 42%, color-mix(in srgb, ${color} 40%, transparent), transparent 60%)` }} />
      <div className="pt-tarjeta pt-tarjeta--portal pt-entra relative w-full max-w-sm p-8 text-center" onClick={e => e.stopPropagation()}>
        <button type="button" onClick={alCerrar} className="absolute right-3 top-3 flex h-10 w-10 items-center justify-center rounded-full text-pt-tenue hover:text-pt-texto" aria-label="Cerrar" autoFocus>
          <X className="h-5 w-5" aria-hidden />
        </button>
        <p className="pt-eyebrow">Notificación del sistema</p>
        <h2 id="ascenso-titulo" className="pt-titulo mt-2 text-[24px]">Has subido de rango</h2>
        <div className="mt-6 flex justify-center"><SelloRango rango={rango} progreso={100} tamano={170} /></div>
        <p className="pt-titulo mt-5 text-[22px]" style={{ ["--pt-color-titulo" as string]: color } as React.CSSProperties}>{NOMBRE_RANGO[rango] ?? rango}</p>
        <p className="mt-2 text-[14px] leading-relaxed text-pt-texto-2">
          {rango === "S" ? "Llegaste a la cima. Ya estás en el sorteo especial del cierre." : "Sigue completando misiones para llegar al rango S."}
        </p>
        <button type="button" onClick={alCerrar} className="pt-boton pt-boton--primario pt-boton--bloque mt-6">Continuar</button>
      </div>
    </div>
  );
}
