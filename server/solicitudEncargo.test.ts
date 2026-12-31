import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";

vi.mock("./_core/notification", async importar => ({ ...(await importar<typeof import("./_core/notification")>()), sendEmail: vi.fn(async () => true), notifyOwner: vi.fn(async () => true), notifyQuoteReady: vi.fn(async () => true) }));

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;
describe.skipIf(!URL_PRUEBAS)("solicitud de encargo desde la tienda", () => {
  let db: any; let e: typeof import("./encargos");
  const m = `sol${Date.now()}`;
  const filas = async (q: any) => ((await db.execute(q)) as any)[0];
  const base = { nombre: "Ana Prueba", telefono: "04141234567", titulo: `Casco ${m}`, detalles: "Talla adulto" };
  beforeAll(async () => {
    process.env.DATABASE_URL = URL_PRUEBAS;
    e = await import("./encargos");
    db = await (await import("./db")).getDb();
    await e.asegurarColumnasEncargos();
    await (await import("./cobros.fixture")).abrirCobrosDePrueba();
  });
  afterAll(async () => {
    if (!db) return;
    const ids = (await filas(sql`SELECT id FROM orders WHERE notes LIKE ${`%${m}%`}`)).map((f: any) => f.id);
    if (ids.length) {
      for (const t of ["orderPayments", "orderItems"]) await db.execute(sql`DELETE FROM ${sql.raw(t)} WHERE orderId IN (${sql.join(ids, sql`, `)})`);
      await db.execute(sql`DELETE FROM orders WHERE id IN (${sql.join(ids, sql`, `)})`);
    }
    await db.execute(sql`DELETE FROM quotes WHERE title LIKE ${`%${m}%`}`);
    await db.execute(sql`DELETE FROM authTokens WHERE email LIKE ${`%${m}%`}`);
    await db.execute(sql`DELETE FROM users WHERE email LIKE ${`%${m}%`}`);
  });

  it("sin cuenta y sin aceptar no se guarda nada", async () => {
    await expect(e.solicitarEncargo({ ...base, correo: `ana@${m}.test`, acepta: false }, null, "https://tienda.test")).rejects.toThrow(/crear tu cuenta/);
    expect(await filas(sql`SELECT id FROM users WHERE email = ${`ana@${m}.test`}`)).toHaveLength(0);
  });

  it("al aceptar se crea la cuenta (sin abrir sesión) y llega como solicitud sin precio", async () => {
    const { resumenPendientesPedidos } = await import("./db");
    const antes = await resumenPendientesPedidos();
    const r = await e.solicitarEncargo({ ...base, correo: `Ana@${m}.test`, acepta: true }, null, "https://tienda.test");
    expect(r).toMatchObject({ cuentaNueva: true, cuentaExistente: false });
    const [u] = await filas(sql`SELECT openId, loginMethod, role FROM users WHERE email = ${`ana@${m}.test`}`);
    expect(u).toMatchObject({ openId: `magic:ana@${m}.test`, role: "user" });
    expect(await filas(sql`SELECT token FROM authTokens WHERE email = ${`ana@${m}.test`}`)).toHaveLength(1); // enlace para entrar
    const x = (await e.listarEncargos()).find((q: any) => q.title === `Casco ${m}`)!;
    expect(x).toMatchObject({ etapa: "solicitud", origen: "web", status: "draft", total: 0, customerEmail: `ana@${m}.test` });
    expect((await resumenPendientesPedidos()).solicitudes - antes.solicitudes).toBe(1);
  });

  it("si ya tiene cuenta con ese correo no se crea otra", async () => {
    const r = await e.solicitarEncargo({ ...base, titulo: `Espada ${m}`, correo: `ana@${m}.test`, acepta: false }, null, "https://tienda.test");
    expect(r).toMatchObject({ cuentaNueva: false, cuentaExistente: true });
    expect(await filas(sql`SELECT id FROM users WHERE email = ${`ana@${m}.test`}`)).toHaveLength(1);
  });

  it("una foto que no es imagen se rechaza", async () => {
    await expect(e.solicitarEncargo({ ...base, titulo: `Foto ${m}`, correo: `ana@${m}.test`, acepta: true, fotos: [{ tipo: "image/png", base64: Buffer.from("<script>").toString("base64") }] }, null, "https://tienda.test")).rejects.toThrow(/no es una imagen/);
  });

  it("el equipo le pone precio: pasa a por cobrar con su inicial y el cliente lo ve en su cuenta", async () => {
    const x = (await e.listarEncargos()).find((q: any) => q.title === `Casco ${m}`)!;
    const r = await e.ponerPrecioSolicitud(x.id, { total: 80, inicialPct: 50, entregaEstimada: "2026-12-30", avisar: true });
    expect(r.avisado).toBe(true);
    const y = (await e.listarEncargos()).find((q: any) => q.id === x.id)!;
    expect(y).toMatchObject({ etapa: "por_cobrar", status: "sent", total: 80, entrega: "2026-12-30" });
    expect(Number(y.depositAmount)).toBe(40);
    await expect(e.ponerPrecioSolicitud(x.id, { total: 90 })).rejects.toThrow(/ya tiene precio/);
    const mios = await e.misEncargos(`ANA@${m}.test`);
    expect(mios.find(q => q.titulo === `Casco ${m}`)).toMatchObject({ etapa: "por_cobrar", total: 80, token: y.token });
    expect(mios.find(q => q.titulo === `Espada ${m}`)).toMatchObject({ etapa: "solicitud", token: null }); // sin precio no hay enlace de pago
    // y se cobra como cualquier encargo
    const p = await e.registrarPagoEncargo(x.id, { clave: `${m}-pago`, monto: 40, metodo: "pago_movil" });
    expect(p).toMatchObject({ pagado: 40, saldo: 40 });
  });
});
