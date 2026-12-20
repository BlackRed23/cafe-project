import { ArrowDownRight, ArrowRight } from "lucide-react";
import { Link } from "react-router-dom";

const container = "mx-auto w-[calc(100%-2.25rem)] max-w-6xl md:w-[calc(100%-3rem)] xl:w-[calc(100%-4rem)]";
const eyebrow = "text-xs font-bold uppercase tracking-widest text-[var(--sf-green)]";
const button = "inline-flex min-h-12 items-center justify-center gap-5 bg-[var(--sf-green)] px-6 py-3 text-sm font-semibold text-[var(--sf-on-green)] transition-colors hover:bg-[var(--sf-hover)] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--sf-green)] motion-reduce:transition-none";
const link = "inline-flex min-h-11 items-center gap-3 text-sm font-semibold underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-current";

export function HomeHero() {
  return (
    <section
      className="group relative isolate flex min-h-[520px] w-full items-center overflow-hidden bg-[#171310] text-[#f7f2e9] sm:min-h-[580px] lg:min-h-[min(86vh,680px)]"
      aria-labelledby="home-title"
    >
      <img
        src="/images/hero-bg.jpg"
        alt="Những tách cà phê trên bàn gỗ, cạnh khoảng xanh"
        width="1920"
        height="1080"
        fetchPriority="high"
        className="absolute inset-0 -z-20 h-full w-full object-cover object-center transition-transform duration-1000 ease-out group-hover:scale-[1.03] motion-reduce:transition-none"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-gradient-to-r from-[#171310]/92 via-[#171310]/68 to-[#171310]/20"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-gradient-to-t from-[#171310]/70 via-transparent to-[#171310]/30"
      />

      <div className={`${container} relative z-10 py-14 sm:py-16 lg:py-20`}>
        <div className="max-w-xl">
          <p className="text-xs font-bold uppercase tracking-widest text-[#e3ceb1]">
            COFFEE INV <span aria-hidden="true">/</span> GÓC CÀ PHÊ
          </p>
          <h1
            id="home-title"
            className="my-5 font-['Playfair_Display',Georgia,serif] text-[clamp(2.5rem,5.2vw,4.5rem)] leading-[1.08] font-normal tracking-tight text-pretty text-[#f7f2e9]"
          >
            Một tách cà phê.<br />
            <em className="font-normal text-[#c5d8c4]">Một khoảng riêng.</em>
          </h1>
          <p className="max-w-md text-base leading-8 text-[#e8e3da]/90">
            Có ngày cần một ly đậm để bắt đầu. Có ngày chỉ muốn ngồi chậm một chút.
            Chọn hương vị hợp với nhịp sống của bạn.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
            <Link to="/products" className={button}>
              Xem thực đơn <ArrowRight size={18} aria-hidden="true" />
            </Link>
            <a href="#about" className={`${link} text-[#f5ebd8] hover:text-[#e3ceb1]`}>
              Chuyện bên tách cà phê <ArrowDownRight size={16} aria-hidden="true" />
            </a>
          </div>
        </div>
      </div>

      <div className="pointer-events-none absolute right-6 bottom-5 hidden items-center gap-3 rounded-full border border-white/15 bg-black/40 px-4 py-2 text-[11px] font-medium tracking-wider text-[#f7f2e9]/90 uppercase backdrop-blur-md md:flex">
        <span>Thưởng thức theo cách của bạn</span>
        <span aria-hidden="true" className="h-1 w-1 rounded-full bg-[#e3ceb1]" />
        <span className="text-[#e3ceb1]">COFFEE INV</span>
      </div>
    </section>
  );
}

export function BrandStory() {
  return (
    <section id="about" className="scroll-mt-24 bg-[var(--sf-story)] text-[#f7f2e9]" aria-labelledby="home-story-title">
      <div className={`${container} grid min-w-0 items-center gap-9 py-14 md:grid-cols-2 md:gap-12 lg:gap-20 lg:py-24`}>
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-widest text-[#e3ceb1]">LỜI MỜI</p>
          <h2 id="home-story-title" className="mb-6 font-['Playfair_Display',Georgia,serif] text-[clamp(2.1rem,4vw,3.6rem)] leading-tight font-normal tracking-tight">
            Cà phê không cần<br />một dịp <em className="font-normal text-[#e3ceb1]">đặc biệt.</em>
          </h2>
          <p className="mb-4 max-w-md text-base leading-8 text-[#e8e8df]">
            Một buổi sáng còn ngái ngủ, một chiều cần nghỉ tay, hay một cuộc trò chuyện
            chưa muốn kết thúc. Cà phê có thể hiện diện trong những lúc giản dị như thế.
          </p>
          <p className="mb-4 max-w-md text-base leading-8 text-[#e8e8df]">
            Ở Coffee INV, bạn có thể bắt đầu bằng việc chọn một hương vị mình thích,
            rồi thưởng thức theo thói quen riêng.
          </p>
          <Link to="/products" className={`${link} mt-3 text-[#f5ebd8]`}>Tìm món hợp với bạn <ArrowRight size={17} aria-hidden="true" /></Link>
        </div>
        <figure className="group m-0 min-w-0">
          <div className="relative overflow-hidden rounded-3xl bg-black/20 shadow-2xl shadow-black/35 ring-1 ring-white/15">
            <img
              src="/images/about-video-bg.jpg"
              alt="Những người bạn cùng nâng tách cà phê bên bàn"
              width="800"
              height="533"
              loading="lazy"
              decoding="async"
              className="block aspect-[6/5] w-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.04] motion-reduce:transition-none"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/35 via-transparent to-transparent"
            />
          </div>
          <figcaption className="mt-3.5 flex items-center gap-2 text-xs text-[#dce2d8]">
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[#e3ceb1]" />
            <span>Đôi khi, cuộc trò chuyện bắt đầu từ một tách cà phê.</span>
          </figcaption>
        </figure>
      </div>
    </section>
  );
}

export function HomeGallery() {
  return (
    <>
      <section id="gallery" className={`${container} scroll-mt-24 py-16 lg:py-24`} aria-labelledby="home-craft-title">
        <div className="mb-9 flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
          <div>
            <p className={eyebrow}>KHOẢNH KHẮC THƯỜNG NGÀY</p>
            <h2 id="home-craft-title" className="font-['Playfair_Display',Georgia,serif] text-[clamp(2rem,4vw,3.6rem)] leading-tight font-normal tracking-tight">
              Một chút thời gian<br /><em className="font-normal text-[var(--sf-green)]">cho hương vị.</em>
            </h2>
          </div>
          <p className="max-w-sm text-base leading-8 text-[var(--sf-muted)]">
            Pha một tách cà phê, cảm nhận mùi thơm, rồi ngồi xuống.
            Không cần vội vàng để có một khoảng dừng dễ chịu.
          </p>
        </div>
        <div className="grid min-w-0 grid-cols-2 items-start gap-4 md:grid-cols-[1.15fr_.75fr_.9fr] md:gap-7">
          <figure className="group col-span-2 m-0 min-w-0 md:col-span-1">
            <div className="relative overflow-hidden rounded-2xl bg-[var(--sf-soft)] shadow-xl shadow-black/20 ring-1 ring-[var(--sf-line)]">
              <img
                src="/images/gallery-1.jpg"
                alt="Cà phê bên góc bàn có cây xanh"
                width="600"
                height="900"
                loading="lazy"
                decoding="async"
                className="block aspect-[5/4] w-full object-cover transition-transform duration-700 ease-out group-hover:scale-105 motion-reduce:transition-none md:aspect-[3/4]"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/35 via-transparent to-transparent opacity-80 transition-opacity duration-500 group-hover:opacity-100 motion-reduce:transition-none"
              />
            </div>
            <figcaption className="mt-3 flex items-center justify-between text-xs text-[var(--sf-muted)]">
              <span className="font-medium text-[var(--sf-ink)]">Một góc quen</span>
              <span className="font-mono text-[11px] opacity-70">01</span>
            </figcaption>
          </figure>
          <div className="min-w-0 md:pt-16">
            <figure className="group m-0 min-w-0">
              <div className="relative overflow-hidden rounded-2xl bg-[var(--sf-soft)] shadow-xl shadow-black/20 ring-1 ring-[var(--sf-line)]">
                <img
                  src="/images/gallery-2.jpg"
                  alt="Tách cà phê đen nhìn từ trên cao"
                  width="400"
                  height="600"
                  loading="lazy"
                  decoding="async"
                  className="block aspect-[3/4] w-full object-cover transition-transform duration-700 ease-out group-hover:scale-105 motion-reduce:transition-none"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/35 via-transparent to-transparent opacity-80 transition-opacity duration-500 group-hover:opacity-100 motion-reduce:transition-none"
                />
              </div>
              <figcaption className="mt-3 flex items-center justify-between text-xs text-[var(--sf-muted)]">
                <span className="font-medium text-[var(--sf-ink)]">Đậm đà theo sở thích</span>
                <span className="font-mono text-[11px] opacity-70">02</span>
              </figcaption>
            </figure>
            <p className="mt-5 max-w-xs border-t border-[var(--sf-line)] pt-4 text-sm leading-7 text-[var(--sf-muted)]">
              Đậm hay nhẹ, nóng hay đá — mỗi người có một cách uống cà phê của riêng mình.
            </p>
          </div>
          <figure className="group m-0 min-w-0 md:pt-8">
            <div className="relative overflow-hidden rounded-2xl bg-[var(--sf-soft)] shadow-xl shadow-black/20 ring-1 ring-[var(--sf-line)]">
              <img
                src="/images/gallery-3.jpg"
                alt="Những tách cà phê được đặt cạnh nhau trên bàn"
                width="400"
                height="600"
                loading="lazy"
                decoding="async"
                className="block aspect-[4/5] w-full object-cover transition-transform duration-700 ease-out group-hover:scale-105 motion-reduce:transition-none"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/35 via-transparent to-transparent opacity-80 transition-opacity duration-500 group-hover:opacity-100 motion-reduce:transition-none"
              />
            </div>
            <figcaption className="mt-3 flex items-center justify-between text-xs text-[var(--sf-muted)]">
              <span className="font-medium text-[var(--sf-ink)]">Cùng ngồi lại</span>
              <span className="font-mono text-[11px] opacity-70">03</span>
            </figcaption>
          </figure>
        </div>
      </section>
      <section className="border-t border-[var(--sf-line)] bg-[var(--sf-soft)] py-12 lg:py-16" aria-labelledby="home-close-title">
        <div className={`${container} flex flex-wrap items-end justify-between gap-6`}>
          <div>
            <p className={eyebrow}>HẸN BẠN Ở THỰC ĐƠN</p>
            <h2 id="home-close-title" className="mt-4 text-3xl leading-snug font-semibold tracking-tight md:text-4xl">
              Hôm nay, bạn muốn<br />uống gì?
            </h2>
          </div>
          <Link to="/products" className={button}>Chọn một tách cà phê <ArrowRight size={18} aria-hidden="true" /></Link>
        </div>
      </section>
    </>
  );
}
