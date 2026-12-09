import { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { trpc } from "@/lib/trpc";
import { comprimirImagen } from "@/lib/comprimirImagen";
import { REFERRAL_TIERS } from "@shared/referral";
import { useAuth } from "@/_core/hooks/useAuth";
import { toast } from "sonner";
import { User, Package, Zap, Wallet, Tag, LayoutDashboard, Copy, ClipboardList, Settings, Printer, Sparkles, Truck, CheckCircle } from "lucide-react";
import { openLoginModal } from "@/const";
import { APP, enLaWeb } from "@/lib/appActual";
import RecortarImagen from "@/components/RecortarImagen";
import ActivarNotificaciones from "@/components/admin/ActivarNotificaciones";
import InicioGuild from "@/components/guild/InicioGuild";
import BilleteraGuild from "@/components/guild/BilleteraGuild";
import DescuentosGuild from "@/components/guild/DescuentosGuild";
import ActividadesGuild from "@/components/guild/ActividadesGuild";
import PerfilGuild from "@/components/guild/PerfilGuild";
import KitGuild from "@/components/guild/KitGuild";
import { galeriaComoLista } from "@/lib/galeria";
type Tab = "home" | "activities" | "wallet" | "redeem" | "kit" | "profile";

const TIER_MULTIPLIERS: Record<string, number> = { bronce: 1, plata: 1.5, oro: 2, diamante: 3, platino: 5 };

export function getTierColor(tier: string): string {
  const colors: Record<string, string> = {
    bronce: "#cd7f32", plata: "#c0c0c0", oro: "#ffd700", diamante: "#7dd3fc", platino: "#e8e8e8",
  };
  return colors[tier] ?? "#e5007d";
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
  { id: "kit",        label: "Mi kit",      corto: "Kit",         icon: Package,         enBarra: false, ancla: "kit" },
  { id: "profile",    label: "Mi perfil",   corto: "Perfil",      icon: User,            enBarra: true,  ancla: "perfil" },
];
const tabDeAncla = (): Tab => TABS.find(t => `#${t.ancla}` === window.location.hash)?.id ?? "home";

export default function CosplayDashboard() {
  const { user, isAuthenticated, loading } = useAuth();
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
  const [withdrawForm, setWithdrawForm] = useState({ amount: '', paymentMethod: '', paymentDetails: '' });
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
      setShowWithdraw(false);
      setWithdrawForm({ amount: '', paymentMethod: '', paymentDetails: '' });
      toast.success('Solicitud de retiro enviada');
    },
    onError: (e) => toast.error(e.message),
  });

  const handleWithdraw = () => {
    const amount = parseFloat(withdrawForm.amount);
    if (!amount || amount < 20) { toast.error('Monto mínimo: $20 USD'); return; }
    if (!withdrawForm.paymentMethod) { toast.error('Selecciona un método de pago'); return; }
    if (!withdrawForm.paymentDetails) { toast.error('Ingresa los datos de pago'); return; }
    requestWithdrawal.mutate({ amount, paymentMethod: withdrawForm.paymentMethod, paymentDetails: withdrawForm.paymentDetails });
  };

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
    return (
      <div className="min-h-screen bg-[#0a0a0a] flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-white/10 border-t-[#e5007d] rounded-full animate-spin" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="min-h-screen bg-[#0a0a0a] flex items-center justify-center p-6">
        <div className="text-center">
          <h2 className="text-2xl font-bold text-white mb-3">Inicia sesión para continuar</h2>
          <button onClick={() => openLoginModal()} className="bg-[#e5007d] text-white px-8 py-3 rounded-full font-bold text-sm hover:bg-[#c4006b] transition-colors">
            Iniciar sesión
          </button>
        </div>
      </div>
    );
  }

  if (!cosplayer) {
    // Al admin no se le pide postularse: se activa su propio perfil para que
    // pueda ver el panel tal como lo ven los cosplayers y probar cambios.
    if (user?.role === 'admin') {
      return (
        <div className="min-h-screen bg-[#0a0a0a] flex items-center justify-center p-6">
          <div className="text-center max-w-md">
            <h2 className="text-2xl font-bold text-white mb-3">Activa tu perfil de cosplayer</h2>
            <p className="text-[#888] mb-6">
              Como administrador puedes crear tu propio perfil para ver este panel
              exactamente como lo ven los cosplayers y probar cambios.
            </p>
            <button
              onClick={() => enableProfile.mutate()}
              disabled={enableProfile.isPending}
              className="bg-[#e5007d] text-white px-8 py-3 rounded-full font-bold text-sm hover:bg-[#c4006b] transition-colors disabled:opacity-60"
            >
              {enableProfile.isPending ? 'Activando...' : 'Activar mi perfil'}
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="min-h-screen bg-[#0a0a0a] flex items-center justify-center p-6">
        <div className="text-center max-w-md">
          <h2 className="text-2xl font-bold text-white mb-3">No eres cosplayer aún</h2>
          {/* El Guild es por invitación: el acceso al formulario llega por QR,
              así que aquí no se ofrece postularse. */}
          <p className="text-[#888] mb-6">
            El Isekai Cosplay Guild es por invitación. Si recibiste una,
            escanea tu código para acceder al formulario.
          </p>
          <a href={enLaWeb("/")} className="inline-block bg-[#e5007d] text-white px-8 py-3 rounded-full font-bold text-sm hover:bg-[#c4006b] transition-colors">
            {APP === "guild" ? "Ir a Isekai World" : "Ir a la tienda"}
          </a>
        </div>
      </div>
    );
  }

  const tierColor  = getTierColor(cosplayer.tier ?? 'bronce');
  const multiplier = TIER_MULTIPLIERS[cosplayer.tier ?? 'bronce'] ?? 1;

  function renderDescription(text: string) {
    const urlRegex = /(https?:\/\/[^\s]+)/g;
    const parts = text.split(urlRegex);
    return parts.map((part, i) =>
      urlRegex.test(part)
        ? <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="text-[#e5007d] underline break-all hover:text-[#c4006b]">{part}</a>
        : <span key={i}>{part}</span>
    );
  }
  const balance    = tickets?.balance ?? 0;

  const inputCls = "w-full px-4 py-3 bg-[#16191f] border border-white/10 rounded-xl text-white text-sm placeholder-[#555] outline-none focus:border-[#e5007d] transition-colors";
  const labelCls = "block text-[#ccc] text-sm font-medium mb-2";

  return (
    <div className="min-h-screen bg-[#0a0a0a] pb-24 md:pb-20">

      <div className="container max-w-5xl py-6 md:py-8">

        {/* Recorte y selección de foto/portada: disponibles desde Inicio y desde Mi perfil */}
        {encuadre && (
          <RecortarImagen archivo={encuadre.archivo} forma={encuadre.forma} onListo={guardarEncuadre} onCancelar={() => setEncuadre(null)} />
        )}
        <input ref={entradaFoto} type="file" accept="image/*" className="hidden" onChange={handlePhotoUpload} tabIndex={-1} aria-hidden />
        <input ref={entradaPortada} type="file" accept="image/*" className="hidden" onChange={handleBannerUpload} tabIndex={-1} aria-hidden />

        <div className="md:grid md:grid-cols-[212px_minmax(0,1fr)] md:items-start md:gap-8">

        {/* Menú lateral (escritorio). En teléfono la navegación es la barra
            inferior fija (al final del componente) */}
        <nav aria-label="Secciones del portal" className="sticky top-20 hidden md:block">
          <ul className="flex flex-col gap-1">
            {TABS.map(tab => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              const pendientes = tab.id === "activities" ? actividadesPendientes : 0;
              return (
                <li key={tab.id}>
                  <button
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    aria-current={isActive ? "page" : undefined}
                    className={`flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3.5 text-left text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#e5007d] ${
                      isActive ? "bg-[#e5007d]/12 text-white" : "text-[#9a9aa4] hover:bg-white/[0.04] hover:text-white"
                    }`}
                  >
                    <Icon className={`h-4 w-4 shrink-0 ${isActive ? "text-[#ff5fb0]" : ""}`} aria-hidden />
                    <span className="flex-1">{tab.label}</span>
                    {pendientes > 0 && (
                      <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#e5007d] px-1.5 text-[11px] font-black text-white" aria-label={`${pendientes} abiertas`}>
                        {pendientes > 9 ? "9+" : pendientes}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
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
              <div className="max-w-2xl mx-auto">

                {/* Aviso al teléfono cuando alguien compra con su código */}
                <div className="mb-6 empty:hidden">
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

                {/* Referral code */}
                <div className="bg-[#16191f] border border-white/10 rounded-2xl p-6 mb-8">
                  <p className="text-[#888] text-xs uppercase tracking-widest mb-3">Mi código de referido</p>
                  <div className="flex items-center justify-between bg-[#0a0a0a] border border-dashed border-[#e5007d]/50 rounded-xl px-5 py-4">
                    <span className="text-[#e5007d] font-black tracking-widest text-lg">
                      {(cosplayer as any).referralCode ?? '—'}
                    </span>
                    {(cosplayer as any).referralCode && (
                      <button
                        onClick={() => { navigator.clipboard.writeText((cosplayer as any).referralCode); toast.success('Código copiado'); }}
                        className="text-xs text-[#888] hover:text-white transition-colors flex items-center gap-1"
                      >
                        <Copy size={14} /> Copiar
                      </button>
                    )}
                  </div>
                  <p className="text-[#555] text-xs mt-3 leading-relaxed">
                    Comparte este código con tus seguidores. Cada vez que alguien compre usándolo y su pago sea confirmado,
                    recibes una <strong className="text-[#ffd700]">comisión fija en USD</strong> más
                    <strong className="text-[#e5007d]"> tickets</strong>, según el monto de la venta.
                    Además, quien lo use recibe un <strong className="text-white">obsequio secreto</strong> con su pedido.
                  </p>

                  {/* Cuánto se gana por cada tramo de venta */}
                  <div className="mt-3 overflow-hidden rounded-xl border border-white/10">
                    {REFERRAL_TIERS.map((t, i) => (
                      <div
                        key={t.label}
                        className={`flex items-center justify-between gap-3 px-3 py-2 text-xs ${i % 2 ? 'bg-white/[0.03]' : ''}`}
                      >
                        <span className="text-[#888]">Venta de {t.label}</span>
                        <span className="flex items-center gap-2.5 shrink-0">
                          <strong className="text-[#ffd700]">${t.cash.toFixed(2)}</strong>
                          <span className="font-bold text-[#e5007d]">+{t.tickets.toLocaleString()}</span>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Historial del código: comprueba que se está usando, sin
                    exponer quién compró. */}
                {(historialCodigo as any[]).length > 0 && (
                  <div className="mb-8 rounded-2xl border border-white/10 bg-[#16191f] p-5">
                    <p className="mb-1 text-sm font-bold text-white">Usos de tu código</p>
                    <p className="mb-4 text-xs text-[#888]">
                      Cada vez que alguien compra con tu código y el pedido queda pagado.
                    </p>

                    <div className="flex flex-col gap-2">
                      {(historialCodigo as any[]).map((h: any) => (
                        <div
                          key={h.id}
                          className="flex items-center justify-between gap-3 border-b border-white/[0.06] pb-2 last:border-0"
                        >
                          <div className="min-w-0">
                            <p className="text-sm text-white">Uso de código</p>
                            <p className="font-mono text-[11px] text-[#777]">
                              {h.referencia} ·{" "}
                              {new Date(h.fecha).toLocaleDateString("es-VE", {
                                day: "2-digit", month: "short", year: "numeric",
                              })}
                            </p>
                          </div>
                          <div className="shrink-0 text-right">
                            {h.dinero > 0 && (
                              <p className="text-sm font-black text-[#e5007d]">
                                +${h.dinero.toFixed(2)}
                              </p>
                            )}
                            {h.tickets > 0 && (
                              <p className="text-[11px] text-[#888]">+{h.tickets} tickets</p>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}


                {/* Withdrawal modal */}
                {showWithdraw && (
                  <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4">
                    <div className="bg-[#16191f] border border-white/10 rounded-2xl p-6 w-full max-w-md">
                      <h3 className="text-white font-black text-lg mb-4">Solicitar retiro</h3>
                      <p className="text-[#888] text-sm mb-4">
                        Balance disponible: <strong className="text-[#ffd700]">${parseFloat(String(cosplayer?.cashBalance ?? '0')).toFixed(2)} USD</strong>
                      </p>
                      <div className="flex flex-col gap-4">
                        <div>
                          <label className="text-[#ccc] text-sm mb-1 block">Monto a retirar en USD (mín. $20.00 USD)</label>
                          <input
                            type="number"
                            min={MIN_WITHDRAWAL_USD}
                            max={parseFloat(String(cosplayer?.cashBalance ?? '0'))}
                            value={withdrawForm.amount}
                            onChange={e => setWithdrawForm({ ...withdrawForm, amount: e.target.value })}
                            className="w-full bg-white/[0.06] border border-white/10 rounded-xl px-4 py-3 text-white text-sm outline-none focus:border-[#e5007d]"
                            placeholder="20.00"
                          />
                        </div>
                        <div>
                          <label className="text-[#ccc] text-sm mb-1 block">Método de pago</label>
                          <select
                            value={withdrawForm.paymentMethod}
                            onChange={e => setWithdrawForm({ ...withdrawForm, paymentMethod: e.target.value })}
                            className="w-full bg-white/[0.06] border border-white/10 rounded-xl px-4 py-3 text-white text-sm outline-none focus:border-[#e5007d]"
                          >
                            <option value="">Selecciona método</option>
                            <option value="binance">Binance Pay</option>
                            <option value="zelle">Zelle</option>
                            <option value="pago_movil">Pago Móvil</option>
                            <option value="paypal">PayPal</option>
                          </select>
                        </div>
                        <div>
                          <label className="text-[#ccc] text-sm mb-1 block">Datos de pago</label>
                          <textarea
                            value={withdrawForm.paymentDetails}
                            onChange={e => setWithdrawForm({ ...withdrawForm, paymentDetails: e.target.value })}
                            placeholder="Email de Binance, número de Zelle, etc."
                            rows={3}
                            className="w-full bg-white/[0.06] border border-white/10 rounded-xl px-4 py-3 text-white text-sm outline-none focus:border-[#e5007d] resize-none"
                          />
                        </div>
                      </div>
                      <div className="flex gap-3 mt-6">
                        <button
                          onClick={() => setShowWithdraw(false)}
                          className="flex-1 border border-white/10 text-[#888] py-3 rounded-xl text-sm"
                        >
                          Cancelar
                        </button>
                        <button
                          onClick={handleWithdraw}
                          disabled={requestWithdrawal.isPending}
                          className="flex-1 bg-[#ffd700] text-black py-3 rounded-xl text-sm font-bold disabled:opacity-50"
                        >
                          {requestWithdrawal.isPending ? 'Enviando...' : 'Solicitar retiro'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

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
      <nav
        className="fixed inset-x-0 bottom-0 z-40 border-t border-white/[0.08] bg-[#111]/95 backdrop-blur md:hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <div className="flex">
          {TABS.filter(tab => tab.enBarra).map(tab => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            const pendientes = tab.id === "activities" ? actividadesPendientes : 0;
            return (
              <button
                key={tab.id}
                aria-current={isActive ? "page" : undefined}
                onClick={() => setActiveTab(tab.id)}
                className="relative flex flex-1 flex-col items-center justify-center gap-0.5 transition-transform active:scale-95"
                style={{ minHeight: 58, WebkitTapHighlightColor: 'transparent' }}
              >
                {isActive && <span className="absolute top-0 h-0.5 w-8 rounded-full bg-[#e5007d]" />}
                <div className="relative">
                  <Icon className={`h-5 w-5 ${isActive ? 'text-[#e5007d]' : 'text-[#777]'}`} />
                  {pendientes > 0 && (
                    <span className="absolute -right-2 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#e5007d] px-1 text-[10px] font-black text-white">
                      {pendientes > 9 ? '9+' : pendientes}
                    </span>
                  )}
                </div>
                <span className={`text-[10px] font-bold ${isActive ? 'text-[#e5007d]' : 'text-[#777]'}`}>
                  {tab.corto}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
