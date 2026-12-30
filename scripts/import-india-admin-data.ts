import { readFile, rename, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseRows, importRows } from "../src/lib/seo/admin-import";

async function main() {
  const files = process.argv.slice(2).filter((x) => x !== "--check");
  if (!files.length)
    throw Error(
      "Pass lgd:districts.csv census:towns.json or other source-prefixed files",
    );
  const batches = await Promise.all(
    files.map(async (arg) => {
      const split = arg.indexOf(":"),
        source = arg.slice(0, split),
        file = arg.slice(split + 1);
      if (!/\.(json|csv)$/i.test(file) || !["lgd", "census"].includes(source))
        throw Error("Expected lgd: or census: prefix and CSV/JSON input");
      return {
        source: source as "lgd" | "census",
        rows: parseRows(await readFile(file, "utf8"), /\.json$/i.test(file)),
      };
    }),
  );
  const units = importRows(batches);
  const counts = new Map<string, number>();
  for (const u of units) counts.set(u.level, (counts.get(u.level) ?? 0) + 1);
  console.log(Object.fromEntries(counts));
  if (process.argv.includes("--check")) return;
  const output = resolve("src/data/seo/india-import.json");
  const tmp = output + "." + process.pid + ".tmp";
  await writeFile(tmp, JSON.stringify(units, null, 2) + "\n", { flag: "wx" });
  await rename(tmp, output);
}
main().catch((e: unknown) => {
  console.error(e);
  process.exitCode = 1;
});
