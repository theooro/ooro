# India coverage and publication

The national directory lives at `/india`. Its descendants use `/india/{slug}` except where existing guides already own the canonical URL. City and locality guides keep `/advertising/{city}` and `/ads-in/{city}/{locality}`. The corresponding `/dooh-in` paths redirect permanently. The hierarchy uses one parent per unit. A metro or corridor can display places across revenue boundaries through the coverage selector without changing their administrative breadcrumbs.

Only Bengaluru, Chennai and Hyderabad carry the fleet classification VERIFIED_ACTIVE. This is separate from the existing public enquiry workflow. No administrative record guarantees a booking. Raw import fields cannot change fleet status.

## Replace a national snapshot

Run from the workspace root. Supply UTF-8 CSV with a header row or a JSON array of flat objects. The files are processed together, so their order does not matter. The second command atomically replaces the entire generated snapshot. Commit the reviewed diff and rebuild the app to update the static sitemap partitions.

```sh
pnpm exec tsx scripts/import-india-admin-data.ts districts.csv towns.json --national --check
pnpm exec tsx scripts/import-india-admin-data.ts districts.csv towns.json --national
```

| Field | Input |
| --- | --- |
| state, district | English names, consistent across files. State Name (In English) and District Name (In English) are recognized. |
| town, townType | Leave both empty on district rows. Supply a town name and ST or CT for towns. |
| lgdCode, censusCode | At least one code for the entity on this row. Preserve leading zeroes with JSON strings. The importer also accepts districtCode for LGD districts and townCode for Census towns. |
| population, areaSqKm | Optional population count and area in square kilometres |
| latitude, longitude | Optional pair of decimal degrees |

National mode checks 36 jurisdictions, 802 districts, 4,041 statutory towns and 3,894 census towns. These are snapshot targets. Census boundaries and newer LGD records may differ. Reconcile names and codes to the intended district vintage before importing. A partial import without the national flag also replaces the whole snapshot. No official national snapshot is included in this checkout.

## Editorial review

The importer writes only administrative facts. Use `src/data/seo/admin-reviews.json` to supply separate reviewed planning information by slug. Include a distinctive commuterProfile and arrays for keyLandmarks and majorCorridors. The optional demandEvidence and inventoryEvidence fields appear in public HTML. Only publish verified, non-sensitive summaries. The review schema rejects unknown fields and dangling or duplicate entries. Do not put advertiser contact information in reviews.

The gate requires unique planning context plus concrete references or evidence. A parent directory can also qualify through measured ward coverage or distinct child guides. A raw record remains available for geographic navigation with noindex and follow. Sitemap generation and the publication webhook share this gate. Town shards hold at most 25,000 eligible URLs. The initial towns-1 partition is empty until a town qualifies.

## Boundary references

Bengaluru ward numbers are local to each corporation. The ward data contains English and Kannada labels and approximate polygon areas projected in UTM zone 43N. The supplied planning totals are rounded independently of these geometry estimates. See the [GBA delimitation dataset](https://data.opencity.in/dataset/gba-wards-delimitation-2025).

Chennai uses the [Greater Chennai Corporation 2026 directory](https://chennaicorporation.gov.in/gcc/pdf/CDMP%20DIRECTORY%202026.pdf) for the 15 ward ranges and GCC GIS ward areas in square metres converted to square kilometres. Local references labelled by zone indicate vicinity. They do not assert exact ward containment. Locality and corridor associations are planning references, unsuitable for legal boundary determinations.

The tests in `tests/e2e/seo-admin.spec.ts` check registry consistency, the ward-to-brief flow, and a national-scale synthetic import in an isolated test directory.
