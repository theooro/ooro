"use client";
import { useEffect } from "react";
export function OfflineRegistration(){useEffect(()=>{if('serviceWorker' in navigator)void navigator.serviceWorker.register('/public-help-worker.js').catch(()=>undefined);},[]);return null;}
