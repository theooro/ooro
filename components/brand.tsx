import Image from "next/image";
import Link from "next/link";
export function Brand({ dark = false, asset = "current" }: { dark?: boolean; asset?: "current" | "original" }) {
 return <Link href="/" aria-label="OORO homepage" className={`ooro-brand focus-ring inline-flex min-h-11 items-center gap-2.5 font-semibold tracking-[-.03em] ${dark?"text-white":"text-[#0a0a0c]"}`}>
   <Image src={asset === "original" ? "/ooro-mark.svg" : "/ooro-logo.png"} width={asset === "original" ? 100 : 1634} height={asset === "original" ? 100 : 801} alt="" aria-hidden="true" className={asset === "original" ? "h-8 w-8 shrink-0" : "h-7 w-[58px] shrink-0 object-contain sm:h-8 sm:w-[66px]"} priority/>
   <span className="text-[22px] leading-none">OORO</span>
 </Link>;
}
