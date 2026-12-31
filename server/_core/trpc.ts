import { NOT_ADMIN_ERR_MSG, UNAUTHED_ERR_MSG } from '@shared/const';
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { TrpcContext } from "./context";
import { CobroNoValido, CobrosCerrados, ERROR_GENERICO, esDeBase } from "../errores";
import { avisoCerrado, esquemaListo, mueveDinero, necesitaEsquema } from "../esquemaEstado";
import * as pausa from "../mantenimiento";

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
  // Un error de la base trae la consulta con sus datos: a la persona le llega un mensaje sin eso
  errorFormatter: ({ shape, error }) => (esDeBase(error) || esDeBase(error.cause) ? { ...shape, message: ERROR_GENERICO, data: { ...shape.data, stack: undefined } }
    : error.cause instanceof CobroNoValido ? { ...shape, data: { ...shape.data, motivo: error.cause.motivo, conflicto: error.cause.conflicto } } : shape),
});

/**
 * Los pagos de stands y los cambios de boletos esperan a que su base esté comprobada (esquemaStands.ts). Va
 * siempre después de la sesión y el rol: a quien no tiene permiso no se le dice cómo está.
 */
export const conEsquema = t.middleware(async ({ path, type, next }) => {
  if (necesitaEsquema(path, type) && !esquemaListo()) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: avisoCerrado(path) });
  // La pausa va primero y no mira la base: aunque alguien abra los cobros allí, esta versión no cobra
  if (pausa.mueveDinero(path)) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: pausa.AVISO_COBROS });
  if (mueveDinero(path)) {
    try { await (await import("../cobrosEsquema")).exigirCobros(); }
    catch (e) { throw e instanceof CobrosCerrados ? new TRPCError({ code: "SERVICE_UNAVAILABLE", message: e.message }) : e; }
  }
  return next();
});

export const router = t.router;
export const publicProcedure = t.procedure.use(conEsquema);

const requireUser = t.middleware(async opts => {
  const { ctx, next } = opts;

  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }

  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
    },
  });
});

/** Con sesión, sin comprobar la base: solo para añadirle un rol y después `conEsquema` */
export const conSesion = t.procedure.use(requireUser);
export const protectedProcedure = conSesion.use(conEsquema);

export const adminProcedure = t.procedure.use(
  t.middleware(async opts => {
    const { ctx, next } = opts;

    if (!ctx.user || ctx.user.role !== 'admin') {
      throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }

    return next({
      ctx: {
        ...ctx,
        user: ctx.user,
      },
    });
  }),
).use(conEsquema);
