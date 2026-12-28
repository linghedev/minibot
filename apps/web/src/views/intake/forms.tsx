/** 从空白或示例创建。编辑期间保留选项原文，发布时按行拆分并用共享规则检查。 */
import { useState } from "react";
import { Link } from "react-router";
import { type Intake, type IntakeApi, intakeSchema } from "@minibot/protocol/api";
import { Page } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import { FieldHint, Input, Textarea, Label } from "#components/ui/input.tsx";
import { useAction } from "#lib/use-action.ts";
import { schemaProblem } from "#lib/form.ts";
import { randomId } from "#lib/id.ts";
import { usePaths } from "#lib/paths.ts";
import { Picker } from "./picker.tsx";

type Kind = Intake["questions"][number]["kind"];
const kinds = [
  { id: "text", name: "单行文本" },
  { id: "long", name: "多行文本" },
  { id: "single", name: "单选" },
  { id: "multiple", name: "多选" },
  { id: "date", name: "日期" },
] as const;
function question(label = "", kind: Kind = "text", choices = "") {
  return { id: randomId(), label, kind, choices };
}
const templates = [
  { name: "空白表单", make: () => [question()] },
  {
    name: "需求收集",
    make: () => [
      question("需求名称"),
      question("遇到了什么问题？希望怎样解决？", "long"),
      question("优先级", "single", "紧急\n一般\n可以等"),
      question("涉及哪些团队？", "multiple", "产品\n设计\n研发\n运营"),
      question("期望完成日期", "date"),
    ],
  },
  {
    name: "每周进展",
    make: () => [
      question("姓名"),
      question("本周结束日期", "date"),
      question("本周完成了什么？", "long"),
      question("进展如何？", "single", "按计划\n有风险\n已延期"),
      question("下周计划和需要的帮助", "long"),
    ],
  },
];
type Publish = (body: Intake) => Promise<void>;

/** 选择示例只打开编辑器，发布时才会生成链接。 */
export function FormsView({
  forms,
  publish,
}: {
  forms: IntakeApi["GET /api/intake"]["response"];
  publish: Publish;
}) {
  const paths = usePaths();
  const [template, set] = useState<(typeof templates)[number]>();
  if (template)
    return <Editor template={template} cancel={() => set(undefined)} publish={publish} />;
  return (
    <Page
      narrow
      title="收集表单"
      actions={<Button onClick={() => set(templates[0])}>新建表单</Button>}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {templates.slice(1).map((t) => (
          <button
            key={t.name}
            onClick={() => set(t)}
            className="cursor-pointer space-y-1 rounded-lg border bg-card p-5 text-left hover:bg-accent"
          >
            <span className="text-label-md text-muted-foreground">从示例创建</span>
            <div className="text-headline-md">{t.name}</div>
          </button>
        ))}
      </div>
      <section>
        <h2 className="mb-3 text-title">团队表单</h2>
        {!forms.length ? (
          <p className="text-body-sm text-muted-foreground">
            还没有表单。选择示例或新建空白表单，发布后即可分享填写链接。
          </p>
        ) : (
          <div className="divide-y border-y">
            {forms.map((f) => (
              <Link
                key={f.id}
                to={paths.results(f.id)}
                className="flex items-center gap-4 py-4 text-body-md hover:bg-accent"
              >
                <span className="min-w-0 flex-1 truncate">{f.title}</span>
                <span className="text-body-sm text-muted-foreground">{f.count} 份回答</span>
                <span className={f.closed ? "text-muted-foreground" : "text-brand"}>
                  {f.closed ? "已关闭" : "收集中"}
                </span>
              </Link>
            ))}
          </div>
        )}
      </section>
    </Page>
  );
}
function Editor({
  template,
  cancel,
  publish,
}: {
  template: (typeof templates)[number];
  cancel: () => void;
  publish: Publish;
}) {
  const [title, setTitle] = useState(template === templates[0] ? "" : template.name);
  const [rows, setRows] = useState(template.make);
  const action = useAction(async () => {
    const body = {
      title,
      questions: rows.map(({ label, kind, choices }) => ({
        label,
        kind,
        options:
          kind === "single" || kind === "multiple"
            ? choices.split("\n").filter((v) => v.trim())
            : [],
      })),
    };
    const problem = schemaProblem(intakeSchema, body);
    if (problem) throw new Error(problem);
    await publish(body);
  });
  return (
    <Page
      narrow
      title="新建表单"
      description="所有问题均为必填。发布后题目固定，持有链接的人都能填写。"
      actions={
        <Button variant="ghost" onClick={cancel} disabled={action.pending}>
          取消
        </Button>
      }
    >
      <Label>
        表单标题
        <Input
          placeholder="例如，活动报名"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </Label>
      {rows.map((row, i) => {
        const patch = (part: Partial<typeof row>) =>
          setRows(rows.map((r) => (r === row ? { ...r, ...part } : r)));
        return (
          <section key={row.id} className="space-y-3 rounded-lg border bg-card p-4">
            <div className="flex items-center gap-3">
              <Label htmlFor={row.id}>问题 {i + 1}</Label>
              <div className="ml-auto w-36">
                <Picker
                  label="题型"
                  items={kinds}
                  value={row.kind}
                  change={(kind) => patch({ kind })}
                />
              </div>
              <Button
                size="sm"
                variant="ghost"
                disabled={rows.length === 1}
                onClick={() => setRows(rows.filter((r) => r !== row))}
              >
                移除
              </Button>
            </div>
            <Input
              id={row.id}
              placeholder="输入问题"
              value={row.label}
              onChange={(e) => patch({ label: e.target.value })}
            />
            {(row.kind === "single" || row.kind === "multiple") && (
              <Label>
                选项（每行一个）
                <Textarea
                  value={row.choices}
                  onChange={(e) => patch({ choices: e.target.value })}
                />
              </Label>
            )}
          </section>
        );
      })}
      <div className="flex justify-between">
        <Button variant="outline" onClick={() => setRows([...rows, question()])}>
          添加问题
        </Button>
        <Button disabled={action.pending} onClick={() => void action.run()}>
          {action.pending ? "发布中…" : "发布表单"}
        </Button>
      </div>
      {action.error && <FieldHint error>{action.error}</FieldHint>}
    </Page>
  );
}
