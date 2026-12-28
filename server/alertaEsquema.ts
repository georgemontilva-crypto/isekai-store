/**
 * Correo al dueño cuando los pagos de stands se cierran por la base, y cuando vuelven.
 *
 * Apagado por defecto. Se enciende poniendo en SCHEMA_ALERTS_ENV el nombre del entorno
 * que puede enviarlos (por ejemplo «production»): si una copia del entorno hereda las
 * variables, el nombre de Railway ya no coincide y no envía nada. En las pruebas
 * automáticas no sale nunca.
 *
 * Un solo correo entre todos los servidores: Resend recibe la misma clave de
 * idempotencia y descarta los repetidos. No se apoya en la base, que es la que falla.
 */
type Entorno = Record<string, string | undefined>;
export type ResultadoAlerta = "apagada" | "enviada" | "ya_enviada" | "fallo";

export const alertasEncendidas = (env: Entorno = process.env) => {
  const destino = env.SCHEMA_ALERTS_ENV?.trim();
  return Boolean(destino && destino === env.RAILWAY_ENVIRONMENT_NAME && env.RESEND_API_KEY && env.OWNER_EMAIL && !env.VITEST);
};

const HORAS = 6;
const TEXTO = {
  cerrado: { asunto: "Los pagos de stands están cerrados", cuerpo: "La base de datos no quedó lista y los pagos de stands se cerraron por seguridad. El resto de la web funciona. Se reintenta solo: cuando vuelva llega otro correo. Si no llega en unos minutos, busca «[Esquema]» en los registros del servicio." },
  abierto: { asunto: "Los pagos de stands volvieron a funcionar", cuerpo: "La base de datos quedó comprobada. No hace falta hacer nada." },
};

/** Nunca lanza. El correo no lleva el motivo técnico: eso queda en el registro, y así todos los servidores mandan el mismo texto */
export async function alertarEsquema(tipo: keyof typeof TEXTO, env: Entorno = process.env, ahora = Date.now()): Promise<ResultadoAlerta> {
  if (!alertasEncendidas(env)) return "apagada";
  const t = TEXTO[tipo], bloque = Math.floor(ahora / (HORAS * 3600_000));
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST", signal: AbortSignal.timeout(10_000), redirect: "error",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": `iw-esquema-${env.SCHEMA_ALERTS_ENV!.trim()}-${tipo}-${bloque}` },
      body: JSON.stringify({ from: "ISEKAI WORLD <noreply@isekaiworld.co>", to: env.OWNER_EMAIL, subject: t.asunto, text: t.cuerpo }),
    });
    const estado: ResultadoAlerta = r.ok ? "enviada" : r.status === 409 ? "ya_enviada" : "fallo";
    console.log(`[Esquema] correo ${tipo}: ${estado}${estado === "fallo" ? ` http=${r.status}` : ""}`);
    return estado;
  } catch { console.log(`[Esquema] correo ${tipo}: fallo sin respuesta`); return "fallo"; }
}
