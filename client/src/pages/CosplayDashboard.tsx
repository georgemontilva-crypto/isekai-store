import { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { trpc } from "@/lib/trpc";
import { comprimirImagen } from "@/lib/comprimirImagen";
import { REFERRAL_TIERS } from "@shared/referral";
import { useAuth } from "@/_core/hooks/useAuth";
import { toast } from "sonner";
import { Gift, User, Package, Zap, Wallet, Tag, LayoutDashboard, Copy, ClipboardList, Settings, Printer, Sparkles, Truck, CheckCircle } from "lucide-react";
import { openLoginModal } from "@/const";
import { APP, enLaWeb } from "@/lib/appActual";
import RecortarImagen from "@/components/RecortarImagen";
import ActivarNotificaciones from "@/components/admin/ActivarNotificaciones";
import InicioGuild from "@/components/guild/InicioGuild";
import BilleteraGuild from "@/components/guild/BilleteraGuild";
import RetiroGuild from "@/components/guild/RetiroGuild";
import BeneficiosGuild from "@/components/guild/BeneficiosGuild";
import { SinPerfilGuild, SinSesionGuild } from "@/components/guild/EntradaGuild";
import { Cargando, Encabezado } from "@/components/portal";
import DescuentosGuild from "@/components/guild/DescuentosGuild";
import ActividadesGuild from "@/components/guild/ActividadesGuild";
import PerfilGuild from "@/components/guild/PerfilGuild";
import KitGuild from "@/components/guild/KitGuild";
import { galeriaComoLista } from "@/lib/galeria";
type Tab = "home" | "activities" | "wallet" | "redeem" | "benefits" | "kit" | "profile";

const TIER_MULTIPLIERS: Record<string, number> = { bronce: 1, plata: 1.5, oro: 2, diamante: 3, platino: 5 };

export function getTierColor(tier: string): string {
  const colors: Record<string, string> = {
    bronce: "#cd7f32", plata: "#c0c0c0", oro: "var(--pt-oro)", diamante: "#7dd3fc", platino: "#e8e8e8",
  };
  return colors[tier] ?? "var(--pt-magenta)";
}

const DISCOUNT_OPTIONS = [
  { pct: 10, cost: 500,  label: "Descuento básico" },
  { pct: 20, cost: 1000, label: "Descuento estándar" },
  { pct: 30, cost: 2000, label: "Descuento premium" },
  { pct: 50, cost: 5000, label: "Descuento VIP" },
];

/**
 * Secciones del portal. El Inicio es el panel de control; desde ahí (y desde
 * el menú) se llega a cada una. `corto` es el rótulo de la barra del teléfono;
 * el kit no va en esa barra (cinco caben bien, seis no): se abre desde Inicio.
 */
const TABS: { id: Tab; label: string; corto: string; icon: React.ElementType; enBarra: boolean; ancla: string }[] = [
  { id: "home",       label: "Inicio",      corto: "Inicio",      icon: LayoutDashboard, enBarra: true,  ancla: "inicio" },
  { id: "activities", label: "Actividades", corto: "Actividades", icon: Zap,             enBarra: true,  ancla: "actividades" },
  { id: "wallet",     label: "Billetera",   corto: "Billetera",   icon: Wallet,          enBarra: true,  ancla: "billetera" },
  { id: "redeem",     label: "Descuentos",  corto: "Descuentos",  icon: Tag,             enBarra: true,  ancla: "descuentos" },
  // Beneficios de las marcas aliadas: en el teléfono se llega desde Inicio
  { id: "benefits",   label: "Beneficios",  corto: "Beneficios",  icon: Gift,            enBarra: false, ancla: "beneficios" },
  { id: "kit",        label: "Mi kit",      corto: "Kit",         icon: Package,         enBarra: false, ancla: "kit" },
  { id: "profile",    label: "Mi perfil",   corto: "Perfil",      icon: User,            enBarra: true,  ancla: "perfil" },
];
const tabDeAncla = (): Tab => TABS.find(t => `#${t.ancla}` === window.location.hash)?.id ?? "home";

export default function CosplayDashboard() {
  const { user, isAuthenticated, loading, logout } = useAuth();
  // La sección abierta va en la dirección (#billetera…): así «atrás» vuelve a
  // la sección anterior y un enlace puede abrir una sección concreta
  const [activeTab, setActiveTabEstado] = useState<Tab>(tabDeAncla);
  const setActiveTab = (tab: Tab) => {
    setActiveTabEstado(tab);
    const ancla = TABS.find(t => t.id === tab)?.ancla ?? "inicio";
    if (window.location.hash !== `#${ancla}`) window.history.pushState(null, "", tab === "home" ? window.location.pathname + window.location.search : `#${ancla}`);
    window.scrollTo({ top: 0 });
  };
  useEffect(() => {
    const alCambiar = () => setActiveTabEstado(tabDeAncla());
    window.addEventListener("popstate", alCambiar);
    window.addEventListener("hashchange", alCambiar);
    return () => { window.removeEventListener("popstate", alCambiar); window.removeEventListener("hashchange", alCambiar); };
  }, []);
  const entradaFoto = useRef<HTMLInputElement>(null);
  const entradaPortada = useRef<HTMLInputElement>(null);
  const [showWithdraw, setShowWithdraw] = useState(false);
  const [profileForm, setProfileForm] = useState({
    artisticName: "", bio: "", photo: "", bannerImage: "",
    instagram: "", tiktok: "", youtube: "", facebook: "", twitter: "",
    gallery: [] as string[],
  });
  const [profileInit, setProfileInit] = useState(false);
  const utils = trpc.useUtils();
  const MIN_WITHDRAWAL_USD = 20;

  const enableProfile = trpc.cosplay.enableMyCosplayerProfile.useMutation({
    onSuccess: () => { utils.cosplay.getMyProfile.invalidate(); toast.success('Perfil de cosplayer activado'); },
    onError: () => toast.error('No se pudo activar el perfil'),
  });

  const cosplayerQuery = trpc.cosplay.getMyProfile.useQuery(undefined, {
    enabled: isAuthenticated,
  });
  const cosplayer = cosplayerQuery.data as any;
  const cpLoading = cosplayerQuery.isLoading;
  const beneficiosMarcas = trpc.cosplay.beneficiosMarcas.useQuery(undefined, { enabled: isAuthenticated && !!cosplayerQuery.data, staleTime: 60_000 });
  // Sin perfil: con qué correo entró y cómo va su solicitud
  const solicitudQuery = trpc.cosplay.miSolicitud.useQuery(undefined, { enabled: isAuthenticated && !cpLoading && !cosplayerQuery.data, retry: false });

  useEffect(() => {
    if (cosplayer && !profileInit) {
      setProfileForm({
        artisticName: cosplayer.artisticName ?? '',
        bio:          cosplayer.bio ?? '',
        photo:        cosplayer.photo ?? '',
        bannerImage:  cosplayer.bannerImage ?? '',
        instagram:    cosplayer.instagram ?? '',
        tiktok:       cosplayer.tiktok ?? '',
        youtube:      cosplayer.youtube ?? '',
        facebook:     cosplayer.facebook ?? '',
        twitter:      cosplayer.twitter ?? '',
        gallery:      galeriaComoLista(cosplayer.gallery),
      });
      setProfileInit(true);
    }
  }, [cosplayer]);

  const { data: activities = [] } = trpc.cosplay.getActivities.useQuery();
  const { data: submissions = [], refetch: refetchSubmissions } = trpc.cosplay.getMySubmissions.useQuery(undefined, { enabled: isAuthenticated && !!cosplayer });
  const { data: historialCodigo = [] } = trpc.cosplay.miHistorialCodigo.useQuery(undefined, { enabled: isAuthenticated && !!cosplayer });

  /** Misiones que todavía puede completar: alimentan el contador de la pestaña */
  const misionesAbiertas = (activities as any[]).filter((act: any) => {
    const totalFases = act.phases ?? 1;
    const hechas = (submissions as any[]).filter((sub: any) => sub.activityId === act.id && sub.status !== 'rejected').length;
    const vencida = act.deadline ? new Date(act.deadline).getTime() < Date.now() : false;
    return hechas < totalFases && !vencida;
  });
  const actividadesPendientes = misionesAbiertas.length;
  const addEvidence = trpc.cosplay.addEvidence.useMutation({
    onSuccess: () => {
      refetchSubmissions();
      toast.success("Enlace añadido");
    },
    // Antes, si fallaba, no se avisaba nada
    onError: (e) => toast.error(e.message || "No se pudo añadir el enlace"),
  });
  const { data: tickets }           = trpc.cosplay.getMyTickets.useQuery(undefined,       { enabled: isAuthenticated && !!cosplayer });
  const { data: discountCodes = [] } = trpc.cosplay.getMyDiscountCodes.useQuery(undefined, { enabled: isAuthenticated && !!cosplayer });
  // Retiros pedidos, con su estado: antes el dinero salía del saldo y no
  // quedaba a la vista ningún rastro de la solicitud
  const { data: misRetiros = [] } = trpc.cosplay.getMyWithdrawals.useQuery(undefined, { enabled: isAuthenticated && !!cosplayer });
  const kitOrderQuery = trpc.orders.myOrders.useQuery(undefined, {
    enabled: isAuthenticated && !!(cosplayer as any)?.kitOrderId,
  });
  const kitOrder = (kitOrderQuery.data?.items ?? []).find((o: any) => o.id === (cosplayer as any)?.kitOrderId);
  const kitSteps = [
    { key: 'pending',       label: 'Orden creada',   icon: ClipboardList },
    { key: 'preparing',     label: 'Preparando',      icon: Settings     },
    { key: 'printing',      label: 'Impresión 3D',    icon: Printer      },
    { key: 'post_printing', label: 'Post impresión',  icon: Sparkles     },
    { key: 'packed',        label: 'Empacado',        icon: Package      },
    { key: 'shipped',       label: 'Enviado',         icon: Truck        },
    { key: 'delivered',     label: 'Entregado',       icon: CheckCircle  },
  ];

  const updateProfile = trpc.cosplay.updateMyProfile.useMutation({
    // Se refresca también lo público: con la caché de un minuto, el perfil y
    // el listado del Guild tardaban en mostrar los cambios.
    onSuccess: () => {
      utils.cosplay.getMyProfile.invalidate();
      utils.cosplay.getCosplayerByUsername.invalidate();
      utils.cosplay.getApprovedCosplayers.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  const uploadImage = trpc.cosplay.uploadImage.useMutation({
    onError: () => toast.error("Error al subir imagen"),
  });
  const submitActivity = trpc.cosplay.submitActivity.useMutation({
    onSuccess: () => { utils.cosplay.getMySubmissions.invalidate(); toast.success("Enviado. El equipo lo revisará pronto."); },
    onError: (e) => toast.error(e.message),
  });
  const redeemDiscount = trpc.cosplay.redeemDiscount.useMutation({
    onSuccess: () => { utils.cosplay.getMyTickets.invalidate(); utils.cosplay.getMyDiscountCodes.invalidate(); utils.cosplay.getMyProfile.invalidate(); },
  });

  const requestWithdrawal = trpc.cosplay.requestWithdrawal.useMutation({
    onSuccess: () => {
      utils.cosplay.getMyProfile.invalidate();
      utils.cosplay.getMyWithdrawals.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });

  const toBase64 = (file: File): Promise<string> =>
    new Promise((res, rej) => {
      const reader = new FileReader();
      reader.onload = ev => res((ev.target?.result as string).split(",")[1]);
      reader.onerror = rej;
      reader.readAsDataURL(file);
    });

  /**
   * Sube una imagen y la guarda en el perfil en el mismo paso.
   *
   * Antes solo cambiaba en pantalla: el aviso decía "Foto actualizada" pero
   * el perfil no se guardaba hasta pulsar el botón de abajo, y quien salía
   * antes la perdía. Además la foto de perfil y la galería se subían sin
   * reducir, a varios megas.
   */
  const subirYGuardar = async (
    file: File,
    aplicar: (url: string) => Partial<typeof profileForm>,
    aviso: string,
  ) => {
    try {
      const comprimido = await comprimirImagen(file);
      const base64Data = await toBase64(comprimido);
      const { url } = await uploadImage.mutateAsync({
        fileName: comprimido.name,
        contentType: comprimido.type,
        base64Data,
      });
      const cambios = aplicar(url);
      setProfileForm(f => ({ ...f, ...cambios }));
      await updateProfile.mutateAsync(cambios as any);
      toast.success(aviso);
    } catch (e: any) {
      toast.error(e?.message ?? "No se pudo subir la imagen");
    }
  };

  /**
   * Foto de perfil y portada: al elegir la imagen se abre el encuadre (mover
   * y acercar), y al tocar «Guardar» se sube recortada y queda guardada.
   */
  const [encuadre, setEncuadre] = useState<{ archivo: File; forma: "perfil" | "portada" } | null>(null);
  const [subiendo, setSubiendo] = useState<"perfil" | "portada" | null>(null);
  const elegir = (forma: "perfil" | "portada") => (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) { toast.error("Elige una imagen"); return; }
    setEncuadre({ archivo: file, forma });
  };
  const guardarEncuadre = async (file: File) => {
    const forma = encuadre!.forma;
    setEncuadre(null);
    setSubiendo(forma);
    try {
      await subirYGuardar(file, url => (forma === "perfil" ? { photo: url } : { bannerImage: url }), forma === "perfil" ? "Foto de perfil actualizada" : "Portada actualizada");
    } finally {
      setSubiendo(null);
    }
  };
  const handleBannerUpload = elegir("portada");
  const handlePhotoUpload = elegir("perfil");

  const handleGalleryUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await subirYGuardar(
      file,
      url => ({ gallery: [...profileForm.gallery, url] }),
      "Foto agregada a la galería",
    );
    e.target.value = "";
  };

  /** Quitar de la galería también se guarda al momento */
  const removeGalleryImage = async (i: number) => {
    const gallery = profileForm.gallery.filter((_, idx) => idx !== i);
    setProfileForm(f => ({ ...f, gallery }));
    try {
      await updateProfile.mutateAsync({ gallery } as any);
      toast.success("Foto quitada");
    } catch (e: any) {
      toast.error(e?.message ?? "No se pudo quitar la foto");
    }
  };

  const handleSaveProfile = () =>
    // Los textos se envían tal cual, vacíos incluidos: antes un campo borrado
    // se mandaba como "sin cambios" y el texto antiguo reaparecía.
    updateProfile.mutate({
      artisticName: profileForm.artisticName?.trim() || undefined,
      bio: profileForm.bio ?? "",
      photo: profileForm.photo || undefined,
      bannerImage: profileForm.bannerImage || undefined,
      gallery: profileForm.gallery,
      instagram: profileForm.instagram?.trim() ?? "",
      tiktok: profileForm.tiktok?.trim() ?? "",
      youtube: profileForm.youtube?.trim() ?? "",
      facebook: profileForm.facebook?.trim() ?? "",
      twitter: profileForm.twitter?.trim() ?? "",
    }, { onSuccess: () => toast.success("Perfil guardado") });

  if (loading || cpLoading) {
    return <div className="pt"><Cargando texto="Cargando tu portal" /></div>;
  }

  if (!isAuthenticated) {
    return <SinSesionGuild entrar={() => openLoginModal()} />;
  }

  if (!cosplayer) {
    // Al admin no se le pide postularse: se activa su propio perfil para que
    // pueda ver el panel tal como lo ven los cosplayers y probar cambios.
    if (user?.role === 'admin') {
      return (
        <div className="pt flex min-h-[70dvh] items-center justify-center px-5 py-12">
          <section className="pt-tarjeta pt-tarjeta--portal w-full max-w-md p-6 sm:p-8">
            <p className="pt-eyebrow">Vista del equipo</p>
            <h1 className="pt-titulo mt-2 text-[26px]">Activa tu perfil de cosplayer</h1>
            <p className="mt-2 text-[15px] leading-relaxed text-pt-texto-2">
              Como administrador puedes crear tu propio perfil para ver este portal tal como lo ven los cosplayers y probar cambios.
            </p>
            <button type="button" onClick={() => enableProfile.mutate()} disabled={enableProfile.isPending} className="pt-boton pt-boton--primario pt-boton--bloque pt-boton--grande mt-6">
              {enableProfile.isPending ? "Activando…" : "Activar mi perfil"}
            </button>
          </section>
        </div>
      );
    }

    return (
      <SinPerfilGuild
        correo={solicitudQuery.data?.correo ?? user?.email ?? null}
        solicitud={(solicitudQuery.data?.solicitud ?? null) as any}
        cargando={solicitudQuery.isLoading}
        salir={() => { void logout(); }}
        irALaWeb={enLaWeb("/")}
        textoWeb={APP === "guild" ? "Ir a Isekai World" : "Ir a la tienda"}
      />
    );
  }

  const tierColor  = getTierColor(cosplayer.tier ?? 'bronce');
  const multiplier = TIER_MULTIPLIERS[cosplayer.tier ?? 'bronce'] ?? 1;

  function renderDescription(text: string) {
    const urlRegex = /(https?:\/\/[^\s]+)/g;
    const parts = text.split(urlRegex);
    return parts.map((part, i) =>
      urlRegex.test(part)
        ? <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="text-pt-magenta-texto underline underline-offset-2 break-all hover:text-pt-texto">{part}</a>
        : <span key={i}>{part}</span>
    );
  }
  const balance    = tickets?.balance ?? 0;

  const inputCls = "w-full px-4 py-3 bg-pt-capa border border-pt-linea rounded-xl text-pt-texto text-sm placeholder:text-[#5f5a70] outline-none focus:border-pt-magenta transition-colors";
  const labelCls = "block text-pt-texto-2 text-sm font-medium mb-2";

  return (
    <div className="pt pb-28 md:pb-20">

      <div className="container max-w-5xl py-6 md:py-10">

        {/* Recorte y selección de foto/portada: disponibles desde Inicio y desde Mi perfil */}
        {encuadre && (
          <RecortarImagen archivo={encuadre.archivo} forma={encuadre.forma} onListo={guardarEncuadre} onCancelar={() => setEncuadre(null)} />
        )}
        <input ref={entradaFoto} type="file" accept="image/*" className="hidden" onChange={handlePhotoUpload} tabIndex={-1} aria-hidden />
        <input ref={entradaPortada} type="file" accept="image/*" className="hidden" onChange={handleBannerUpload} tabIndex={-1} aria-hidden />

        <div className="md:grid md:grid-cols-[220px_minmax(0,1fr)] md:items-start md:gap-10">

        {/* Menú lateral (escritorio). En teléfono la navegación es la barra
            inferior fija (al final del componente) */}
        <nav aria-label="Secciones del portal" className="pt-menu-lateral sticky top-24 hidden md:flex">
          {TABS.map(tab => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            const pendientes = tab.id === "activities" ? actividadesPendientes : 0;
            return (
              <button key={tab.id} type="button" onClick={() => setActiveTab(tab.id)} aria-current={isActive ? "page" : undefined}>
                <Icon aria-hidden />
                <span className="flex-1">{tab.label}</span>
                {pendientes > 0 && <span className="pt-contador pt-contador--vivo" aria-label={`${pendientes} abiertas`}>{pendientes > 9 ? "9+" : pendientes}</span>}
              </button>
            );
          })}
        </nav>

        <div className="min-w-0">
        <AnimatePresence mode="wait">
          <motion.div
            key={activeTab}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.18 }}
          >

            {/* ── INICIO: el panel de control ── */}
            {activeTab === "home" && (
              <InicioGuild
                cosplayer={{ ...cosplayer, photo: profileForm.photo || cosplayer.photo, bannerImage: profileForm.bannerImage || cosplayer.bannerImage }}
                tierColor={tierColor}
                multiplier={multiplier}
                tickets={balance}
                saldo={parseFloat(String(cosplayer.cashBalance ?? "0")) || 0}
                misiones={misionesAbiertas as any[]}
                entregasEnRevision={(submissions as any[]).filter((x: any) => x.status === "pending").length}
                retirosEnRevision={(misRetiros as any[]).filter((r: any) => r.status === "pending").length}
                ventas={new Set((historialCodigo as any[]).map((h: any) => h.referencia)).size}
                codigosDisponibles={(discountCodes as any[]).filter((c: any) => !c.used).length}
                costoMinimoDescuento={Math.min(...DISCOUNT_OPTIONS.map(o => o.cost))}
                beneficiosMarcas={(beneficiosMarcas.data ?? []).length}
                estadoKit={kitOrder && kitOrder.status !== "delivered" ? (kitSteps.find(k => k.key === kitOrder.status)?.label ?? String(kitOrder.status)) : null}
                urlPerfilPublico={cosplayer.username ? enLaWeb(`/cosplay/guild/${cosplayer.username}`) : null}
                ir={setActiveTab}
                onCambiarImagen={cual => (cual === "perfil" ? entradaFoto : entradaPortada).current?.click()}
                subiendo={subiendo}
              />
            )}

            {/* ── MI PERFIL ── */}
            {activeTab === "profile" && (
              <PerfilGuild
                form={profileForm}
                cambiar={c => setProfileForm(f => ({ ...f, ...c }))}
                tierColor={tierColor}
                subiendo={subiendo}
                onCambiarImagen={cual => (cual === "perfil" ? entradaFoto : entradaPortada).current?.click()}
                onAgregarGaleria={handleGalleryUpload}
                onQuitarGaleria={removeGalleryImage}
                guardar={handleSaveProfile}
                guardando={updateProfile.isPending}
                hayCambios={(["artisticName", "bio", "instagram", "tiktok", "youtube", "facebook", "twitter"] as const)
                  .some(k => (profileForm[k] ?? "").trim() !== String(cosplayer?.[k] ?? "").trim())}
                urlPerfilPublico={cosplayer.username ? enLaWeb(`/cosplay/guild/${cosplayer.username}`) : null}
              />
            )}

            {/* ── KIT ── */}
            {activeTab === "kit" && (
              <KitGuild
                tieneKit={!!cosplayer?.kitOrderId}
                cargando={kitOrderQuery.isLoading}
                pedido={(kitOrder as any) ?? null}
                pasos={kitSteps}
              />
            )}

            {/* ── ACTIVIDADES ── */}
            {activeTab === "activities" && (
              <ActividadesGuild
                actividades={activities as any[]}
                entregas={submissions as any[]}
                multiplier={multiplier}
                tierColor={tierColor}
                enviando={submitActivity.isPending}
                enviar={(activityId, url, phase) => submitActivity.mutateAsync({ activityId, evidenceUrl: url, phase })}
                agregando={addEvidence.isPending}
                agregarEnlace={(submissionId, url) => addEvidence.mutateAsync({ submissionId, url })}
                renderDescripcion={renderDescription}
              />
            )}

            {/* ── BILLETERA ── */}
            {activeTab === "wallet" && (
              <div className="max-w-3xl">
                <Encabezado eyebrow="Cosplay Guild" titulo="Billetera" className="mb-5">Tus tickets y tu dinero, cada uno en su lugar. Desliza para pasar de uno a otro.</Encabezado>

                {/* Aviso al teléfono cuando alguien compra con su código */}
                <div className="mb-5 empty:hidden">
                  <ActivarNotificaciones paraPublico />
                </div>

                {/* Tickets y Dinero: dos contenedores que se deslizan de lado */}
                <BilleteraGuild
                  tickets={balance}
                  dinero={parseFloat(String(cosplayer?.cashBalance ?? '0')) || 0}
                  minimoRetiro={MIN_WITHDRAWAL_USD}
                  movimientos={(tickets?.ledger ?? []) as any[]}
                  retiros={misRetiros as any[]}
                  tierColor={tierColor}
                  onCanjear={() => setActiveTab('redeem')}
                  onRetirar={() => setShowWithdraw(true)}
                />
                <RetiroGuild
                  abierto={showWithdraw}
                  alCerrar={() => setShowWithdraw(false)}
                  saldo={parseFloat(String(cosplayer?.cashBalance ?? '0')) || 0}
                  minimo={MIN_WITHDRAWAL_USD}
                  enviando={requestWithdrawal.isPending}
                  enviar={d => requestWithdrawal.mutateAsync(d)}
                />

                {/* Código de referido: qué gana con cada venta */}
                <section className="pt-tarjeta pt-tarjeta--portal mt-6 p-5 sm:p-6" aria-labelledby="codigo-ref">
                  <p id="codigo-ref" className="pt-eyebrow">Tu código de referido</p>
                  <div className="mt-3 flex items-center justify-between gap-3 rounded-pt border border-dashed border-pt-magenta/50 bg-pt-hundido px-4 py-3.5">
                    <span className="pt-cifra truncate text-[20px] tracking-[0.08em] text-pt-magenta-texto">{(cosplayer as any).referralCode ?? "—"}</span>
                    {(cosplayer as any).referralCode && (
                      <button type="button" className="pt-boton pt-boton--secundario pt-boton--chico shrink-0"
                        onClick={() => { navigator.clipboard.writeText((cosplayer as any).referralCode).then(() => toast.success("Código copiado"), () => toast.error("No se pudo copiar")); }}>
                        <Copy aria-hidden /> Copiar
                      </button>
                    )}
                  </div>
                  <p className="mt-3 text-[13px] leading-relaxed text-pt-texto-2">
                    Cada compra pagada con tu código te deja una <strong className="text-pt-oro">comisión en dólares</strong> y <strong className="text-pt-magenta-texto">tickets</strong>. Quien lo usa recibe un <strong className="text-pt-texto">obsequio secreto</strong> con su pedido.
                  </p>
                  <table className="mt-4 w-full text-[13px]">
                    <caption className="sr-only">Lo que ganas por cada venta</caption>
                    <thead><tr className="text-left"><th scope="col" className="pt-eyebrow pb-2 font-normal">Venta</th><th scope="col" className="pt-eyebrow pb-2 text-right">Comisión</th><th scope="col" className="pt-eyebrow pb-2 text-right">Tickets</th></tr></thead>
                    <tbody className="pt-lista">
                      {REFERRAL_TIERS.map(t => (
                        <tr key={t.label} className="border-t border-pt-linea">
                          <td className="py-2.5 text-pt-texto-2">{t.label}</td>
                          <td className="pt-cifra py-2.5 text-right text-[14px] text-pt-oro">${t.cash.toFixed(2)}</td>
                          <td className="pt-cifra py-2.5 text-right text-[14px] text-pt-magenta-texto">+{t.tickets.toLocaleString("es-VE")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>

                {/* Historial del código: comprueba que se está usando, sin exponer quién compró */}
                {(historialCodigo as any[]).length > 0 && (
                  <section className="pt-tarjeta mt-4 p-5 sm:p-6" aria-labelledby="usos-codigo">
                    <h2 id="usos-codigo" className="pt-titulo text-[18px]">Usos de tu código</h2>
                    <p className="mt-1 text-[13px] text-pt-tenue">Cada compra con tu código que quedó pagada.</p>
                    <ul className="pt-lista mt-3">
                      {(historialCodigo as any[]).map((h: any) => (
                        <li key={h.id} className="flex items-center justify-between gap-3 py-3">
                          <span className="min-w-0">
                            <span className="block text-sm font-semibold text-pt-texto">Venta con tu código</span>
                            <span className="block truncate font-mono text-[11.5px] text-pt-tenue">{h.referencia} · {new Date(h.fecha).toLocaleDateString("es-VE", { day: "2-digit", month: "short", year: "numeric" })}</span>
                          </span>
                          <span className="shrink-0 text-right">
                            {h.dinero > 0 && <span className="pt-cifra block text-[15px] text-pt-oro">+${h.dinero.toFixed(2)}</span>}
                            {h.tickets > 0 && <span className="block text-[11.5px] text-pt-tenue">+{h.tickets} tickets</span>}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </div>
            )}

            {/* ── BENEFICIOS DE MARCAS ── */}
            {activeTab === "benefits" && <BeneficiosGuild />}

            {/* ── CANJEAR ── */}
            {activeTab === "redeem" && (
              <DescuentosGuild
                tickets={balance}
                tierColor={tierColor}
                opciones={DISCOUNT_OPTIONS}
                codigos={discountCodes as any[]}
                canjeando={redeemDiscount.isPending}
                canjear={pct => redeemDiscount.mutateAsync({ discountPercent: pct as 10 | 20 | 30 | 50 }) as Promise<{ code: string }>}
                urlTienda={enLaWeb("/tienda")}
              />
            )}

          </motion.div>
        </AnimatePresence>
        </div>
        </div>
      </div>


      {/* Barra inferior tipo app — solo en teléfono */}
      <nav className="pt-barra-app md:hidden" aria-label="Secciones del portal">
        {TABS.filter(tab => tab.enBarra).map(tab => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          const pendientes = tab.id === "activities" ? actividadesPendientes : 0;
          return (
            <button key={tab.id} type="button" aria-current={isActive ? "page" : undefined} onClick={() => setActiveTab(tab.id)} style={{ WebkitTapHighlightColor: "transparent" }}>
              <span className="relative">
                <Icon aria-hidden />
                {pendientes > 0 && <span className="pt-contador pt-contador--vivo absolute -right-3 -top-2 !h-[17px] !min-w-[17px] !px-1 !text-[10px]" aria-label={`${pendientes} abiertas`}>{pendientes > 9 ? "9+" : pendientes}</span>}
              </span>
              {tab.corto}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
