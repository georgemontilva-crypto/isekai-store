import { NOT_ADMIN_ERR_MSG, UNAUTHED_ERR_MSG } from '@shared/const';
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { TrpcContext } from "./context";
import { ERROR_GENERICO, esDeBase } from "../errores";
import { avisoCerrado, esquemaListo, necesitaEsquema } from "../esquemaEstado";
import { AVISO_COBROS, mueveDinero } from "../mantenimiento";

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
  // Un error de la base trae la consulta con sus datos: a la persona le llega un mensaje sin eso
  errorFormatter: ({ shape, error }) => (esDeBase(error) || esDeBase(error.cause) ? { ...shape, message: ERROR_GENERICO, data: { ...shape.data, stack: undefined } } : shape),
});

/**
 * Los pagos de stands y los cambios de boletos esperan a que su base esté comprobada (esquemaStands.ts). Va
 * siempre después de la sesión y el rol: a quien no tiene permiso no se le dice cómo está.
 */
export const conEsquema = t.middleware(({ path, type, next }) => {
  if (necesitaEsquema(path, type) && !esquemaListo()) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: avisoCerrado(path) });
  if (mueveDinero(path)) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: AVISO_COBROS });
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
