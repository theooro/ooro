import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/app/app-ui";
import { canAdmin } from "@/apps/api/src/domain/admin-auth";
import { listClients } from "@/apps/api/src/domain/client-workspace";
import { getAuthenticatedAdmin } from "@/lib/auth/backend-session";
import { webPrisma } from "@/lib/web-prisma";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<{ search?: string; type?: string; page?: string; mine?: string }> }) {
  const admin = await getAuthenticatedAdmin({ refreshSession: false });
  if (!canAdmin(admin.role, "verification:read") && !canAdmin(admin.role, "finance:read")) redirect("/unauthorized");
  const query = await searchParams;
  const page = Math.max(1, Math.floor(Number(query.page)) || 1);
  const { clients, total, pageSize } = await listClients(webPrisma, { search: query.search, searchPeople: canAdmin(admin.role, "verification:read"), type: query.type, managerId: query.mine ? admin.userId : undefined, skip: (page - 1) * 25 });
  const href = (next: number) => `/admin/clients?${new URLSearchParams({ ...(query.search ? { search: query.search } : {}), ...(query.type ? { type: query.type } : {}), ...(query.mine ? { mine: "1" } : {}), page: String(next) })}`;
  return <div className="space-y-6">
    <PageHeader title="Clients" description={`${total} brand, business and agency account(s).`}/>
    <form className="flex flex-wrap items-center gap-3 text-sm">
      <input name="search" defaultValue={query.search} placeholder="Organisation, person or email" aria-label="Search clients" className="min-w-64 border border-neutral-300 bg-white px-3 py-2"/>
      <select name="type" defaultValue={query.type ?? ""} aria-label="Client type" className="border border-neutral-300 bg-white px-3 py-2"><option value="">All types</option><option value="BRAND">Brands</option><option value="BUSINESS">Businesses</option><option value="AGENCY">Agencies</option></select>
      <label className="flex items-center gap-2"><input type="checkbox" name="mine" value="1" defaultChecked={Boolean(query.mine)}/>Managed by me</label>
      <button className="border border-neutral-900 px-4 py-2 font-medium">Search</button>
    </form>
    <div className="overflow-x-auto border border-neutral-200 bg-white"><table className="w-full min-w-[640px] text-left text-sm">
      <thead className="border-b text-xs uppercase text-neutral-500"><tr><th className="p-3">Client</th><th className="p-3">Type</th><th className="p-3">Verification</th><th className="p-3">Account manager</th><th className="p-3">Members</th><th className="p-3">Active / all campaigns</th></tr></thead>
      <tbody>{clients.map(client => <tr key={client.id} className="border-b last:border-0"><td className="p-3"><Link className="font-medium underline" href={`/admin/clients/${client.id}`}>{client.name}</Link></td><td className="p-3">{client.type.toLowerCase()}</td><td className="p-3">{client.verificationStatus.replaceAll("_", " ").toLowerCase()}</td><td className="p-3">{client.manager ?? "Not assigned"}</td><td className="p-3">{client.members}</td><td className="p-3">{client.active} / {client.campaigns}</td></tr>)}
      {!clients.length && <tr><td colSpan={6} className="p-6 text-center text-neutral-500">No clients match.</td></tr>}</tbody>
    </table></div>
    {total > pageSize && <nav className="flex gap-4 text-sm">{page > 1 && <Link className="underline" href={href(page - 1)}>Previous</Link>}<span>Page {page} of {Math.ceil(total / pageSize)}</span>{page * pageSize < total && <Link className="underline" href={href(page + 1)}>Next</Link>}</nav>}
  </div>;
}
