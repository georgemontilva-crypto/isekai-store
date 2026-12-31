/**
 * SOLO PARA PRUEBAS. Sustituye a mantenimiento.ts dentro de vitest (proyecto «cobros» de
 * vitest.workspace.ts) para poder probar los cobros que la versión publicada tiene en pausa.
 *
 * Ningún archivo de la web lo importa, así que no entra en lo que se publica; y fuera de
 * vitest ni siquiera se deja cargar. No es un interruptor: para cobrar se publica otra versión.
 */
import { AVISO_COBROS, CobrosCerrados } from "./errores";
if (!process.env.VITEST) throw new Error("Este archivo es solo para las pruebas");

export { AVISO_COBROS, CobrosCerrados };
export const mueveDinero = (_ruta: string) => false;
export function soloConsulta(): void {}
