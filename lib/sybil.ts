export type ChatMessage={role:string;content:string};
const base=()=>(process.env.SYBIL_API_BASE_URL||'https://api.hub.sybil.com/v1').replace(/\/+$/,'');
const headers=()=>{const k=process.env.SYBIL_API_KEY;if(!k)throw new Error('SYBIL_API_KEY not configured');return{Authorization:`Bearer ${k}`,'Content-Type':'application/json'}};
export const IMAGE_MODELS=['black-forest-labs/FLUX.2-klein-4B','Tongyi-MAI/Z-Image-Turbo'];
export const VIDEO_MODELS=['Wan-AI/Wan2.2-TI2V-5B-Diffusers'];
export const isImageModel=(m?:string|null)=>!!m&&IMAGE_MODELS.includes(m);
export async function listModels(){const r=await fetch(`${base()}/models`,{headers:headers(),cache:'no-store'});if(!r.ok)throw new Error('models '+r.status);const j=await r.json();return Array.from(new Set<string>((j.data||[]).map((m:any)=>m.id).filter(Boolean))).sort()}
export async function resolveModel(p?:string|null){const m=await listModels();if(p&&m.includes(p)&&!isImageModel(p)&&!VIDEO_MODELS.includes(p))return p;throw new Error('Choose an available chat model in Settings.')}
export async function resolveImageModel(p?:string|null){const m=await listModels();const available=IMAGE_MODELS.filter(x=>m.includes(x));if(p&&available.includes(p))return p;if(available[0])return available[0];throw new Error('No Sybil image model is listed right now.')}
export type GeneratedImageResult={bytes:Buffer;mime:string;model:string};
export async function generateImage(o:{model:string;prompt:string;size?:string}):Promise<GeneratedImageResult>{
  const r=await fetch(`${base()}/images/generations`,{method:'POST',headers:headers(),body:JSON.stringify({model:o.model,prompt:o.prompt,n:1,size:o.size||'1024x1024',response_format:'b64_json'})});
  const j:any=await r.json().catch(()=>null);
  if(!r.ok){const msg=j?.error?.message||j?.message||('Image service error ('+r.status+').');throw new Error(String(msg).slice(0,300));}
  const item=j?.data?.[0];
  if(item?.b64_json){
    const bytes=Buffer.from(item.b64_json,'base64');
    if(!bytes.length)throw new Error('Image service returned an empty image.');
    const mime=bytes[0]===0x89&&bytes[1]===0x50?'image/png':bytes[0]===0xff&&bytes[1]===0xd8?'image/jpeg':bytes.subarray(0,4).toString()==='RIFF'?'image/webp':'image/png';
    return{bytes,mime,model:o.model};
  }
  if(item?.url){
    const ir=await fetch(item.url);
    if(!ir.ok)throw new Error('Could not download the generated image.');
    const bytes=Buffer.from(await ir.arrayBuffer());
    if(!bytes.length)throw new Error('Image service returned an empty image.');
    return{bytes,mime:ir.headers.get('content-type')?.split(';')[0]||'image/png',model:o.model};
  }
  throw new Error('Image service returned no image.');
}
export async function createChatStream(o:any){return fetch(`${base()}/chat/completions`,{method:'POST',headers:headers(),body:JSON.stringify({...o,stream:true})})}
export async function createChatCompletion(o:any){const r=await fetch(`${base()}/chat/completions`,{method:'POST',headers:headers(),body:JSON.stringify({...o,stream:false})});if(!r.ok)throw new Error('chat '+r.status);const j=await r.json();return j?.choices?.[0]?.message?.content??''}
export async function readSseText(up:Response,on:(d:string)=>void){const reader=up.body!.getReader(),dec=new TextDecoder();let buf='',full='';const line=(l:string)=>{l=l.trim();if(!l.startsWith('data:'))return;const p=l.slice(5).trim();if(!p||p==='[DONE]')return;try{const d=JSON.parse(p)?.choices?.[0]?.delta?.content??'';if(d){full+=d;on(d)}}catch{}};while(true){const{done,value}=await reader.read();if(done)break;buf+=dec.decode(value,{stream:true});let i;while((i=buf.indexOf('\n'))>=0){line(buf.slice(0,i));buf=buf.slice(i+1)}}if(buf)line(buf);return full}
export function parseMemoryJson(raw:string){try{const j=JSON.parse(raw.slice(raw.indexOf('{'),raw.lastIndexOf('}')+1));return (j.memories||[]).filter((m:any)=>m.content)}catch{return[]}}
