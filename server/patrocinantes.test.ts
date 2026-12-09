import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { enlaceDeRed } from "./patrocinantes";

describe("redes de una marca", () => {
  it("acepta @usuario, usuario o enlace, y guarda el enlace completo", () => {
    expect(enlaceDeRed("instagram", "@isekai.world")).toBe("https://instagram.com/isekai.world");
    expect(enlaceDeRed("tiktok", "isekaiworld")).toBe("https://tiktok.com/@isekaiworld");
    expect(enlaceDeRed("youtube", "@Canal")).toBe("https://youtube.com/@Canal");
    expect(enlaceDeRed("x", "https://x.com/marca")).toBe("https://x.com/marca");
    expect(enlaceDeRed("facebook", "http://facebook.com/marca")).toBe("https://facebook.com/marca");
    expect(enlaceDeRed("instagram", "")).toBeNull();
  });
  it("el WhatsApp venezolano pasa a wa.me con el 58", () => {
    expect(enlaceDeRed("whatsapp", "0414-123 4567")).toBe("https://wa.me/584141234567");
    expect(enlaceDeRed("whatsapp", "+58 414 1234567")).toBe("https://wa.me/584141234567");
    expect(() => enlaceDeRed("whatsapp", "123")).toThrow(/WhatsApp/);
  });
});

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;

describe.skipIf(!URL_PRUEBAS)("perfil de marca (base de datos real)", () => {
  let db: any; let p: typeof import("./patrocinantes"); let t: typeof import("../drizzle/schema");
  let id = 0;
  beforeAll(async () => {
    process.env.DATABASE_URL = URL_PRUEBAS;
    p = await import("./patrocinantes"); t = await import("../drizzle/schema");
    db = await (await import("./db")).getDb();
    await p.asegurarColumnasPatrocinantes();
    ({ id } = await p.guardar({ nombre: `Marca ${Date.now()}`, imagenUrl: "https://x.test/b.png", instagram: "@marca", beneficio: "10% con tu Level Pass", descripcion: "Hola" }));
  });
  afterAll(async () => { if (id) await db.delete(t.patrocinantes).where(eq(t.patrocinantes.id, id)); });

  it("ocultarla desde la lista no borra su perfil, y editar no la vuelve a mostrar", async () => {
    const [antes] = await db.select().from(t.patrocinantes).where(eq(t.patrocinantes.id, id));
    // Lo que manda la lista al ocultar: solo lo básico
    await p.guardar({ id, nombre: antes.nombre, imagenUrl: antes.imagenUrl, enlace: null, activo: false });
    let [r] = await db.select().from(t.patrocinantes).where(eq(t.patrocinantes.id, id));
    expect(r.activo).toBe(false);
    expect(r.instagram).toBe("https://instagram.com/marca");
    expect(r.beneficio).toBe("10% con tu Level Pass");
    // Editar sin «activo» la deja oculta
    await p.guardar({ id, nombre: antes.nombre, imagenUrl: antes.imagenUrl, descripcion: "Nueva" });
    [r] = await db.select().from(t.patrocinantes).where(eq(t.patrocinantes.id, id));
    expect(r.activo).toBe(false);
    expect(r.descripcion).toBe("Nueva");
    expect((await p.listarPublicos()).some(x => x.id === id)).toBe(false);
  });

  it("la lista pública trae el perfil completo", async () => {
    await p.guardar({ id, nombre: "Marca visible", imagenUrl: "https://x.test/b.png", activo: true, ubicacion: "Stand 12", whatsapp: "04141234567" });
    const m = (await p.listarPublicos()).find(x => x.id === id)!;
    expect(m).toMatchObject({ nombre: "Marca visible", ubicacion: "Stand 12", whatsapp: "https://wa.me/584141234567", instagram: "https://instagram.com/marca", descripcion: "Nueva" });
  });
});
