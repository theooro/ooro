"use client";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { createPortal } from "react-dom";
import { useTheme } from "./selector";
import { Car, Armchair, Monitor, Wrench, RotateCcw } from "lucide-react";
import cabin from "../marketing/landing/media/passenger-display.webp";
import { Auto } from "./sketch";
import { concepts, paint, type Art } from "./art";

const views = ["Exterior", "Passenger", "Screen", "Installation"];
const label = "Sample campaign";
export function Print({ art, idea = false }: { art: Art; idea?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    if (!("IntersectionObserver" in window)) {
      paint(canvas, art, 0, idea);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        const pixels = Math.min(1024, Math.max(1, Math.ceil(entry.boundingClientRect.width * Math.min(devicePixelRatio, 2))));
        canvas.width = pixels;
        canvas.height = Math.round(pixels * 576 / 1024);
        paint(canvas, art, 0, idea);
        observer.disconnect();
      }
    }, { rootMargin: "400px" });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [art, idea]);
  return (
    <canvas
      width="1024"
      height="576"
      ref={ref}
      role="img"
      aria-label={
        art.image
          ? "Private artwork"
          : concepts[art.index][art.offer ? 3 : 2].replaceAll("|", " ")
      }
    />
  );
}
const details = [
  "Passenger-facing display",
  "Integrated mounting",
  "Protected enclosure",
];

function Installation({ art }: { art: Art }) {
  const [active, select] = useState<number | null>(null);
  const dimensional = useTheme() === "creative";
  return (
    <div className="installation-detail" onPointerMove={event => {
      if (!dimensional || event.pointerType !== "mouse") return;
      const node = event.currentTarget;
      const rect = node.getBoundingClientRect();
      node.style.setProperty("--yaw", ((event.clientX - rect.left) / rect.width - .5) * 7 + "deg");
      node.style.setProperty("--pitch", (.5 - (event.clientY - rect.top) / rect.height) * 5 + "deg");
    }} onPointerLeave={event => {
      event.currentTarget.style.removeProperty("--yaw");
      event.currentTarget.style.removeProperty("--pitch");
    }}>
      <div className="cabin-detail" role="group" aria-label="Landscape screen mounted behind the driver, facing the rear bench">
        <Print art={art} />
        {details.map((text, i) => (
          <button type="button" key={text} aria-label={text}
            onPointerEnter={() => select(i)} onPointerLeave={event => {
              if (!event.currentTarget.matches(":focus")) select(null);
            }} onFocus={() => select(i)} onBlur={() => select(null)}
            onClick={() => select(i)} onKeyDown={event => {
              if (event.key === "Escape") select(null);
            }}>0{i + 1}</button>
        ))}
      </div>
      <span>{active === null ? "Behind the driver · Facing the rear bench" : details[active]}</span>
    </div>
  );
}

function Poster({ art, view, reducedMotion = false }: { art: Art; view: number; reducedMotion?: boolean }) {
  return (
    <div className={"drawing-box angle" + view}>
      {view === 2 && <Auto view={view} />}
      {view === 0 && (
        // A native img keeps the same responsive request discoverable in streamed HTML.
                <picture>
        <source type="image/avif" srcSet="/showroom-480.avif 480w, /showroom-640.avif 640w, /showroom-672.avif 672w, /showroom-768.avif 768w, /showroom-960.avif 960w, /showroom-1280.avif 1280w" sizes="(max-width: 700px) calc(100vw - 40px), (max-width: 1050px) calc(100vw - 48px), 50vw" />
        <img
          className="product-still"
          src="/ride.webp"
          srcSet="/showroom-480.webp 480w, /showroom-640.webp 640w, /showroom-768.webp 768w, /showroom-960.webp 960w, /ride.webp 1280w"
          sizes="(max-width: 380px) calc(100vw - 32px), (max-width: 700px) calc(100vw - 40px), (max-width: 1050px) calc(100vw - 48px), (max-width: 1440px) 50vw, 730px"
          width={1280}
          height={853}
          alt={reducedMotion ? "Illustrative OORO auto-rickshaw with a passenger-facing digital screen" : ""}
          fetchPriority="high"
        />
        </picture>
      )}
      {view===1 && <div className="passenger-still" style={{backgroundImage:'url('+cabin.src+')'}}><Print art={art}/></div>}
      {view===2 && <Print art={art} />}
    </div>
  );
}

type Viewer = ReturnType<typeof import("./viewer").mountViewer>;
function Stage({ art, creative }: { art: Art; creative: boolean }) {
  const [view, set] = useState(0),
    [live, show] = useState(false);
  const installing = view === 3;
  const [still, preferStill] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null),
    screen = useRef<HTMLCanvasElement>(null);
  const instance = useRef<Viewer | null>(null),
    angle = useRef(0);
  useEffect(() => {
    if (creative) paint(screen.current!, art);
    instance.current?.refresh();
  }, [art, creative]);
  useEffect(() => {
    if (!creative) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    function update() {
      preferStill(reduce.matches);
    }
    update();
    reduce.addEventListener("change", update);
    return () => reduce.removeEventListener("change", update);
  }, [creative]);
  useEffect(() => {
    if (
      installing ||
      !creative ||
      still ||
      !window.IntersectionObserver ||
      !window.ResizeObserver
    )
      return;
    const node = canvas.current!,
      ad = screen.current!;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    const device = navigator as Navigator & {
      connection?: { saveData: boolean; effectiveType: string };
      deviceMemory?: number;
    };
    let active = true,
      near = false,
      pending = false;
    function sync() {
      if (reduce.matches) {
        instance.current?.dispose();
        instance.current = null;
        show(false);
        return;
      }
      if (
        !near ||
        pending ||
        instance.current ||
        device.connection?.saveData ||
        device.connection?.effectiveType?.includes("2g") ||
        (device.deviceMemory ?? 8) <= 2
      )
        return;
      pending = true;
      import("./viewer")
        .then(({ mountViewer }) => {
          if (!active || reduce.matches || !near) return;
          instance.current = mountViewer(node, ad, show);
          instance.current.setView(angle.current, true);
        })
        .catch(() => {
          if (active) show(false);
        })
        .finally(() => {
          pending = false;
        });
    }
    const io = new IntersectionObserver(
      ([e]) => {
        near = e.isIntersecting;
        sync();
      },
      { rootMargin: "100px" },
    );
    io.observe(node);
    return () => {
      active = false;
      io.disconnect();
      instance.current?.dispose();
      instance.current = null;
      show(false);
    };
  }, [creative, still, installing]);
  function change(i: number) {
    angle.current = i;
    const stage = screen.current?.closest(".creative-show")?.querySelector(".vehicle-window");
    if (stage && stage.getBoundingClientRect().top < 80) stage.scrollIntoView({block:"center",behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"});
    set(i);
    if (i !== 3) instance.current?.setView(i);
  }
  return (
    <>
      <div
        className={creative && live ? "vehicle-window live" : "vehicle-window"}
      >
        {installing ? <Installation art={art} /> : <Poster art={art} view={view} reducedMotion={still} />}
        {creative && !still && !installing && (
          <canvas
            className="showroom"
            ref={canvas}
            style={{ opacity: live ? 1 : 0 }}
            aria-label={"Auto-rickshaw · " + views[view] + " view"}
            role="img"
          />
        )}
      </div>
      <canvas ref={screen} hidden width="1024" height="576" style={{display:"none"}}/>
      <div className="view-row">
        {views.map((name, i) => (
          <button
            key={name}
            onClick={() => change(i)}
            aria-pressed={view === i}
          >
            {[Car,Armchair,Monitor,Wrench].map((Icon,j)=>i===j && <Icon key={j} size={16} aria-hidden/>)}{name}
          </button>
        ))}
        <button onClick={() => change(0)} aria-label="Reset view">
          <RotateCcw size={16}/>
        </button>
      </div>
      <button className="ad-proof" onClick={()=>change(1)}>See it from the passenger seat ↗</button>
    </>
  );
}

function MotionPreview({ art }: { art: Art }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [playing, play] = useState(false),
    [done, finish] = useState(false);
  const elapsed = useRef(0);
  useEffect(() => {
    elapsed.current = 0;
    finish(false);
    play(false);
    paint(canvas.current!, art);
  }, [art]);
  useEffect(() => {
    if (!playing) return;
    let frame = 0,
      last = performance.now();
    function tick(time: number) {
      elapsed.current += Math.min(60, time - last);
      last = time;
      const p = Math.min(1, elapsed.current / 2500);
      paint(canvas.current!, art, p);
      if (p === 1) {
        finish(true);
        play(false);
        elapsed.current = 0;
      } else frame = requestAnimationFrame(tick);
    }
    const io = window.IntersectionObserver
      ? new IntersectionObserver(([e]) => {
          if (!e.isIntersecting) play(false);
        })
      : null;
    io?.observe(canvas.current!);
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      io?.disconnect();
    };
  }, [playing, art]);
  return (
    <div>
      <canvas
        ref={canvas}
        width="1024"
        height="576"
        aria-label="Motion study of selected campaign"
      />
      <button onClick={() => play(!playing)}>
        {playing ? "Pause" : done ? "Replay" : "Play motion"}
      </button>
    </div>
  );
}

export function Playground() {
  const theme = useTheme();
  const [art, set] = useState<Art>({
    index: 0,
    offer: false,
    fill: false,
    place: "",
  });
  const [area, choose] = useState("Indiranagar"),
    [format, mode] = useState("Static"),
    [error, warn] = useState("");
  const [step, focusStep] = useState(1);
  const [lab, target] = useState<HTMLElement | null>(null);
  const [expanded, expand] = useState<Element | null>(null);
  const [simulator, connect] = useState<Element | null>(null);
  const file = useRef<HTMLInputElement>(null),
    sequence = useRef(0);
  useEffect(() => {
    expand(document.querySelector(".expanded-art"));
    try{const index=Number(sessionStorage.getItem("ooro-example"));if(concepts[index])set(a=>({...a,index}))}catch{}
    connect(document.querySelector(".demo-screen"));
    target(document.getElementById("creative-lab"));
    const invalidate = () => ++sequence.current;
    const select = (event: Event) => {
      const place = (event as CustomEvent<string>).detail;
      choose(place);
      set((a) => (a.place ? { ...a, place } : a));
    };
    window.addEventListener("ooro-place", select);
    return () => {
      invalidate();
      window.removeEventListener("ooro-place", select);
    };
  }, []);
  useEffect(() => () => art.image?.close(), [art.image]);
  useEffect(()=>{
    function pick(e:Event){reset((e as CustomEvent<number>).detail)}
    window.addEventListener("ooro-sample",pick);
    return ()=>window.removeEventListener("ooro-sample",pick)
  });
  function reset(index = art.index) {
    try{sessionStorage.setItem("ooro-example",String(index))}catch{}
    sequence.current++;
    warn("");
    if (file.current) file.current.value = "";
    set({ ...art, index, image: undefined, fill: false });
  }
  async function upload(e: ChangeEvent<HTMLInputElement>) {
    const selected = e.target.files?.[0];
    if (!selected) return;
    const id = ++sequence.current;
    try {
      if (
        !["image/jpeg", "image/png", "image/webp"].includes(selected.type) ||
        selected.size > 5 * 1024 * 1024
      )
        throw Error();
      const bytes = new Uint8Array(await selected.slice(0, 12).arrayBuffer());
      const signature = String.fromCharCode(...bytes);
      if (
        !(
          (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) ||
          signature.startsWith("\x89PNG\r\n\x1a\n") ||
          (signature.startsWith("RIFF") && signature.endsWith("WEBP"))
        )
      )
        throw Error();
      const image = await createImageBitmap(selected);
      if (id !== sequence.current) {
        image.close();
        return;
      }
      if (image.width > 4096 || image.height > 4096) {
        image.close();
        throw Error();
      }
      warn("");
      mode("Static");
      set((a) => ({ ...a, image, fill: false, offer: false, place: "" }));
    } catch {
      if (id === sequence.current) {
        warn("Choose a JPG, PNG or WebP up to 5 MiB and 4096 pixels per side.");
        e.target.value = "";
      }
    }
  }
  const [category, brand, title, action] = concepts[art.index];
  const options = (
    <label>
      Campaign{" "}
      <select
        value={art.image ? "private" : art.index}
        onChange={(e) => reset(Number(e.target.value))}
      >
        {art.image && (
          <option value="private" disabled>
            My artwork
          </option>
        )}
        {concepts.map(([name], i) => (
          <option key={name} value={i}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
  const controls = (
    <div className="art-controls">
      <div className="campaign-strip">{concepts.map(([,brand],index)=><button key={brand} aria-label={brand} aria-pressed={!art.image && art.index===index} onClick={()=>reset(index)}><Print art={{index,place:"",offer:false,fill:false}}/></button>)}</div>
      <span aria-live="polite">{art.image?"Private preview":brand}</span><a href="#creative-lab">Preview my ad ↓</a>
    </div>
  );
  return (
    <div className="ooro-motion">
    <div className="creative-show">
      <Stage art={art} creative={theme === "creative"} />
      {controls}
      <p>
        {art.image
          ? "Private preview. Your image stays on this device."
          : label}
      </p>
      {expanded && createPortal(<Print art={art}/>,expanded)}
      {simulator &&
        createPortal(
          <div className="watch-art">
            <Print art={art} />
            <span>{art.image ? "Private preview" : label}</span>
          </div>,
          simulator,
        )}
      {lab &&
        createPortal(
          <section className="lab" aria-label="Creative playground">
            <div className="lab-settings">
            <span className="orbit-mono">{art.image ? "Local preview" : "Sample campaign"}</span>
            <h3>{art.image ? "Your artwork in the ride" : brand}</h3>
            <div className="art-controls">
              {options}
              <label className="choose-art">
                Preview your image
                <input
                  ref={file}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={upload}
                />
              </label>
            </div>
            <p>Private preview. Your image stays on this device.</p>
            {error && <p role="alert">{error}</p>}
            {art.image ? (
              <div className="art-controls">
                {["Fit", "Fill"].map((name, i) => (
                  <button
                    key={name}
                    aria-pressed={art.fill === !!i}
                    onClick={() => set({ ...art, fill: !!i })}
                  >
                    {name}
                  </button>
                ))}
                <button onClick={() => set({ ...art, fill: false })}>
                  Reset
                </button>
                <button onClick={() => reset()}>Remove creative</button>
              </div>
            ) : (
              <div className="art-controls">
                {[
                  "Static",
                  "Motion",
                  "QR interaction",
                  "Neighborhood",
                  "Compare",
                ].map((name) => (
                  <button
                    key={name}
                    aria-pressed={format === name}
                    onClick={() => {
                      mode(name);
                      focusStep(name === "Neighborhood" ? 2 : 1);
                      set({
                        ...art,
                        offer: name === "QR interaction",
                        place: name === "Neighborhood" ? area : "",
                      });
                    }}
                  >
                    {name}
                  </button>
                ))}
              </div>
            )}
            {format === "Neighborhood" && (
              <p>
                Planning example for {area}. Inventory and routes require confirmation. <a href="#network">Choose a neighborhood</a>
              </p>
            )}
            </div>
            {format === "Compare" ? (
              <div className="comparison">
                {[false, true].map((offer, i) => (
                  <button
                    key={i}
                    aria-pressed={art.offer === offer}
                    onClick={() => set({ ...art, offer })}
                  >
                    <Print art={{ ...art, offer }} />
                    {i
                      ? "B · Encourage an offer interaction"
                      : "A · Build brand recall"}
                  </button>
                ))}
              </div>
            ) : (
              <div className="storyboard" data-step={step}>
                <div className="art-controls">
                  {["Idea", "Artwork", "In the ride", "Interaction"].map(
                    (name, i) => (
                      <button
                        key={name}
                        aria-pressed={step === i}
                        onClick={() => focusStep(i)}
                      >
                        {name}
                      </button>
                    ),
                  )}
                </div>
                <figure>
                  <figcaption>01 / The idea</figcaption>
                  <div className="pencil">
                    <Print art={art} idea />
                  </div>
                  {art.image
                    ? "Your original layout"
                    : category + " · " + title.replaceAll("|", " ")}
                </figure>
                <figure>
                  <figcaption>02 / The creative</figcaption>
                  {format === "Motion" ? (
                    <MotionPreview art={art} />
                  ) : (
                    <Print art={art} />
                  )}
                </figure>
                <figure>
                  <figcaption>03 / Inside the ride</figcaption>
                  <Poster art={art} view={1} />
                </figure>
                <figure>
                  <figcaption>04 / Passenger interaction</figcaption>
                  <Print art={{ ...art, offer: true }} />
                  <details className="phone">
                    <summary>Preview sample offer</summary>
                    <strong>{art.image ? "Your offer" : brand}</strong>
                    <p>Illustrative only · No redemption</p>
                  </details>
                </figure>
              </div>
            )}
            {format === "QR interaction" && (
              <details className="phone">
                <summary>Preview interaction</summary>
                <p>Sample phone page · {brand}</p>
                <strong>{action}</strong>
                <p>Illustration only. No redemption or data collection.</p>
              </details>
            )}
            <div className="art-controls">
              <a href="#hardware">Try passenger controls</a>
              <a href="#top">View in the auto ↑</a>
              <a href="/advertise" className="pill">
                Plan a campaign
              </a>
            </div>
          </section>,
          lab,
        )}
    </div>
    </div>
  );
}
