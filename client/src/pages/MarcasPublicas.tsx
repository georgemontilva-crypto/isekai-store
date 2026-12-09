import { useEffect } from "react";
import { Link, useLocation, useRoute } from "wouter";
import { ArrowLeft } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Cargando, Vacio } from "@/components/portal";
import { ListaMarcas, PerfilMarca, type Marca } from "@/components/pass/MarcasPass";

/**
 * Las marcas aliadas en la web del evento: /marcas y /marcas/ID.
 * El mismo perfil que en el Level Pass, abierto a todo el mundo.
 */
export default function MarcasPublicas() {
  const [, ruta] = useRoute("/marcas/:id");
  const [, navegar] = useLocation();
  const { data = [], isLoading } = trpc.patrocinantes.publicos.useQuery(undefined, { staleTime: 5 * 60_000 });
  const marcas = data as Marca[];
  const id = ruta?.id ? Number(ruta.id) : null;
  const abierta = id ? marcas.find(m => m.id === id) ?? null : null;

  useEffect(() => {
    document.title = abierta ? `${abierta.nombre} · Marcas aliadas · Isekai World Fest` : "Marcas aliadas · Isekai World Fest";
    window.scrollTo({ top: 0 });
  }, [abierta?.id]);

  return (
    <main className="pt pb-24">
      <div className="mx-auto max-w-4xl px-5 pt-6 sm:px-8 sm:pt-10">
        {!abierta && (
          <Link href="/" className="pt-boton pt-boton--fantasma pt-boton--chico mb-4 !px-0"><ArrowLeft aria-hidden /> Isekai World Fest</Link>
        )}
        {id && isLoading ? <Cargando texto="Cargando la marca" />
          : id && !abierta ? (
            <Vacio titulo="Esta marca no está disponible" accion={<Link href="/marcas" className="pt-boton pt-boton--secundario">Ver todas las marcas</Link>} />
          ) : abierta ? (
            <PerfilMarca m={abierta} volver={() => navegar("/marcas")} />
          ) : (
            <ListaMarcas marcas={marcas} cargando={isLoading} abrir={i => navegar(`/marcas/${i}`)} />
          )}
      </div>
    </main>
  );
}
