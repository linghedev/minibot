/**
 * 独立 HTML 的入口。只引用文档包和 React，不加载 minibot 的会话、路由、网络或扩展驱动。
 * 阅读者在本机可以筛选和钻取，所有业务动作保持禁用。
 */
import { createRoot } from "react-dom/client";
import { createDocRuntime, loadSnapshot } from "@minibot/doc";
import { DocView } from "@minibot/doc/react";
import "@minibot/doc/style.css";

const snapshot = loadSnapshot(JSON.parse(document.getElementById("doc")!.textContent!));
document.title = snapshot.title;
const view = createDocRuntime({ snapshot }).createView();
const dark = matchMedia("(prefers-color-scheme: dark)").matches;
document.documentElement.style.colorScheme = dark ? "dark" : "light";
createRoot(document.getElementById("reader")!).render(
  <div
    style={{
      maxWidth: 940,
      margin: "40px auto 100px",
      padding: "0 16px",
      fontFamily: "system-ui,sans-serif",
    }}
  >
    <header style={{ marginBottom: 30 }}>
      <h1>{snapshot.title}</h1>
      {snapshot.summary && <p>{snapshot.summary}</p>}
    </header>
    <DocView view={view} theme={dark ? "dark" : "light"} />
  </div>,
);
