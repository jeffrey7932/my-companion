import {createHash,randomBytes} from 'crypto';import {cookies} from 'next/headers';import {prisma} from './prisma';
export const SESSION_COOKIE='mc_session';const hash=(t:string)=>createHash('sha256').update(t).digest('hex');
const opts=(e?:Date)=>({httpOnly:true,sameSite:'lax' as const,secure:process.env.NODE_ENV==='production',path:'/',...(e?{expires:e}:{})});
export async function createSession(userId:string){const token=randomBytes(32).toString('base64url');const expiresAt=new Date(Date.now()+30*864e5);await prisma.session.create({data:{userId,tokenHash:hash(token),expiresAt}});cookies().set(SESSION_COOKIE,token,opts(expiresAt));}
export async function destroySession(){const t=cookies().get(SESSION_COOKIE)?.value;if(t)await prisma.session.deleteMany({where:{tokenHash:hash(t)}});cookies().set(SESSION_COOKIE,'',{...opts(),maxAge:0});}
export function clearSessionCookie(){cookies().set(SESSION_COOKIE,'',{...opts(),maxAge:0});}
export async function getCurrentUser(){const t=cookies().get(SESSION_COOKIE)?.value;if(!t)return null;const s=await prisma.session.findUnique({where:{tokenHash:hash(t)},include:{user:{include:{settings:true}}}});if(!s||s.expiresAt<new Date())return null;return s.user;}
