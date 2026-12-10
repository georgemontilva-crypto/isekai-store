import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";

/**
 * Portal de marcas: beneficios propuestos, aprobados y validados en el stand.
 * Con base de datos solo corre si existe TEST_DATABASE_URL (NUNCA la de producción).
 */
vi.mock("./_core/notification", async importar => ({ ...(await importar<typeof import("./_core/notification")>()), sendEmail: vi.fn(async () => true) }));

describe("QR de beneficios del Guild", () => {
  it("vale unos segundos, no se puede falsificar y una captura vieja no sirve", async () => {
    const m = await import("./marcas");
    const t0 = 1_800_000_000_000;
    const { codigo } = m.qrBeneficios(42, t0);
    expect(m.leerQrBeneficios(codigo, t0)).toEqual({ cosplayerId: 42 });
    expect(m.leerQrBeneficios(codigo, t0 + 60_000)).toEqual({ cosplayerId: 42 });
    expect(m.leerQrBeneficios(codigo, t0 + 5 * 60_000)).toMatchObject({ error: expect.stringMatching(/venció/) });
    // Cambiar el número de cosplayer rompe la firma
    expect(m.leerQrBeneficios(codigo.replace("IWG-42-", "IWG-43-"), t0)).toMatchObject({ error: expect.stringMatching(/no es válido/) });
    expect(m.leerQrBeneficios("IW-ABC123", t0)).toBeNull();
  });

  it("del carnet se saca el código secreto, con el enlace o solo el código", async () => {
    const m = await import("./marcas");
    const s = "AbCdEfGhIjKlMnOpQrStUv_-";
    expect(m.secretoDeCarnet(`https://www.isekaiworld.co/carnet/${s}`)).toBe(s);
    expect(m.secretoDeCarnet(`http://localhost:3000/carnet/${s}?x=1`)).toBe(s);
    expect(m.secretoDeCarnet(s)).toBe(s);
    expect(m.secretoDeCarnet("IW-FAN001")).toBeNull();
    expect(m.secretoDeCarnet("https://www.isekaiworld.co/carnet/corto")).toBeNull();
  });
});

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;

describe.skipIf(!URL_PRUEBAS)("portal de marcas (base de datos real)", () => {
  let db: any; let m: typeof import("./marcas"); let p: typeof import("./patrocinantes");
  const marca = `mk${Date.now()}`;
  const correo = `${marca}@marca.test`;
  let marcaId = 0, cosplayerId = 0, otroId = 0, eventId = 0, ticketCode = "";
  const sel = async (q: any) => ((await db.execute(q)) as any)[0];

  beforeAll(async () => {
    process.env.DATABASE_URL = URL_PRUEBAS;
    m = await import("./marcas"); p = await import("./patrocinantes");
    db = await (await import("./db")).getDb();
    await p.asegurarColumnasPatrocinantes();
    await m.asegurarTablasMarcas();
    ({ id: marcaId } = await p.guardar({ nombre: `Marca ${marca}`, imagenUrl: "https://x.test/b.png", correoContacto: correo.toUpperCase(), beneficio: "Del panel" }));
    await db.execute(sql`INSERT INTO cosplayers (applicationId, artisticName, tier, username, referralCode, isActive) VALUES (0, ${`Kira ${marca}`}, 'bronce', ${marca}, ${marca.toUpperCase()}, 1)`);
    cosplayerId = (await sel(sql`SELECT id FROM cosplayers WHERE username = ${marca}`))[0].id;
    await db.execute(sql`INSERT INTO cosplayers (applicationId, artisticName, tier, username, referralCode, isActive) VALUES (0, ${`Otro ${marca}`}, 'bronce', ${`o${marca}`}, ${`O${marca.toUpperCase()}`}, 1)`);
    otroId = (await sel(sql`SELECT id FROM cosplayers WHERE username = ${`o${marca}`}`))[0].id;
    await db.execute(sql`INSERT INTO events (name, startDate, endDate, active, createdAt) VALUES (${marca}, UTC_DATE(), UTC_DATE(), 0, NOW())`);
    eventId = (await sel(sql`SELECT id FROM events WHERE name = ${marca}`))[0].id;
    ticketCode = `T${marca.slice(-7)}`;
    await db.execute(sql`INSERT INTO eventTickets (eventId, token, code, status, buyerName, buyerLastName, createdAt) VALUES (${eventId}, ${`${marca}tokentokentokentok`}, ${ticketCode}, 'sold', 'Ana', 'Pérez', NOW())`);
  });

  afterAll(async () => {
    if (!db) return;
    await db.execute(sql`DELETE FROM marcaCanjes WHERE patrocinanteId = ${marcaId}`);
    await db.execute(sql`DELETE FROM marcaBeneficios WHERE patrocinanteId = ${marcaId}`);
    await db.execute(sql`DELETE FROM patrocinantes WHERE id = ${marcaId}`);
    await db.execute(sql`DELETE FROM cosplayers WHERE id IN (${cosplayerId}, ${otroId})`);
    await db.execute(sql`DELETE FROM eventTickets WHERE eventId = ${eventId}`);
    await db.execute(sql`DELETE FROM events WHERE id = ${eventId}`);
  });

  it("el correo de contacto (en cualquier mayúscula) identifica a la marca", async () => {
    expect((await m.marcasDeCorreo(` ${correo.toUpperCase()} `)).map(x => x.id)).toEqual([marcaId]);
  });

  it("un beneficio propuesto no se publica hasta aprobarlo, y se valida con el carnet y el QR del teléfono", async () => {
    const { url: carnet } = await m.carnetDe(cosplayerId);
    expect((await m.carnetDe(cosplayerId)).url).toBe(carnet); // siempre el mismo carnet
    const { url: carnetOtro } = await m.carnetDe(otroId);
    await m.proponerBeneficio(marcaId, "guild", "  20%   en   todo  ");
    expect(await m.beneficiosParaGuild()).not.toContainEqual(expect.objectContaining({ id: marcaId }));
    await expect(m.validarCanje(marcaId, m.qrBeneficios(cosplayerId).codigo, null, carnet)).rejects.toThrow(/no está activo/);
    await expect(m.activarBeneficio(marcaId, "guild", true)).rejects.toThrow(/no está aprobado/);

    const [pend] = (await m.beneficiosPendientes()).filter(b => b.patrocinanteId === marcaId);
    expect(pend).toMatchObject({ publico: "guild", propuesta: "20% en todo" });
    // Aprobar dos veces: la segunda no hace nada
    const r = await Promise.allSettled([m.aprobarBeneficio(pend.id), m.aprobarBeneficio(pend.id)]);
    expect(r.filter(x => x.status === "fulfilled")).toHaveLength(1);
    expect(await m.beneficiosParaGuild()).toContainEqual(expect.objectContaining({ id: marcaId, beneficio: "20% en todo" }));

    // Doble verificación: sin carnet, con el carnet de otro o con el carnet solo, no
    await expect(m.validarCanje(marcaId, m.qrBeneficios(cosplayerId).codigo, null)).rejects.toThrow(/Primero escanea el carnet/);
    await expect(m.validarCanje(marcaId, m.qrBeneficios(cosplayerId).codigo, null, carnetOtro)).rejects.toThrow(/cosplayers distintos/);
    await expect(m.validarCanje(marcaId, carnet, null)).rejects.toThrow(/Ahora escanea el QR/);
    await expect(m.leerCarnetEnStand(marcaId, carnet)).resolves.toMatchObject({ nombre: `Kira ${marca}` });

    const canje = await m.validarCanje(marcaId, m.qrBeneficios(cosplayerId).codigo, null, carnet);
    expect(canje).toMatchObject({ publico: "guild", nombre: `Kira ${marca}`, beneficio: "20% en todo" });
    await expect(m.validarCanje(marcaId, m.qrBeneficios(cosplayerId).codigo, null, carnet)).rejects.toThrow(/ya usó este beneficio hoy/);
    await expect(m.leerCarnetEnStand(marcaId, carnet)).rejects.toThrow(/ya usó este beneficio hoy/);

    // De baja: su carnet deja de servir. Regenerado: el impreso viejo tampoco
    await db.execute(sql`UPDATE cosplayers SET isActive = 0 WHERE id = ${otroId}`);
    await expect(m.leerCarnetEnStand(marcaId, carnetOtro)).rejects.toThrow(/dado de baja/);
    expect(await m.buscarCarnet(carnetOtro)).toMatchObject({ activo: false });
    await db.execute(sql`UPDATE cosplayers SET isActive = 1 WHERE id = ${otroId}`);
    const { url: nuevo } = await m.regenerarCarnet(otroId);
    expect(nuevo).not.toBe(carnetOtro);
    await expect(m.leerCarnetEnStand(marcaId, carnetOtro)).rejects.toThrow(/no es válido/);
    await expect(m.leerCarnetEnStand(marcaId, nuevo)).resolves.toMatchObject({ nombre: `Otro ${marca}` });

    // Pausado: no se ve ni se valida
    await m.activarBeneficio(marcaId, "guild", false);
    expect(await m.beneficiosParaGuild()).not.toContainEqual(expect.objectContaining({ id: marcaId }));
  });

  it("cambiar un beneficio aprobado deja el vigente hasta aprobar el nuevo; rechazar guarda el motivo", async () => {
    await m.activarBeneficio(marcaId, "guild", true);
    await m.proponerBeneficio(marcaId, "guild", "50% en todo");
    expect(await m.beneficiosParaGuild()).toContainEqual(expect.objectContaining({ id: marcaId, beneficio: "20% en todo" }));
    const [pend] = (await m.beneficiosPendientes()).filter(b => b.patrocinanteId === marcaId);
    expect(pend.vigente).toBe("20% en todo");
    await m.rechazarBeneficio(pend.id, "Es demasiado alto para este evento");
    const panel = await m.panelDeMarca(marcaId);
    expect(panel!.beneficios.guild).toMatchObject({ texto: "20% en todo", estado: "rechazado", motivo: "Es demasiado alto para este evento", activo: true });
  });

  it("el boleto del Level Pass: sin portal vale el beneficio del panel; con portal, el aprobado", async () => {
    const r = await m.validarCanje(marcaId, `https://www.isekaiworld.co/vender/${marca}tokentokentokentok`, null);
    expect(r).toMatchObject({ publico: "pass", beneficio: "Del panel", nombre: "Ana P." });
    expect((await p.listarPublicos()).find(x => x.id === marcaId)?.beneficio).toBe("Del panel");

    await m.proponerBeneficio(marcaId, "pass", "Llavero gratis");
    const [pend] = (await m.beneficiosPendientes()).filter(b => b.patrocinanteId === marcaId && b.publico === "pass");
    await m.aprobarBeneficio(pend.id);
    expect((await p.listarPublicos()).find(x => x.id === marcaId)?.beneficio).toBe("Llavero gratis");
    await m.activarBeneficio(marcaId, "pass", false);
    expect((await p.listarPublicos()).find(x => x.id === marcaId)?.beneficio).toBeNull();
  });

  it("solo la marca dueña o un administrador entran a su portal", async () => {
    const { appRouter } = await import("./routers");
    const caller = (user: any) => appRouter.createCaller({ req: { headers: {}, socket: {} } as any, res: { cookie() {}, clearCookie() {}, setHeader() {} } as any, user } as any);
    const duena = caller({ id: 999001, role: "user", email: correo, openId: "x" });
    expect((await duena.marca.yo()).panel?.marca.id).toBe(marcaId);
    const otra = caller({ id: 999002, role: "user", email: "otra@persona.test", openId: "y" });
    expect((await otra.marca.yo()).panel).toBeNull();
    await expect(otra.marca.proponer({ marcaId, publico: "guild", texto: "Algo gratis" })).rejects.toThrow(/no está a tu nombre/);
    await expect(otra.marca.validar({ marcaId, codigo: "IW-XXXX" })).rejects.toThrow(/no está a tu nombre/);
  });
});
