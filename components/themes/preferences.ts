export function initializeAppearance(){
 const root=document.documentElement
 let value='',appearance='system'
 try{value=localStorage.getItem('ooro-theme')||'';appearance=localStorage.getItem('ooro-appearance')||appearance}catch{}
 if(['light','dark'].includes(value))appearance=value
 if(!['light','dark','system'].includes(appearance))appearance='system'
 root.dataset.appearance=appearance
 root.dataset.theme=['creative','supernova','star-creative','3d-creative'].includes(value)?'creative':
 ['sketch','burn','burn-reveal','afterburn'].includes(value)?'sketch':
 appearance==='system'?(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):appearance
}
