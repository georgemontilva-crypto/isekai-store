import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "./db";
import { eventTickets, ticketTypes, ticketCanjes, stores } from "../drizzle/schema";
import type { Ejecutor } from "./conexion";

/**
 * Beneficios de cada tipo de boleto: cupo, VIP, kit que se entrega al llegar
 * y bonos de consumo en tiendas aliadas.
 *
 * Las columnas se crean solas al arrancar el servidor, y la tabla de canjes en el paso que
 * prepara y comprueba la base (esquemaStands.ts), para que no haya que correr SQL a mano.
 */
export async function asegurarEsquemaBeneficios() {
  const db = await getDb();
  if (!db) return;
  // La sede ya no se nombra: los eventos guardados con ella pasan a decir solo la ciudad
  try { await db.execute(sql`UPDATE events SET location = 'Maracaibo' WHERE location LIKE '%Palacio de%Eventos%' OR location = 'Maracaibo, Venezuela'`); } catch { /* la tabla aún no existe */ }
  try {
    const [filas] = await db.execute(sql`SELECT COLUMN_NAME AS c FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ticketTypes'`) as unknown as [{ c: string }[]];
    const hay = new Set((filas ?? []).map(f => f.c));
    const columnas: [string, string][] = [
      ["cupo", "int NULL"],
      ["esVip", "boolean NOT NULL DEFAULT false"],
      ["entregaKit", "varchar(200) NULL"],
      ["bonos", "int NOT NULL DEFAULT 0"],
      ["color", "varchar(20) NULL"],
      ["archivado", "boolean NOT NULL DEFAULT false"],
    ];
    for (const [c, tipo] of columnas) {
      if (!hay.has(c)) {
        await db.execute(sql.raw(`ALTER TABLE ticketTypes ADD COLUMN \`${c}\` ${tipo}`));
        console.log(`[Boletos] columna creada: ticketTypes.${c}`);
      }
    }
    // Tiendas con stand: plan, cupo de boletos y misiones propias
    for (const [tabla, cols] of [
      ["stores", [["plan", "varchar(20) NULL"], ["standReservaId", "int NULL"], ["cupoBoletos", "int NULL"], ["vendeBoletos", "boolean NOT NULL DEFAULT true"]]],
      ["levelActivities", [["storeId", "int NULL"]]],
      ["eventTickets", [["cashea", "boolean NOT NULL DEFAULT false"]]],
    ] as [string, [string, string][]][]) {
      const [f] = await db.execute(sql`SELECT COLUMN_NAME AS c FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ${tabla}`) as unknown as [{ c: string }[]];
      const ya = new Set((f ?? []).map(x => x.c));
      for (const [c, tipo] of cols) {
        if (!ya.has(c)) {
          await db.execute(sql.raw(`ALTER TABLE ${tabla} ADD COLUMN \`${c}\` ${tipo}`));
          console.log(`[Boletos] columna creada: ${tabla}.${c}`);
        }
      }
    }
    const [colTiendas] = await db.execute(sql`SELECT COLUMN_NAME AS c FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stores' AND COLUMN_NAME = 'archivado'`) as unknown as [unknown[]];
    if (!colTiendas?.length) {
      await db.execute(sql`ALTER TABLE stores ADD COLUMN archivado boolean NOT NULL DEFAULT false`);
      console.log("[Boletos] columna creada: stores.archivado");
    }
  } catch (e) {
    console.error("[Boletos] No se pudo preparar la tabla de beneficios:", e);
  }
}

/**
 * La tabla de canjes y su regla: un kit por boleto, exigido por la base. Lo hace una columna
 * calculada (`kitDe`: el boleto, solo si la fila es de un kit) con clave única, así que
 * también frena a la versión anterior del código, que no la conoce.
 *
 * No borra ni junta nada. Si ya había kits repetidos, el primero queda como el válido y los
 * demás se marcan con `repetidoDe`, que dice de cuál lo son, y siguen ahí para revisarlos.
 */
export async function asegurarTablaCanjes(ex: Ejecutor) {
  await ex.execute(sql`CREATE TABLE IF NOT EXISTS ticketCanjes (
      id int AUTO_INCREMENT PRIMARY KEY,
      ticketId int NOT NULL,
      tipo varchar(20) NOT NULL,
      storeId int NULL,
      userId int NULL,
      creadoEn timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_canje_boleto (ticketId)
    )`);
  const hay = async (de: string, campo: string, valor: string) => ((await ex.execute(sql`SELECT 1 FROM ${sql.raw(`INFORMATION_SCHEMA.${de}`)} WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ticketCanjes' AND ${sql.raw(campo)} = ${valor} LIMIT 1`)) as unknown as [unknown[]])[0].length > 0;
  if (!(await hay("COLUMNS", "COLUMN_NAME", "repetidoDe"))) await ex.execute(sql`ALTER TABLE ticketCanjes ADD COLUMN repetidoDe int NULL`);
  if (!(await hay("COLUMNS", "COLUMN_NAME", "kitDe"))) await ex.execute(sql`ALTER TABLE ticketCanjes ADD COLUMN kitDe int GENERATED ALWAYS AS (CASE WHEN tipo = 'kit' AND repetidoDe IS NULL THEN ticketId END) VIRTUAL`);
  if (await hay("STATISTICS", "INDEX_NAME", "uniq_canje_kit")) return;
  const [res] = await ex.execute(sql`UPDATE ticketCanjes c JOIN (SELECT ticketId, MIN(id) AS primero FROM ticketCanjes WHERE tipo = 'kit' GROUP BY ticketId HAVING COUNT(*) > 1) r ON r.ticketId = c.ticketId SET c.repetidoDe = r.primero WHERE c.tipo = 'kit' AND c.id <> r.primero AND c.repetidoDe IS NULL`) as unknown as [{ affectedRows: number }];
  if (res.affectedRows) console.warn(`[Boletos] ${res.affectedRows} entregas de kit estaban repetidas: quedaron marcadas en ticketCanjes.repetidoDe, sin borrar ninguna`);
  await ex.execute(sql`ALTER TABLE ticketCanjes ADD UNIQUE KEY uniq_canje_kit (kitDe)`);
}

/** Los boletos del Isekai World Fest 2027, listos para cargar en un toque */
export const PLANTILLA_2027 = [
  {
    name: "General 1 día", priceUsd: "18", days: 1, cupo: null, esVip: false, entregaKit: null, bonos: 0, color: "#38bdf8", sortOrder: 1,
    perks: "Acceso por un día\nLevel Pass incluido",
  },
  {
    name: "General 2 días", priceUsd: "25", days: 2, cupo: null, esVip: false, entregaKit: null, bonos: 0, color: "#a78bfa", sortOrder: 2,
    perks: "Acceso a los dos días\nLevel Pass incluido",
  },
  {
    name: "VIP 2 días", priceUsd: "99", days: 2, cupo: 45, esVip: true, entregaKit: null, bonos: 0, color: "#fbbf24", sortOrder: 3,
    perks: "Acceso a los dos días\nLevel Pass incluido\nMesa en zona VIP con servicio a la mesa\nIngreso 1 hora antes de la apertura\nZona exclusiva de fotos con los cosplayers internacionales invitados\nParticipación directa en el sorteo de la pieza a tamaño real (día 2)",
  },
  {
    name: "Isekai FanBox", priceUsd: "79", days: 2, cupo: 100, esVip: false, entregaKit: "Caja FanBox + tote bag oficial", bonos: 3, color: "#e5007d", sortOrder: 4,
    perks: "Caja coleccionable con entrada general para los dos días\nLevel Pass incluido\nTote bag oficial del evento\n3 cupones de descuento en tiendas aliadas\nObsequio sorpresa: desde un llavero hasta una figura coleccionable (cada caja es distinta)",
  },
] as const;

/** El evento oficial */
export const EVENTO_2027 = { name: "Isekai World Fest 2027", startDate: "2027-08-14", endDate: "2027-08-15", location: "Maracaibo" };

/** Qué se borraría al reiniciar (para mostrarlo antes de confirmar) */
export async function conteoReinicio() {
  const db = await getDb();
  if (!db) return { eventos: 0, boletos: 0, vendidos: 0, tipos: 0, actividades: 0, misionesTienda: 0 };
  const n = async (q: ReturnType<typeof sql>) => Number(((await db.execute(q)) as any)?.[0]?.[0]?.n ?? 0);
  return {
    eventos: await n(sql`SELECT COUNT(*) AS n FROM events`),
    boletos: await n(sql`SELECT COUNT(*) AS n FROM eventTickets`),
    vendidos: await n(sql`SELECT COUNT(*) AS n FROM eventTickets WHERE status = 'sold'`),
    tipos: await n(sql`SELECT COUNT(*) AS n FROM ticketTypes`),
    actividades: await n(sql`SELECT COUNT(*) AS n FROM levelActivities WHERE storeId IS NULL`),
    misionesTienda: await n(sql`SELECT COUNT(*) AS n FROM levelActivities WHERE storeId IS NOT NULL`),
  };
}

/**
 * Borra TODOS los eventos con sus boletos, ventas, ingresos y experiencia, y
 * deja uno solo: el Isekai World Fest 2027 con sus cuatro boletos.
 * Se conservan las tiendas, el equipo y las misiones que ya escribieron las
 * tiendas con stand (pasan al evento nuevo).
 */
export async function reiniciarCon2027() {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  const antes = await conteoReinicio();
  for (const t of ["levelRankUps", "levelGrants", "levelProgress", "ticketCheckins", "ticketCanjes", "eventTickets", "ticketTypes"]) {
    await db.execute(sql.raw(`DELETE FROM \`${t}\``));
  }
  await db.execute(sql`DELETE FROM levelActivities WHERE storeId IS NULL`);
  await db.execute(sql`DELETE FROM events`);
  await db.execute(sql`INSERT INTO events (name, startDate, endDate, location, active) VALUES (${EVENTO_2027.name}, ${EVENTO_2027.startDate + " 12:00:00"}, ${EVENTO_2027.endDate + " 12:00:00"}, ${EVENTO_2027.location}, true)`);
  const [[ev]] = await db.execute(sql`SELECT id FROM events ORDER BY id DESC LIMIT 1`) as unknown as [[{ id: number }]];
  await db.execute(sql`UPDATE levelActivities SET eventId = ${ev.id} WHERE storeId IS NOT NULL`);
  await cargarPlantilla2027(ev.id);
  return { ok: true, eventId: ev.id, borrado: antes };
}

/**
 * Carga los cuatro tipos en el evento. Si ya existe uno con el mismo nombre
 * se actualiza (no se duplica), para poder volver a tocarlo sin miedo.
 */
export async function cargarPlantilla2027(eventId: number) {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  const existentes = await db.select().from(ticketTypes).where(eq(ticketTypes.eventId, eventId));
  let creados = 0, actualizados = 0;
  for (const t of PLANTILLA_2027) {
    const ya = existentes.find(e => e.name.trim().toLowerCase() === t.name.toLowerCase());
    const datos = { ...t, active: true };
    if (ya) {
      await (await import("./tickets")).editarTipo(ya.id, datos);
      actualizados++;
    } else {
      await db.insert(ticketTypes).values({ eventId, ...datos } as any);
      creados++;
    }
  }
  return { creados, actualizados };
}

/** Cuántos boletos de cada tipo ya se vendieron (los anulados no cuentan) */
export async function vendidosPorTipo(eventId: number): Promise<Record<number, number>> {
  const db = await getDb();
  if (!db) return {};
  const filas = await db.select({ tipo: eventTickets.ticketTypeId, n: sql<number>`COUNT(*)` })
    .from(eventTickets)
    .where(and(eq(eventTickets.eventId, eventId), eq(eventTickets.status, "sold")))
    .groupBy(eventTickets.ticketTypeId);
  return Object.fromEntries(filas.filter(f => f.tipo != null).map(f => [f.tipo as number, Number(f.n)]));
}

/** Estado de los beneficios de un boleto: kit entregado y bonos usados */
export async function beneficiosDe(ticketId: number, tipo?: { entregaKit: string | null; bonos: number } | null) {
  const db = await getDb();
  if (!db) return { kitEntregado: null as Date | null, bonosUsados: 0, bonosTotales: tipo?.bonos ?? 0, canjes: [] as { tienda: string | null; fecha: Date }[] };
  const canjes = await db.select().from(ticketCanjes).where(eq(ticketCanjes.ticketId, ticketId)).catch(() => []);
  const bonos = canjes.filter(c => c.tipo === "bono");
  const kit = canjes.find(c => c.tipo === "kit");
  const ids = Array.from(new Set(bonos.map(b => b.storeId).filter(Boolean))) as number[];
  const tiendas = ids.length ? await db.select({ id: stores.id, name: stores.name }).from(stores).where(inArray(stores.id, ids)) : [];
  return {
    kitEntregado: kit?.creadoEn ?? null,
    bonosUsados: bonos.length,
    bonosTotales: tipo?.bonos ?? 0,
    canjes: bonos.map(b => ({ tienda: tiendas.find(t => t.id === b.storeId)?.name ?? null, fecha: b.creadoEn })),
  };
}

/**
 * Canjear un bono y entregar el kit van con los mismos candados que corregir, anular y
 * deshacer (tipo → boleto, en tickets.ts): lo que se decide es sobre el boleto como está en
 * ese momento, no como estaba al escanearlo, y vale entre servidores.
 */
function exigirVendido(t: { status: string }) {
  if (t.status !== "sold") throw new Error(t.status === "void" ? "Ese boleto fue anulado" : "Ese boleto no fue vendido");
}

/** Canjea un bono de consumo del boleto en una tienda aliada */
export async function canjearBono(boleto: { id: number }, userId: number, storeId?: number) {
  const { conBoletoBloqueado } = await import("./tickets");
  return conBoletoBloqueado(boleto.id, {}, async (tx, { t, tipos: [tipo] }) => {
    exigirVendido(t);
    if (!tipo?.bonos) throw new Error(`El boleto ${t.code} (${tipo?.name ?? "sin tipo"}) no trae bonos de consumo`);
    const usados = (await tx.select({ id: ticketCanjes.id }).from(ticketCanjes)
      .where(and(eq(ticketCanjes.ticketId, t.id), eq(ticketCanjes.tipo, "bono")))).length;
    if (usados >= tipo.bonos) throw new Error(`Ya usó sus ${tipo.bonos} bonos`);
    await tx.insert(ticketCanjes).values({ ticketId: t.id, tipo: "bono", storeId: storeId ?? null, userId });
    return { ok: true, codigo: t.code, nombre: `${t.buyerName ?? ""} ${t.buyerLastName ?? ""}`.trim(), usados: usados + 1, total: tipo.bonos, quedan: tipo.bonos - usados - 1 };
  });
}

/** Marca que se le entregó el kit (la caja Fanbox). Repetirlo no entrega otro: dice cuándo fue */
export async function entregarKit(boleto: { id: number }, userId: number) {
  const { conBoletoBloqueado } = await import("./tickets");
  return conBoletoBloqueado(boleto.id, {}, async (tx, { t, tipos: [tipo] }) => {
    exigirVendido(t);
    if (!tipo?.entregaKit) throw new Error("Este boleto no trae nada que entregar");
    const [ya] = await tx.select().from(ticketCanjes).where(and(eq(ticketCanjes.ticketId, t.id), eq(ticketCanjes.tipo, "kit"))).orderBy(ticketCanjes.id).limit(1);
    if (ya) return { ok: false as const, yaEntregado: ya.creadoEn, kit: tipo.entregaKit };
    await tx.insert(ticketCanjes).values({ ticketId: t.id, tipo: "kit", userId });
    return { ok: true as const, kit: tipo.entregaKit };
  });
}

/** Participantes del sorteo: todos los boletos VIP vendidos */
export async function participantesSorteo(eventId: number) {
  const db = await getDb();
  if (!db) return [];
  const vip = await db.select({ id: ticketTypes.id }).from(ticketTypes).where(and(eq(ticketTypes.eventId, eventId), eq(ticketTypes.esVip, true)));
  if (!vip.length) return [];
  const filas = await db.select().from(eventTickets)
    .where(and(eq(eventTickets.eventId, eventId), eq(eventTickets.status, "sold"), inArray(eventTickets.ticketTypeId, vip.map(v => v.id))));
  return filas.map(t => ({ id: t.id, codigo: t.code, nombre: `${t.buyerName ?? ""} ${t.buyerLastName ?? ""}`.trim(), telefono: t.buyerPhone, correo: t.buyerEmail }));
}
