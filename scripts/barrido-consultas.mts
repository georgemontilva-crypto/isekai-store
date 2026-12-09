/**
 * Barrido de consultas: llama, como administrador, a TODAS las consultas de
 * lectura de la API que no piden datos y avisa de las que fallan. Sirve para
 * detectar de un golpe una pantalla del panel que dejó de cargar tras un cambio.
 *
 * Úsalo contra una base de PRUEBAS (crea un usuario administrador «dev-admin»):
 *   DATABASE_URL=mysql://… JWT_SECRET=… pnpm exec tsx scripts/barrido-consultas.mts
 */
const { appRouter } = await import("../server/routers");
const dbm = await import("../server/db");
const { sql } = await import("drizzle-orm");
const db = await dbm.getDb();
await db.execute(sql`INSERT IGNORE INTO users (openId,name,email,loginMethod,role) VALUES ('dev-admin','Admin Dev','admin@test.local','magic','admin')`);
const [rows]: any = await db.execute(sql`SELECT * FROM users WHERE openId='dev-admin'`);
const user = rows[0];
const req: any = { headers: { host: "localhost:3000", cookie: "" }, ip: "127.0.0.1", socket: { remoteAddress: "127.0.0.1" }, protocol: "http", get: () => "" };
const res: any = { cookie() {}, clearCookie() {}, setHeader() {} };
const caller: any = appRouter.createCaller({ req, res, user });
const procs = (appRouter as any)._def.procedures as Record<string, any>;
const out: Record<string, string[]> = { ok: [], needsInput: [], error: [] };
for (const [name, p] of Object.entries(procs)) {
  if (p._def.type !== "query") continue;
  const fn = name.split(".").reduce((o, k) => o[k], caller);
  try { await fn(undefined); out.ok.push(name); }
  catch (e: any) {
    if (e?.code === "BAD_REQUEST") out.needsInput.push(name);
    else out.error.push(`${name} :: ${e?.code ?? ""} :: ${String(e?.cause?.sqlMessage ?? e?.cause?.message ?? e?.message).slice(0, 260)}`);
  }
}
console.log(`QUERIES ok=${out.ok.length} necesitanDatos=${out.needsInput.length} error=${out.error.length}`);
console.log(out.error.join("\n"));
console.log("NEEDS:", out.needsInput.join(", "));
process.exit(0);
