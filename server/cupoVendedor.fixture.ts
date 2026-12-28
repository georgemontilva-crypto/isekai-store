/** Un proceso que vende, para cupoProcesos.test.ts. Avisa cuando está listo y empieza cuando se lo dicen */
import { venderBoleto } from "./tickets";
import { aprobarOrden } from "./boletosOnline";
import { getDb } from "./db";
import { ponerEsquema } from "./esquemaEstado";

type Orden = { modo: "fisico" | "digital"; tipo: number; que: (string | number)[] };
const o: Orden = JSON.parse(process.argv[2]);
if (!/test/.test(new URL(process.env.DATABASE_URL!).pathname)) throw new Error("solo en una base de pruebas");
globalThis.fetch = async () => { throw new Error("sin salida a Internet"); };
ponerEsquema({ estado: "listo", paso: null, codigo: null });
async function vender() {
  const db: any = await getDb(); await db.execute("SELECT 1");
  process.stdout.write("LISTO\n");
  await new Promise(r => process.stdin.once("data", r));
  const r = await Promise.allSettled(o.que.map(q => (o.modo === "fisico"
    ? venderBoleto({ token: String(q), ticketTypeId: o.tipo, buyerName: "N", buyerLastName: "A", buyerPhone: "0000", storeId: 0, userId: 0 })
    : aprobarOrden(Number(q)))));
  process.stdout.write(`FIN ${JSON.stringify(r.map(x => (x.status === "fulfilled" ? "ok" : String((x.reason as Error).message))))}\n`);
  process.exit(0);
}
void vender();
