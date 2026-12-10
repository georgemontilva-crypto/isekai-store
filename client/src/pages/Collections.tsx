import { trpc } from "@/lib/trpc";
import { Link } from "wouter";
import { useSEO } from "@/hooks/useSEO";
import { ArrowRight } from "lucide-react";
import { urlDeTienda } from "@/lib/appActual";

export default function Collections() {
  useSEO({
    title: "Universos — Isekai World",
    description: "Explora todas nuestras colecciones de figuras 3D de anime y gaming.",
    url: urlDeTienda("/collections"),
  });

  const { data: categories = [] } = trpc.categories.list.useQuery();

  return (
    <div className="min-h-screen bg-white">

      {/* Header */}
      <div className="border-b border-[#f0f0f0] py-12 px-4 lg:px-8">
        <div className="mx-auto px-4 lg:px-8" style={{ maxWidth: '1600px' }}>
          <p className="text-xs tracking-widest uppercase text-[#e5007d] mb-2">Isekai World</p>
          <h1 className="ev-display text-4xl text-[#111] lg:text-6xl">Universos</h1>
          <p className="text-[#999] mt-2">Explora todos nuestros universos</p>
        </div>
      </div>

      {/* Grid — mismo estilo que mega menú */}
      <div className="mx-auto px-4 lg:px-8 py-12" style={{ maxWidth: '1600px' }}>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
          {categories.map((cat: any) => (
            <Link
              key={cat.id}
              href={`/catalog?category=${cat.slug}`}
              className="group relative flex flex-col overflow-hidden ev-notch shadow-sm bg-white"
            >
              <div className="aspect-[4/3] overflow-hidden">
                <img
                  src={cat.imageUrl}
                  alt={cat.name}
                  width={400}
                  height={300}
                  className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                />
              </div>
              <div className="px-4 py-3 flex items-start justify-between gap-2 text-[#1a1a1a]">
                <div>
                  <div className="ev-display text-[13px] leading-tight">{cat.name}</div>
                  {cat.description && (
                    <div className="text-[11px] mt-0.5 leading-snug text-[#888]">{cat.description}</div>
                  )}
                </div>
                <ArrowRight size={14} className="shrink-0 mt-0.5 transition-transform duration-200 group-hover:translate-x-1" />
              </div>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
