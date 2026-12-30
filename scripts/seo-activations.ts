/** Run after a successful release. Persist the snapshot outside the deploy directory.
 * A first run records the baseline. Set SEO_INDEXNOW_ENABLED=true for subsequent releases.
 */
import { readFile, rename, writeFile } from "node:fs/promises";
import { z } from "zod";
import { markets } from "../src/data/seo/india-geo-registry";
import {
  notifyPublication,
  publicationPaths,
} from "../src/lib/seo/instant-indexer";
const snapshot = z.record(
  z.string(),
  z.enum(["ONBOARDING", "WAITLIST", "ACTIVE_FLEET"]),
);
async function publish(file: string) {
  const current = Object.fromEntries(markets.map((m) => [m.path, m.status]));
  const saved = await readFile(file, "utf8").catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return null;
    },
  );
  if (saved !== null) {
    const previous = snapshot.parse(JSON.parse(saved));
    const urls = new Set<string>();
    for (const market of markets) {
      const from = previous[market.path] ?? "WAITLIST";
      if (from === "ACTIVE_FLEET" || market.status !== "ACTIVE_FLEET") continue;
      for (const path of publicationPaths({
        kind: "activation",
        from,
        to: market.status,
        city: market.slug,
        state: market.stateSlug,
      }))
        urls.add(path);
    }
    const paths = [...urls];
    for (let offset = 0; offset < paths.length; offset += 100) {
      const result = await notifyPublication(paths.slice(offset, offset + 100));
      if (result.indexNow !== "accepted")
        throw new Error(
          "Activation pending: " +
            result.indexNow +
            ". Snapshot retained for retry.",
        );
    }
    console.log(paths.length + " canonical URLs submitted");
  } else
    console.log("Initial fleet baseline saved without sending notifications");
  const temp = file + "." + process.pid + ".tmp";
  await writeFile(temp, JSON.stringify(current, null, 2), {
    flag: "wx",
    mode: 0o600,
  });
  await rename(temp, file);
}
const file = process.argv[2];
if (!file) throw new Error("Pass the fleet snapshot path");
publish(file).catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
