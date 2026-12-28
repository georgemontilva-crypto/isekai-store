/** Un proceso de la boletería, para cupoProcesos.test.ts. Avisa cuando está listo y empieza cuando se lo dicen */
import { corregirBoleto, deshacerVenta, venderBoleto } from "./tickets";
import { aprobarOrden } from "./boletosOnline";
import { sincronizarTiendasDeStands } from "./standTiendas";
import { canjearBono, entregarKit } from "./beneficios";
import { getDb } from "./db";
import { ponerEsquema } from "./esquemaEstado";

/** Vender en tienda, aprobar compras de la web, cambiar de tipo, cambiar y volver, reactivar anulados, deshacer ventas, anular, entregar kits, canjear bonos o crear las tiendas de los stands */
export type Modo = "fisico" | "digital" | "cambiar" | "ir_y_volver" | "reactivar" | "deshacer" | "anular" | "kit" | "bono" | "sincronizar";
type Orden = { modo: Modo; tipo: number; otro?: number; tienda: number; que: (string | number)[] };
const o: Orden = JSON.parse(process.argv[2]);
if (!/test/.test(new URL(process.env.DATABASE_URL!).pathname)) throw new Error("solo en una base de pruebas");
globalThis.fetch = async () => { throw new Error("sin salida a Internet"); };
ponerEsquema({ estado: "listo", paso: null, codigo: null });

const hacer: Record<Modo, (q: string | number) => Promise<unknown>> = {
  fisico: q => venderBoleto({ token: String(q), ticketTypeId: o.tipo, buyerName: "N", buyerLastName: "A", buyerPhone: "0000", storeId: o.tienda, userId: 0 }),
  digital: q => aprobarOrden(Number(q)),
  cambiar: q => corregirBoleto(Number(q), { ticketTypeId: o.tipo }),
  ir_y_volver: async q => { for (let i = 0; i < 6; i++) await corregirBoleto(Number(q), { ticketTypeId: i % 2 ? o.otro! : o.tipo }); },
  reactivar: q => corregirBoleto(Number(q), { status: "sold" }),
  deshacer: q => deshacerVenta(Number(q)),
  anular: q => corregirBoleto(Number(q), { status: "void" }),
  kit: async q => { if (!(await entregarKit({ id: Number(q) }, 1)).ok) throw new Error("ya entregado"); },
  bono: q => canjearBono({ id: Number(q) }, 1),
  sincronizar: () => sincronizarTiendasDeStands(),
};
async function trabajar() {
  const db: any = await getDb(); await db.execute("SELECT 1");
  process.stdout.write("LISTO\n");
  await new Promise(r => process.stdin.once("data", r));
  const r = await Promise.allSettled(o.que.map(hacer[o.modo]));
  process.stdout.write(`FIN ${JSON.stringify(r.map(x => (x.status === "fulfilled" ? "ok" : String((x.reason as Error).message))))}\n`);
  process.exit(0);
}
void trabajar();
