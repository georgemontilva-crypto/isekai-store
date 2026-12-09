import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Check } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

/**
 * Pedir un retiro de saldo, en dos pasos: datos y confirmación.
 *
 * Antes los datos de pago eran un solo cuadro de texto libre, donde era fácil
 * escribir mal un teléfono o una cédula y el equipo tenía que adivinar. Ahora
 * cada método pide sus propios campos, los revisa mientras escribes y arma
 * un texto ordenado para el equipo («Banco: … · Teléfono: … · Cédula: …»).
 *
 * Los datos de la última vez quedan recordados en este dispositivo.
 */

export type MetodoRetiro = "pago_movil" | "zelle" | "binance" | "paypal";

type Campo = {
  id: string;
  etiqueta: string;
  tipo?: "texto" | "banco";
  teclado?: "email" | "tel" | "numeric" | "text";
  ejemplo: string;
  ayuda?: string;
  /** Devuelve el error, o null si está bien */
  revisar: (v: string) => string | null;
  /** Cómo se guarda (normalizado) */
  limpiar?: (v: string) => string;
};

const soloDigitos = (v: string) => v.replace(/\D/g, "");
const esCorreo = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());

export const BANCOS_VE: [string, string][] = [
  ["0102", "Banco de Venezuela"], ["0104", "Venezolano de Crédito"], ["0105", "Mercantil"], ["0108", "Provincial"],
  ["0114", "Bancaribe"], ["0115", "Exterior"], ["0128", "Caroní"], ["0134", "Banesco"], ["0137", "Sofitasa"],
  ["0138", "Plaza"], ["0151", "BFC"], ["0156", "100% Banco"], ["0163", "Banco del Tesoro"], ["0166", "Agrícola de Venezuela"],
  ["0168", "Bancrecer"], ["0169", "R4"], ["0171", "Activo"], ["0172", "Bancamiga"], ["0174", "Banplus"],
  ["0175", "Banco Digital de los Trabajadores"], ["0177", "Banfanb"], ["0191", "BNC"],
];

const telefonoVe: Campo = {
  id: "telefono", etiqueta: "Teléfono afiliado", teclado: "tel", ejemplo: "0414-1234567",
  revisar: v => /^0(412|414|416|422|424|426)\d{7}$/.test(soloDigitos(v)) ? null : "Escribe un celular venezolano de 11 dígitos, como 0414-1234567",
  limpiar: v => { const d = soloDigitos(v); return `${d.slice(0, 4)}-${d.slice(4)}`; },
};
const cedula: Campo = {
  id: "cedula", etiqueta: "Cédula del titular", teclado: "text", ejemplo: "V-12345678",
  ayuda: "Si solo escribes el número, se toma como venezolana (V).",
  revisar: v => /^([VEJP]-?)?\d{5,9}$/i.test(v.trim().replace(/[.\s]/g, "")) ? null : "Escribe la letra y el número, como V-12345678",
  limpiar: v => { const s = v.trim().replace(/[.\s-]/g, "").toUpperCase(); return /^\d/.test(s) ? `V-${s}` : `${s[0]}-${s.slice(1)}`; },
};
const titular: Campo = {
  id: "titular", etiqueta: "Nombre del titular", teclado: "text", ejemplo: "Ana Pérez",
  revisar: v => v.trim().length >= 3 ? null : "Escribe el nombre como aparece en la cuenta",
  limpiar: v => v.trim().replace(/\s+/g, " "),
};
const correo = (etiqueta: string): Campo => ({
  id: "correo", etiqueta, teclado: "email", ejemplo: "tucorreo@gmail.com",
  revisar: v => esCorreo(v) ? null : "Escribe un correo válido",
  limpiar: v => v.trim().toLowerCase(),
});

export const METODOS: Record<MetodoRetiro, { nombre: string; nota: string; campos: Campo[] }> = {
  pago_movil: {
    nombre: "Pago Móvil",
    nota: "Te pagamos en bolívares a la tasa del día del pago.",
    campos: [
      { id: "banco", etiqueta: "Banco", tipo: "banco", ejemplo: "", revisar: v => v ? null : "Elige tu banco" },
      telefonoVe,
      cedula,
    ],
  },
  zelle: {
    nombre: "Zelle",
    nota: "En dólares, a la cuenta Zelle que indiques.",
    campos: [
      titular,
      {
        id: "zelle", etiqueta: "Correo o teléfono de Zelle", teclado: "email", ejemplo: "tucorreo@gmail.com",
        ayuda: "El que tienes registrado en Zelle.",
        revisar: v => esCorreo(v) || /^1?\d{10}$/.test(soloDigitos(v)) ? null : "Escribe el correo o el teléfono de EE. UU. (10 dígitos) de tu Zelle",
        limpiar: v => esCorreo(v) ? v.trim().toLowerCase() : v.trim(),
      },
    ],
  },
  binance: {
    nombre: "Binance Pay",
    nota: "En USDT por Binance Pay.",
    campos: [
      {
        id: "binance", etiqueta: "Pay ID o correo de Binance", teclado: "text", ejemplo: "123456789",
        ayuda: "Lo ves en Binance → Pay → tu perfil.",
        revisar: v => /^\d{6,12}$/.test(v.trim()) || esCorreo(v) ? null : "Escribe tu Pay ID (solo números) o el correo de tu cuenta",
        limpiar: v => v.trim(),
      },
    ],
  },
  paypal: {
    nombre: "PayPal",
    nota: "En dólares, al correo de tu cuenta PayPal.",
    campos: [correo("Correo de PayPal")],
  },
};

const CLAVE_RECORDAR = "guild-datos-retiro";
function leerRecordados(): Partial<Record<MetodoRetiro, Record<string, string>>> & { ultimo?: MetodoRetiro } {
  try { return JSON.parse(localStorage.getItem(CLAVE_RECORDAR) ?? "{}") ?? {}; } catch { return {}; }
}
function recordar(metodo: MetodoRetiro, datos: Record<string, string>) {
  try { localStorage.setItem(CLAVE_RECORDAR, JSON.stringify({ ...leerRecordados(), [metodo]: datos, ultimo: metodo })); } catch { /* sin almacenamiento */ }
}

/** Texto ordenado que lee el equipo al pagar */
export function textoDatos(metodo: MetodoRetiro, datos: Record<string, string>): string {
  return METODOS[metodo].campos.map(c => {
    const v = c.limpiar ? c.limpiar(datos[c.id] ?? "") : (datos[c.id] ?? "");
    const valor = c.tipo === "banco" ? `${v} ${BANCOS_VE.find(([cod]) => cod === v)?.[1] ?? ""}`.trim() : v;
    return `${c.etiqueta}: ${valor}`;
  }).join(" · ");
}

const ORO = "#ffd60a";
const entrada = "min-h-[46px] w-full rounded-xl border bg-[#0a0a0a] px-4 text-[15px] text-white outline-none transition-colors placeholder:text-[#555] focus:border-[#e5007d]";

type Props = {
  abierto: boolean;
  alCerrar: () => void;
  saldo: number;
  minimo: number;
  enviando: boolean;
  enviar: (d: { amount: number; paymentMethod: MetodoRetiro; paymentDetails: string }) => Promise<unknown>;
};

export default function RetiroGuild(p: Props) {
  const [paso, setPaso] = useState<"datos" | "confirmar" | "listo">("datos");
  const [monto, setMonto] = useState("");
  const [metodo, setMetodo] = useState<MetodoRetiro | null>(null);
  const [datos, setDatos] = useState<Record<string, string>>({});
  const [tocados, setTocados] = useState<Record<string, boolean>>({});
  const [intentoEnviar, setIntentoEnviar] = useState(false);

  // Al abrir: empieza limpio, con el último método y sus datos recordados
  useEffect(() => {
    if (!p.abierto) return;
    const r = leerRecordados();
    setPaso("datos"); setMonto(""); setTocados({}); setIntentoEnviar(false);
    setMetodo(r.ultimo ?? null); setDatos(r.ultimo ? (r[r.ultimo] ?? {}) : {});
  }, [p.abierto]);

  const elegirMetodo = (m: MetodoRetiro) => {
    setMetodo(m); setDatos(leerRecordados()[m] ?? {}); setTocados({});
  };

  const cantidad = parseFloat(monto.replace(",", "."));
  const errorMonto = !monto.trim() ? "Escribe cuánto quieres retirar"
    : !Number.isFinite(cantidad) || cantidad <= 0 ? "Escribe un monto válido"
    : !/^\d+([.,]\d{1,2})?$/.test(monto.trim()) ? "Usa hasta dos decimales"
    : cantidad < p.minimo ? `El mínimo es $${p.minimo.toFixed(2)}`
    : cantidad > p.saldo + 1e-9 ? `Tu saldo es $${p.saldo.toFixed(2)}`
    : null;
  const errores = useMemo(() => {
    const e: Record<string, string | null> = {};
    if (metodo) for (const c of METODOS[metodo].campos) e[c.id] = c.revisar(datos[c.id] ?? "");
    return e;
  }, [metodo, datos]);
  const todoBien = !errorMonto && !!metodo && Object.values(errores).every(v => !v);
  const verError = (id: string) => (tocados[id] || intentoEnviar) ? errores[id] : null;

  const continuar = () => {
    setIntentoEnviar(true);
    if (todoBien) setPaso("confirmar");
  };
  const confirmar = async () => {
    if (!metodo) return;
    try {
      await p.enviar({ amount: Math.round(cantidad * 100) / 100, paymentMethod: metodo, paymentDetails: textoDatos(metodo, datos) });
      recordar(metodo, datos);
      setPaso("listo");
    } catch { /* el error ya se mostró; sigue en confirmar para reintentar */ }
  };

  return (
    <Dialog open={p.abierto} onOpenChange={a => { if (!a && !p.enviando) p.alCerrar(); }}>
      <DialogContent className="max-h-[92dvh] max-w-md overflow-y-auto border-white/10 bg-[#16191f] text-white sm:rounded-2xl" showCloseButton={!p.enviando}>
        {paso === "datos" && (
          <>
            <DialogTitle className="text-lg font-black" style={{ color: "#ffffff" }}>Retirar dinero</DialogTitle>
            <DialogDescription className="text-sm text-[#b4b4c2]">
              Disponible: <strong style={{ color: ORO }}>${p.saldo.toFixed(2)}</strong> · mínimo ${p.minimo.toFixed(2)}
            </DialogDescription>

            <form className="mt-1 flex flex-col gap-5" noValidate onSubmit={e => { e.preventDefault(); continuar(); }}>
              {/* Monto */}
              <div>
                <label htmlFor="retiro-monto" className="mb-1.5 block text-xs font-semibold text-[#b4b4c2]">Monto en dólares</label>
                <div className="flex gap-2">
                  <div className="relative min-w-0 flex-1">
                    <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[15px] text-[#8a8a96]" aria-hidden>$</span>
                    <input id="retiro-monto" inputMode="decimal" autoComplete="off" value={monto}
                      onChange={e => setMonto(e.target.value.replace(/[^\d.,]/g, ""))}
                      onBlur={() => setTocados(t => ({ ...t, monto: true }))}
                      placeholder={p.minimo.toFixed(2)}
                      aria-invalid={(tocados.monto || intentoEnviar) && !!errorMonto || undefined}
                      aria-describedby="retiro-monto-msj"
                      className={`${entrada} pl-8 tabular-nums`}
                      style={{ borderColor: (tocados.monto || intentoEnviar) && errorMonto ? "#f87171" : "rgba(255,255,255,0.1)" }} />
                  </div>
                  <button type="button" onClick={() => { setMonto(p.saldo.toFixed(2)); setTocados(t => ({ ...t, monto: true })); }}
                    className="min-h-[46px] shrink-0 rounded-xl border border-white/15 px-4 text-sm font-bold text-white hover:border-white/40">
                    Todo
                  </button>
                </div>
                <p id="retiro-monto-msj" className="mt-1.5 text-xs" style={{ color: (tocados.monto || intentoEnviar) && errorMonto ? "#fca5a5" : "#8a8a96" }} role={(tocados.monto || intentoEnviar) && errorMonto ? "alert" : undefined}>
                  {(tocados.monto || intentoEnviar) && errorMonto ? errorMonto : "Se descuenta de tu saldo al pedirlo; si no se puede pagar, vuelve completo."}
                </p>
              </div>

              {/* Método */}
              <fieldset>
                <legend className="mb-1.5 text-xs font-semibold text-[#b4b4c2]">¿Cómo quieres cobrar?</legend>
                <div className="grid grid-cols-2 gap-2" role="radiogroup">
                  {(Object.keys(METODOS) as MetodoRetiro[]).map(m => {
                    const activo = metodo === m;
                    return (
                      <button key={m} type="button" role="radio" aria-checked={activo} onClick={() => elegirMetodo(m)}
                        className="flex min-h-[48px] items-center justify-between gap-2 rounded-xl border px-3.5 text-left text-sm font-bold transition-colors"
                        style={{ borderColor: activo ? "#e5007d" : "rgba(255,255,255,0.1)", background: activo ? "rgba(229,0,125,0.12)" : "#0a0a0a", color: activo ? "#ffffff" : "#c4c4ce" }}>
                        {METODOS[m].nombre}
                        {activo && <Check className="h-4 w-4 shrink-0 text-[#ff5fb0]" aria-hidden />}
                      </button>
                    );
                  })}
                </div>
                {intentoEnviar && !metodo && <p className="mt-1.5 text-xs text-[#fca5a5]" role="alert">Elige cómo quieres cobrar</p>}
                {metodo && <p className="mt-1.5 text-xs text-[#8a8a96]">{METODOS[metodo].nota}</p>}
              </fieldset>

              {/* Datos del método */}
              {metodo && (
                <div className="flex flex-col gap-4 rounded-2xl border border-white/[0.08] bg-black/20 p-4">
                  {METODOS[metodo].campos.map(c => {
                    const err = verError(c.id);
                    const id = `retiro-${c.id}`;
                    const borde = { borderColor: err ? "#f87171" : "rgba(255,255,255,0.1)" };
                    return (
                      <div key={c.id}>
                        <label htmlFor={id} className="mb-1.5 block text-xs font-semibold text-[#b4b4c2]">{c.etiqueta}</label>
                        {c.tipo === "banco" ? (
                          <select id={id} value={datos[c.id] ?? ""} onChange={e => { setDatos(d => ({ ...d, [c.id]: e.target.value })); setTocados(t => ({ ...t, [c.id]: true })); }}
                            aria-invalid={!!err || undefined} aria-describedby={err ? `${id}-err` : undefined}
                            className={entrada} style={borde}>
                            <option value="">Elige tu banco</option>
                            {BANCOS_VE.map(([cod, nombre]) => <option key={cod} value={cod}>{cod} · {nombre}</option>)}
                          </select>
                        ) : (
                          <input id={id} inputMode={c.teclado} type={c.teclado === "email" ? "email" : "text"} autoComplete="off" autoCapitalize={c.id === "titular" ? "words" : "off"}
                            value={datos[c.id] ?? ""} placeholder={c.ejemplo}
                            onChange={e => setDatos(d => ({ ...d, [c.id]: e.target.value }))}
                            onBlur={() => setTocados(t => ({ ...t, [c.id]: true }))}
                            aria-invalid={!!err || undefined} aria-describedby={err ? `${id}-err` : c.ayuda ? `${id}-ayuda` : undefined}
                            className={entrada} style={borde} />
                        )}
                        {err ? <p id={`${id}-err`} className="mt-1.5 text-xs text-[#fca5a5]" role="alert">{err}</p>
                          : c.ayuda ? <p id={`${id}-ayuda`} className="mt-1.5 text-xs text-[#8a8a96]">{c.ayuda}</p> : null}
                      </div>
                    );
                  })}
                </div>
              )}

              <button type="submit" className="min-h-[50px] w-full rounded-xl text-[15px] font-black transition-opacity disabled:opacity-50"
                style={{ background: ORO, color: "#000000" }}>
                Continuar
              </button>
            </form>
          </>
        )}

        {paso === "confirmar" && metodo && (
          <>
            <DialogTitle className="text-lg font-black" style={{ color: "#ffffff" }}>Revisa tu retiro</DialogTitle>
            <DialogDescription className="text-sm text-[#b4b4c2]">Confirma que los datos están bien: el pago se hace a esta cuenta.</DialogDescription>
            <dl className="mt-1 divide-y divide-white/[0.06] rounded-2xl border border-white/10 bg-black/20">
              <div className="flex items-baseline justify-between gap-4 px-4 py-3">
                <dt className="text-sm text-[#8a8a96]">Monto</dt>
                <dd className="text-xl font-black tabular-nums" style={{ color: ORO }}>${cantidad.toFixed(2)}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-4 px-4 py-3">
                <dt className="text-sm text-[#8a8a96]">Método</dt>
                <dd className="text-sm font-bold text-white">{METODOS[metodo].nombre}</dd>
              </div>
              {METODOS[metodo].campos.map(c => {
                const v = c.limpiar ? c.limpiar(datos[c.id] ?? "") : (datos[c.id] ?? "");
                return (
                  <div key={c.id} className="flex items-baseline justify-between gap-4 px-4 py-3">
                    <dt className="shrink-0 text-sm text-[#8a8a96]">{c.etiqueta}</dt>
                    <dd className="min-w-0 text-right text-sm font-bold text-white" style={{ overflowWrap: "anywhere" }}>
                      {c.tipo === "banco" ? `${v} · ${BANCOS_VE.find(([cod]) => cod === v)?.[1] ?? ""}` : v}
                    </dd>
                  </div>
                );
              })}
              <div className="flex items-baseline justify-between gap-4 px-4 py-3">
                <dt className="text-sm text-[#8a8a96]">Te queda</dt>
                <dd className="text-sm font-bold tabular-nums text-white">${Math.max(0, p.saldo - cantidad).toFixed(2)}</dd>
              </div>
            </dl>
            <p className="text-xs leading-relaxed text-[#8a8a96]">El equipo lo revisa y te avisa por correo cuando te pague. {METODOS[metodo].nota}</p>
            <div className="flex gap-2">
              <button type="button" disabled={p.enviando} onClick={() => setPaso("datos")}
                className="flex min-h-[50px] items-center justify-center gap-1.5 rounded-xl border border-white/15 px-4 text-sm font-bold text-white disabled:opacity-50">
                <ArrowLeft className="h-4 w-4" aria-hidden /> Corregir
              </button>
              <button type="button" disabled={p.enviando} onClick={confirmar}
                className="min-h-[50px] flex-1 rounded-xl text-[15px] font-black disabled:opacity-60"
                style={{ background: ORO, color: "#000000" }}>
                {p.enviando ? "Enviando…" : `Pedir $${cantidad.toFixed(2)}`}
              </button>
            </div>
          </>
        )}

        {paso === "listo" && metodo && (
          <div className="flex flex-col items-center gap-3 py-4 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-green-400/15"><Check className="h-6 w-6 text-green-400" aria-hidden /></span>
            <DialogTitle className="text-lg font-black" style={{ color: "#ffffff" }}>Retiro pedido</DialogTitle>
            <DialogDescription className="text-sm leading-relaxed text-[#b4b4c2]">
              Pediste <strong className="text-white">${cantidad.toFixed(2)}</strong> por {METODOS[metodo].nombre}. Lo verás en «Mis retiros» y te avisaremos por correo cuando esté pagado.
            </DialogDescription>
            <button type="button" onClick={p.alCerrar} className="mt-2 min-h-[48px] w-full rounded-xl border border-white/15 text-sm font-bold text-white">Listo</button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
