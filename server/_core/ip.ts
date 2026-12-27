import { isIP } from "net";
import { ipKeyGenerator } from "express-rate-limit";

/**
 * La dirección real de quien visita la web.
 *
 * Railway la entrega en «X-Real-IP», que él mismo reescribe. No se usa
 * «X-Forwarded-For»: la puede mandar el propio visitante con una dirección
 * inventada y saltarse los límites. Tampoco basta req.ip: detrás de Railway es
 * la de su proxy, igual para todos, y un límite por visitante terminaba
 * contando a todo el mundo junto.
 */
export function ipReal(req: any): string {
  const real = req?.headers?.["x-real-ip"];
  if (typeof real === "string" && isIP(real.trim())) return real.trim();
  return req?.ip ?? req?.socket?.remoteAddress ?? "desconocida";
}

/** Clave para express-rate-limit (en IPv6 agrupa la red de una misma casa) */
export const claveDeLimite = (req: any): string => {
  const ip = ipReal(req);
  return isIP(ip) ? ipKeyGenerator(ip) : ip;
};
