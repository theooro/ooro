import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { AccountManagerSelect } from "@/components/admin/account-manager-select";
import { MetricCard, PageHeader, SectionCard } from "@/components/app/app-ui";
import { canAdmin } from "@/apps/api/src/domain/admin-auth";
import { accountManagerCandidates, clientProfile } from "@/apps/api/src/domain/client-workspace";
import { getAuthenticatedAdmin } from "@/lib/auth/backend-session";
import { webPrisma } from "@/lib/web-prisma";

export const dynamic = "force-dynamic";

const day = (value: Date | null) => value ? value.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium" }) : "—";
const words = (value: string) => value.replaceAll("_", " ").toLowerCase();
const rupees = (paise: string) => `₹${(Number(paise) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`;
const List = ({ items, empty }: { items: ReactNode[]; empty: string }) => items.length ? <ul className="space-y-1 text-sm">{items.map((item, index) => <li key={index}>{item}</li>)}</ul> : <p className="text-sm text-neutral-500">{empty}</p>;

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ page?: string }> }) {
  const admin = await getAuthenticatedAdmin({ refreshSession: false });
  const contacts = canAdmin(admin.role, "verification:read");
  const finance = canAdmin(admin.role, "finance:read");
  if (!contacts && !finance) redirect("/unauthorized");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const page = Math.max(1, Math.floor(Number((await searchParams).page)) || 1);
  const data = await clientProfile(webPrisma, id, { contacts, finance, audit: canAdmin(admin.role, "operations:write") }, { campaignSkip: (page - 1) * 25 });
  if (!data) notFound();
  const staff = canAdmin(admin.role, "admin:write") ? (await accountManagerCandidates(webPrisma)).map(person => ({ id: person.id, label: person.name || person.email || person.id })) : null;
  const campaignLinks = canAdmin(admin.role, "campaign:read");
  const count = (status: string) => data.statuses.find(item => item.status === status)?.count ?? 0;
  const plays = data.plays.reduce((sum, item) => sum + item.count, 0);
  return <div className="space-y-6">
    <PageHeader eyebrow={`${words(data.organization.type)} client`} title={data.organization.name} description={`${words(data.organization.verificationStatus)} · since ${day(data.organization.createdAt)}${data.organization.website ? ` · ${data.organization.website}` : ""}`} action={<Link href="/admin/clients" className="text-sm underline">All clients</Link>}/>
    <p className="text-sm">Account manager: {staff ? <AccountManagerSelect organizationId={data.organization.id} current={data.manager?.id ?? null} staff={staff}/> : data.manager ? data.manager.name || data.manager.email : "Not assigned"}</p>
    <div className="grid gap-3 sm:grid-cols-4"><MetricCard label="Active campaigns" value={count("ACTIVE")} detail={`${data.campaignTotal} in total`}/><MetricCard label="Assigned screens" value={data.assignedScreens} detail="On approved, active or paused campaigns"/><MetricCard label="Confirmed plays" value={plays.toLocaleString("en-IN")} detail="Last 30 days"/><MetricCard label="Creatives" value={data.creatives.reduce((sum, item) => sum + item.count, 0)} detail={data.creatives.map(item => `${item.count} ${words(item.status)}`).join(", ") || "None yet"}/></div>
    <SectionCard title="Campaigns">
      <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm"><thead className="border-b text-xs uppercase text-neutral-500"><tr><th className="py-2">Campaign</th><th>Status</th><th>Funding</th><th>Dates</th><th>Screens</th><th>Plays (30d)</th></tr></thead>
        <tbody>{data.campaigns.map(campaign => <tr key={campaign.id} className="border-b last:border-0"><td className="py-2">{campaignLinks ? <Link className="underline" href={`/admin/campaigns/${campaign.id}`}>{campaign.name}</Link> : campaign.name}</td><td>{words(campaign.status)}</td><td>{words(campaign.commercialFundingStatus)}</td><td>{day(campaign.startsAt)} to {day(campaign.endsAt)}</td><td>{campaign._count.assignments}</td><td>{data.plays.find(item => item.campaignId === campaign.id)?.count ?? 0}</td></tr>)}
        {!data.campaigns.length && <tr><td colSpan={6} className="py-4 text-neutral-500">No campaigns.</td></tr>}</tbody></table></div>
      {data.campaignTotal > data.pageSize && <nav className="mt-2 flex gap-4 text-sm">{page > 1 && <Link className="underline" href={`?page=${page - 1}`}>Newer</Link>}{page * data.pageSize < data.campaignTotal && <Link className="underline" href={`?page=${page + 1}`}>Older</Link>}</nav>}
    </SectionCard>
    <div className="grid gap-4 md:grid-cols-2">
      <SectionCard title={`Team members (${data.memberCount})`}>{data.members ? <List empty="No members." items={data.members.map(person => <>{person.name} · {words(person.role)}<span className="block text-neutral-500">{person.email}{person.phone ? ` · ${person.phone}` : ""}</span></>)}/> : <p className="text-sm text-neutral-500">Your role does not include client contact details.</p>}</SectionCard>
      <SectionCard title="Creative library submissions"><List empty="No library submissions." items={data.submissions.map(item => <>{item.fileName} · {words(item.status)} · {day(item.createdAt)}</>)}/></SectionCard>
      <SectionCard title="Orders and quotes"><List empty="No orders or quote requests." items={[...data.orders.map(item => <>Order · {words(item.status)} · {day(item.createdAt)}</>), ...data.quotes.map(item => <>Quote request · {words(item.status)} · {day(item.createdAt)}</>)]}/><p className="mt-2 text-xs text-neutral-500">Contracts and invoices are not recorded in OORO yet.</p></SectionCard>
      {data.finance && <SectionCard title="Payments"><p className="text-sm">Radius balance: {rupees(data.finance.balancePaise)} · {data.finance.unfunded} campaign(s) without recorded payment.</p><List empty="No payments recorded." items={[...data.finance.payments.map(item => <>Campaign payment recorded · {day(item.createdAt)}</>), ...data.finance.recharges.map(item => <>Recharge {rupees(item.amountPaise)} · {words(item.status)} · {day(item.createdAt)}</>)]}/></SectionCard>}
      {data.audit && <SectionCard title="Staff history"><List empty="No recorded changes." items={data.audit.map(item => <>{day(item.createdAt)} · {words(item.action)}{item.actorRole ? ` · ${words(item.actorRole)}` : ""}</>)}/></SectionCard>}
    </div>
  </div>;
}
