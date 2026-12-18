"use client";

import { useEffect, useRef, useState } from "react";
import type { Artwork } from "./studio-config";

export function ArtworkInput({ onAsset, onError }: { onAsset: (asset: Artwork) => void; onError: (message: string) => void }) {
  const sequence = useRef(0);
  const [loading, setLoading] = useState(false);
  useEffect(() => () => { sequence.current++; }, []);
  async function accept(file: File | undefined) {
    if (!file) return;
    const ticket = ++sequence.current;
    const type = file.type;
    if (!["image/png", "image/jpeg", "video/mp4"].includes(type)) { setLoading(false); onError("Choose a PNG, JPEG or MP4 file."); return; }
    if (file.size > 25 * 1024 * 1024) { setLoading(false); onError("Choose a file smaller than 25 MB."); return; }
    setLoading(true);
    const url = URL.createObjectURL(file);
    let transferred = false;
    try {
      if (type === "video/mp4") {
        await new Promise<void>((resolve, reject) => {
          const video = document.createElement("video");
          const timer = window.setTimeout(() => done(new Error("Video metadata timed out.")), 10000);
          function done(error?: Error) {
            clearTimeout(timer); video.removeAttribute("src"); video.load(); video.onloadedmetadata = null; video.onerror = null;
            if (error) reject(error); else resolve();
          }
          video.onloadedmetadata = () => done(video.videoWidth > 1920 || video.videoHeight > 1920 || !Number.isFinite(video.duration) || video.duration > 60 ? new Error("Use an MP4 up to 1920 pixels per side and 60 seconds.") : undefined);
          video.onerror = () => done(new Error("This browser could not read the MP4 file."));
          video.preload = "metadata"; video.src = url;
        });
      } else {
        const image = await createImageBitmap(file);
        const valid = image.width <= 4096 && image.height <= 4096; image.close();
        if (!valid) throw new Error("Use an image up to 4096 pixels per side.");
      }
      if (sequence.current !== ticket) return;
      onAsset({ url, name: file.name.slice(0, 160), kind: type === "video/mp4" ? "video" : "image" }); transferred = true; onError("");
    } catch (error) { if (sequence.current === ticket) onError(error instanceof Error ? error.message : "Could not decode this creative."); }
    finally { if (!transferred) URL.revokeObjectURL(url); if (sequence.current === ticket) setLoading(false); }
  }
  return <div className="studio-upload" onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; }} onDrop={event => { event.preventDefault(); void accept(event.dataTransfer.files[0]); }}>
    <label><strong>{loading ? "Checking creative…" : "Drop creative here"}</strong><span>or choose a local file</span><input type="file" aria-label="Upload placement creative" accept="image/png,image/jpeg,video/mp4" onChange={event => { void accept(event.target.files?.[0]); event.target.value = ""; }} /></label>
    <small>PNG / JPG / MP4 · 25 MB max<br />Files stay on this device. No upload to OORO.</small>
  </div>;
}
