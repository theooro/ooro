import { GuidePage, resolve } from "@/src/components/seo/GuidePage";
import { content } from "@/src/lib/seo/onpage-engine";
export const metadata = content(resolve("/mobility-ads")).metadata;
export default function Page() {
  return <GuidePage path="/mobility-ads" />;
}
