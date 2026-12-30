"use client";
import {useRef,useState,useSyncExternalStore,useEffect} from "react";
import {Sun,Moon,Monitor,PenTool,Sparkle,ChevronDown,Check} from "lucide-react";
import {Auto} from "./sketch";
import {reveal} from "./reveal";

const editions=[
 ["original","OORO Original","The everyday OORO experience.",Sun],
 ["creative","Supernova","Explore advertising in another dimension.",Sparkle],
 ["sketch","Afterburn","The city, drawn by hand.",PenTool]
] as const;
function subscribe(fn:()=>void){
 const device=matchMedia("(prefers-color-scheme: dark)");
 function update(){
  const root=document.documentElement;
  if(root.dataset.appearance==="system" && ["dark","light"].includes(root.dataset.theme||"")){
   root.dataset.theme=device.matches?"dark":"light";fn()
  }
 }
 device.addEventListener("change",update);
 window.addEventListener("ooro-theme",fn);
 return ()=>{device.removeEventListener("change",update);window.removeEventListener("ooro-theme",fn)}
}
export function useTheme(){
 return useSyncExternalStore(subscribe,()=>document.documentElement.dataset.theme||"light",()=>"light");
}
export function ThemeSelector(){
 const theme=useTheme();
 const [open,toggle]=useState(false);
 const trigger=useRef<HTMLButtonElement>(null);
 const panel=useRef<HTMLDivElement>(null);
 const [id,name,,Glyph]=editions.find(([key])=>theme===key)||editions[0];
 const Icon=theme==="dark"?Moon:Glyph;
 const [appearance,setAppearance]=useState("system");
 useEffect(()=>{setAppearance(document.documentElement.dataset.appearance||"system")},[open]);
 useEffect(()=>{
  if(!open)return;
  panel.current?.querySelector<HTMLButtonElement>('[aria-checked=true]')?.focus({preventScroll:true});
  const outside=(e:PointerEvent)=>{if(!panel.current?.parentElement?.contains(e.target as Node))toggle(false)};
  document.addEventListener("pointerdown",outside);
  return ()=>document.removeEventListener("pointerdown",outside)
 },[open]);
 function close(){toggle(false);trigger.current?.focus({preventScroll:true})}
 function choose(key:string,button:HTMLButtonElement,pref=appearance){
  const rect=button.getBoundingClientRect();
  const root=document.documentElement;
  const value=key==="original"?(pref==="system"?(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"):pref):key;
  const anchor=document.elementsFromPoint(innerWidth/2,innerHeight*.6).find(e=>e.matches("section,article,form,footer"));
  const y=anchor?.getBoundingClientRect().top;
  setAppearance(pref);
  if(key!=="original"||id==="original")close();
  reveal(theme===value?"":key,rect,()=>{
    root.dataset.theme=value;root.dataset.appearance=pref;
    try{localStorage.setItem("ooro-theme",key);localStorage.setItem("ooro-appearance",pref)}catch{}
    window.dispatchEvent(new Event("ooro-theme"));
    if(anchor && y!==undefined && scrollY>100)requestAnimationFrame(()=>scrollBy({top:anchor.getBoundingClientRect().top-y,behavior:"instant"}))
  })
 }
 return <div className="theme-picker" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))toggle(false)}} onKeyDown={e=>{
  if(e.key==="Escape")close();
  if(!["ArrowUp","ArrowDown","ArrowLeft","ArrowRight","Home","End"].includes(e.key))return;
  e.preventDefault();if(!open)return toggle(true);
  const buttons=Array.from(panel.current!.querySelectorAll("button"));
  const index=buttons.indexOf(document.activeElement as HTMLButtonElement);
  buttons[e.key==="Home"?0:e.key==="End"?buttons.length-1:(index+buttons.length+(/Up|Left/.test(e.key)?-1:1))%buttons.length].focus()
 }}>
 <button ref={trigger} aria-label={"Theme: "+name} aria-expanded={open} onClick={()=>toggle(!open)}><Icon size={17}/><span>{name}</span><ChevronDown size={14}/></button>
 {open&&<div className="edition-panel" ref={panel}>
 <div role="radiogroup" aria-label="Experience">{editions.map(([key,title,description,Symbol])=>
 <button key={key} role="radio" aria-label={title} aria-checked={key===id} onClick={e=>choose(key,e.currentTarget)}>
 <i className={"mini-"+key}>{key==="sketch"&&<Auto view={0}/>}</i>
 <span><b><Symbol size={15}/>{title}</b><small>{description}</small></span>{key===id&&<Check size={17}/>}</button>)}</div>
 {id==="original"&&<div className="appearances" aria-label="Original appearance" role="group">{(["light","dark","system"] as const).map((pref,i)=>{
 const Mark=[Sun,Moon,Monitor][i];return <button key={pref} aria-pressed={appearance===pref} onClick={e=>choose(id,e.currentTarget,pref)}><Mark size={15}/>{pref}</button>
 })}</div>}</div>}</div>
}
