import { fileURLToPath } from "url";
import { defineWorkspace } from "vitest/config";
import comun from "./vitest.config";

/**
 * La versión que se publica tiene los cobros en pausa (server/mantenimiento.ts), así que las
 * pruebas se corren de dos formas, y `vitest run` hace las dos:
 *
 *  - «publicada»: el código tal cual, con la pausa puesta.
 *  - «cobros»: los archivos que prueban cobrar, con la pausa sustituida por un doble. Solo cambia
 *    lo que cargan las pruebas; no hay variable, ruta ni dato que haga lo mismo en la web.
 */
const COBRAN = ["cobros", "cobrosEsquema", "comisiones", "correcciones", "encargos", "guildAvisos", "guildBilletera", "panelAdmin", "solicitudEncargo"].map(f => `server/${f}.test.ts`);

const doble = { find: /^(\.{1,2}\/)+mantenimiento$/, replacement: fileURLToPath(new URL("./server/mantenimiento.arnes.ts", import.meta.url)) };
const alias = Object.entries(comun.resolve!.alias as Record<string, string>).map(([find, replacement]) => ({ find, replacement }));

// Sin `extends`: sumaría las listas de archivos de vitest.config.ts en vez de sustituirlas
export default defineWorkspace([
  { ...comun, test: { ...comun.test, name: "publicada", exclude: ["**/node_modules/**", ...COBRAN] } },
  { ...comun, resolve: { alias: [doble, ...alias] }, test: { ...comun.test, name: "cobros", include: COBRAN } },
]);
