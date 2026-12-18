import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { Mesh, PlaneGeometry, MeshBasicMaterial, Vector3 } from "three";
import { heroCameraPose, heroPhase } from "../../components/studio/hero-camera-path";
import { surfaceAspect } from "../../components/studio/artwork-fit";
import { getVehicleAssets } from "../../components/studio/vehicle-assets.server";
import { studioModelFixture } from "./fixtures/studio-model";

test("camera orbits, enters the doorway, centres on the LCD and holds without spinning a model", () => {
  const centre = new Vector3(0, 1.205, -.076);
  const first = heroCameraPose(0, 1.2), orbitEnd = heroCameraPose(.45, 1.2), doorway = heroCameraPose(.73, 1.2), final = heroCameraPose(.85, 1.2), hold = heroCameraPose(1, 1.2);
  expect(heroPhase(.2)).toBe("orbit"); expect(heroPhase(.6)).toBe("dolly"); expect(heroPhase(.9)).toBe("screen");
  expect(first.eye.distanceTo(orbitEnd.eye)).toBeGreaterThan(3);
  expect(doorway.eye.x).toBeLessThan(2);
  expect(final.target.distanceTo(centre)).toBeLessThan(1e-8);
  expect(final.eye.x).toBeCloseTo(centre.x); expect(final.eye.y).toBeCloseTo(centre.y);
  expect(final.eye.z).toBeLessThan(1); expect(final.eye.z).toBeGreaterThan(centre.z);
  expect(hold.eye.distanceTo(final.eye)).toBeLessThan(1e-8);
  expect(hold.target.distanceTo(final.target)).toBeLessThan(1e-8);
  const reversed = heroCameraPose(0, 1.2); expect(reversed.eye.distanceTo(first.eye)).toBe(0);
  for (const boundary of [.45, .85]) expect(heroCameraPose(boundary - 1e-5, 1.2).eye.distanceTo(heroCameraPose(boundary + 1e-5, 1.2).eye)).toBeLessThan(.003);
  expect(heroCameraPose(1, .5).eye.z).toBeGreaterThan(final.eye.z);
});

test("camera pose remains finite and inside safe bounds for corrupt scroll or GLB measurements", () => {
  const invalid = heroCameraPose(Number.NaN, Number.POSITIVE_INFINITY, new Vector3(1e9, -1e9, Number.NaN), new Vector3(1e9, 1e9, Number.NaN));
  const negative = heroCameraPose(-100, .01);
  const beyond = heroCameraPose(100, 100);
  for (const pose of [invalid, negative, beyond]) {
    for (const value of [...pose.eye.toArray(), ...pose.target.toArray()]) expect(Number.isFinite(value)).toBe(true);
    expect(pose.eye.length()).toBeLessThan(10);
  }
  expect(negative.eye.distanceTo(heroCameraPose(0, 1).eye)).toBe(0);
  expect(beyond.eye.distanceTo(heroCameraPose(1, 3.5).eye)).toBe(0);
});

test("UV tangents preserve portrait and landscape aspect including nonuniform model scales", () => {
  const geometry = new PlaneGeometry(2, .5), material = new MeshBasicMaterial();
  const mesh = new Mesh(geometry, material); mesh.scale.set(2, 1, 1);
  expect(surfaceAspect(mesh, 1)).toBeCloseTo(8);
  mesh.userData.artworkAspect = 3.2; expect(surfaceAspect(mesh, 1)).toBeCloseTo(3.2);
  geometry.dispose(); material.dispose();
});

test("asset discovery never invents model or poster files", () => {
  const assets = getVehicleAssets();
  for (const vehicle of ["auto", "cab"] as const) {
    expect([null, `/models/${vehicle}.glb`]).toContain(assets.models[vehicle]);
    for (const lighting of ["day", "night"] as const) {
      const poster = assets.posters[vehicle][lighting];
      if (poster) expect(poster).toMatch(new RegExp(`^/studio/posters/${vehicle}-${lighting}\\.png\\?v=[a-f0-9]{12}$`));
    }
  }
});

test("sticky hero owns 225vh of native scroll, reverses and releases into hardware", async ({ page }) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "deviceMemory", { configurable: true, value: 8 });
    Object.defineProperty(navigator, "hardwareConcurrency", { configurable: true, value: 8 });
  });
  await page.goto("/", { waitUntil: "networkidle" });
  await expect(page.locator(".flagship-product")).toHaveAttribute("data-state", "ready", { timeout: 20000 });
  const range = await page.locator(".orbit-hero-visual-chapter").evaluate(node => {
    const stage = node.firstElementChild as HTMLElement;
    return { start: node.getBoundingClientRect().top + scrollY - parseFloat(getComputedStyle(stage).top), distance: node.getBoundingClientRect().height - stage.getBoundingClientRect().height, viewport: innerHeight };
  });
  expect(range.distance / range.viewport).toBeCloseTo(2.25, 1);
  for (const progress of [.2, .65, .95]) {
    await page.evaluate(y => scrollTo(0, y), range.start + range.distance * progress);
    await expect(page.locator(".flagship-product")).toHaveAttribute("data-camera-phase", progress < .45 ? "orbit" : progress < .85 ? "dolly" : "screen");
    await expect(page.locator(".orbit-hero-visual")).toHaveCSS("position", "sticky");
    const top = await page.locator(".orbit-hero-visual").evaluate(node => node.getBoundingClientRect().top); expect(top).toBeCloseTo(100, 0);
  }
  await expect(page.locator(".flagship-product canvas")).toHaveAttribute("data-camera-settled", "false");
  await expect(page.locator(".flagship-product canvas")).toHaveAttribute("data-camera-settled", "true", { timeout: 30000 });
  await page.screenshot({ path: "tmp/fidelity-checks/hero-screen-hold.png" });
  await page.evaluate(y => scrollTo(0, y), range.start + range.distance * .1);
  await expect(page.locator(".flagship-product")).toHaveAttribute("data-camera-phase", "orbit");
  await page.locator("#hardware").scrollIntoViewIfNeeded();
  await expect(page.getByRole("heading", { name: /Built for the ride/ })).toBeVisible();
  await expect(page.locator(".pin-spacer")).toHaveCount(0);
  expect(await page.evaluate(() => getComputedStyle(document.body).overflow)).not.toBe("hidden");
});

test("canonical GLB slots bind to existing controls with clearcoat, glass and HDR environment", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await page.goto("/studio");
  await page.getByRole("button", { name: "Open interactive 3D" }).click();
  await page.getByText("Use a production vehicle model", { exact: true }).click();
  await page.getByLabel("Production vehicle GLB").setInputFiles({ name: "canonical-auto.glb", mimeType: "model/gltf-binary", buffer: studioModelFixture(true, true) });
  await expect(page.locator(".studio-viewport")).toHaveAttribute("data-model-state", "ready", { timeout: 30000 });
  await page.waitForLoadState("networkidle");
  await expect(page.locator(".studio-error")).toBeEmpty();
  await page.getByRole("button", { name: "Matte black", exact: true }).click();
  await page.getByLabel("Lighting", { exact: true }).selectOption("day");
  await page.getByRole("button", { name: "Passenger screen", exact: true }).click();
  expect(errors).toEqual([]);
});

test("brand-neutral production auto keeps every UV surface and camera preset wired", async ({ page }) => {
  test.setTimeout(90000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/studio");
  await page.getByRole("button", { name: "Open interactive 3D" }).click();
  await expect(page.locator(".studio-viewport")).toHaveAttribute("data-state", "ready", { timeout: 30000 });
  await expect(page.locator(".studio-error")).toBeEmpty();
  for (const [preset, placement] of [["Overview", "screen"], ["Passenger screen", "screen"], ["Rear panel", "rear"], ["Roof branding", "roof"], ["Side panels", "side"]]) {
    await page.getByRole("button", { name: preset, exact: true }).click();
    await page.getByLabel("Ad surface", { exact: true }).selectOption(placement);
    await expect(page.locator("canvas")).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test("studio renderer retains its controls while resizing and caps mobile pixel ratio", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/studio");
  await page.getByRole("button", { name: "Open interactive 3D" }).click();
  await page.getByText("Use a production vehicle model", { exact: true }).click();
  await page.getByLabel("Production vehicle GLB").setInputFiles({ name: "resize-auto.glb", mimeType: "model/gltf-binary", buffer: studioModelFixture(true, true) });
  await expect(page.locator(".studio-viewport")).toHaveAttribute("data-model-state", "ready", { timeout: 30000 });
  const desktopRatio = await page.locator("canvas").evaluate(element => { const canvas = element as HTMLCanvasElement; return canvas.width / canvas.getBoundingClientRect().width; });
  expect(desktopRatio).toBeLessThanOrEqual(1.51);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.locator("canvas").evaluate(element => { const canvas = element as HTMLCanvasElement; return canvas.width / canvas.getBoundingClientRect().width; })).toBeLessThanOrEqual(1.21);
  const passengerScreenView = page.locator(".studio-view-dock button[aria-pressed=true]");
  await page.getByRole("button", { name: "Passenger screen", exact: true }).click();
  await expect(passengerScreenView).toHaveAttribute("aria-label", "Passenger screen");
  expect(errors).toEqual([]);
});


test("distributed vehicle assets contain genuine credited Draco geometry and exact slots", () => {
  for (const vehicle of ["auto", "cab"] as const) {
    const bytes = readFileSync(`public/models/${vehicle}.glb`);
    expect(bytes.readUInt32LE(0)).toBe(0x46546c67);
    expect(bytes.readUInt32LE(8)).toBe(bytes.length);
    const document = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString()) as {
      asset: { copyright: string; extras: { source: string; license: string; ooroModifications?: string } };
      extensionsUsed: string[]; nodes: { name?: string; mesh?: number }[];
      meshes: { primitives: { indices: number; attributes: Record<string, number> }[] }[]; accessors: { count: number }[];
    };
    expect(document.extensionsUsed).toContain("KHR_draco_mesh_compression");
    expect(document.asset.copyright).toContain("modified by OORO");
    expect(document.asset.extras.source).toMatch(/^https:\/\/sketchfab.com\/3d-models\//);
    expect(document.asset.extras.license).toContain("CC-BY-4.0");
    const slots = vehicle === "auto"
      ? ["Mesh_Body_Paint", "Mesh_Canopy_Roof", "Mesh_Windshield_Glass", "Glass_Windows", "Mesh_Trim_Chrome_Rubber", "Mesh_Screen_Display", "Mesh_Rear_Panel", "Mesh_Roof_Topper", "Mesh_Side_Panels"]
      : ["Body_Paint", "Canopy_Roof", "Glass_Windshield", "Glass_Windows", "Screen_Passenger_Display", "Slot_Rear_Panel", "Slot_Roof_Branding", "Slot_Side_Left", "Slot_Side_Right"];
    for (const slot of slots) expect(document.nodes.some(node => node.name === slot), `${vehicle}/${slot}`).toBe(true);
    const triangles = document.meshes.flatMap(mesh => mesh.primitives).reduce((sum, primitive) => sum + document.accessors[primitive.indices].count / 3, 0);
    expect(triangles).toBeGreaterThan(vehicle === "cab" ? 400000 : 8000);
    expect(triangles).toBeLessThan(600000);
    if (vehicle === "auto") {
      expect(triangles).toBeLessThan(45000);
      expect(document.asset.extras.ooroModifications).toContain("no manufacturer marks");
      expect(document.nodes.some(node => /bajaj|piaggio|tvs|ape/i.test(node.name ?? ""))).toBe(false);
      for (const name of ["Mesh_Screen_Display", "Mesh_Rear_Panel", "Mesh_Roof_Topper", "Mesh_Side_Panels"]) {
        const node = document.nodes.find(candidate => candidate.name === name);
        expect(node?.mesh).toBeDefined();
        expect(document.meshes[node!.mesh!].primitives.every(primitive => primitive.attributes.TEXCOORD_0 !== undefined), `${name} UVs`).toBe(true);
      }
    }
    for (const lighting of ["day", "night"]) {
      const png = readFileSync(`public/studio/posters/${vehicle}-${lighting}.png`);
      expect(png.subarray(1, 4).toString()).toBe("PNG");
      expect(png.readUInt32BE(16)).toBe(1600); expect(png.readUInt32BE(20)).toBe(900);
      expect(png[25]).toBe(6); // RGBA, so the deferred poster has a transparent background.
    }
  }
});

test("deferred poster follows vehicle and light without downloading a model", async ({ page }) => {
  const modelRequests: string[] = [];
  page.on("request", request => { if (/\.glb(?:\?|$)/.test(request.url())) modelRequests.push(request.url()); });
  await page.goto("/studio", { waitUntil: "networkidle" });
  await expect(page.locator(".studio-poster img")).toHaveAttribute("alt", "Auto-rickshaw night studio render");
  await page.getByRole("button", { name: "City cab", exact: true }).click();
  await expect(page.locator(".studio-poster img")).toHaveAttribute("alt", "City cab night studio render");
  await page.getByLabel("Lighting", { exact: true }).selectOption("day");
  await expect(page.locator(".studio-poster img")).toHaveAttribute("alt", "City cab day studio render");
  await expect.poll(() => page.locator(".studio-poster img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await expect(page.locator("canvas")).toHaveCount(0);
  expect(modelRequests).toEqual([]);
});


test("homepage semantic content and poster remain visible without JavaScript", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(`${baseURL}/`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Passenger-screen advertising in Bengaluru.");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator(".flagship-product-poster")).toBeVisible();
  await expect(page.locator("canvas")).toHaveCount(0);
  await expect(page.getByRole("contentinfo")).toContainText("Advertise");
  await expect(page.locator(".orbit-hero-visual-chapter")).toHaveCSS("min-height", "620px");
  await context.close();
});
