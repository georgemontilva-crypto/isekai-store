import { useState, type ReactNode } from "react";
import { Check, Info, LayoutGrid, Sparkles, Tag, Ticket, Wallet, Zap, User, Copy } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { Aviso, Boton, Campo, CampoLista, Chip, Cifra, Encabezado, Eyebrow, Pestanas, Progreso, Segmentos, Tarjeta, Vacio, Cargando } from "@/components/portal";

/**
 * Referencia del sistema Portal: todas las piezas juntas, para revisarlas y
 * para copiar de aquí al construir cada app. Solo la ven los administradores
 * (y en desarrollo).
 */

const COLORES: [string, string, string][] = [
  ["Fondo", "--pt-fondo", "Detrás de todo"],
  ["Capa", "--pt-capa", "Tarjetas"],
  ["Capa 2", "--pt-capa-2", "Elevado, activo"],
  ["Hundido", "--pt-hundido", "Campos, controles"],
  ["Texto", "--pt-texto", "Principal"],
  ["Texto 2", "--pt-texto-2", "Secundario"],
  ["Tenue", "--pt-tenue", "Rótulos, fechas"],
  ["Magenta", "--pt-magenta", "Marca"],
  ["Magenta texto", "--pt-magenta-texto", "Enlaces, activo"],
  ["Violeta", "--pt-violeta", "Portal"],
  ["Cian", "--pt-cian", "Portal, foco"],
  ["Oro", "--pt-oro", "Dinero y tickets"],
  ["Éxito", "--pt-exito", "Aprobado, pagado"],
  ["Error", "--pt-error", "Rechazado, fallo"],
];

function Seccion({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section className="mt-12">
      <Eyebrow className="mb-4">{titulo}</Eyebrow>
      {children}
    </section>
  );
}

export default function SistemaPortal() {
  const { user, loading } = useAuth();
  const [pestana, setPestana] = useState<"abiertas" | "revision" | "historial">("abiertas");
  const [metodo, setMetodo] = useState("pago_movil");
  if (loading) return <div className="pt"><Cargando /></div>;
  if (!import.meta.env.DEV && user?.role !== "admin") return <div className="pt"><Vacio className="mx-auto mt-24 max-w-md" titulo="Esta página es del equipo" /></div>;

  return (
    <div className="pt pb-28">
      <div className="mx-auto max-w-5xl px-5 pt-12 sm:px-8">
        <Encabezado eyebrow="Isekai World · Sistema de diseño" titulo={<>Portal <span className="pt-texto-portal">v1</span></>}>
          La base común de todas las apps: la web, la tienda, el Level Pass, el Guild, el portal de tiendas y el panel. Tres ideas la distinguen: el degradado de portal marca lo activo y el progreso, las cifras van en ventanas de estado con esquinas de visor, y la acción principal tiene dos esquinas cortadas.
        </Encabezado>

        <Seccion titulo="Colores">
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
            {COLORES.map(([nombre, v, uso]) => (
              <li key={v} className="pt-tarjeta overflow-hidden">
                <span className="block h-14" style={{ background: `var(${v})`, borderBottom: "1px solid var(--pt-linea)" }} />
                <span className="block p-3"><strong className="block text-[13px] text-pt-texto">{nombre}</strong><span className="block text-[11.5px] text-pt-tenue">{uso}</span></span>
              </li>
            ))}
            <li className="pt-tarjeta col-span-2 overflow-hidden sm:col-span-4 lg:col-span-7">
              <span className="block h-10" style={{ background: "var(--pt-portal)" }} />
              <span className="block p-3"><strong className="block text-[13px] text-pt-texto">Portal</strong><span className="block text-[11.5px] text-pt-tenue">Lo activo, el progreso y lo destacado. Nunca de fondo para texto.</span></span>
            </li>
          </ul>
        </Seccion>

        <Seccion titulo="Letras">
          <Tarjeta className="grid gap-6 p-6 sm:grid-cols-2 sm:p-8">
            <div>
              <p className="pt-eyebrow">Antetítulo · Saira ancha</p>
              <p className="pt-titulo mt-2 text-[34px]">Título de pantalla</p>
              <p className="pt-titulo mt-3 text-[22px]">Título de sección</p>
              <p className="pt-cifra mt-4 text-[44px] text-pt-oro">$1.250,00</p>
            </div>
            <div className="text-[15px] leading-relaxed text-pt-texto-2">
              <p><strong className="text-pt-texto">Inter para leer.</strong> Párrafos, formularios, listas y datos. Tamaño base de 15 px, y nunca menos de 12 px.</p>
              <p className="mt-3"><strong className="text-pt-texto">Saira para mirar.</strong> Títulos, cifras, botones y pestañas. Su eje de ancho le da a la marca una voz propia sin usar más letras.</p>
              <p className="mt-3 text-pt-tenue">Texto tenue para fechas y rótulos.</p>
            </div>
          </Tarjeta>
        </Seccion>

        <Seccion titulo="Botones">
          <Tarjeta className="flex flex-wrap items-center gap-3 p-6">
            <Boton variante="primario" icono={<Sparkles />}>Acción principal</Boton>
            <Boton variante="oro" icono={<Wallet />}>Retirar dinero</Boton>
            <Boton variante="secundario">Secundaria</Boton>
            <Boton variante="fantasma">Ver más</Boton>
            <Boton variante="peligro">Eliminar</Boton>
            <Boton variante="primario" disabled>Deshabilitado</Boton>
            <Boton variante="secundario" tamano="chico" icono={<Copy />}>Copiar</Boton>
          </Tarjeta>
          <p className="mt-3 text-sm text-pt-tenue">Solo una acción principal (con corte) por pantalla. El dorado es para acciones con dinero o tickets.</p>
        </Seccion>

        <Seccion titulo="Pestañas y chips">
          <Tarjeta className="p-6">
            <Pestanas etiqueta="Ejemplo" activa={pestana} alCambiar={setPestana} pestanas={[{ id: "abiertas", etiqueta: "Abiertas", n: 3, vivo: true }, { id: "revision", etiqueta: "En revisión", n: 2 }, { id: "historial", etiqueta: "Historial" }]} className="max-w-lg" />
            <div className="mt-5 flex flex-wrap gap-2">
              <Chip>Neutro</Chip><Chip tono="magenta">+400 tickets</Chip><Chip tono="oro" icono={<Ticket />}>350</Chip><Chip tono="exito" icono={<Check />}>Pagado</Chip><Chip tono="error">Rechazado</Chip><Chip tono="violeta">Oro ×2</Chip><Chip tono="cian">3 fases</Chip>
            </div>
          </Tarjeta>
        </Seccion>

        <Seccion titulo="Ventanas de estado">
          <div className="grid gap-3 sm:grid-cols-4">
            <Tarjeta hud="oro" className="p-5"><Cifra rotulo="Tickets" valor="350" tono="oro" detalle="Canjeables" /></Tarjeta>
            <Tarjeta hud className="p-5"><Cifra rotulo="Saldo" valor="$35.00" detalle="Desde $20 se retira" /></Tarjeta>
            <Tarjeta hud="cian" className="p-5"><Cifra rotulo="Actividades" valor="12" detalle="2 en revisión" /></Tarjeta>
            <Tarjeta hud className="p-5"><Cifra rotulo="Ventas" valor="8" tono="magenta" detalle="Con tu código" /></Tarjeta>
          </div>
        </Seccion>

        <Seccion titulo="Tarjetas">
          <div className="grid gap-4 sm:grid-cols-2">
            <Tarjeta portal className="p-6">
              <div className="flex items-start justify-between gap-3">
                <div><p className="pt-eyebrow">Publicación · 3 fases</p><h3 className="pt-titulo mt-1.5 text-[19px]">Serie: tres días con el casco</h3></div>
                <Chip tono="magenta">+400</Chip>
              </div>
              <p className="mt-2 text-sm leading-relaxed text-pt-texto-2">Sube una publicación distinta durante tres días usando el casco.</p>
              <div className="mt-4"><div className="mb-2 flex justify-between text-xs"><span className="font-bold text-pt-texto">Fase 2 de 3</span><span className="text-pt-tenue">1 enviada</span></div><Segmentos total={3} llenos={1} etiqueta="1 de 3 fases" /></div>
              <Boton variante="primario" bloque className="mt-5">Enviar fase 2</Boton>
            </Tarjeta>
            <Tarjeta tocable className="p-6">
              <p className="pt-eyebrow">Descuento</p>
              <p className="pt-cifra mt-2 text-[40px] text-pt-texto">20%</p>
              <p className="mt-1 text-sm text-pt-tenue">750 tickets · te faltan 400</p>
              <Progreso valor={350} max={750} etiqueta="350 de 750 tickets" className="mt-4" />
              <Boton variante="secundario" bloque className="mt-5" disabled>Te faltan 400</Boton>
            </Tarjeta>
          </div>
        </Seccion>

        <Seccion titulo="Formulario">
          <Tarjeta className="grid gap-5 p-6 sm:grid-cols-2">
            <Campo etiqueta="Monto en dólares" inputMode="decimal" placeholder="20.00" ayuda="Se descuenta de tu saldo al pedirlo." />
            <Campo etiqueta="Teléfono afiliado" defaultValue="0414 12" error="Escribe un celular venezolano de 11 dígitos, como 0414-1234567" />
            <CampoLista etiqueta="Banco" defaultValue=""><option value="">Elige tu banco</option><option>0134 · Banesco</option></CampoLista>
            <div>
              <p className="pt-etiqueta">¿Cómo quieres cobrar?</p>
              <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Método">
                {[["pago_movil", "Pago Móvil"], ["zelle", "Zelle"]].map(([id, t]) => (
                  <button key={id} type="button" role="radio" aria-checked={metodo === id} className="pt-opcion" onClick={() => setMetodo(id)}>{t}{metodo === id && <Check className="h-4 w-4 text-pt-magenta-texto" aria-hidden />}</button>
                ))}
              </div>
            </div>
          </Tarjeta>
        </Seccion>

        <Seccion titulo="Avisos y estados">
          <div className="grid gap-3 sm:grid-cols-2">
            <Aviso icono={<Info />}>Neutro: un dato útil, sin urgencia.</Aviso>
            <Aviso tono="error" icono={<Info />}><strong>Motivo:</strong> el enlace es privado, hazlo público.</Aviso>
            <Aviso tono="exito" icono={<Check />}>Tu retiro fue pagado.</Aviso>
            <Aviso tono="oro" icono={<Wallet />}>Puedes retirar desde $20.00.</Aviso>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Vacio icono={<Zap />} titulo="No hay actividades abiertas" accion={<Boton variante="secundario" tamano="chico">Ver historial</Boton>}>Cuando el equipo publique una nueva, aparecerá aquí.</Vacio>
            <Tarjeta className="flex flex-col gap-3 p-6"><div className="pt-esqueleto h-5 w-1/2" /><div className="pt-esqueleto h-4 w-full" /><div className="pt-esqueleto h-4 w-4/5" /><div className="pt-esqueleto mt-2 h-11 w-full" /></Tarjeta>
          </div>
        </Seccion>

        <Seccion titulo="Navegación">
          <div className="grid gap-4 sm:grid-cols-[220px_1fr]">
            <Tarjeta className="p-3"><nav className="pt-menu-lateral" aria-label="Ejemplo">
              <a href="#" aria-current="page"><LayoutGrid />Inicio</a><a href="#"><Zap />Actividades</a><a href="#"><Wallet />Billetera</a><a href="#"><Tag />Descuentos</a><a href="#"><User />Perfil</a>
            </nav></Tarjeta>
            <Tarjeta className="relative h-[150px] overflow-hidden">
              <p className="p-5 text-sm text-pt-tenue">En teléfono, la barra de abajo:</p>
              <nav className="pt-barra-app" style={{ position: "absolute" }} aria-label="Ejemplo móvil">
                <a href="#" aria-current="page"><LayoutGrid />Inicio</a><a href="#"><Zap />Actividades</a><a href="#"><Wallet />Billetera</a><a href="#"><Tag />Descuentos</a><a href="#"><User />Perfil</a>
              </nav>
            </Tarjeta>
          </div>
        </Seccion>
      </div>
    </div>
  );
}
