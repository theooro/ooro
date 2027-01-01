"use client";

import maplibregl, { type GeoJSONSource, type MapLayerMouseEvent } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { locationFreshness, type LocatedScreen } from "@/lib/admin/map-screens";

type Props = {
  styleUrl: string;
  attribution: string;
  screens: LocatedScreen[];
  selectedId: string;
  now: number;
  onSelect: (screen: { id: string }) => void;
  onTileError: (failed: boolean) => void;
};

export function MapLibreAdminMap({ styleUrl, attribution, screens, selectedId, now, onSelect, onTileError }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const onSelectRef = useRef(onSelect);
  const onTileErrorRef = useRef(onTileError);
  const [loaded, setLoaded] = useState(false);
  onSelectRef.current = onSelect;
  onTileErrorRef.current = onTileError;

  const points = useMemo(() => ({
    type: "FeatureCollection" as const,
    features: screens.map(screen => ({
      type: "Feature" as const,
      id: screen.id,
      geometry: { type: "Point" as const, coordinates: [screen.lastLongitude, screen.lastLatitude] as [number, number] },
      properties: {
        id: screen.id,
        name: screen.name,
        live: locationFreshness(screen, now) === "LIVE",
        selected: screen.id === selectedId,
      },
    })),
  }), [screens, now, selectedId]);

  useEffect(() => {
    if (!container.current) return;
    const instance = new maplibregl.Map({
      container: container.current,
      style: styleUrl,
      center: [78.9, 20.5],
      zoom: 4.5,
      attributionControl: { customAttribution: attribution, compact: true },
      cooperativeGestures: true,
    });
    map.current = instance;
    instance.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    instance.on("load", () => {
      onTileErrorRef.current(false);
      instance.addSource("ooro-screen-locations", { type: "geojson", data: { type: "FeatureCollection", features: [] }, cluster: true, clusterRadius: 42, clusterMaxZoom: 13 });
      instance.addLayer({
        id: "ooro-screen-clusters",
        type: "circle",
        source: "ooro-screen-locations",
        filter: ["has", "point_count"],
        paint: { "circle-color": "#365314", "circle-radius": ["step", ["get", "point_count"], 17, 10, 21, 50, 26], "circle-stroke-color": "#fff", "circle-stroke-width": 2 },
      });
      instance.addLayer({
        id: "ooro-screen-cluster-count",
        type: "symbol",
        source: "ooro-screen-locations",
        filter: ["has", "point_count"],
        layout: { "text-field": ["get", "point_count_abbreviated"], "text-size": 12 },
        paint: { "text-color": "#fff" },
      });
      instance.addLayer({
        id: "ooro-screen-points",
        type: "circle",
        source: "ooro-screen-locations",
        filter: ["!", ["has", "point_count"]],
        paint: {
          "circle-color": ["case", ["get", "live"], "#4d7c0f", "#a16207"],
          "circle-radius": ["case", ["get", "selected"], 10, 7],
          "circle-stroke-color": "#fff",
          "circle-stroke-width": ["case", ["get", "selected"], 3, 2],
        },
      });
      instance.on("click", "ooro-screen-points", (event: MapLayerMouseEvent) => {
        const id = event.features?.[0]?.properties?.id;
        if (typeof id === "string") onSelectRef.current({ id });
      });
      instance.on("click", "ooro-screen-clusters", event => {
        const feature = event.features?.[0];
        const clusterId = feature?.properties?.cluster_id;
        if (typeof clusterId !== "number") return;
        const source = instance.getSource("ooro-screen-locations") as GeoJSONSource | undefined;
        if (!source || !feature || !feature.geometry || feature.geometry.type !== "Point") return;
        const center = feature.geometry.coordinates as [number, number];
        void source.getClusterExpansionZoom(clusterId).then(zoom => {
          if (!instance.getLayer("ooro-screen-clusters")) return;
          instance.easeTo({ center, zoom });
        }).catch(() => onTileErrorRef.current(true));
      });
      instance.on("mouseenter", "ooro-screen-points", () => { instance.getCanvas().style.cursor = "pointer"; });
      instance.on("mouseleave", "ooro-screen-points", () => { instance.getCanvas().style.cursor = ""; });
      instance.on("mouseenter", "ooro-screen-clusters", () => { instance.getCanvas().style.cursor = "pointer"; });
      instance.on("mouseleave", "ooro-screen-clusters", () => { instance.getCanvas().style.cursor = ""; });
      setLoaded(true);
    });
    instance.on("error", event => onTileErrorRef.current(Boolean(event.error)));
    return () => {
      setLoaded(false);
      map.current = null;
      instance.remove();
    };
  }, [styleUrl, attribution]);

  useEffect(() => {
    if (!loaded) return;
    const source = map.current?.getSource("ooro-screen-locations") as GeoJSONSource | undefined;
    source?.setData(points);
  }, [loaded, points]);

  useEffect(() => {
    if (!loaded || !screens.length) return;
    const instance = map.current;
    if (!instance) return;
    if (screens.length === 1) {
      instance.easeTo({ center: [screens[0]!.lastLongitude, screens[0]!.lastLatitude], zoom: Math.max(instance.getZoom(), 12), duration: 250 });
      return;
    }
    const bounds = new maplibregl.LngLatBounds();
    for (const screen of screens) bounds.extend([screen.lastLongitude, screen.lastLatitude]);
    instance.fitBounds(bounds, { padding: 42, maxZoom: 12, duration: 250 });
  // Refit only when the visible screen set changes; polling must not undo a user's pan.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, screens.map(screen => screen.id).sort().join("|")]);

  return <div ref={container} role="img" aria-label={`MapLibre screen locations. ${screens.length} screens with valid coordinates. ${selectedId ? "A screen is selected." : "Choose a screen from the records list for details."}`} className="h-full w-full" data-testid="maplibre-admin-map" />;
}
