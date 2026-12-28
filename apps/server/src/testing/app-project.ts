/**
 * 托管服务的测试项目。前端和 Bot 工具通过同一后端访问持久任务列表，
 * 用于验证浏览器、存储和执行器切换时的行为。
 */
import type { AppProject } from "@minibot/protocol";

/** 每次返回独立源码，测试可以改写其中的文件。 */
export function starterProject(name: string): AppProject {
  return {
    summary: "创建任务清单",
    tools: ["list", "add"],
    files: [
      {
        path: "migrations/001_tasks.sql",
        content:
          "CREATE TABLE tasks(id INTEGER PRIMARY KEY, title TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0);",
      },
      {
        path: "server.ts",
        content: `
import { Hono } from "hono";
const app = new Hono();
const list = async c => c.json((await c.env.DB.execute("SELECT id,title,done FROM tasks ORDER BY id DESC LIMIT 100")).rows);
const add = async c => {
 const title = (await c.req.json()).title;
 if (typeof title!=="string" || !title.trim() || title.length>200) return c.json({error:"请填写 200 字以内的任务"},400);
 await c.env.DB.execute({sql:"INSERT INTO tasks(title) VALUES (?)",args:[title.trim()]});
 return list(c);
};
app.get("/api/tasks",list);
app.post("/api/tasks",add);
app.post("/api/tasks/:id",async c=>{
 await c.env.DB.execute({sql:"UPDATE tasks SET done=1-done WHERE id=?",args:[Number(c.req.param("id"))]});
 return list(c);
});
app.post("/_tools/list",list);
app.post("/_tools/add",add);
export default app;
`.trim(),
      },
      {
        path: "client.tsx",
        content: `
import { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";

function Tasks(){
 const [items,setItems] = useState([]);
 const [title,setTitle] = useState("");
 const [busy,setBusy] = useState(true);
 const [error,setError] = useState("");
 async function run(path="",input?){
   setBusy(true); setError("");
   try {
     const res=await fetch("/api/tasks"+path,input?{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(input)}:{});
     const data=await res.json();
     if(!res.ok) throw new Error(data.error || "操作失败");
     setItems(data); if(input?.title)setTitle("");
   }catch(e){setError(e.message)}finally{setBusy(false)}
 }
 useEffect(()=>{run()},[]);
 return <><h1>{${JSON.stringify(name)}}</h1>
   <form onSubmit={e=>{e.preventDefault();run("",{title})}}>
    <input aria-label="新任务" maxLength={200} value={title} placeholder="写下一件要做的事" onChange={e=>setTitle(e.target.value)}/>
    <button disabled={busy||!title.trim()}>添加</button>
   </form>
   {error?<p role="alert">{error} <button onClick={()=>run()}>重试</button></p>:!items.length&&<p>{busy?"正在加载…":"这里还没有任务。"}</p>}
   {items.map(item=><label key={item.id}><input type="checkbox" disabled={busy} checked={!!item.done} onChange={()=>run("/"+item.id,{})}/><span>{item.title}</span></label>)}
 </>;
}
createRoot(document.getElementById("root")).render(<Tasks/>);
`.trim(),
      },
      {
        path: "style.css",
        content: `
:root{font:16px/1.5 system-ui,sans-serif;color-scheme:light dark}
body{max-width:38rem;margin:10vh auto;padding:0 1rem}
h1{font-size:1.7rem;letter-spacing:-.03em}
form,label{display:flex;gap:.75rem;align-items:center}
form{margin-bottom:1.5rem}
button,form input{font:inherit;border:1px solid #8886;border-radius:.6rem;padding:.55rem .8rem}
form input{flex:1;min-width:0}
button{background:#24614a;color:white;cursor:pointer}
button:disabled{opacity:.52;cursor:default}
label{padding:.8rem 0;border-bottom:1px solid #8884;overflow-wrap:anywhere}
input[type=checkbox]{accent-color:#24614a;width:1rem;height:1rem;flex-shrink:0}
input:checked+span{text-decoration:line-through;opacity:.6}
p{opacity:.75}
`.trim(),
      },
    ],
  };
}
