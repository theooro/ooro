import { useEffect, useRef } from "react";

export function CityRide() {
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = strip.current!;
    const auto = node.querySelector<SVGSVGElement>(".city-auto")!;
    const body = auto.querySelector<SVGGElement>(".coach")!;
    const wheels = auto.querySelectorAll<SVGGElement>(".hub");
    const train = node.querySelector<SVGGElement>(".metro")!;
    const skyline = node.querySelector<SVGGElement>(".horizon")!;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0, last = 0, elapsed = 0, visible = false;
    let width = node.clientWidth, scale = auto.clientWidth / 180;
    function draw() {
      const t = motion.matches ? .5 : Math.min(1, elapsed / 11500);
      const progress = t * t * (3 - 2 * t);
      const x = width * .08 + (width * .84 - 180 * scale) * progress;
      auto.style.transform = "translateX(" + x + "px)";
      // Wheel radius is 14 drawing units. Arc length equals distance on the road.
      wheels.forEach(w => w.setAttribute("transform", "rotate(" + (x / scale / 14 * 180 / Math.PI) + ")"));
      body.setAttribute("transform", "translate(0 " + Math.sin(x / 19) * .65 + ")");
      train.setAttribute("transform", "translate(" + (1260 - progress * 1060) + " 72)");
      skyline.setAttribute("transform", "translate(" + (-32 * progress) + " 0)");
    }
    function tick(now: number) {
      if(last) elapsed += Math.min(70, now - last);
      last = now;
      draw();
      if(elapsed < 11500) frame = requestAnimationFrame(tick);
    }
    function update() {
      cancelAnimationFrame(frame);
      last = 0;
      draw();
      if(visible && !document.hidden && !motion.matches && elapsed < 11500)
        frame = requestAnimationFrame(tick);
    }
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; update() });
    const resize = new ResizeObserver(() => {width = node.clientWidth; scale = auto.clientWidth / 180; if(scale) draw()});
    observer.observe(node);
    resize.observe(node);
    motion.addEventListener("change",update);
    document.addEventListener("visibilitychange",update);
    return () => {
      observer.disconnect(); resize.disconnect(); cancelAnimationFrame(frame);
      motion.removeEventListener("change",update);
      document.removeEventListener("visibilitychange",update);
    };
  }, []);
  return <div className="city-ride" ref={strip} aria-hidden="true">
    <svg viewBox="0 0 2000 240" preserveAspectRatio="xMidYMid slice" width="100%" height="100%" fill="var(--facade)" stroke="currentColor" strokeWidth="1.3">
      <defs>
        <pattern id="city-glass" width="24" height="18" patternUnits="userSpaceOnUse">
          <rect width="24" height="18" fill="var(--facade)" stroke="none"/><path d="M0 17H24M4 0V17" opacity=".55"/>
          <path d="M6 4h11v9H6Z" fill="var(--light)" stroke="none"/>
        </pattern>
        <pattern id="city-shade" patternUnits="userSpaceOnUse" width="5" height="5"><path d="M0 5 5 0" strokeWidth=".7"/></pattern>
        <g id="rain-tree"><path d="M-5 0Q-1-38-22-57L0-42 25-69Q4-37 6 0Z"/>
          <path fill="var(--leaf)" d="M-12-45C-49-33-62-64-35-76Q-23-111 8-94C41-105 62-69 42-53Q37-30-12-45Z"/>
          <path fill="none" d="M0-42V-73M-2-53-25-67M4-61 24-78M-40-61q6-8 14-12M13-50q17 3 25-14"/></g>
        <g id="shop"><path d="M0 0V-81H155V0Z"/><path d="M-4-81H160V-74H-4ZM8-69H147V-48H8Z"/>
          <path d="M10-39H145V0H10Z" fill="var(--light)"/><path d="M35 0V-39M62 0V-39M87 0V-39M115 0V-39M9-10H61M88-10H145"/>
          <path d="M5-48H150L157-34H-2Z" fill="var(--leaf)"/>
          <path d="M6-47H149" strokeDasharray="8 8" strokeWidth="8" transform="translate(0 5)" stroke="var(--facade)"/></g>
      </defs>
      <g className="horizon" opacity=".58">
        {Array.from({length:24},(_,i)=><g key={i} transform={`translate(${i*90} ${[42,15,62,79,30][i%5]})`}>
          <path d="M0 174V0H65L80 10V174Z" fill="url(#city-glass)"/><path d="M65 0V174H80V10ZM14 0V-9H44V0" fill="url(#city-shade)"/></g>)}
      </g>
      <g className="metro" transform="translate(730 72)">
        <path d="M0 0Q2-31 34-31H389Q420-31 431 0Z"/><path d="M10-7Q18-25 33-25H398L418-7Z" fill="var(--light)"/>
        <path d="M43-25H391" strokeWidth="17" strokeDasharray="5 19" transform="translate(0 9)"/>
        <path d="M7-3H424" stroke="#9564a5" strokeWidth="4"/>
      </g>
      <path d="M0 73H2000V87H0Z"/><path d="M0 82H2000" opacity=".45" strokeWidth="4"/>
      {Array.from({length:7},(_,i)=><path key={i} transform={`translate(${i*335} 87)`} d="M-42 0H42L13 23V98H-13V23Z"/>)}
      {['DARSHINI','BOOK HOUSE','COFFEE WORKS','FLOWER MARKET','BAKERY'].map((label,i)=><g key={label} transform={`translate(${i*425+30} 180)`}>
        <path d="M0 0V-130H125V0Z M-5-136H130V-129H-5Z"/>
        <path fill="url(#city-glass)" d="M10-117H115V-87H10Z"/><use href="#shop"/>
        <text x="77" y="-54" textAnchor="middle" fontSize="12" letterSpacing="1" fill="currentColor" stroke="none">{label}</text>
        <g transform="translate(296 0)">
          <path d="M-17 0V-86H79V0ZM4-86V-98H36V-86"/>
          {[-74,-39].map(y=><g key={y} transform={`translate(0 ${y})`}>
            <path d="M-6 0H18V25H-6ZM35 0H67V25H35Z" fill="var(--light)"/>
            <path d="M-21 13H83V25H-21ZM-22 25H84V29H-22Z"/>
            <path d="M-19 19H82" strokeDasharray="1 5" strokeWidth="10"/>
          </g>)}
        </g>
        <use href="#rain-tree" x="205"/><use href="#rain-tree" x="390"/>
        <path d="M265 0V-96Q265-110 281-110H302" fill="none" strokeWidth="3"/>
        <path d="M281-111H307L315-104H279Z" fill="var(--light)"/>
      </g>)}
      <path d="M0 180H2000V240H0Z" fill="var(--road)"/><path d="M0 187H2000M0 232H2000"/>
      <path d="M0 184H2000" strokeDasharray="16 16" strokeWidth="5" opacity=".35"/>
      {[0,1,2,3,4].map(i=><path key={i} d="M1200 191h78l7 4h-80Z" transform={`translate(${i*12} ${i*8})`} fill="var(--facade)" stroke="none"/>)}
    </svg>
    <svg className="city-auto" viewBox="0 0 180 120" stroke="#172721" strokeWidth="2" strokeLinejoin="round">
      <defs>
        <linearGradient id="beam"><stop stopColor="#ffe499" stopOpacity=".55"/><stop offset="1" stopColor="#ffe499" stopOpacity="0"/></linearGradient>
        <linearGradient id="hood" x2="0" y2="1"><stop stopColor="#ffe47a"/><stop offset=".6" stopColor="#f4b81b"/><stop offset="1" stopColor="#b77707"/></linearGradient>
        <linearGradient id="chassis" x2="0" y2="1"><stop stopColor="#51ae77"/><stop offset="1" stopColor="#005134"/></linearGradient>
      </defs>
      <ellipse cx="88" cy="114" rx="84" ry="4" stroke="none" opacity=".23"/>
      {[33,146].map(x=><g key={x} transform={`translate(${x} 100)`}><circle r="14" fill="#212422"/><circle r="9" fill="#ced1bf"/><g className="hub"><path d="M-7 0H7M0-7V7M-5-5 5 5M-5 5 5-5"/><circle r="3" fill="#eef2de"/></g></g>)}
      <g className="coach">
        <path d="M8 81V28Q8 6 28 6H117Q142 5 150 36L158 64H139L125 25H36V70Z" fill="url(#hood)"/>
        <path d="M128 25H143L155 60H139Z" fill="#aed0ce"/><path d="M133 28 143 51" stroke="white"/>
        <path d="M30 26H125L136 62 123 89H30Z" fill="#413629"/>
        <path d="M37 27H86V84H58V59L37 46ZM96 27H122L132 57H115V64H96Z" fill="#d9ddca"/>
        <path d="M29 44Q41 40 43 60H62V68H31ZM96 44Q103 40 104 61H118V67H96Z" fill="#77442f"/>
        <path d="M90 22V88M126 58 120 43H130M137 42 149 33V22" fill="none" strokeWidth="3"/>
        <rect x="146" y="19" width="7" height="13" rx="3"/><rect x="81" y="35" width="8" height="20" rx="2" fill="#626963"/><path d="M81 37V52" stroke="#c8ed54"/>
        <path d="M7 58H47L56 85H121L136 59H159Q168 69 164 84Q138 71 128 98H51Q45 71 21 86L12 94H6Z" fill="url(#chassis)"/>
        <path d="M10 62H43M55 89H121M140 65H158" stroke="#a9dca4"/><path d="M10 35V53M14 35V53M18 35V53" strokeWidth="1"/>
        <path d="M129 93Q144 71 164 93Q145 86 129 93Z" fill="#26895b"/>
        <path d="M165 66L242 59V104L165 77Z" className="city-beam" fill="url(#beam)" stroke="none"/>
        <path d="M15 14Q21 8 37 10H114M15 23H126" stroke="#ffeb95" fill="none" strokeWidth="1.4"/>
        <path d="M13 69H43M13 73H43M13 77H43M57 93H118" opacity=".6" strokeWidth="1"/>
        <rect x="157" y="66" width="8" height="11" rx="3" fill="#fff9bd"/><path d="M7 67V78" stroke="#d45b32" strokeWidth="5"/>
      </g>
    </svg>
  </div>
}
