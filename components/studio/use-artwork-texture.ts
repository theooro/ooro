"use client";

import { useEffect, useState } from "react";
import { useThree } from "@react-three/fiber";
import { CanvasTexture, ClampToEdgeWrapping, SRGBColorSpace, TextureLoader, VideoTexture, type Texture } from "three";
import type { PlacementConfig } from "./studio-config";

type Media = { texture: Texture; video?: HTMLVideoElement };

export function useArtworkTexture(zone: PlacementConfig, active: boolean, playing: boolean, onError: (message: string) => void, aspect = 16 / 9) {
  const invalidate = useThree(s => s.invalidate);
  const [media, setMedia] = useState<Media | null>(null);
  const [sourceAspect, setSourceAspect] = useState(16 / 9);
  useEffect(() => {
    let disposed = false;
    let video: HTMLVideoElement | undefined;
    let loaded: Texture | null = null;
    const ready = (value: Texture) => {
      if (disposed) { value.dispose(); return; }
      loaded = value; value.colorSpace = SRGBColorSpace;
      value.wrapS = value.wrapT = ClampToEdgeWrapping;
      setMedia({ texture: value, video });
      if (!video) {
        const image: unknown = value.image;
        const width = image && typeof image === "object" && "width" in image ? Number(image.width) : 0;
        const height = image && typeof image === "object" && "height" in image ? Number(image.height) : 0;
        setSourceAspect(width > 0 && height > 0 ? width / height : 16 / 9);
      }
      invalidate();
    };
    const failed = () => { if (!disposed) onError("This creative could not be decoded. Try a PNG, JPEG or browser-compatible MP4."); };
    if (!zone.artwork) {
      const canvas = document.createElement("canvas"); canvas.width = 1024; canvas.height = 576;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#161a0b"; ctx.fillRect(0, 0, 1024, 576);
        ctx.fillStyle = "#b5d42d"; ctx.fillRect(56, 56, 64, 7);
        ctx.font = "600 78px sans-serif"; ctx.fillText("Your next", 56, 210); ctx.fillText("brand moment.", 56, 305);
        ctx.fillStyle = "#ffffff"; ctx.font = "24px sans-serif"; ctx.fillText("OORO / SAMPLE CREATIVE", 56, 495);
        ready(new CanvasTexture(canvas));
      }
    } else if (zone.artwork.kind === "video") {
      video = document.createElement("video"); video.src = zone.artwork.url;
      video.muted = true; video.loop = true; video.playsInline = true; video.preload = "auto";
      video.addEventListener("error", failed);
      video.onloadedmetadata = () => { if (!disposed && video) { setSourceAspect(video.videoWidth / Math.max(1, video.videoHeight)); invalidate(); } };
      ready(new VideoTexture(video));
    } else {
      new TextureLoader().load(zone.artwork.url, ready, undefined, failed);
    }
    return () => {
      disposed = true;
      if (video) { video.pause(); video.removeEventListener("error", failed); video.onloadedmetadata = null; video.removeAttribute("src"); video.load(); }
      loaded?.dispose();
    };
  }, [zone.artwork, invalidate, onError]);
  useEffect(() => {
    const video = media?.video;
    if (!video) return;
    let disposed = false, frame = 0, videoFrame: number | undefined, last = 0;
    const refresh = (now: number) => {
      if (disposed) return;
      if (now - last > 32) { invalidate(); last = now; }
      if (video.requestVideoFrameCallback) videoFrame = video.requestVideoFrameCallback(refresh);
      else frame = requestAnimationFrame(refresh);
    };
    if (active && playing && zone.enabled) {
      void video.play().catch(() => { if (!disposed) onError("Video playback was blocked. Use Play creative to retry."); });
      refresh(0);
    } else { video.pause(); invalidate(); }
    return () => {
      disposed = true; cancelAnimationFrame(frame);
      if (videoFrame !== undefined) video.cancelVideoFrameCallback?.(videoFrame);
      video.pause();
    };
  }, [media, active, playing, zone.enabled, invalidate, onError]);
  useEffect(() => {
    if (!media) return;
    const { scale, x, y, rotation } = zone.mapping;
    media.texture.center.set(.5, .5); media.texture.repeat.set(Math.max(1, aspect / sourceAspect) / scale, Math.max(1, sourceAspect / aspect) / scale);
    media.texture.offset.set(x, y); media.texture.rotation = rotation * Math.PI / 180;
    invalidate();
  }, [media, zone.mapping, invalidate, aspect, sourceAspect]);
  return media?.texture ?? null;
}
