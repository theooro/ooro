import Image from "next/image";
import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, CheckCircle2, Play } from "lucide-react";
import { Navbar } from "./navbar";
import { Footer } from "./footer";
import { ExperienceExplorer, ReadingProgress } from "./experience-explorer";
import { FieldFilmButton } from "./field-film-button";
import { ScrollExperience } from "./ScrollExperience";
import "./calm-home.css";

const steps = [
  { number: "01", title: "Tell us your plan", description: "Choose your preferred areas, objective and budget." },
  { number: "02", title: "Share the creative", description: "Upload an image or video for our team's review." },
  { number: "03", title: "Confirm and go live", description: "We confirm available inventory and the campaign details before booking." },
] as const;

export function CalmHome() {
  return (
    <main id="main-content" className="calm-site">
      <a href="#calm-hero-title" className="calm-skip">Skip to content</a>
      <Navbar />
      <ScrollExperience />
      <ReadingProgress />

      <section className="calm-hero" aria-labelledby="calm-hero-title">
        <div className="calm-shell calm-hero-grid">
          <div className="calm-hero-copy" data-reveal>
            <div className="calm-kicker"><span className="calm-kicker-mark" /> OORO / BENGALURU</div>
            <h1 id="calm-hero-title">Your brand,<br />in the flow of <em>Bengaluru.</em></h1>
            <p>Digital advertising inside everyday auto-rickshaw journeys. Plan a campaign around the Bengaluru neighborhoods and budget that matter to you.</p>
            <div className="calm-hero-actions">
              <Link href="/advertise" className="calm-primary">Plan a campaign <ArrowUpRight size={18} aria-hidden="true" /></Link>
              <Link href="#campaign-process" className="calm-text-link">See how it works <ArrowDownRight size={17} aria-hidden="true" /></Link>
            </div>
            <div className="calm-hero-footnote"><CheckCircle2 size={16} aria-hidden="true" /> Inventory and campaign details confirmed before booking</div>
          </div>
          <figure className="calm-hero-media" data-reveal data-reveal-delay="1">
            <Image src="/field/ooro-bengaluru-auto-01.webp" alt="OORO team and Bengaluru auto-rickshaw on a city street" fill priority fetchPriority="high" sizes="(max-width: 799px) calc(100vw - 40px), 52vw" className="calm-cover" data-parallax />
            <div className="calm-image-topline"><span className="calm-live-dot" /> BUILT IN THE FIELD <span>·</span> BENGALURU</div>
            <FieldFilmButton />
            <div className="calm-hero-glass-note"><span className="calm-glass-icon"><CheckCircle2 size={17} aria-hidden="true" /></span><span><strong>Real streets. Real journeys.</strong><small>Explore OORO mobility advertising</small></span></div>
            <figcaption><span>OORO / MOBILITY MEDIA</span><span>01 — BENGALURU</span></figcaption>
          </figure>
        </div>
        <div className="calm-hero-bottom"><div className="calm-shell"><span>Made for the journeys that already happen.</span><div className="calm-proof-points"><span><b>01</b> Bengaluru-first</span><span><b>02</b> Passenger-facing screens</span><span><b>03</b> Availability checked before booking</span></div><a href="#attention">Explore the story <ArrowDownRight size={15} aria-hidden="true" /></a></div></div>
      </section>

      <section id="attention" className="calm-section calm-intro" aria-labelledby="calm-intro-title">
        <div className="calm-shell calm-intro-grid" data-reveal>
          <p className="calm-section-id">01 — THE IDEA</p>
          <div>
            <h2 id="calm-intro-title">The city is moving.<br /><span>So is attention.</span></h2>
            <p className="calm-lead">Your customers don&apos;t spend their entire day on a screen at home. They commute, they explore, they cross neighborhoods. OORO brings brands into those real journeys. <Link href="/digital-advertising-bengaluru" className="underline underline-offset-4">Explore digital advertising options in Bengaluru</Link>.</p>
          </div>
        </div>
      </section>

      <section id="reality" className="calm-section calm-field" aria-labelledby="calm-field-title">
        <div className="calm-shell">
          <div className="calm-section-heading" data-reveal>
            <div><p className="calm-section-id">02 — ON THE GROUND</p><h2 id="calm-field-title">Built on real streets.<br /><span>Not in a render.</span></h2></div>
            <p className="calm-section-aside">Meet the work behind the screens: our people, Bengaluru autos, and the everyday effort of building OORO.</p>
          </div>
          <div className="calm-field-grid" data-reveal>
            <figure className="calm-field-photo">
              <Image src="/field/ooro-bengaluru-auto-02.webp" alt="OORO team and auto-rickshaw driver beside a Bengaluru vehicle" fill sizes="(max-width: 799px) 100vw, 55vw" className="calm-cover" data-parallax />
              <figcaption>REAL FIELD WORK <span>— BENGALURU</span></figcaption>
            </figure>
            <div className="calm-field-video">
              <video controls playsInline preload="none" poster="/field/ooro-bengaluru-auto-01.webp" aria-label="Original OORO field installation footage">
                <source src="/field/ooro-installation-01.mp4" type="video/mp4" />
                Your browser does not support video playback.
              </video>
              <div className="calm-video-caption"><span><Play size={14} aria-hidden="true" /> The making of OORO</span><span>Original footage / Play on demand</span></div>
            </div>
          </div>
          <p className="calm-caption">These photos and footage document OORO field operations. Campaign availability is confirmed separately.</p>
        </div>
      </section>

      <section className="calm-section calm-benefits" aria-labelledby="calm-benefits-title">
        <div className="calm-shell">
          <div className="calm-section-heading" data-reveal>
            <div><p className="calm-section-id">03 — A CLEARER WAY TO PLAN</p><h2 id="calm-benefits-title">Built for the <span>real world.</span></h2></div>
            <p className="calm-section-aside">A straightforward planning process, with what is confirmed kept separate from what is only a preference or estimate.</p>
          </div>
          <div className="calm-benefit-grid">
            <article className="calm-benefit" data-reveal><span>01 / FORMAT</span><h3>Advertising in motion</h3><p>Passenger-facing digital screens inside participating auto-rickshaws make OORO a mobile out-of-home format.</p></article>
            <article className="calm-benefit" data-reveal data-reveal-delay="1"><span>02 / LOCAL CONTEXT</span><h3>Plan around Bengaluru</h3><p>Share preferred neighborhoods, dates and budget. Area preferences help shape a request; they are not a route or audience guarantee.</p></article>
            <article className="calm-benefit" data-reveal><span>03 / CONFIRMATION</span><h3>Know before booking</h3><p>OORO checks eligible inventory and confirms campaign details and commercial terms before a booking is final.</p></article>
          </div>
        </div>
      </section>

      <ExperienceExplorer />

      <section id="campaign-process" className="calm-section calm-process" aria-labelledby="calm-process-title">
        <div className="calm-shell calm-process-grid" data-reveal>
          <div className="calm-process-intro">
            <p className="calm-section-id">05 — HOW IT WORKS</p>
            <h2 id="calm-process-title">Start simple.<br /><span>Move with purpose.</span></h2>
            <p>One clear path from an idea to a reviewed campaign. No inflated reach promises or complicated setup.</p>
          </div>
          <div className="calm-process-steps">
            {steps.map((step) => <article key={step.number}><span className="calm-number">{step.number}</span><div><h3>{step.title}</h3><p>{step.description}</p></div></article>)}
          </div>
        </div>
      </section>

      <section id="plan" className="calm-end" aria-labelledby="calm-end-title">
        <div className="calm-shell calm-end-grid" data-reveal>
          <div><p className="calm-section-id">YOUR NEXT MOVE</p><h2 id="calm-end-title">Make your brand<br /><em>part of the journey.</em></h2><p>Explore advertising in Bengaluru. We&apos;ll confirm eligible inventory and details before booking.</p></div>
          <Link href="/advertise" className="calm-end-button">Plan a campaign <ArrowUpRight size={20} aria-hidden="true" /></Link>
        </div>
      </section>
      <Footer />
    </main>
  );
}
