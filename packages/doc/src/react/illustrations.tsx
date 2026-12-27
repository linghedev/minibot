/**
 * 文档内置插图用固定几何图形绘制，主题跟随阅读器。
 * 数据只决定插图类别和进度，作者不能传入 SVG 标记或外链。
 */
import { useId } from "react";
function rules(x: number, y: number, w: number, count: number, step = 5) {
  return Array.from({ length: count }, (_, i) => (
    <path key={i} d={`M${x} ${y + i * step}h${w - (i % 3 === 1 ? 5 : 0)}`} />
  ));
}
function Files() {
  return (
    <>
      {Array.from({ length: 4 }, (_, j) => (
        <g key={j} transform={`translate(0 -${j * 5})`}>
          <path d="M49 65l34-12 39 13-34 13z" fill="var(--mdoc-glass)" />
          <path d="M49 65v3l39 13v-2z" fill="var(--mdoc-side)" />
          <path d="M88 79v2l34-12v-3z" fill="var(--mdoc-solid)" />
        </g>
      ))}
      <path d="M60 50l17-6m-11 9 28-10m-21 12 28-9m-22 12 24-8" strokeWidth="1.4" />
      <path d="M110 64l52 20 52-19-51-20z" fill="var(--mdoc-side)" stroke="none" />
      <path d="M109 61V15l23-8 10 5 20-7v38Z" fill="var(--mdoc-solid)" />
      <path d="M109 16l43 15v46l-43-16Z" fill="var(--mdoc-shade)" />
      <path d="M116 22l48-16v46l-48 17z" fill="var(--mdoc-glass)" />
      <path d="M126 28l48-16v46l-48 17z" fill="var(--mdoc-side)" />
      <path d="M135 32l48-16v46l-48 17z" fill="var(--mdoc-glass)" />
      <path d="M142 35l27-9m-27 15 35-12" strokeWidth="1.8" />
      <path d="M151 47l12-4 4-7 44-16-8 40-52 18z" fill="var(--mdoc-shade)" />
      <path d="M151 47l-42-16v30l42 17z" fill="var(--mdoc-plate)" />
      <path d="M162 56l22-8" stroke="var(--mdoc-glass)" strokeWidth="3" />
      <path d="M195 9l5-6m5 13 10-4m-1 13 9 1" strokeWidth="1.8" />
    </>
  );
}
function Scanner() {
  return (
    <>
      <path d="M59 68l59 22 61-21-61-22z" fill="var(--mdoc-side)" stroke="none" />
      <path d="M62 62l50 19v7L62 69z" fill="var(--mdoc-side)" />
      <path d="M112 81l53-19v7l-53 19z" fill="var(--mdoc-shade)" />
      <path d="M62 62l53-19 50 19-53 19z" fill="var(--mdoc-glass)" />
      <path d="M72 62l43-15 40 15-43 14z" fill="var(--mdoc-plate)" />
      <g transform="matrix(1 -.36 0 1 88 30)">
        <path d="M0 0h48l10 10v41H0Z" fill="var(--mdoc-glass)" />
        <path d="M48 0v10h10" fill="var(--mdoc-side)" />
        <path d="M7 8h20v4H7z" fill="var(--mdoc-solid)" />
        {rules(7, 20, 42, 5)}
      </g>
      <path
        d="M56 46l60-21 54 19-59 21Z"
        fill="var(--mdoc-accent)"
        fillOpacity=".23"
        stroke="var(--mdoc-solid)"
        strokeDasharray="3 3"
      />
      <path d="M79 58l75-27" stroke="var(--mdoc-solid)" strokeWidth="2.8" />
      <path d="M165 54l25-9m-25 16 25-9" strokeDasharray="3 3" />
      <g transform="matrix(1 -.36 0 1 180 43)">
        <rect width="35" height="32" rx="4" fill="var(--mdoc-shade)" />
        <path d="M8 25l7-18h5l7 18m-16-6h13" stroke="var(--mdoc-glass)" strokeWidth="2.8" />
      </g>
    </>
  );
}
function bank(x: number, y: number, s: number) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      {[0, -16, -32].map((j, index) => (
        <g key={j} transform={`translate(0 ${j})`}>
          <path d="M-32 -14v14c0 15 64 15 64 0v-14" fill="var(--mdoc-side)" />
          <path d="M2 -5v16C22 11 32 5 32 0v-14Z" fill="var(--mdoc-shade)" stroke="none" />
          <ellipse
            cy="-14"
            rx="32"
            ry="10.5"
            fill={index === 2 ? "var(--mdoc-glass)" : "var(--mdoc-solid)"}
          />
          <path d="M-24 -4l9 2" stroke="var(--mdoc-glass)" strokeWidth="2" />
          <circle cx="23" cy="-1" r="1.6" fill="var(--mdoc-glass)" stroke="none" />
        </g>
      ))}
    </g>
  );
}
function Storage() {
  return (
    <>
      <path d="M63 68l63 21 92-35-48-14z" fill="var(--mdoc-side)" stroke="none" />
      <path d="M70 59l53 20 57-20m-58 20 28 11 69-25" strokeWidth="1.8" />
      {bank(178, 50, 0.77)}
      {bank(131, 72, 1.06)}
      {bank(78, 60, 0.66)}
      <path d="M173 83l40-15" stroke="var(--mdoc-pen)" strokeDasharray="3 3" />
      <circle cx="173" cy="83" r="2.5" fill="var(--mdoc-solid)" />
      <circle cx="213" cy="68" r="2.5" fill="var(--mdoc-solid)" />
    </>
  );
}
function Feedback({ progress }: { progress: number }) {
  return (
    <>
      <path d="M60 63l70 26 86-29-59-21z" fill="var(--mdoc-side)" stroke="none" />
      <g transform="matrix(1 .34 0 1 66 10)">
        <path
          d="M0 5Q0 0 6 0H66q6 0 6 6v29q0 6-6 6H27l-13 11V41H6Q0 41 0 35Z"
          fill="var(--mdoc-shade)"
        />
        <path d="M14 12h42m-42 8h34m-34 8h21" stroke="var(--mdoc-glass)" strokeWidth="2.6" />
      </g>
      <g transform="matrix(1 -.36 0 1 147 31)">
        <rect width="55" height="55" rx="4" x="4" y="1" fill="var(--mdoc-solid)" />
        <rect width="55" height="55" rx="4" fill="var(--mdoc-glass)" />
        <path d="M7 10h26" strokeWidth="3.5" />
        {Array.from({ length: 20 }, (_, i) => (
          <rect
            key={i}
            x={7 + (i % 5) * 8.6}
            y={17 + Math.floor(i / 5) * 8.3}
            rx="1"
            width="6"
            height="5.8"
            fill={i < progress * 20 ? "var(--mdoc-shade)" : "var(--mdoc-glass)"}
            strokeWidth=".7"
          />
        ))}
      </g>
      <g transform="matrix(1 .32 0 1 102 47)">
        <path
          d="M0 4Q0 0 5 0H44Q49 0 49 5V27Q49 31 45 31H39V40L28 31H4Q0 31 0 27Z"
          fill="var(--mdoc-glass)"
        />
        <path d="M12 16h.1m12 0h.1m12 0h.1" strokeWidth="5" stroke="var(--mdoc-solid)" />
      </g>
    </>
  );
}
function Platform() {
  return (
    <>
      {[0, 15, 30].map((y) => (
        <g key={y} transform={`translate(0 ${y})`}>
          <path d="M76 32l64-23 64 23-64 22z" fill="var(--mdoc-glass)" />
          <path d="M76 32v7l64 22v-7z" fill="var(--mdoc-side)" />
          <path d="M140 54v7l64-22v-7z" fill="var(--mdoc-shade)" />
        </g>
      ))}
    </>
  );
}
/** 分层图选用对应的业务插图。自定义分组使用抽象的堆叠图形。 */
export function Shelf({ kind, progress }: { kind: string | undefined; progress: number }) {
  return (
    <svg className="mdoc-shelf" viewBox="0 0 280 122" aria-hidden="true">
      <path d="M20 72l120 43 120-43-120-43z" fill="var(--mdoc-side)" opacity=".5" stroke="none" />
      <path d="M20 65v7l120 41v-7Z" fill="var(--mdoc-side)" />
      <path d="M140 106v7l120-41v-7z" fill="var(--mdoc-shade)" />
      <path d="M20 65l120-41 120 41-120 41z" fill="var(--mdoc-plate)" />
      <path d="M35 65l105-35 105 35-105 35z" opacity=".4" strokeDasharray="2 4" />
      {kind === "files" ? (
        <Files />
      ) : kind === "parse" ? (
        <Scanner />
      ) : kind === "index" ? (
        <Storage />
      ) : kind === "app" ? (
        <Feedback progress={progress} />
      ) : (
        <Platform />
      )}
    </svg>
  );
}
/** 同一页可有多份简报，纹理引用只指向本实例。 */
export function Papers({ ready }: { ready: boolean }) {
  const prefix = useId().replaceAll(":", "");
  return (
    <svg viewBox="0 0 304 226" aria-hidden="true" strokeLinejoin="round" strokeLinecap="round">
      <defs>
        <pattern
          id={prefix + "hatch"}
          patternUnits="userSpaceOnUse"
          width="5"
          height="5"
          patternTransform="rotate(62)"
        >
          <path stroke="var(--mdoc-type)" strokeWidth=".8" d="M1 0v5" />
        </pattern>
        <pattern id={prefix + "newsprint"} width="4" height="4" patternUnits="userSpaceOnUse">
          <circle cx="1.5" cy="1.5" r=".75" fill="var(--mdoc-type)" />
        </pattern>
      </defs>
      <circle cx="231" cy="67" r="51" fill="var(--mdoc-red)" opacity=".91" />
      <circle cx="65" cy="75" r="41" fill={`url(#${prefix}newsprint)`} opacity=".44" />
      <path d="M16 155l137 61 144-74-116-55z" fill={`url(#${prefix}hatch)`} opacity=".62" />
      <g fill="none" stroke="var(--mdoc-type)">
        {Array.from({ length: 9 }, (_, i) => (
          <g key={i} transform={`translate(0 ${(8 - i) * 5})`}>
            <path d="M35 102v3l126 61 109-60v-3" fill="var(--mdoc-lead)" strokeWidth="1.2" />
            <path
              d="M35 102l109-59 126 60-109 60z"
              fill={i === 2 || i === 6 ? "var(--mdoc-red)" : "var(--mdoc-news)"}
              strokeWidth="1.25"
            />
          </g>
        ))}
        <path
          d="m161 164 109-60v38l-109 60Z"
          stroke="none"
          fill={`url(#${prefix}newsprint)`}
          opacity=".5"
        />
        <g transform="matrix(.9 .437 -.88 .48 144 43)">
          <path d="M16 17h42v9H16z" fill="var(--mdoc-type)" />
          <g strokeWidth="1.7">
            {rules(16, 38, 106, 3, 7)}
            {rules(16, 66, 51, 6, 7)}
          </g>
          <path d="M79 65h45v39H79z" fill="var(--mdoc-red)" strokeWidth="1.2" />
          <path d="M83 95l9-13 7 5 16-18" stroke="var(--mdoc-news)" strokeWidth="3" />
        </g>
        <path
          d="M68 79q-8-13-20-12t-19-11M79 73q-5-17-14-24"
          strokeWidth="1.5"
          strokeDasharray="3 4"
        />
        <g
          transform={
            ready ? "translate(12 22) rotate(5 160 68)" : "translate(-7 0) rotate(-12 160 68)"
          }
        >
          <path d="M83 47l91-27 63 43-87 34z" fill="var(--mdoc-type)" strokeWidth="1.5" />
          <path d="M82 43l91-27 62 41-85 34z" fill="var(--mdoc-news)" strokeWidth="1.7" />
          <path d="M97 45l31-9 39 25-30 11z" fill="var(--mdoc-red)" strokeWidth="1.3" />
          <g strokeWidth="1.6">
            <path d="M135 34l34-11m-27 16 37-12m-30 17 36-12m-28 17 26-9m-19 14 37-12m-30 17 37-13" />
          </g>
          <path d="M136 72l12-6 2 25z" fill={`url(#${prefix}hatch)`} stroke="none" />
          <path d="M139 82l10-4 13 8-12 5z" fill="var(--mdoc-red)" strokeWidth="1" />
        </g>
        <g strokeWidth="1.4">
          <path d="m227 183 49-27m-54 36 34-18M24 130l-15-8m14 18-9-5" />
        </g>
      </g>
    </svg>
  );
}
