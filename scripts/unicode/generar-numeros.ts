/**
 * Escribe shared/unicodeNumeros.ts: los caracteres de categoría general Number (Nd, Nl, No) de Unicode 17.0.0, como
 * rangos fijos. Es la única fuente de la web, de la base y de las pruebas: nada depende del ICU del servidor ni de \p{N}.
 *
 *   npx tsx scripts/unicode/generar-numeros.ts <UnicodeData.txt>
 *
 * El archivo es el público oficial de FUENTE.url y tiene que coincidir byte a byte con la huella, el tamaño y las
 * líneas fijadas abajo; si no, no se escribe nada. Se leen solo sus bytes: ni Node, ni el sistema, ni otras fuentes.
 */
import fs from "fs";
import crypto from "crypto";

export const VERSION = "17.0.0";
export const FUENTE = {
  url: "https://www.unicode.org/Public/17.0.0/ucd/UnicodeData.txt",
  sha256: "2e1efc1dcb59c575eedf5ccae60f95229f706ee6d031835247d843c11d96470c",
  bytes: 2198209,
  lineas: 40575,
} as const;
const CATEGORIAS = ["Nd", "Nl", "No"] as const;

type Rango = [number, number];
export const aRangos = (cps: number[]): Rango[] => {
  const r: Rango[] = [];
  for (const c of [...cps].sort((a, b) => a - b)) { const u = r[r.length - 1]; if (u && c === u[1] + 1) u[1] = c; else if (!u || c > u[1]) r.push([c, c]); }
  return r;
};

/** Cada punto de código con su categoría general (los intervalos «<…, First>»/«<…, Last>» se expanden) */
export function categoriasDe(unicodeData: string): Map<number, string> {
  const m = new Map<number, string>(); let inicio: number | null = null;
  for (const linea of unicodeData.split("\n")) {
    if (!linea) continue;
    const campos = linea.split(";");
    if (campos.length !== 15 || !/^[0-9A-F]{4,6}$/.test(campos[0])) throw new Error(`Línea con formato inesperado: ${linea.slice(0, 60)}`);
    const c = parseInt(campos[0], 16), nombre = campos[1], gc = campos[2];
    if (nombre.endsWith(", First>")) { inicio = c; continue; }
    const desde = nombre.endsWith(", Last>") && inicio !== null ? inicio : c; inicio = null;
    for (let x = desde; x <= c; x++) m.set(x, gc);
  }
  return m;
}

if (process.argv[1]?.endsWith("generar-numeros.ts")) {
  const ruta = process.argv[2];
  if (!ruta) { console.error("Uso: generar-numeros.ts <UnicodeData.txt>"); process.exit(2); }
  const b = fs.readFileSync(ruta), sha = crypto.createHash("sha256").update(b).digest("hex"), texto = b.toString("utf8");
  const lineas = texto.split("\n").filter(Boolean).length;
  const malo = [sha !== FUENTE.sha256 && `huella ${sha}`, b.length !== FUENTE.bytes && `${b.length} bytes`, lineas !== FUENTE.lineas && `${lineas} líneas`].filter(Boolean);
  if (malo.length) { console.error(`No es el archivo oficial fijado (${malo.join(", ")}). No se escribe nada.`); process.exit(1); }
  const gc = categoriasDe(texto), porCategoria: Record<string, number> = {}, cps: number[] = [];
  for (const [c, g] of gc) if ((CATEGORIAS as readonly string[]).includes(g)) { cps.push(c); porCategoria[g] = (porCategoria[g] ?? 0) + 1; }
  const rangos = aRangos(cps), h = (n: number) => `0x${n.toString(16).toUpperCase()}`;
  const txt = `/* GENERADO por scripts/unicode/generar-numeros.ts desde el UnicodeData.txt oficial de Unicode ${VERSION}. No editar a mano. */
/** Los caracteres de categoría general Number (Nd, Nl, No) de Unicode ${VERSION}: la misma lista para la web, la base y las pruebas */
export const NUMEROS_UNICODE = ${JSON.stringify({ version: VERSION, origen: "oficial", categorias: CATEGORIAS, total: cps.length, porCategoria, rangos: rangos.length, fuente: FUENTE }, null, 2)} as const;

export const RANGOS_NUMERO: ReadonlyArray<readonly [number, number]> = [
${rangos.map(([a, z]) => `  [${h(a)}, ${h(z)}],`).join("\n")}
];
`;
  fs.writeFileSync(new URL("../../shared/unicodeNumeros.ts", import.meta.url), txt);
  console.log(`shared/unicodeNumeros.ts: ${cps.length} caracteres (${Object.entries(porCategoria).map(([k, v]) => `${k} ${v}`).join(", ")}) en ${rangos.length} rangos; fuente ${FUENTE.sha256}`);
}
