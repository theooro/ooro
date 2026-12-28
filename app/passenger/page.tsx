import type { Metadata } from "next";
import { PassengerRequestForm } from "@/components/passenger/request-form";
export const metadata: Metadata = { title: "Passenger support | OORO", robots: { index: false, follow: false }, referrer: "no-referrer" };
export default function Page() { return <main className="mx-auto max-w-lg px-5 py-12"><h1 className="text-2xl font-semibold">OORO passenger support</h1><PassengerRequestForm/></main>; }
