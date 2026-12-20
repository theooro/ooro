let interrupt: (()=>void)|undefined;
export function reveal(key:string,rect:DOMRect,apply:()=>void){
 interrupt?.();
 const reduced=matchMedia("(prefers-reduced-motion: reduce)");
 if(!document.startViewTransition||reduced.matches||!["creative","sketch"].includes(key)){apply();return}
 const star=key==="creative",x=rect.left+rect.width/2,y=rect.top+rect.height/2;
 const radius=Math.hypot(innerWidth,innerHeight);
 const duration=star?900:1050;
 const points=Array.from({length:240},(_,i)=>{
  const a=i*Math.PI/120,c=Math.cos(a),s=Math.sin(a);
  const noise=Math.sin(17*a)*.035+Math.sin(49*a)*.022+Math.cos(103*a)*.011;
  return star?[c**3,s**3]:[c*(1+noise),s*(1+noise)]
 });
 const polygon=(r:number)=>"polygon("+points.map(([u,v])=>Math.round(x+u*r)+"px "+Math.round(y+v*r)+"px").join(",")+")";
 const sheet=document.documentElement;
 sheet.classList.add("changing-edition");
 const transition=document.startViewTransition(apply);
 const events=new AbortController();
 const stop=()=>transition.skipTransition();
 interrupt=stop;
 for(const event of ["keydown","pointerdown","resize","wheel"])window.addEventListener(event,stop,{signal:events.signal});
 transition.ready.then(()=>{
  const glow=star?"#dfff00":"#ff9026";
  const shadow=star?"":"drop-shadow(0 0 3px #241307)";
  sheet.animate([12,star?8:30,radius*(star?3:1.15)].map((r,i)=>({
    offset:[0,.11,1][i],clipPath:polygon(r),filter:shadow+" drop-shadow(0 0 7px "+glow+")"
  })),{pseudoElement:"::view-transition-new(root)",duration,easing:"cubic-bezier(.45,.02,.35,1)",fill:"both"});
  if(star)sheet.classList.add("studio-arrival")
 }).catch(stop);
 transition.finished.finally(()=>{
  events.abort();if(interrupt===stop){interrupt=undefined;sheet.classList.remove("changing-edition","studio-arrival")}
 });
}
