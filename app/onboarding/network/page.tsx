import Link from "next/link";
import { redirect } from "next/navigation";
import { webContext } from "@/lib/web-owner";
import { CustomerFlow } from "@/components/onboarding/customer-flow";
export default async function Page(){
 const context=await webContext();if(!context)redirect("/login");
 if(context.account.accountType!=="network".toUpperCase())redirect("/welcome");
 const saved=context.account.onboardingData;const data:Record<string,string>={};if(saved&&typeof saved==="object"&&!Array.isArray(saved))for(const [key,value] of Object.entries(saved))if(typeof value==="string")data[key]=value;else if(key==="screenInstallation"&&typeof value==="boolean")data[key]=value?"yes":"no";
 const legacy="network"==="network"&&data.role&&data.role!=="FLEET_OPERATOR";
 if(legacy)return <main className="account-page"><h1>Your existing network application</h1><p>Your recorded role is {data.role}. It has not been changed.</p><Link href="/network/status">View status</Link><p><Link href="/contact">Contact OORO about fleet access</Link></p></main>;
 return <main className="account-page"><Link href="/">← OORO</Link><CustomerFlow kind="network" accountId={context.account.id} initialSelection={saved&&typeof saved==="object"&&!Array.isArray(saved)&&Array.isArray(saved.interests)?(saved.interests).map(String):[]} initial={{...data,phone:context.account.phone||"",workEmail:context.email,companyEmail:context.email}}/></main>;
}
