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
      <DialogContent className="pt-dialogo max-h-[92dvh] max-w-md overflow-y-auto" showCloseButton={!p.enviando}>
        {paso === "datos" && (
          <>
            <DialogTitle className="pt-titulo text-[22px]">Retirar dinero</DialogTitle>
            <DialogDescription className="text-sm text-pt-texto-2">
              Disponible: <strong className="text-pt-oro">${p.saldo.toFixed(2)}</strong> · mínimo ${p.minimo.toFixed(2)}
            </DialogDescription>

            <form className="mt-1 flex flex-col gap-5" noValidate onSubmit={e => { e.preventDefault(); continuar(); }}>
              {/* Monto */}
              <div>
                <label htmlFor="retiro-monto" className="mb-1.5 block text-xs font-semibold text-pt-texto-2">Monto en dólares</label>
                <div className="flex gap-2">
                  <div className="relative min-w-0 flex-1">
                    <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[15px] text-pt-tenue" aria-hidden>$</span>
                    <input id="retiro-monto" inputMode="decimal" autoComplete="off" value={monto}
                      onChange={e => setMonto(e.target.value.replace(/[^\d.,]/g, ""))}
                      onBlur={() => setTocados(t => ({ ...t, monto: true }))}
                      placeholder={p.minimo.toFixed(2)}
                      aria-invalid={(tocados.monto || intentoEnviar) && !!errorMonto || undefined}
                      aria-describedby="retiro-monto-msj"
                      className="pt-entrada pl-8 tabular-nums" />
                  </div>
                  <button type="button" onClick={() => { setMonto(p.saldo.toFixed(2)); setTocados(t => ({ ...t, monto: true })); }}
                    className="pt-boton pt-boton--secundario shrink-0 !min-h-[48px]">
                    Todo
                  </button>
                </div>
                <p id="retiro-monto-msj" className="mt-1.5 text-xs" style={{ color: (tocados.monto || intentoEnviar) && errorMonto ? "var(--pt-error-texto)" : "var(--pt-tenue)" }} role={(tocados.monto || intentoEnviar) && errorMonto ? "alert" : undefined}>
                  {(tocados.monto || intentoEnviar) && errorMonto ? errorMonto : "Se descuenta de tu saldo al pedirlo; si no se puede pagar, vuelve completo."}
                </p>
              </div>

              {/* Método */}
              <fieldset>
                <legend className="mb-1.5 text-xs font-semibold text-pt-texto-2">¿Cómo quieres cobrar?</legend>
                <div className="grid grid-cols-2 gap-2" role="radiogroup">
                  {(Object.keys(METODOS) as MetodoRetiro[]).map(m => {
                    const activo = metodo === m;
                    return (
                      <button key={m} type="button" role="radio" aria-checked={activo} onClick={() => elegirMetodo(m)}
                        className="pt-opcion">
                        {METODOS[m].nombre}
                        {activo && <Check className="h-4 w-4 shrink-0 text-pt-magenta-texto" aria-hidden />}
                      </button>
                    );
                  })}
                </div>
                {intentoEnviar && !metodo && <p className="pt-error" role="alert">Elige cómo quieres cobrar</p>}
                {metodo && <p className="mt-1.5 text-xs text-pt-tenue">{METODOS[metodo].nota}</p>}
              </fieldset>

              {/* Datos del método */}
              {metodo && (
                <div className="flex flex-col gap-4 rounded-pt-l border border-pt-linea bg-pt-fondo-2 p-4">
                  {METODOS[metodo].campos.map(c => {
                    const err = verError(c.id);
                    const id = `retiro-${c.id}`;
                    return (
                      <div key={c.id}>
                        <label htmlFor={id} className="pt-etiqueta">{c.etiqueta}</label>
                        {c.tipo === "banco" ? (
                          <select id={id} value={datos[c.id] ?? ""} onChange={e => { setDatos(d => ({ ...d, [c.id]: e.target.value })); setTocados(t => ({ ...t, [c.id]: true })); }}
                            aria-invalid={!!err || undefined} aria-describedby={err ? `${id}-err` : undefined}
                            className="pt-entrada">
                            <option value="">Elige tu banco</option>
                            {BANCOS_VE.map(([cod, nombre]) => <option key={cod} value={cod}>{cod} · {nombre}</option>)}
                          </select>
                        ) : (
                          <input id={id} inputMode={c.teclado} type={c.teclado === "email" ? "email" : "text"} autoComplete="off" autoCapitalize={c.id === "titular" ? "words" : "off"}
                            value={datos[c.id] ?? ""} placeholder={c.ejemplo}
                            onChange={e => setDatos(d => ({ ...d, [c.id]: e.target.value }))}
                            onBlur={() => setTocados(t => ({ ...t, [c.id]: true }))}
                            aria-invalid={!!err || undefined} aria-describedby={err ? `${id}-err` : c.ayuda ? `${id}-ayuda` : undefined}
                            className="pt-entrada" />
                        )}
                        {err ? <p id={`${id}-err`} className="pt-error" role="alert">{err}</p>
                          : c.ayuda ? <p id={`${id}-ayuda`} className="mt-1.5 text-xs text-pt-tenue">{c.ayuda}</p> : null}
                      </div>
                    );
                  })}
                </div>
              )}

              <button type="submit" className="pt-boton pt-boton--oro pt-boton--bloque pt-boton--grande">
                Continuar
              </button>
            </form>
          </>
        )}

        {paso === "confirmar" && metodo && (
          <>
            <DialogTitle className="pt-titulo text-[22px]">Revisa tu retiro</DialogTitle>
            <DialogDescription className="text-sm text-pt-texto-2">Confirma que los datos están bien: el pago se hace a esta cuenta.</DialogDescription>
            <dl className="mt-1 divide-y divide-pt-linea rounded-pt-l border border-pt-linea bg-pt-fondo-2">
              <div className="flex items-baseline justify-between gap-4 px-4 py-3">
                <dt className="text-sm text-pt-tenue">Monto</dt>
                <dd className="pt-cifra text-[24px] text-pt-oro">${cantidad.toFixed(2)}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-4 px-4 py-3">
                <dt className="text-sm text-pt-tenue">Método</dt>
                <dd className="text-sm font-bold text-pt-texto">{METODOS[metodo].nombre}</dd>
              </div>
              {METODOS[metodo].campos.map(c => {
                const v = c.limpiar ? c.limpiar(datos[c.id] ?? "") : (datos[c.id] ?? "");
                return (
                  <div key={c.id} className="flex items-baseline justify-between gap-4 px-4 py-3">
                    <dt className="shrink-0 text-sm text-pt-tenue">{c.etiqueta}</dt>
                    <dd className="min-w-0 text-right text-sm font-bold text-pt-texto" style={{ overflowWrap: "anywhere" }}>
                      {c.tipo === "banco" ? `${v} · ${BANCOS_VE.find(([cod]) => cod === v)?.[1] ?? ""}` : v}
                    </dd>
                  </div>
                );
              })}
              <div className="flex items-baseline justify-between gap-4 px-4 py-3">
                <dt className="text-sm text-pt-tenue">Te queda</dt>
                <dd className="text-sm font-bold tabular-nums text-pt-texto">${Math.max(0, p.saldo - cantidad).toFixed(2)}</dd>
              </div>
            </dl>
            <p className="text-xs leading-relaxed text-pt-tenue">El equipo lo revisa y te avisa por correo cuando te pague. {METODOS[metodo].nota}</p>
            <div className="flex gap-2">
              <button type="button" disabled={p.enviando} onClick={() => setPaso("datos")} className="pt-boton pt-boton--secundario pt-boton--grande">
                <ArrowLeft aria-hidden /> Corregir
              </button>
              <button type="button" disabled={p.enviando} onClick={confirmar} className="pt-boton pt-boton--oro pt-boton--grande flex-1">
                {p.enviando ? "Enviando…" : `Pedir $${cantidad.toFixed(2)}`}
              </button>
            </div>
          </>
        )}

        {paso === "listo" && metodo && (
          <div className="flex flex-col items-center gap-3 py-4 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-pt-exito/15"><Check className="h-6 w-6 text-pt-exito" aria-hidden /></span>
            <DialogTitle className="pt-titulo text-[22px]">Retiro pedido</DialogTitle>
            <DialogDescription className="text-sm leading-relaxed text-pt-texto-2">
              Pediste <strong className="text-pt-texto">${cantidad.toFixed(2)}</strong> por {METODOS[metodo].nombre}. Lo verás en «Mis retiros» y te avisaremos por correo cuando esté pagado.
            </DialogDescription>
            <button type="button" onClick={p.alCerrar} className="pt-boton pt-boton--secundario pt-boton--bloque mt-2">Listo</button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
