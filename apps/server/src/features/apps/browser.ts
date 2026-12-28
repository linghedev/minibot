/**
 * 应用 HTML 只在无同源权限的 iframe 里解析。外层是固定的可信页面，只把消息送到打开时的版本。
 * 即使应用返回 HTML 或设置 Cookie，浏览器收到的也只是供应用脚本读取的响应数据。
 */
import type { AppRow } from "./apps.repository.ts";

const childScript = String.raw`
const pair=new MessageChannel();
window.parent.postMessage("minibot-frame","*",[pair.port2]);
const pending=new Map();
let next=0;
pair.port1.onmessage=event=>{
  const {id,error,response}=event.data;
  const resolve=pending.get(id);
  if(!resolve)return;
  pending.delete(id);
  if(error)return resolve(Response.json({error},{status:409}));
  const bytes=response.body===null?null:Uint8Array.from(atob(response.body),c=>c.charCodeAt(0));
  resolve(new Response(bytes,{status:response.status,headers:response.headers}));
};
window.fetch=async (input,init)=>{
  const local=new URL(input instanceof Request? input.url : String(input), "https://app.invalid/");
  const request=new Request(input instanceof Request?input:local,init);
  if(!local.pathname.startsWith("/api/"))throw new TypeError("应用只能访问自己的 /api/ 接口");
  let body=null;
  if(request.body){
    const bytes=new Uint8Array(await request.arrayBuffer());
    if(bytes.length>524288)throw new Error("应用请求不能超过 512 KB");
    let data="";
    for(let i=0;i<bytes.length;i+=8192)data+=String.fromCharCode(...bytes.subarray(i,i+8192));
    body=btoa(data);
  }
  const id=++next;
  const payload={path:local.pathname+local.search,method:request.method,headers:Object.fromEntries(request.headers),body};
  return new Promise(resolve=>{
    pending.set(id,resolve);
    pair.port1.postMessage({id,payload});
  });
};
`;

const parentScript = String.raw`
const frame=document.querySelector("iframe");
let ready=false;
window.addEventListener("message",event=>{
 if(ready||event.source!==frame.contentWindow||event.origin!=="null"||event.data!=="minibot-frame"||event.ports.length!==1)return;
 ready=true;
 const port=event.ports[0];
 port.onmessage=async({data})=>{
  const id=data?.id;
  if(!Number.isSafeInteger(id))return;
  try{
   const result=await fetch(frame.dataset.endpoint,{
    method:"POST",headers:{"content-type":"application/json","x-minibot-app":"1"},
    body:JSON.stringify({version:Number(frame.dataset.version),request:data.payload})
   });
   const reply=await result.json();
   port.postMessage(result.ok?{id,response:reply}:{id,error:reply.error});
  }catch{port.postMessage({id,error:"无法访问应用，请重新打开"})}
 };
});
frame.srcdoc=new TextDecoder().decode(Uint8Array.from(atob(frame.dataset.content),c=>c.charCodeAt(0)));
frame.removeAttribute("data-content");
`;

const childPolicy =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src blob: data:; font-src data:; form-action 'none'; base-uri 'none'; frame-src 'none'; connect-src 'none'";
const parentPolicy =
  "default-src 'none'; frame-ancestors 'none'; frame-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'";

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** endpoint 是 Server 生成的相对路径；不接收应用自定义的目标地址。 */
export function appPage(row: AppRow, html: string, version: number, endpoint: string) {
  const child =
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
    childPolicy +
    '"><script>(()=>{' +
    childScript +
    "})()</script></head>" +
    html +
    "</html>";
  const title = escapeHtml(row.name);
  const doc =
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><title>' +
    title +
    "</title>" +
    "<style>body{margin:0}iframe{display:block;width:100%;height:100dvh;border:0}</style>" +
    '<iframe sandbox="allow-scripts allow-forms" title="' +
    title +
    '" data-version="' +
    version +
    '" data-endpoint="' +
    escapeHtml(endpoint) +
    '" data-content="' +
    Buffer.from(child).toString("base64") +
    '"></iframe>' +
    "<script>" +
    parentScript +
    "</script></html>";
  return new Response(doc, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": parentPolicy,
      "cache-control": "private, no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "cross-origin-opener-policy": "same-origin",
      "permissions-policy":
        "camera=(), microphone=(), geolocation=(), display-capture=(), clipboard-read=()",
    },
  });
}
