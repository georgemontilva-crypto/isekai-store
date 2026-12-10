import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { Badge, Confirmar, Panel, fecha } from "./ui";

/**
 * Comunidad → Usuarios y Suscriptores.
 *
 * Usuarios: las cuentas registradas. Dar o quitar el acceso de administrador
 * y borrar una cuenta siempre se confirma; el servidor además impide quitarse
 * el acceso a uno mismo o dejar el panel sin administradores.
 */

type Usuario = { id: number; name: string | null; email: string | null; role: "user" | "admin"; loginMethod: string | null; createdAt: string | Date };
type Suscriptor = { id: number; email: string; source: string; createdAt: string | Date };

/** Espera a que se deje de escribir para buscar */
function useDemora<T>(v: T, ms = 300) {
  const [d, setD] = useState(v);
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return d;
}

const METODO: Record<string, string> = { google: "Google", email: "Enlace por correo", magic: "Enlace por correo" };

export function Usuarios() {
  const { user: yo } = useAuth();
  const utils = trpc.useUtils();
  const [rol, setRol] = useState<"all" | "user" | "admin">("all");
  const [buscar, setBuscar] = useState("");
  const q = useDemora(buscar.trim());
  const lista = trpc.users.list.useQuery({ role: rol, search: q || undefined }, { refetchOnMount: "always" });
  const stats = trpc.campanas.estadisticas.useQuery(undefined, { staleTime: 60_000 });
  const admins = trpc.users.list.useQuery({ role: "admin" });
  const listo = (t: string) => () => { toast.success(t); void utils.users.invalidate(); void utils.campanas.estadisticas.invalidate(); };
  const fallo = (e: { message: string }) => { toast.error(e.message); void utils.users.invalidate(); };
  const cambiarRol = trpc.users.updateRole.useMutation({ onError: fallo });
  const borrar = trpc.users.delete.useMutation({ onSuccess: listo("Cuenta borrada"), onError: fallo });
  const filas = (lista.data ?? []) as Usuario[];
  const visibles = filas.slice(0, 200);

  return (
    <Panel title="Usuarios" lead="Las cuentas registradas en la web. Toca «Hacer admin» solo para personas de tu equipo: tendrán acceso a todo el panel.">
      <dl className="stats stats--wide">
        <div><dt>Registrados</dt><dd>{stats.data?.usuarios ?? "—"}</dd></div>
        <div><dt>Nuevos este mes</dt><dd>{stats.data?.nuevosMes ?? "—"}</dd></div>
        <div><dt>Administradores</dt><dd>{(admins.data ?? []).length}</dd></div>
      </dl>
      <label className="field ped__buscar">
        <span className="field__label">Buscar</span>
        <input type="search" value={buscar} onChange={e => setBuscar(e.target.value)} placeholder="Nombre o correo" />
      </label>
      <div className="tabs" role="tablist" aria-label="Filtrar por rol">
        {([["all", "Todos"], ["user", "Clientes"], ["admin", "Administradores"]] as const).map(([v, t]) => (
          <button key={v} type="button" role="tab" aria-selected={rol === v} className={rol === v ? "is-active" : undefined} onClick={() => setRol(v)}>{t}</button>
        ))}
      </div>
      {lista.isLoading ? <p className="empty">Cargando…</p> : filas.length === 0 ? <p className="empty">{q ? `Nadie coincide con «${q}».` : "No hay cuentas en este filtro."}</p> : (
        <ul className="rows">
          {visibles.map(u => {
            const soyYo = u.id === yo?.id;
            const nombre = u.name || u.email || `Cuenta ${u.id}`;
            return (
              <li key={u.id} className="com-fila">
                <span className="rows__main">
                  <strong>{nombre}{soyYo && <span className="pa-tenue"> (tú)</span>}</strong>
                  <small>{u.email ?? "sin correo"} · {METODO[u.loginMethod ?? ""] ?? u.loginMethod ?? "—"} · desde {fecha(u.createdAt)}</small>
                </span>
                <span className="com-acciones">
                  {u.role === "admin" ? <Badge tone="hot">Admin</Badge> : <Badge>Cliente</Badge>}
                  {!soyYo && (u.role === "admin"
                    ? <Confirmar texto="Quitar admin" pregunta={`¿Quitarle el acceso de administrador a ${nombre}?`} si="Sí, quitar" disabled={cambiarRol.isPending}
                        onSi={() => cambiarRol.mutate({ userId: u.id, role: "user" }, { onSuccess: listo(`${nombre} ya no es administrador`) })} />
                    : <Confirmar texto="Hacer admin" pregunta={`¿Dar acceso completo al panel a ${nombre}? Verá pedidos, pagos, usuarios y configuración.`} si="Sí, dar acceso" disabled={cambiarRol.isPending}
                        onSi={() => cambiarRol.mutate({ userId: u.id, role: "admin" }, { onSuccess: listo(`${nombre} ahora es administrador`) })} />)}
                  {!soyYo && <Confirmar texto="Borrar" pregunta={`¿Borrar la cuenta de ${nombre}? Sus pedidos se conservan, pero no podrá entrar con esa cuenta.`} si="Sí, borrar" disabled={borrar.isPending} onSi={() => borrar.mutate({ userId: u.id })} />}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {filas.length > visibles.length && <p className="pa-tenue">Se muestran 200 de {filas.length}. Busca por nombre o correo para encontrar a alguien.</p>}
    </Panel>
  );
}

const ORIGEN: Record<string, string> = { newsletter: "Boletín de la tienda", worldfest: "World Fest" };

export function Suscriptores() {
  const utils = trpc.useUtils();
  const [origen, setOrigen] = useState<"todos" | "newsletter" | "worldfest">("todos");
  const [buscar, setBuscar] = useState("");
  const lista = trpc.subscribers.list.useQuery(origen === "todos" ? undefined : { source: origen }, { refetchOnMount: "always" });
  const borrar = trpc.subscribers.delete.useMutation({ onSuccess: () => { toast.success("Correo quitado de la lista"); void utils.subscribers.invalidate(); }, onError: e => toast.error(e.message) });
  const q = buscar.trim().toLowerCase();
  const filas = useMemo(() => ((lista.data ?? []) as Suscriptor[]).filter(s => !q || s.email.toLowerCase().includes(q)), [lista.data, q]);

  const descargar = () => {
    const csv = "﻿" + ["correo,origen,fecha", ...filas.map(s => `${s.email},${ORIGEN[s.source] ?? s.source},${new Date(s.createdAt).toISOString().slice(0, 10)}`)].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = `suscriptores-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  return (
    <Panel title="Suscriptores" lead="Quienes dejaron su correo en la web para recibir novedades. A ellos les llegan las campañas." action={filas.length > 0 ? <button type="button" className="btn btn--ghost btn--small" onClick={descargar}>Descargar CSV</button> : undefined}>
      <label className="field ped__buscar">
        <span className="field__label">Buscar</span>
        <input type="search" value={buscar} onChange={e => setBuscar(e.target.value)} placeholder="Correo" />
      </label>
      <div className="tabs" role="tablist" aria-label="Filtrar por origen">
        {([["todos", "Todos"], ["newsletter", "Tienda"], ["worldfest", "World Fest"]] as const).map(([v, t]) => (
          <button key={v} type="button" role="tab" aria-selected={origen === v} className={origen === v ? "is-active" : undefined} onClick={() => setOrigen(v)}>{t}</button>
        ))}
      </div>
      {lista.isLoading ? <p className="empty">Cargando…</p> : filas.length === 0 ? <p className="empty">{q ? `Ningún correo coincide con «${buscar.trim()}».` : "Todavía no hay suscriptores aquí."}</p> : (
        <>
          <p className="pa-tenue">{filas.length} {filas.length === 1 ? "correo" : "correos"}</p>
          <ul className="rows">
            {filas.slice(0, 300).map(s => (
              <li key={s.id} className="com-fila">
                <span className="rows__main"><strong>{s.email}</strong><small>{ORIGEN[s.source] ?? s.source} · {fecha(s.createdAt)}</small></span>
                <span className="com-acciones"><Confirmar texto="Quitar" pregunta={`¿Quitar ${s.email} de la lista? Dejará de recibir las campañas.`} si="Sí, quitar" disabled={borrar.isPending} onSi={() => borrar.mutate({ id: s.id })} /></span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}
