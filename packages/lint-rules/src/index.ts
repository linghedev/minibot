/**
 * 本仓库自己的 oxlint 规则，检查注释、图标和跨模块的依赖方向。
 * 由根目录 .oxlintrc.json 的 jsPlugins 加载；oxlint 的 JS 插件接口和 ESLint 的相同。
 */
import { posix } from "node:path";
import type { RuleTester } from "oxlint/plugins-dev";

type Rule = Parameters<RuleTester["run"]>[1];

// 给工具看的指令（oxlint-disable、@ts-expect-error 等）不算注释正文。
const DIRECTIVE = /^\s*(oxlint|eslint|knip|@ts-)/;
// 判断有没有英文单词之前先去掉的部分：反引号里的代码、链接、JSDoc 标签和它后面的类型。
const NOT_PROSE = /`[^`]*`|https?:\/\/\S+|@\w+(\s*\{[^}]*\})?/g;

/** 注释只能用中文写：一条注释里有英文单词、却没有一个汉字时报错。 */
export const chineseComments: Rule = {
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          const text = comment.value;
          if (comment.type === "Shebang" || DIRECTIVE.test(text)) continue;
          if (/\p{Script=Han}/u.test(text) || !/[A-Za-z]{2}/.test(text.replace(NOT_PROSE, "")))
            continue;
          context.report({
            loc: comment.loc,
            message: "注释只能用中文写（标识符、命令、专有名词可以保留原文）。",
          });
        }
      },
    };
  },
};

/** 每个源文件的第一条语句之前要有注释，说明这个模块负责什么。 */
export const moduleComment: Rule = {
  create(context) {
    return {
      Program(node) {
        const first = node.body[0];
        if (!first) return;
        const lead = context.sourceCode.getCommentsBefore(first);
        if (lead.some((comment) => comment.type !== "Shebang")) return;
        context.report({ node: first, message: "文件开头要有一段注释，说明这个模块负责什么。" });
      },
    };
  },
};

/** 带声明的导出（`export const`、`export function`、`export default` 等）前面要紧跟一段 JSDoc。 */
export const exportJsdoc: Rule = {
  create(context) {
    const message =
      "导出的声明前要有 JSDoc（/** … */），写调用方需要知道、代码又表达不出来的约定。";
    const hasJsdoc = (node: Parameters<typeof context.sourceCode.getCommentsBefore>[0]) => {
      const doc = context.sourceCode.getCommentsBefore(node).at(-1);
      return doc?.type === "Block" && doc.value.startsWith("*");
    };
    return {
      ExportNamedDeclaration(node) {
        // `export { a }` 和 `export * from` 是转出，文档写在声明的地方。
        if (node.declaration && !hasJsdoc(node)) context.report({ node, message });
      },
      ExportDefaultDeclaration(node) {
        if (!hasJsdoc(node)) context.report({ node, message });
      },
    };
  },
};

/** `<svg>` 只能写在图标组件里，别处用 `<Icon name="…" />`。图标组件所在的文件在 .oxlintrc.json 里关掉这条规则。 */
export const noRawSvg: Rule = {
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (node.name.type === "JSXIdentifier" && node.name.name === "svg")
          context.report({
            node,
            message:
              '不要在这里写 <svg>。用 <Icon name="…" />；没有合适的图标时按 .agents/skills/minibot-icons/SKILL.md 画一个。',
          });
      },
    };
  },
};

// 允许同一个能力使用自己的内部文件。跨能力时只认该能力的公开入口。
function runnerImportError(file: string, source: string) {
  const target = source.startsWith(".")
    ? posix.join(posix.dirname(file), source)
    : source.startsWith("#")
      ? posix.normalize(source.slice(1))
      : source;
  const [layer, owner] = file.split("/");
  if (layer === "runtime" && !target.startsWith("runtime/") && !target.startsWith("node:"))
    return "runtime 只依赖自身和 Node 内置模块，具体能力通过参数使用运行时。";
  if (layer === "capabilities" && /^(?:features|jobs|connection|device|cli)\//.test(target))
    return "能力不依赖任务、工具入口、设备身份、连接或命令行。由调用方注入它所需的接口。";
  if (
    (layer === "features" || layer === "jobs") &&
    /^runtime\/(?:local-mcp|process)\.ts$/.test(target)
  )
    return "工具和任务经能力接口调用本地引擎。";
  const [, capability, internal] = /^capabilities\/([^/]+)\/(.+)$/.exec(target) ?? [];
  if (capability && (layer !== "capabilities" || owner !== capability) && internal !== "index.ts")
    return "访问其他能力只使用 #capabilities/<能力>/index.ts 的公开接口。";
}

/** 同时检查导入、转出和字面量动态导入。判断跨能力引用时需要比较引用双方的目录。 */
export const runnerLayers: Rule = {
  create(context) {
    const match = /(?:^|\/)apps\/(server|runner)\/src\/(.+)$/.exec(
      context.filename.replaceAll("\\", "/"),
    );
    if (!match) return {};
    const [, app, file] = match;
    const sibling = app === "runner" ? "@minibot/server" : "@minibot/runner";
    function check(node: Parameters<typeof context.sourceCode.getText>[0], source: string) {
      if (!node) return;
      const message =
        source === sibling || source.startsWith(sibling + "/")
          ? "Server 和 Runner 只通过 @minibot/protocol 通信。"
          : app === "runner"
            ? runnerImportError(file!, source)
            : undefined;
      if (message) context.report({ node, message });
    }
    return {
      ImportDeclaration(node) {
        check(node.source, node.source.value);
      },
      ExportAllDeclaration(node) {
        check(node.source, node.source.value);
      },
      ExportNamedDeclaration(node) {
        if (node.source) check(node.source, node.source.value);
      },
      ImportExpression(node) {
        if (node.source.type === "Literal" && typeof node.source.value === "string")
          check(node.source, node.source.value);
      },
    };
  },
};

/** oxlint 插件对象。规则在 .oxlintrc.json 里写成 `minibot/<规则名>`。 */
export default {
  meta: { name: "minibot" },
  rules: {
    "chinese-comments": chineseComments,
    "module-comment": moduleComment,
    "export-jsdoc": exportJsdoc,
    "no-raw-svg": noRawSvg,
    "runner-layers": runnerLayers,
  },
};
