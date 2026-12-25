import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Brand } from "../brand";
import "./auth-workspace.css";

export function AuthLayout({ children, mode }: { children: React.ReactNode; mode: "login" | "signup" }) {
  return <main data-auth-mode={mode} className="ooro-auth">
    <aside className="ooro-auth-story">
      <Brand dark preload={false} />
      <div className="ooro-auth-story-content"><span className="ooro-auth-eyebrow">OORO / THE CITY IN MOTION</span><h2>Ideas move<br /><em>with people.</em></h2><p>One network. A different workspace for the way you work with OORO.</p><div className="ooro-auth-journey"><span>PLAN</span><ArrowRight size={13}/><span>PLACE</span><ArrowRight size={13}/><span>MOVE</span><ArrowRight size={13}/><span>MEASURE</span></div></div>
      <div className="ooro-auth-image" role="img" aria-label="OORO auto-rickshaw in Bengaluru" />
      <div className="ooro-auth-story-foot"><span>BENGALURU / INDIA</span><span>OORO NETWORK ↗</span></div>
    </aside>
    <section className="ooro-auth-content"><div className="ooro-auth-top"><Brand preload={false}/><Link href="/">Back to home ↗</Link></div><div className="ooro-auth-form-wrap">{children}<p className="ooro-auth-legal">Review OORO&apos;s <Link href="/terms">draft Terms</Link> and <Link href="/privacy">draft Privacy Policy</Link>. These documents are pending company review.</p></div></section>
  </main>;
}
