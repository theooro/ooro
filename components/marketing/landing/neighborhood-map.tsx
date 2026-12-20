import { useEffect, useRef } from "react";

// Schematic trip from BTM through Koramangala and Indiranagar to Marathahalli.
const trip = "M215 567 L246 534 Q252 528 252 516 V484 Q252 465 270 465 H311 Q326 465 333 451 L350 420 L390 347 Q402 324 427 324 H466 Q490 324 490 294 V166 H543 Q560 166 565 184 L581 232 Q586 248 604 250 L693 260 Q710 262 721 278 L740 304 Q752 320 770 320 H815";

export function NeighborhoodMap({ x, y }: { x: number; y: number }) {
  const road = useRef<SVGPathElement>(null);
  const cab = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const path = road.current!, car = cab.current!;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const length = path.getTotalLength();
    let frame = 0, previous = 0, elapsed = 0, visible = false;
    function move(time: number) {
      if (previous) elapsed += Math.min(time - previous, 80);
      previous = time;
      const t = motion.matches ? .43 : Math.min(1, elapsed / 18000);
      const distance = length * (.07 + .86 * t);
      const point = path.getPointAtLength(distance);
      const ahead = path.getPointAtLength(distance + 5);
      const matrix = path.getScreenCTM();
      if (matrix) {
        const angle = Math.atan2((ahead.y-point.y)*matrix.d, (ahead.x-point.x)*matrix.a);
        car.style.left = point.x/10 + "%";
        car.style.top = point.y/7 + "%";
        car.style.transform = "translate(-50%, -50%) rotate(" + angle + "rad)";
      }
      if (t < 1 && !motion.matches) frame = requestAnimationFrame(move);
    }
    function update() {
      cancelAnimationFrame(frame);
      previous = 0;
      if (visible && !document.hidden) frame = requestAnimationFrame(move);
    }
    const observer = new IntersectionObserver(([entry]) => {visible = entry.isIntersecting; update()});
    observer.observe(path);
    const resize = new ResizeObserver(update);
    resize.observe(path.ownerSVGElement!);
    motion.addEventListener("change", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      resize.disconnect();
      motion.removeEventListener("change", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  return <>
    <svg viewBox="0 0 1000 700" preserveAspectRatio="none" aria-hidden="true" className="orbit-map-svg">
      <defs>
        <pattern id="blr-blocks" width="115" height="88" patternUnits="userSpaceOnUse">
          <path d="M0 1H115M0 44H115M2 0V88M36 0V44M75 44V88M92 0V44" stroke="var(--street)" strokeWidth="3" fill="none"/>
          <path d="M12 13h14v16H12ZM46 13h34v18H46ZM15 56h44v18H15ZM86 55h17v23H86Z" fill="var(--street)" opacity=".45"/>
        </pattern>
        <g id="blr-arteries" fill="none">
          <path d="M-10 196L238 159L490 166L641 157L754 90L1020 63M-20 310L302 302L427 324L490 294L604 250L774 265L815 320L1050 310M-10 595L215 567L407 600Q509 624 555 556L686 418L815 320L865 0M215 730V567L181 423L157 205L110 -25M551 740L350 420L258 286L238 159L335 -30M490 0V294L552 373L451 540L407 600L385 715M831 715L743 575L686 418L718 301L675 156L657 -30"/>
          <path d={trip}/>
        </g>
      </defs>
      <g fill="url(#blr-blocks)">
        <path transform="rotate(-9 200 200)" d="M-100-100H465V280L310 490H-100Z"/>
        <path transform="rotate(8 746 240)" d="M438-110H1120V420L722 468L510 332Z"/>
        <path transform="rotate(22 400 520)" d="M-120 500L300 333L800 410H1100V900H-120Z"/>
      </g>
      <path fill="var(--park)" d="M70 187L169 168L210 221L167 257L82 239ZM102 388L179 360L205 439L152 486L111 453ZM515 57L575 72L552 132L505 117ZM835 408L932 399L961 485L885 508Z"/>
      <path fill="var(--lake)" d="M553 492Q599 431 639 477T752 480L721 531Q641 512 635 556T552 566ZM263 622Q283 583 309 630L325 674L262 667ZM804 550L898 535L882 577L833 615Z"/>
      <use href="#blr-arteries" stroke="var(--road-edge)" strokeWidth="13"/>
      <use href="#blr-arteries" stroke="var(--street)" strokeWidth="9"/>
      <circle cx={x} cy={y} r="65" className="orbit-map-radar"/>
      <path ref={road} d={trip} fill="none" stroke="var(--brand-primary)" strokeWidth="4" strokeLinecap="round" vectorEffect="non-scaling-stroke"/>
    </svg>
    <div ref={cab} className="blr-cab" aria-hidden="true">
      <svg viewBox="0 0 48 24" stroke="#202e37" strokeWidth="1.4">
        <path d="M28 6V1M28 18V23" strokeWidth="3"/>
        <rect x="2" y="3" width="44" height="18" rx="6" fill="#fffdf5"/>
        <path d="M10 5H32L36 7V17L32 19H10L7 16V8Z" fill="#354855"/>
        <rect x="13" y="5" width="16" height="14" rx="3" fill="#fff"/>
        <rect x="19" y="7" width="5" height="10" rx="1" fill="#ffcb36"/>
        <path d="M3 7V10M3 14V17" stroke="#ff7758" strokeWidth="2"/>
      </svg>
    </div>
  </>;
}
