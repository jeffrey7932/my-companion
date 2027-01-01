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
// Pollinations free tier: no key/card, safe=false (NSFW-capable), private=true.
// Verified live 2027-01-01: SFW + adult lingerie prompts both HTTP 200 JPEG ~5s.
// Limits: ~1 req/45s per IP (402/429 + Retry-After), watermark, prompt in URL
// (public cache), output scaled to ~665x886. Optional POLLINATIONS_API_KEY
// (free account at enter.pollinations.ai) raises limits / removes watermark.
async function generatePollinations(o:{prompt:string;size?:string}):Promise<GeneratedImageResult>{
  const dims:Record<string,[number,number]>={'1024x1024':[768,768],'1024x1536':[768,1024],'1536x1024':[1024,768]};
  const [w,h]=dims[o.size||'1024x1024']||[768,768];
  const seed=Math.floor(Math.random()*1e9);
  const url=`https://image.pollinations.ai/prompt/${encodeURIComponent(o.prompt)}?width=${w}&height=${h}&seed=${seed}&private=true&safe=false&nologo=true`;
  const hdrs:Record<string,string>={'User-Agent':'Mozilla/5.0 (MyCompanion)'};
  if(process.env.POLLINATIONS_API_KEY)hdrs.Authorization=`Bearer ${process.env.POLLINATIONS_API_KEY.trim()}`;
  let lastErr='';
  for(let attempt=0;attempt<3;attempt++){
    const r=await fetch(url,{headers:hdrs,cache:'no-store',signal:AbortSignal.timeout(90000)}).catch((e:any)=>{lastErr=e?.message||'network';return null});
    if(r&&r.ok&&(r.headers.get('content-type')||'').startsWith('image/')){
      const bytes=Buffer.from(await r.arrayBuffer());
      if(bytes.length>1000)return{bytes,mime:(r.headers.get('content-type')||'image/jpeg').split(';')[0],model:'pollinations/sana (free)'};
      lastErr='empty image';
    }else if(r){
      lastErr='Pollinations '+r.status;
      if(r.status===402||r.status===429){
        const wait=Math.min(50,parseInt(r.headers.get('retry-after')||'20',10)||20);
        if(attempt<2){await new Promise(res=>setTimeout(res,wait*1000));continue}
        throw new Error('Free image limit hit — wait about a minute and tap Image again. ('+lastErr+')');
      }
    }
    if(attempt<2)await new Promise(res=>setTimeout(res,3000));
  }
  throw new Error('Pollinations free image failed: '+lastErr);
}
export async function generateImage(o:{model:string;prompt:string;size?:string}):Promise<GeneratedImageResult>{
  // Free Pollinations first (Sybil image models still 403 "coming soon" as of
  // 2026-12-31); fall back to Sybil so it takes over automatically if opened.
  try{return await generatePollinations(o)}catch(pollErr:any){
    try{return await generateSybilImage(o)}catch(sybErr:any){
      throw new Error(pollErr?.message+' Sybil fallback: '+(sybErr?.message||'failed'));
    }
  }
}
async function generateSybilImage(o:{model:string;prompt:string;size?:string}):Promise<GeneratedImageResult>{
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
