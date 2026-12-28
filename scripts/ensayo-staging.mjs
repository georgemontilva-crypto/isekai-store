/**
 * Ensayo de staging, de una sola pasada y con apagado automático. No forma parte de la web:
 * solo corre si alguien lo pone como comando de arranque de un proyecto de pruebas.
 *
 *   ENSAYO_HASTA=<hora límite en segundos Unix>  DATABASE_URL=<base vacía, con «test» en el nombre>
 *   node scripts/ensayo-staging.mjs
 *
 * Se apaga a la hora límite aunque las pruebas no hayan terminado. Si se reinicia después,
 * no hace nada. No pide claves, no manda nada a nadie y solo sale a Internet para preguntar
 * la hora a Binance, sin clave. Los resultados quedan en el registro, sin datos personales.
 */
import { spawn } from "child_process";
import crypto from "crypto";
import { createConnection } from "mysql2/promise";

const di = (que, dato) => console.log(`ENSAYO ${que} ${JSON.stringify(dato)}`);
const parar = (motivo, codigo) => { di("fin", { motivo }); for (const p of vivos) { try { process.kill(-p.pid, "SIGKILL"); } catch { /* ya terminó */ } } process.exit(codigo); };
const vivos = new Set();

const quedan = Number(process.env.ENSAYO_HASTA) - Date.now() / 1000;
if (!(quedan > 0 && quedan <= 3600)) parar("sin hora límite, vencida o a más de una hora", 0);
setTimeout(() => parar("hora límite", 0), quedan * 1000);
process.on("SIGTERM", () => parar("apagado desde fuera", 0));

const url = new URL(process.env.DATABASE_URL ?? "mysql://x/x");
if (!/test/.test(url.pathname)) parar("la base no es de pruebas", 1);
for (const k of ["BINANCE_API_KEY", "TELEGRAM_BOT_TOKEN", "RESEND_API_KEY", "CASHEA_API_KEY"]) if (process.env[k]) parar(`hay una clave puesta: ${k}`, 1);

// Nada de lo que herede el proceso, salvo lo justo: ni claves del proyecto ni direcciones reales
const PUERTO = process.env.PORT || "3000", PROPIA = process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : `http://127.0.0.1:${PUERTO}`;
const entorno = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, DATABASE_URL: url.href, TEST_DATABASE_URL: url.href, JWT_SECRET: crypto.randomBytes(32).toString("hex"), PAYMENTS_ALERTS_ENABLED: "false", BINANCE_AUTO_APPROVAL_ENABLED: "false", APP_URL: PROPIA };
for (const a of ["EQUIPO", "ADMIN", "GUILD", "PASS", "MARCAS", "TIENDA"]) entorno[`URL_APP_${a}`] = PROPIA;
const correr = (cmd, args, mas = {}, ver = false) => new Promise(ok => {
  const p = spawn(cmd, args, { env: { ...entorno, ...mas }, detached: true, stdio: ["ignore", "pipe", "pipe"] }); vivos.add(p); let salida = "";
  for (const s of [p.stdout, p.stderr]) s.on("data", d => { salida = (salida + d).slice(-400_000); if (ver) process.stdout.write(d); });
  p.on("close", codigo => { vivos.delete(p); ok({ codigo, salida }); });
});

const db = await (async () => { for (;;) { try { return await createConnection(url.href); } catch { await new Promise(r => setTimeout(r, 2000)); } } })();
const [[{ v, n }]] = await db.query("SELECT VERSION() AS v, (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE()) AS n");
if (n) parar("la base no está vacía", 1);
di("base", { version: v, segundos: Math.round(quedan) });

try { const r = await fetch("https://api.binance.com/api/v3/time", { signal: AbortSignal.timeout(10_000) }); di("binance", { http: r.status }); }
catch (e) { di("binance", { http: null, error: e.name }); }

const crear = await correr("npx", ["drizzle-kit", "push", "--force"]);
const [motores] = await db.query("SELECT ENGINE AS motor, COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() GROUP BY ENGINE");
di("tablas", { codigo: crear.codigo, motores }); if (crear.codigo) parar("no se pudieron crear las tablas", 1);

const ARCHIVOS = ["esquemaStands", "rutasCerradas", "cupoProcesos", "standConcurrencia", "avisosTelegram", "avisosPermisos", "binanceConexion"];
for (const a of ARCHIVOS) {
  const t0 = Date.now(), r = await correr("npx", ["vitest", "run", "--no-file-parallelism", `server/${a}.test.ts`]), limpio = r.salida.replace(/\x1b\[[0-9;]*m/g, "");
  di("pruebas", { archivo: a, codigo: r.codigo, resumen: /^\s*Tests {2,}(.*)$/m.exec(limpio)?.[1] ?? null, segundos: Math.round((Date.now() - t0) / 1000), fallan: [...limpio.matchAll(/^\s+× (.*)$/gm)].map(m => m[1].slice(0, 200)) });
}

// La web compilada, dos veces a la vez sobre la misma base, para mirarla desde fuera hasta la hora límite
const SIN_SALIDA = `data:text/javascript,${encodeURIComponent(`const f=globalThis.fetch;globalThis.fetch=async(u,i)=>{const h=new URL(String(u?.url??u)).hostname;if(["127.0.0.1","localhost"].includes(h))return f(u,i);throw new Error("sin salida")}`)}`;
const otro = String(Number(PUERTO) + 1);
for (const p of [PUERTO, otro]) void correr("node", ["--import", SIN_SALIDA, "dist/index.js"], { PORT: p, NODE_ENV: "production" }).then(r => di("web cerrada", { puerto: p, codigo: r.codigo }));
await new Promise(r => setTimeout(r, 15_000));
for (const p of [PUERTO, otro]) for (const ruta of ["/", "/api/salud/stands"]) di("web", { puerto: p, ruta, http: await fetch(`http://127.0.0.1:${p}${ruta}`).then(r => r.status, () => null) });
di("listo", { quedan: Math.round(Number(process.env.ENSAYO_HASTA) - Date.now() / 1000) });
