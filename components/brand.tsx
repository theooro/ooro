import Image from "next/image";
import Link from "next/link";
export function Brand({ dark = false, asset = "current", preload = true }: { dark?: boolean; asset?: "current" | "original"; preload?: boolean }) {
 return <Link href="/" aria-label="OORO homepage" className={`ooro-brand focus-ring inline-flex min-h-11 items-center gap-2.5 font-semibold tracking-[-.03em] ${dark?"text-white":"text-[#0a0a0c]"}`}>
   <Image src={asset === "original" ? "/ooro-mark.svg" : "/ooro-logo.png"} width={asset === "original" ? 100 : 1634} height={asset === "original" ? 100 : 801} alt="" aria-hidden="true" className={asset === "original" ? "h-8 w-8 shrink-0" : "h-7 w-[58px] shrink-0 object-contain sm:h-8 sm:w-[66px]"} sizes={preload ? undefined : asset === "original" ? "32px" : "(max-width: 639px) 58px, 66px"} priority={preload} loading={preload ? undefined : "eager"}/>
   <span className="text-[22px] leading-none">OORO</span>
 </Link>;
}
