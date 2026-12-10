import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { Badge, Confirmar, Panel, fecha } from "./ui";

/**
 * Personas y permisos (Ajustes generales) y Suscriptores (Web y comunidad).
 *
 * Personas: quién entra al panel. Acceso completo (administrador), solo
 * algunas apps (gestor) o ninguno. El servidor impide quitarse el acceso a uno
 * mismo o dejar el panel sin administradores, y limita a cada gestor a sus apps.
 */

type Usuario = { id: number; name: string | null; email: string | null; role: string; adminApps: string | null; loginMethod: string | null; createdAt: string | Date };
type Suscriptor = { id: number; email: string; source: string; createdAt: string | Date };

/** Espera a que se deje de escribir para buscar */
function useDemora<T>(v: T, ms = 300) {
  const [d, setD] = useState(v);
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return d;
}

const METODO: Record<string, string> = { google: "Google", email: "Enlace por correo", magic: "Enlace por correo" };

const NOMBRE_APP: Record<string, string> = { tienda: "Tienda", fest: "World Fest", guild: "Cosplay Guild", web: "Web y comunidad" };
const appsDeTexto = (t: string | null | undefined) => String(t ?? "").split(",").map(x => x.trim()).filter(x => x in NOMBRE_APP);

/** Editor de acceso de una persona: completo, solo algunas apps o ninguno */
function Acceso({ u, nombre, alTerminar }: { u: Usuario; nombre: string; alTerminar: () => void }) {
  const utils = trpc.useUtils();
  const inicial: "todo" | "apps" | "nada" = u.role === "admin" ? "todo" : appsDeTexto(u.adminApps).length ? "apps" : "nada";
  const [modo, setModo] = useState(inicial);
  const [apps, setApps] = useState<string[]>(appsDeTexto(u.adminApps));
  const rol = trpc.users.updateRole.useMutation();
  const permisos = trpc.users.setApps.useMutation();
  const ocupado = rol.isPending || permisos.isPending;
  const guardar = async () => {
    if (modo === "apps" && apps.length === 0) { toast.error("Elige al menos una app, o marca «Sin acceso al panel»"); return; }
    try {
      if (modo === "todo") { if (u.role !== "admin") await rol.mutateAsync({ userId: u.id, role: "admin" }); }
      else {
        if (u.role === "admin") await rol.mutateAsync({ userId: u.id, role: "user" });
        await permisos.mutateAsync({ userId: u.id, apps: (modo === "apps" ? apps : []) as ("tienda" | "fest" | "guild" | "web")[] });
      }
      toast.success(modo === "todo" ? `${nombre} tiene acceso completo` : modo === "apps" ? `${nombre} gestiona: ${apps.map(a => NOMBRE_APP[a]).join(", ")}` : `${nombre} ya no entra al panel`);
      void utils.users.invalidate();
      alTerminar();
    } catch (e: any) { toast.error(e?.message ?? "No se pudo guardar"); void utils.users.invalidate(); }
  };
  return (
    <fieldset className="per__editor">
      <legend className="field__label">Acceso de {nombre} al panel</legend>
      <label className="per__op"><input type="radio" name={`acc-${u.id}`} checked={modo === "todo"} onChange={() => setModo("todo")} /><span><strong>Acceso completo</strong><small>Administrador: todas las apps, personas y ajustes generales</small></span></label>
      <label className="per__op"><input type="radio" name={`acc-${u.id}`} checked={modo === "apps"} onChange={() => setModo("apps")} /><span><strong>Solo algunas apps</strong><small>Gestiona solo lo que marques; no ve personas ni ajustes generales</small></span></label>
      {modo === "apps" && (
        <div className="per__apps" role="group" aria-label="Apps que gestiona">
          {Object.entries(NOMBRE_APP).map(([id, t]) => (
            <label key={id} className="enc__check"><input type="checkbox" checked={apps.includes(id)} onChange={e => setApps(x => e.target.checked ? [...x, id] : x.filter(y => y !== id))} /> {t}</label>
          ))}
        </div>
      )}
      <label className="per__op"><input type="radio" name={`acc-${u.id}`} checked={modo === "nada"} onChange={() => setModo("nada")} /><span><strong>Sin acceso al panel</strong><small>Cliente de la web</small></span></label>
      <div className="eq-acciones">
        <button type="button" className="btn btn--small" disabled={ocupado} onClick={() => void guardar()}>{ocupado ? "Guardando…" : "Guardar acceso"}</button>
        <button type="button" className="pa-accion" onClick={alTerminar}>Cancelar</button>
      </div>
    </fieldset>
  );
}

export function Usuarios() {
  const { user: yo } = useAuth();
  const utils = trpc.useUtils();
  const [rol, setRol] = useState<"all" | "user" | "equipo">("equipo");
  const [buscar, setBuscar] = useState("");
  const [editando, setEditando] = useState<number | null>(null);
  const q = useDemora(buscar.trim());
  const lista = trpc.users.list.useQuery({ role: rol, search: q || undefined }, { refetchOnMount: "always" });
  const stats = trpc.campanas.estadisticas.useQuery(undefined, { staleTime: 60_000 });
  const equipo = trpc.users.list.useQuery({ role: "equipo" });
  const fallo = (e: { message: string }) => { toast.error(e.message); void utils.users.invalidate(); };
  const borrar = trpc.users.delete.useMutation({ onSuccess: () => { toast.success("Cuenta borrada"); void utils.users.invalidate(); void utils.campanas.estadisticas.invalidate(); }, onError: fallo });
  const filas = (lista.data ?? []) as Usuario[];
  const visibles = filas.slice(0, 200);

  return (
    <Panel title="Personas y permisos" lead="Quién entra al panel y qué gestiona. Busca a la persona (tiene que haber creado su cuenta en la web) y toca «Acceso». El equipo del evento (puerta, tiendas, EXP) se maneja en World Fest → Equipo.">
      <dl className="stats stats--wide">
        <div><dt>Registrados</dt><dd>{stats.data?.usuarios ?? "—"}</dd></div>
        <div><dt>Nuevos este mes</dt><dd>{stats.data?.nuevosMes ?? "—"}</dd></div>
        <div><dt>Equipo del panel</dt><dd>{(equipo.data ?? []).length}</dd></div>
      </dl>
      <label className="field ped__buscar">
        <span className="field__label">Buscar</span>
        <input type="search" value={buscar} onChange={e => setBuscar(e.target.value)} placeholder="Nombre o correo" />
      </label>
      <div className="tabs" role="tablist" aria-label="Filtrar personas">
        {([["equipo", "Equipo del panel"], ["user", "Clientes"], ["all", "Todos"]] as const).map(([v, t]) => (
          <button key={v} type="button" role="tab" aria-selected={rol === v} className={rol === v ? "is-active" : undefined} onClick={() => setRol(v)}>{t}</button>
        ))}
      </div>
      {lista.isLoading ? <p className="empty">Cargando…</p> : filas.length === 0 ? <p className="empty">{q ? `Nadie coincide con «${q}».` : rol === "equipo" ? "Solo tú tienes acceso al panel." : "No hay cuentas en este filtro."}</p> : (
        <ul className="rows">
          {visibles.map(u => {
            const soyYo = u.id === yo?.id;
            const nombre = u.name || u.email || `Cuenta ${u.id}`;
            const mias = appsDeTexto(u.adminApps);
            return (
              <li key={u.id} className="com-fila">
                <span className="rows__main">
                  <strong>{nombre}{soyYo && <span className="pa-tenue"> (tú)</span>}</strong>
                  <small>{u.email ?? "sin correo"} · {METODO[u.loginMethod ?? ""] ?? u.loginMethod ?? "—"} · desde {fecha(u.createdAt)}</small>
                </span>
                <span className="com-acciones">
                  {u.role === "admin" ? <Badge tone="hot">Acceso completo</Badge> : mias.length ? <Badge tone="ok">{mias.map(a => NOMBRE_APP[a]).join(" · ")}</Badge> : <Badge>Cliente</Badge>}
                  {!soyYo && editando !== u.id && <button type="button" className="pa-accion" onClick={() => setEditando(u.id)}>Acceso</button>}
                  {!soyYo && <Confirmar texto="Borrar" pregunta={`¿Borrar la cuenta de ${nombre}? Sus pedidos se conservan, pero no podrá entrar con esa cuenta.`} si="Sí, borrar" disabled={borrar.isPending} onSi={() => borrar.mutate({ userId: u.id })} />}
                </span>
                {editando === u.id && <Acceso u={u} nombre={nombre} alTerminar={() => setEditando(null)} />}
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
