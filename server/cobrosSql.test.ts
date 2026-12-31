/** Las consultas de scripts/cobros: que no digan «0» cuando algo está mal, y que no abran nada en ese caso */
import fs from "fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { COMPROBACIONES, DE_SIEMPRE, NUEVAS } from "./cobrosReglas";
import { revisarCobros } from "./cobrosEsquema";
import { ORDERS_PUBLICADO } from "./cobros.fixture";
import { CONSULTAS } from "../scripts/cobros/generar";

const DIR = "scripts/cobros/", leer = (f: string) => fs.readFileSync(DIR + f, "utf8");
describe("archivos", () => {
  it("son los que salen de las reglas que usa la web", () => { for (const [f, t] of Object.entries(CONSULTAS)) expect(leer(f), `${f}: npx tsx scripts/cobros/generar.ts`).toBe(t); });
  it("las de solo lectura solo leen; las demás solo tocan la fila de control; solo una crea tablas", () => {
    for (const f of fs.readdirSync(DIR).filter(x => x.endsWith(".sql"))) {
      const q = leer(f).replace(/^--.*$/gm, ""), cambia = q.match(/\b(INSERT|UPDATE|DELETE|REPLACE|TRUNCATE|DROP|ALTER|CREATE|RENAME|GRANT|LOAD)\b\s+(\w+\s+)?\w+/gi)?.map(x => x.replace(/\s+/g, " ")).filter(x => !/^UPDATE CURRENT/i.test(x)) ?? [];
      if (/solo-lectura/.test(f)) { expect(cambia, f).toEqual([]); expect(q).toMatch(/READ ONLY/); }
      else if (f === "1-tablas.sql") expect(cambia.map(x => x.split(" ").slice(0, 2).join(" ")).sort()).toEqual(["CREATE TABLE", "CREATE TABLE", "CREATE TABLE", "CREATE TABLE", "INSERT INTO"]);
      else expect(cambia.map(x => x.split(" ").slice(0, 2).join(" ")), f).toEqual(["UPDATE comisionesControl"]);
    }
  });
});

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;
/** Una base aparte, con las mismas tablas vacías: aquí se rompe todo sin tocar la de las demás pruebas */
describe.skipIf(!URL_PRUEBAS)("con la base rota a propósito", () => {
  let con: mysql.Connection, ex: any; const ddl = new Map<string, string>(), url = new URL(URL_PRUEBAS ?? "mysql://x/x"), origen = url.pathname.slice(1), D = `${origen.replace(/_test$/, "")}_sql_test`;
  const q = async (s: string) => (await con.query(s))[0] as any, TODAS = { ...DE_SIEMPRE, ...NUEVAS };
  const reponer = async (...ts: string[]) => { for (const t of ts) { await q(`DROP TABLE IF EXISTS ${t}`); await q(`DROP VIEW IF EXISTS ${t}`); await q(ddl.get(t)!); } if (ts.includes("comisionesControl")) await q("INSERT INTO comisionesControl (id) VALUES (1)"); };
  /** Todas las filas que devuelve un archivo, en orden */
  const correr = async (f: string) => { const r = (await con.query(leer(f)))[0] as any[]; await q("SET SESSION TRANSACTION READ WRITE"); return r.filter(Array.isArray).flat() as any[]; };
  /** Números de las comprobaciones que fallan, y el total que se anuncia */
  const comprobar = async () => { const r = await correr("4-comprobar-solo-lectura.sql"), con1 = r.filter(x => /^\d+\. /.test(x.consulta)); expect(con1).toHaveLength(COMPROBACIONES.length); const mal = con1.filter(x => x.valor === null || Number(x.valor) !== 0).map(x => parseInt(x.consulta)), total = r.at(-1); expect([Number(total.valor), total.hechas]).toEqual([mal.length, `de ${COMPROBACIONES.length}`]); return mal; };
  beforeAll(async () => {
    con = await mysql.createConnection({ uri: URL_PRUEBAS!, multipleStatements: true }); ex = drizzle({ client: con }); await q("SET FOREIGN_KEY_CHECKS = 0");
    for (const t of [...Object.keys(DE_SIEMPRE), "cosplayCashWithdrawals"]) ddl.set(t, (await q(`SHOW CREATE TABLE ${t}`))[0]["Create Table"].split("\n").filter((x: string) => !/FOREIGN KEY/.test(x)).join("\n").replace(/,(\s*\n\))/, "$1"));
    for (const x of leer("1-tablas.sql").replace(/^--.*$/gm, "").split(";").map(x => x.trim()).filter(x => x.startsWith("CREATE"))) ddl.set(x.match(/TABLE (\w+)/)![1], x);
    await q(`DROP DATABASE IF EXISTS ${D}`); await q(`CREATE DATABASE ${D}`); await q(`USE ${D}`); await reponer(...ddl.keys());
    await q(ORDERS_PUBLICADO); ddl.set("orders", (await q("SHOW CREATE TABLE orders"))[0]["Create Table"]);   // se rompe a partir de lo que hay publicado
  });
  afterAll(async () => { if (!con) return; await q(`DROP DATABASE IF EXISTS ${D}`); await con.end(); });

  /** Cada requisito de cada columna, llave y tabla, roto uno por uno */
  const roturas: [string, string, string[]][] = [];
  for (const [t, x] of Object.entries(TODAS)) {
    roturas.push([`tabla ${t}`, t, [`DROP TABLE ${t}`]], [`tabla ${t}`, t, [`DROP TABLE ${t}`, `CREATE VIEW ${t} AS SELECT 1 AS id`]]);
    roturas.push([`tabla ${t}`, t, [`ALTER TABLE ${t} ENGINE = MyISAM`]]);
    for (const [c, regla, nulo] of x.columnas) {
      const inicial = regla.match(/COLUMN_DEFAULT = ('\w+')/)?.[1], n = `${nulo === "NO" ? "NOT NULL" : "NULL"}${inicial ? ` DEFAULT ${inicial}` : ""}`, largo = Number(regla.match(/>= (\d+) AND CHARACTER_SET/)?.[1] ?? 0), id = regla.includes("auto_increment"), en = regla.match(/COLUMN_TYPE = '(.+?)'(?: AND COL|$)/)?.[1].replace(/''/g, "'"), pone = (tipo: string) => [`ALTER TABLE ${t} MODIFY ${c} ${tipo}`];
      const mal: string[][] = [[`ALTER TABLE ${t} RENAME COLUMN ${c} TO ${c}_x`]];
      if (id) mal.push(pone("int NOT NULL"), pone("bigint NOT NULL AUTO_INCREMENT"), pone("int unsigned NOT NULL AUTO_INCREMENT"));
      else {
        const tipo = largo ? `varchar(${largo})` : regla.includes("mediumtext") ? "text" : regla.includes("NUMERIC_SCALE") ? "decimal(10,2)" : regla.includes("json") ? "json" : regla.includes("timestamp") ? "timestamp" : en ?? "int";
        const cola = /ascii_bin/.test(regla) ? " CHARACTER SET ascii COLLATE ascii_bin" : "", enLlavePrimaria = x.llaves.some(l => l.startsWith("PRIMARY") && l.slice(8).split(",").includes(c));
        if (nulo !== "*" && !enLlavePrimaria) mal.push(pone(`${tipo}${cola} ${nulo === "NO" ? "NULL" : "NOT NULL"}${tipo === "timestamp" ? " DEFAULT CURRENT_TIMESTAMP" : ""}`));
        if (inicial) for (const x of ["NULL", "NOT NULL", "NULL DEFAULT 'approved'", "NOT NULL DEFAULT 'verifying'"]) mal.push(pone(`${tipo} ${x}`));
        if (largo) mal.push(pone(`varchar(${largo - 1}) ${n}`), pone(`varchar(${largo}) CHARACTER SET latin1 ${n}`));
        else if (tipo === "text") mal.push(pone("varchar(100) NULL"));
        else if (tipo.startsWith("decimal")) mal.push(pone(`decimal(10,3) ${n}`), pone(`decimal(8,2) ${n}`), pone(`decimal(10,2) unsigned ${n}`), pone(`double ${n}`), pone(`int ${n}`));
        else if (tipo.startsWith("enum")) mal.push(pone(`${tipo.replace(/,'[^']+'\)$/, ")")} ${n}`), pone(`${tipo.replace(/\)$/, ",'otro')")} ${n}`), pone(`varchar(40) ${n}`));
        else if (cola) mal.push(pone(`${tipo} CHARACTER SET ascii COLLATE ascii_general_ci ${n}`), pone(`${tipo} CHARACTER SET utf8mb4 ${n}`), pone(`${tipo.replace(/\d+/, z => String(+z - 1))}${cola} ${n}`));
        else if (tipo === "json") mal.push(pone("text NULL")); else if (tipo === "timestamp") mal.push(pone("datetime NOT NULL DEFAULT CURRENT_TIMESTAMP")); else if (tipo === "tinyint") mal.push(pone("int NOT NULL"));
        else mal.push(pone(`bigint ${n}`), pone(`int unsigned ${n}`), pone(`varchar(20) ${n}`));
      }
      for (const m of mal) roturas.push([`columna ${t}.${c}`, t, m]);
    }
    for (const l of x.llaves) {
      const [clase, cs] = l.split(":"), auto = x.columnas.some(([c, r]) => c === cs && r.includes("auto_increment")), quitar = auto ? [`ALTER TABLE ${t} MODIFY ${cs} int NOT NULL, DROP PRIMARY KEY`] : [`ALTER TABLE ${t} DROP PRIMARY KEY`];
      if (clase === "PRIMARY") { roturas.push([`llave ${t}.${l}`, t, quitar], [`llave ${t}.${l}`, t, [...quitar, `ALTER TABLE ${t} ADD KEY sola (${cs})`]]); if (!cs.includes(",")) { const otra = (x.columnas.find(([c, , nl]) => c !== cs && nl === "NO") ?? x.columnas.find(([c, , nl]) => c !== cs && nl === "*"))![0]; roturas.push([`llave ${t}.${l}`, t, [...quitar, `ALTER TABLE ${t} ADD PRIMARY KEY (${cs}, ${otra})`]]); } }
      else { const drop = `DROP KEY ${"$K"}`; roturas.push([`llave ${t}.${l}`, t, [`ALTER TABLE ${t} ${drop}`]], [`llave ${t}.${l}`, t, [`ALTER TABLE ${t} ${drop}`, `ALTER TABLE ${t} ADD KEY sola (${cs})`]], [`llave ${t}.${l}`, t, [`ALTER TABLE ${t} ${drop}`, `ALTER TABLE ${t} ADD UNIQUE KEY dos (${cs}, ${x.columnas[0][0]})`]]); if (cs !== "paymentId") roturas.push([`llave ${t}.${l}`, t, [`ALTER TABLE ${t} ${drop}`, `ALTER TABLE ${t} ADD UNIQUE KEY parte (${cs}(8))`]], [`llave ${t}.${l}`, t, [`ALTER TABLE ${t} ${drop}`, `ALTER TABLE ${t} ADD UNIQUE KEY exp ((LOWER(${cs})))`]]); }
    }
  }
  it(`${roturas.length} roturas de tablas, columnas y llaves: la web se cierra y dice cuál, y al reponerla vuelve`, async () => {
    expect(await revisarCobros(ex)).toEqual({ estado: "cerrados", problemas: [] }); const fallos: string[] = [];
    for (const [que, t, pasos] of roturas) {
      const unica = que.match(/unica:(\w+)/)?.[1];
      if (t === "comisionesControl") await q("DELETE FROM comisionesControl");   // su fila tiene vacíos que no dejarían romper la columna
      for (const p of pasos) { const k = p.includes("$K") ? (await q(`SHOW INDEX FROM ${t} WHERE Column_name = '${unica}' AND Non_unique = 0`))[0].Key_name : ""; await q(p.replace("$K", k)); }
      const r = await revisarCobros(ex); if (r.estado !== "sin_preparar" || !r.problemas.includes(que)) fallos.push(`${que} · ${pasos.join("; ")} → ${r.estado}: ${r.problemas.join(", ")}`);
      await reponer(t);
    }
    expect(fallos).toEqual([]); expect(await revisarCobros(ex)).toEqual({ estado: "cerrados", problemas: [] });
  }, 240_000);
  it("las columnas de pedidos valen como están publicadas y también más anchas; el estado, con o sin vacío, siempre que nazca «pending»", async () => {
    const previa = async () => { for (const t of Object.keys(NUEVAS)) await q(`DROP TABLE IF EXISTS ${t}`); const r = Number((await correr("0-preflight-solo-lectura.sql")).find(x => /^A esquema/.test(x.consulta)).valor); await reponer(...Object.keys(NUEVAS)); return r; };
    const [p] = (await q("SELECT GROUP_CONCAT(CONCAT_WS(' ', COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COALESCE(COLUMN_DEFAULT, 'NULL'), COLLATION_NAME, EXTRA) ORDER BY COLUMN_NAME SEPARATOR '|') AS c FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'orders' AND COLUMN_NAME IN ('paymentStatus','paymentReference','receiptHolder','receiptUrl')"));
    expect(p.c.split("|").map((x: string) => x.trim())).toEqual(["paymentReference varchar(200) YES NULL utf8mb4_0900_ai_ci", "paymentStatus enum('pending','verifying','approved','rejected','partial') YES pending utf8mb4_0900_ai_ci", "receiptHolder varchar(200) YES NULL utf8mb4_0900_ai_ci", "receiptUrl varchar(500) YES NULL utf8mb4_0900_ai_ci"]);
    for (const x of [null, "MODIFY paymentStatus enum('pending','verifying','approved','rejected','partial') NOT NULL DEFAULT 'pending'", "MODIFY paymentReference varchar(256), MODIFY receiptHolder varchar(256), MODIFY receiptUrl text"]) { if (x) await q(`ALTER TABLE orders ${x}`); expect([x, await revisarCobros(ex), await previa()]).toEqual([x, { estado: "cerrados", problemas: [] }, 0]); await reponer("orders"); }
    for (const [x, que] of [["MODIFY receiptUrl varchar(499)", "receiptUrl"], ["MODIFY receiptUrl tinytext", "receiptUrl"], ["MODIFY paymentReference varchar(199)", "paymentReference"], ["MODIFY paymentStatus enum('pending','verifying','approved','rejected','partial')", "paymentStatus"], ["MODIFY paymentStatus enum('pending','verifying','approved','partial','rejected') DEFAULT 'pending'", "paymentStatus"]]) { await q(`ALTER TABLE orders ${x}`); expect([x, await revisarCobros(ex), await previa()]).toEqual([x, { estado: "sin_preparar", problemas: [`columna orders.${que}`] }, 1]); await reponer("orders"); }
  });
  it("sin modo estricto, con el control incoherente o sin base, también", async () => {
    const antes = (await q("SELECT @@SESSION.sql_mode AS m"))[0].m; await q("SET SESSION sql_mode = ''"); expect((await revisarCobros(ex)).problemas).toEqual(["modo estricto de MySQL"]); await q(`SET SESSION sql_mode = '${antes}'`);
    for (const x of ["DELETE FROM comisionesControl", "INSERT INTO comisionesControl (id) VALUES (2)", "UPDATE comisionesControl SET id = 5", "UPDATE comisionesControl SET cobros = 'abiertos'", "UPDATE comisionesControl SET modo = 'activa'", "UPDATE comisionesControl SET corteOrderId = 1", "UPDATE comisionesControl SET corteLedgerId = 1", "UPDATE comisionesControl SET corteOrderId = -1, corteLedgerId = 1"]) { await q(x); expect([x, (await revisarCobros(ex)).estado]).toEqual([x, "sin_preparar"]); expect(await comprobar(), x).toContain(2); expect((await correr("3-abrir-cobros.sql")).at(-1).resultado, x).not.toBe("ABIERTOS"); await reponer("comisionesControl"); }
    await expect(revisarCobros({ execute: async () => { throw new Error("caída"); } } as any)).rejects.toThrow();
  });
  it("la consulta previa: 0 con las tablas de hoy, y nombra lo que falta o está distinto", async () => {
    const nuevas = Object.keys(NUEVAS); for (const t of nuevas) await q(`DROP TABLE ${t}`); const a = async () => { const r = await correr("0-preflight-solo-lectura.sql"); return [Number(r.find(x => /^A esquema/.test(x.consulta)).valor), r.filter(x => x.consulta === "A detalle").map(x => x.problema)]; };
    expect(await a()).toEqual([0, []]); await q("ALTER TABLE orders DROP KEY orders_orderNumber_unique, MODIFY amountPaid double"); expect(await a()).toEqual([2, ["columna orders.amountPaid", "llave orders.unica:orderNumber"]]); await reponer("orders", ...nuevas);
    await expect(con.query("CREATE TABLE pagoClaves (x int)")).rejects.toThrow(/exists/);
  });

  // ── Las cuentas ──
  const venta = async (n: number, total = 100) => { const [cash, tick] = [7, 1200];
    await q(`INSERT INTO cosplayers (id, applicationId, artisticName, cashBalance, ticketBalance) VALUES (${n}, 0, 'c${n}', ${cash}, ${tick})`); await q(`INSERT INTO orders (id, orderNumber, customerName, customerEmail, subtotal, total, paymentStatus, amountPaid, referralCosplayerId) VALUES (${n}, 'ISK-a${n}', 'x', 'x@x.test', ${total}, ${total}, 'approved', ${total}, ${n})`);
    await q(`INSERT INTO orderPayments (id, orderId, amount, reference, receiptUrl, status) VALUES (${n * 10}, ${n}, 40, 'R 100${n}4567', NULL, 'approved'), (${n * 10 + 1}, ${n}, ${total - 40}, NULL, 'https://x.test/${n}.png', 'approved')`);
    await q(`INSERT INTO pagoClaves (clave, tipo, huella, orderId, paymentId) VALUES ('k${n}-1', 'revision', REPEAT('a', 64), ${n}, ${n * 10}), ('k${n}-2', 'cliente', REPEAT('b', 64), ${n}, ${n * 10 + 1})`); await q(`INSERT INTO comisionesPedido (orderId, orderNumber, cosplayerId, base, monto, tickets, estado) VALUES (${n}, 'ISK-a${n}', ${n}, ${total}, ${cash}, ${tick}, 'acreditada')`);
    await q(`INSERT INTO cosplayTicketLedger (id, cosplayerId, amount, cashAmount, type, ledgerType, description) VALUES (${n * 10}, ${n}, 0, ${cash}, 'earned', 'cash', 'Comisión por venta — Orden ISK-a${n}'), (${n * 10 + 1}, ${n}, ${tick}, 0, 'earned', 'tickets', 'Tickets por venta — Orden ISK-a${n}')`); };
  const montar = async () => { await reponer(...ddl.keys()); await q("UPDATE comisionesControl SET cobros = 'abiertos', corteOrderId = 0, corteLedgerId = 0"); await venta(1); await venta(2);
    await q("INSERT INTO comisionesPedido VALUES (3, 'ISK-a3', 1, 50, 5, 700, 'retenida', 'previa_al_corte', NOW())"); await q("INSERT INTO orders (id, orderNumber, customerName, customerEmail, subtotal, total, paymentStatus, amountPaid) VALUES (3, 'ISK-a3', 'x', 'x', 50, 50, 'pending', 0), (4, 'ISK-a4', 'x', 'x', 50, 50, 'partial', 20)");
    await q("INSERT INTO orderPayments (id, orderId, amount, reference, status) VALUES (40, 4, 20, 'zelle 0010014567', 'approved')"); await q("INSERT INTO pagoClaves (clave, tipo, huella, orderId, paymentId) VALUES ('k4', 'abono', REPEAT('c', 64), 4, 40)"); await q("INSERT INTO pagoCoincidencias VALUES (40, 4, 1, 10, 40, 'referencia', REPEAT('d', 64), 'un_pago_varios_pedidos', 1, NOW())"); };
  const L = "cosplayTicketLedger", CAIDAS: [string, string, number[]][] = [
    ["falta el apunte en dólares", `DELETE FROM ${L} WHERE id = 10`, [3]], ["falta el de tickets", `DELETE FROM ${L} WHERE id = 11`, [4]], ["faltan los dos", `DELETE FROM ${L} WHERE id IN (10, 11)`, [3, 4]], ["libro vacío", `DELETE FROM ${L}`, [3, 4]],
    ["dólares repetido", `INSERT INTO ${L} (cosplayerId, amount, cashAmount, type, ledgerType, description) SELECT cosplayerId, amount, cashAmount, type, ledgerType, description FROM ${L} WHERE id = 10`, [3]], ["tickets repetido", `INSERT INTO ${L} (cosplayerId, amount, cashAmount, type, ledgerType, description) SELECT cosplayerId, amount, cashAmount, type, ledgerType, description FROM ${L} WHERE id = 11`, [4]],
    ["repetido a otro cosplayer", `INSERT INTO ${L} (cosplayerId, amount, cashAmount, type, ledgerType, description) SELECT 2, amount, cashAmount, type, ledgerType, description FROM ${L} WHERE id = 10`, [3, 5]],
    ["monto distinto", `UPDATE ${L} SET cashAmount = 7.01 WHERE id = 10`, [3]], ["monto vacío", `UPDATE ${L} SET cashAmount = NULL WHERE id = 10`, [3]], ["dólares con tickets dentro", `UPDATE ${L} SET amount = 5 WHERE id = 10`, [3]], ["tickets distintos", `UPDATE ${L} SET amount = 1199 WHERE id = 11`, [4]], ["tickets con dólares vacíos", `UPDATE ${L} SET cashAmount = NULL WHERE id = 11`, [4]],
    ["dólares de otro cosplayer", `UPDATE ${L} SET cosplayerId = 2 WHERE id = 10`, [3, 5]], ["tickets de otro", `UPDATE ${L} SET cosplayerId = 2 WHERE id = 11`, [4, 5]], ["tipo de libro equivocado", `UPDATE ${L} SET ledgerType = 'tickets' WHERE id = 10`, [3]], ["tipo de libro vacío", `UPDATE ${L} SET ledgerType = NULL WHERE id = 11`, [4]], ["descontado en vez de ganado", `UPDATE ${L} SET type = 'spent' WHERE id = 10`, [3]],
    ["número con otra mayúscula", `UPDATE ${L} SET description = 'Comisión por venta — Orden ISK-A1' WHERE id = 10`, [3, 5]], ["texto casi igual", `UPDATE ${L} SET description = 'Comision por venta — Orden ISK-a1' WHERE id = 10`, [3, 5]], ["apunte de un pedido que no existe", `INSERT INTO ${L} (cosplayerId, amount, cashAmount, type, ledgerType, description) VALUES (1, 0, 7, 'earned', 'cash', 'Comisión por venta — Orden ISK-zz')`, [5]], ["apunte de una retenida", `INSERT INTO ${L} (cosplayerId, amount, cashAmount, type, ledgerType, description) VALUES (1, 0, 5, 'earned', 'cash', 'Comisión por venta — Orden ISK-a3')`, [5]],
    ["comisión de un pedido borrado", "DELETE FROM orders WHERE id = 2", [6, 8, 10]], ["comisión con otro número", "UPDATE comisionesPedido SET orderNumber = 'ISK-A1' WHERE orderId = 1", [3, 4, 5, 6]], ["comisión de otro cosplayer", "UPDATE comisionesPedido SET cosplayerId = 2 WHERE orderId = 1", [3, 4, 5, 6]], ["pedido sin cosplayer", "UPDATE orders SET referralCosplayerId = NULL WHERE id = 1", [6]], ["comisión en cero", "UPDATE comisionesPedido SET monto = 0 WHERE orderId = 1", [3, 6]], ["base distinta del total", "UPDATE comisionesPedido SET base = 99 WHERE orderId = 1", [6, 7]], ["retenida sin motivo", "UPDATE comisionesPedido SET motivo = NULL WHERE orderId = 3", [6]], ["acreditada anterior al corte", "UPDATE comisionesControl SET corteOrderId = 1", [6]],
    ["pedido que ya no está pagado", "UPDATE orders SET paymentStatus = 'partial' WHERE id = 1", [6, 11]], ["estado de pago vacío en uno pagado", "UPDATE orders SET paymentStatus = NULL WHERE id = 1", [6, 11]], ["vacío en uno sin pagar", "UPDATE orders SET paymentStatus = NULL WHERE id = 3", [11]], ["vacío en uno abonado", "UPDATE orders SET paymentStatus = NULL WHERE id = 4", [11]], ["estado que no existe", "SET SESSION sql_mode = ''; UPDATE orders SET paymentStatus = 'otro' WHERE id IN (1, 3); SET SESSION sql_mode = @@GLOBAL.sql_mode", [6, 11]],
    ["pedido nuevo escrito sin estado", "INSERT INTO orders (id, orderNumber, customerName, customerEmail, subtotal, total, paymentStatus, amountPaid) VALUES (9, 'ISK-a9', 'x', 'x', 5, 5, NULL, 0)", [11]],
    ["importe del pedido vacío", "UPDATE orders SET amountPaid = NULL WHERE id = 1", [6, 11]], ["importe distinto", "UPDATE orders SET amountPaid = 99 WHERE id = 1", [6, 11]], ["pagado sin cobros", "UPDATE orders SET paymentStatus = 'approved', amountPaid = 50 WHERE id = 3", [11]], ["abonado con importe vacío", "UPDATE orders SET amountPaid = NULL WHERE id = 4", [11]],
    ["cobro borrado", "DELETE FROM orderPayments WHERE id = 11", [7, 8, 11]], ["cobro rechazado después", "UPDATE orderPayments SET status = 'rejected' WHERE id = 11", [7, 11]], ["cobro con estado raro", "UPDATE orderPayments SET status = 'Aprob' WHERE id = 11", [7, 10, 11]], ["cobros que suman bien con uno negativo", "INSERT INTO orderPayments (id, orderId, amount, status) VALUES (90, 1, -10, 'approved'), (91, 1, 10, 'approved'); INSERT INTO pagoClaves (clave, tipo, huella, orderId, paymentId) VALUES ('n1', 'abono', REPEAT('e', 64), 1, 90), ('n2', 'abono', REPEAT('e', 64), 1, 91)", [10]], ["cobro en cero", "INSERT INTO orderPayments (id, orderId, amount, status) VALUES (90, 3, 0, 'pending')", [10]], ["cobro sin pedido", "INSERT INTO orderPayments (id, orderId, amount, status) VALUES (90, 999, 5, 'approved')", [9, 10]],
    ["clave sin pedido", "INSERT INTO pagoClaves (clave, tipo, huella, orderId) VALUES ('z', 'encargo', REPEAT('f', 64), 999)", [8]], ["clave apartada y sin terminar", "INSERT INTO pagoClaves (clave, tipo, huella, orderId) VALUES ('z', 'abono', REPEAT('f', 64), 3)", [8]], ["clave con pedido 0", "INSERT INTO pagoClaves (clave, tipo, huella, orderId) VALUES ('z', 'encargo', REPEAT('f', 64), 0)", [8]], ["clave con el cobro de otro", "UPDATE pagoClaves SET orderId = 2 WHERE clave = 'k1-1'", [8, 9]], ["huella mal escrita", "UPDATE pagoClaves SET huella = 'X' WHERE clave = 'k1-1'", [8]], ["cobro sin clave", "DELETE FROM pagoClaves WHERE clave = 'k1-2'", [9]],
    ["misma referencia en dos pedidos sin resolver", "UPDATE orderPayments SET reference = 'PM-10014567' WHERE id = 20", [12]], ["un final con cero y su completa, sin resolver", "UPDATE orderPayments SET reference = '882012345' WHERE id = 10; UPDATE orderPayments SET reference = 'PM 012345' WHERE id = 20", [12]], ["al revés y en ancho completo", "UPDATE orderPayments SET reference = '０１２３４５' WHERE id = 10; UPDATE orderPayments SET reference = '882012345' WHERE id = 20", [12]], ["cinco cifras iguales con ceros delante", "UPDATE orderPayments SET reference = '0045678' WHERE id = 10; UPDATE orderPayments SET reference = '45678' WHERE id = 20", [12]], ["una que no se puede leer entera", "UPDATE orderPayments SET reference = '٨٨٢٠١٢٣٤٥' WHERE id = 10", [12]],
    ["mismo comprobante en dos pedidos", "UPDATE orderPayments SET receiptUrl = 'http://X.test/1.png?v=3' WHERE id = 21", [12]], ["mismo archivo con otro nombre", `UPDATE orderPayments SET receiptUrl = CONCAT('https://x.test/receipts/', id, '-sha256.${"ab".repeat(32)}-f', id, '.png') WHERE id IN (11, 21)`, [12]], ["decisión borrada", "DELETE FROM pagoCoincidencias", [12]], ["decisión sin persona", "UPDATE pagoCoincidencias SET actorId = 0", [13]], ["decisión sobre un cobro que no existe", "UPDATE pagoCoincidencias SET parecidoPaymentId = 999", [12, 13]], ["decisión con otro monto", "UPDATE pagoCoincidencias SET parecidoMonto = 1", [13]],
    ["llave quitada", "ALTER TABLE orders DROP KEY orders_orderNumber_unique", [1]], ["corte a medias", "UPDATE comisionesControl SET corteLedgerId = NULL", [2]],
  ];
  it.each(CAIDAS)("%s: lo cuenta, y ni abre, ni reabre, ni activa", async (_n, romper, esperado) => {
    await montar(); expect(await comprobar()).toEqual([]); await q(romper); const mal = await comprobar(); expect(mal).toEqual(expect.arrayContaining(esperado)); expect(mal.length).toBeGreaterThan(0);
    const control = async () => JSON.stringify((await q("SELECT cobros, modo, corteOrderId, corteLedgerId FROM comisionesControl"))[0]); let antes = await control(); expect((await correr("5-activar-comisiones.sql")).at(-1).resultado).toMatch(/^NO SE ACTIVÓ/); expect(await control()).toBe(antes);
    await q(leer("7-cerrar-cobros.sql")); antes = await control(); for (const f of ["8-reabrir-cobros.sql", "3-abrir-cobros.sql"]) { expect((await correr(f)).at(-1).resultado, f).toMatch(/^NO SE ABRIÓ/); expect(await control()).toBe(antes); }
  });
  it("referencias distintas de verdad y ya resueltas no cuentan; la consulta previa dice cuántas se parecen, sin decir cuáles", async () => {
    await montar(); const D = async () => (await correr("0-preflight-solo-lectura.sql")).filter(x => /^D cobros aprobados/.test(x.consulta)); expect((await D()).map(x => Number(x.valor))).toEqual([2, 0]);   // la pareja que ya resolvió una persona
    for (const [a, b] of [["882012345", "12345"], ["882012345", "012346"], ["876100234", "1234"], ["½ del casco", "861234567"], ["", "861234567"]]) { await q(`UPDATE orderPayments SET reference = '${a}' WHERE id = 10; UPDATE orderPayments SET reference = '${b}' WHERE id = 20`); expect([a, b, await comprobar(), (await D()).map(x => Number(x.valor))]).toEqual([a, b, [], [0, 0]]); }
    await q("UPDATE orderPayments SET reference = '882012345' WHERE id = 10; UPDATE orderPayments SET reference = '012345' WHERE id = 20"); expect(await comprobar()).toEqual([12]); const d = await D(); expect(d.map(x => Number(x.valor))).toEqual([2, 0]); expect(d.flatMap(x => Object.keys(x))).toEqual(["consulta", "valor", "consulta", "valor"]);
    await q("UPDATE comisionesControl SET corteOrderId = 100"); expect((await comprobar()).includes(12)).toBe(false);   // las dos de antes del corte: se cuentan en la previa, no aquí
    await q("UPDATE comisionesControl SET corteOrderId = 0; INSERT INTO pagoCoincidencias VALUES (20, 2, 1, 10, 40, 'referencia', REPEAT('d', 64), 'dos_pagos_verificados', 1, NOW())"); expect(await comprobar()).toEqual([]);
    await q("UPDATE orderPayments SET reference = '٨٨٢٠١٢٣٤٥' WHERE id = 10"); expect((await D()).map(x => Number(x.valor))).toEqual([3, 1]);
  });
  it("con todo bien: activa, cierra y reabre; y lo anterior al corte no se da por bueno ni por malo", async () => {
    await montar(); expect((await correr("5-activar-comisiones.sql")).at(-1).resultado).toBe("ACTIVADAS"); await q(leer("7-cerrar-cobros.sql")); expect((await correr("3-abrir-cobros.sql")).at(-1).resultado).toMatch(/^SIN CAMBIOS/); expect((await correr("8-reabrir-cobros.sql")).at(-1).resultado).toBe("ABIERTOS");
    // Un vacío de antes del corte no impide abrir ni se da por bueno: se queda retenido y la consulta previa dice cuántos hay
    await q("UPDATE comisionesControl SET corteOrderId = 100, corteLedgerId = 1000"); await q("UPDATE orders SET paymentStatus = NULL WHERE id IN (3, 4)"); await q("DELETE FROM comisionesPedido WHERE estado = 'acreditada'"); await q("UPDATE orders SET amountPaid = 1 WHERE id = 1"); expect(await comprobar()).toEqual([]); const r = await correr("0-preflight-solo-lectura.sql"); expect(r.filter(x => x.consulta === "B por conciliar, todos").map(x => [x.paymentStatus, Number(x.valor)])).toEqual([[null, 2], ["approved", 1]]);
  });
});
