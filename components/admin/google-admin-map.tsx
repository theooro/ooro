"use client";

import { useEffect, useRef, useState } from "react";

export type GoogleMapScreen = {
  id: string;
  name: string;
  lastLatitude: number;
  lastLongitude: number;
  /** False means the point is only the last known location. */
  live: boolean;
};

type GoogleMapObject = {
  setCenter: (center: { lat: number; lng: number }) => void;
  setZoom: (zoom: number) => void;
  fitBounds: (bounds: GoogleBounds, padding?: number) => void;
  addListener: (event: string, callback: () => void) => GoogleListener;
};
type GoogleListener = { remove: () => void };
type GoogleBounds = { extend: (point: { lat: number; lng: number }) => void };
type GoogleMarker = { setMap: (map: GoogleMapObject | null) => void; addListener: (event: string, callback: () => void) => GoogleListener };
type GoogleApi = {
  maps: {
    Map: new (container: HTMLElement, options: Record<string, unknown>) => GoogleMapObject;
    Marker: new (options: Record<string, unknown>) => GoogleMarker;
    LatLngBounds: new () => GoogleBounds;
    SymbolPath: { CIRCLE: number };
  };
};

declare global {
  interface Window {
    google?: GoogleApi;
    gm_authFailure?: () => void;
    __ooroGoogleMapsCallback?: () => void;
  }
}

let googleMapsPromise: Promise<GoogleApi> | undefined;
let callbackSequence = 0;

function loadGoogleMaps(browserKey: string): Promise<GoogleApi> {
  if (window.google?.maps?.Map) return Promise.resolve(window.google);
  if (googleMapsPromise) return googleMapsPromise;

  googleMapsPromise = new Promise<GoogleApi>((resolve, reject) => {
    const callbackName = `__ooroGoogleMapsCallback_${++callbackSequence}`;
    const globalWindow = window as unknown as Record<string, unknown>;
    const script = document.createElement("script");
    const url = new URL("https://maps.googleapis.com/maps/api/js");
    url.searchParams.set("key", browserKey);
    url.searchParams.set("loading", "async");
    url.searchParams.set("callback", callbackName);
    url.searchParams.set("auth_referrer_policy", "origin");
    url.searchParams.set("v", "weekly");
    script.src = url.toString();
    script.async = true;
    script.defer = true;
    script.referrerPolicy = "origin";
    script.dataset.ooroGoogleMaps = "true";
    globalWindow[callbackName] = () => {
      delete globalWindow[callbackName];
      if (window.google?.maps?.Map) resolve(window.google);
      else reject(new Error("Google Maps initialized without the Maps JavaScript API."));
    };
    script.onerror = () => {
      delete globalWindow[callbackName];
      script.remove();
      reject(new Error("Google Maps could not be loaded."));
    };
    document.head.appendChild(script);
  }).catch(error => {
    googleMapsPromise = undefined;
    throw error;
  });

  return googleMapsPromise;
}

export function GoogleAdminMap({ browserKey, mapId, screens, selectedId, onSelect, onUnavailable }: {
  browserKey: string;
  mapId?: string;
  screens: GoogleMapScreen[];
  selectedId?: string;
  onSelect: (screen: GoogleMapScreen) => void;
  onUnavailable: (message: string) => void;
}) {
  const elementRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<GoogleMapObject | null>(null);
  const markerRefs = useRef<GoogleMarker[]>([]);
  const authFailedRef = useRef(false);
  const fittedRef = useRef("");
  const [api, setApi] = useState<GoogleApi | null>(null);

  useEffect(() => {
    let active = true;
    const previousAuthFailure = window.gm_authFailure;
    window.gm_authFailure = () => {
      authFailedRef.current = true;
      if (active) onUnavailable("Google Maps rejected the configured key or billing setup. Screen records remain available below.");
      previousAuthFailure?.();
    };
    void loadGoogleMaps(browserKey).then(loaded => {
      if (active) setApi(loaded);
    }).catch(() => {
      if (active) onUnavailable("Google Maps could not be loaded. Check the authorized key, referrer restrictions, API allowlist, and network access. Screen records remain available below.");
    });
    return () => {
      active = false;
      window.gm_authFailure = previousAuthFailure;
    };
  }, [browserKey, onUnavailable]);

  useEffect(() => {
    if (!api || !elementRef.current) return;
    const container = elementRef.current;
    const map = new api.maps.Map(container, {
      center: { lat: 20.5, lng: 78.9 },
      zoom: 5,
      ...(mapId ? { mapId } : {}),
      clickableIcons: false,
      fullscreenControl: true,
      mapTypeControl: false,
      streetViewControl: false,
      zoomControl: true,
      keyboardShortcuts: true,
      gestureHandling: "cooperative",
    });
    mapRef.current = map;
    authFailedRef.current = false;
    let tilesLoaded = false;
    const loadListener = map.addListener("tilesloaded", () => {
      tilesLoaded = true;
      if (!authFailedRef.current) onUnavailable("");
    });
    const loadTimeout = window.setTimeout(() => {
      if (!tilesLoaded && !authFailedRef.current) onUnavailable("Google Maps did not finish loading map content. Screen records remain available below.");
    }, 12_000);
    return () => {
      window.clearTimeout(loadTimeout);
      loadListener.remove();
      markerRefs.current.forEach(marker => marker.setMap(null));
      markerRefs.current = [];
      mapRef.current = null;
      fittedRef.current = "";
      container.replaceChildren();
    };
  }, [api, mapId, onUnavailable]);

  useEffect(() => {
    const map = mapRef.current;
    if (!api || !map) return;
    markerRefs.current.forEach(marker => marker.setMap(null));
    markerRefs.current = [];
    const bounds = new api.maps.LatLngBounds();
    for (const screen of screens) {
      const marker = new api.maps.Marker({
        map,
        position: { lat: screen.lastLatitude, lng: screen.lastLongitude },
        title: screen.live ? screen.name : `${screen.name} (last known location)`,
        icon: {
          path: api.maps.SymbolPath.CIRCLE,
          scale: screen.id === selectedId ? 10 : 7,
          fillColor: screen.live ? "#4d7c0f" : "#a16207",
          fillOpacity: 1,
          strokeColor: "#ffffff",
          strokeWeight: 2,
        },
      });
      marker.addListener("click", () => onSelect(screen));
      markerRefs.current.push(marker);
      bounds.extend({ lat: screen.lastLatitude, lng: screen.lastLongitude });
    }
    // Refit only when the set of screens changes, so polling does not undo the user's pan and zoom.
    const fitKey = screens.map(screen => screen.id).join();
    if (fitKey === fittedRef.current) return;
    fittedRef.current = fitKey;
    if (screens.length === 1) {
      map.setCenter({ lat: screens[0].lastLatitude, lng: screens[0].lastLongitude });
      map.setZoom(13);
    } else if (screens.length > 1) {
      map.fitBounds(bounds, 32);
    }
  }, [api, screens, selectedId, onSelect]);

  return <div ref={elementRef} role="region" aria-label="Google map of authenticated screen locations" className="h-full min-h-[240px] w-full" />;
}
