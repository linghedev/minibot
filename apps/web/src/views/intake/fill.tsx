/** 公开填写页只显示这张表。题序固定，控件按表单和题号关联到对应答案。 */
import { useState } from "react";
import { type IntakeForm, answersSchema } from "@minibot/protocol/api";
import { Input, Textarea, FieldHint } from "#components/ui/input.tsx";
import { Button } from "#components/ui/button.tsx";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";

/** 成功后隐藏回答，重复访问链接仍可再次填写。 */
export function FillView({
  form,
  submit,
}: {
  form: IntakeForm;
  submit: (answers: string[][]) => Promise<void>;
}) {
  const [answers, set] = useState<string[][]>(() => form.questions.map(() => []));
  const action = useAction(async () => {
    const problem = schemaProblem(answersSchema(form), { answers });
    if (problem) throw new Error(problem);
    await submit(answers);
  });
  return (
    <main className="h-dvh overflow-y-auto bg-muted px-4 py-10">
      <div className="mx-auto max-w-xl space-y-6 rounded-lg border bg-card p-6 sm:p-9">
        <header className="space-y-2">
          <div className="text-label-md text-brand">miniBot · 信息收集</div>
          <h1 className="text-headline-lg wrap-anywhere">{form.title}</h1>
        </header>
        {action.done ? (
          <p role="status">已提交，谢谢填写。</p>
        ) : form.closed ? (
          <p>表单已关闭，无法提交。</p>
        ) : (
          <form
            className="space-y-6"
            onSubmit={(e) => {
              e.preventDefault();
              void action.run();
            }}
          >
            <FieldHint>共 {form.questions.length} 题，均为必填。回答将对团队成员可见。</FieldHint>
            {form.questions.map(({ kind, label, options }, i) => {
              const name = form.id + "-" + i;
              const values = answers[i]!;
              const update = (v: string[]) => set(answers.with(i, v));
              const props = {
                "aria-label": label,
                value: values[0] ?? "",
                onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
                  update([e.target.value]),
              };
              return (
                <fieldset key={name} className="min-w-0 space-y-2">
                  <legend className="mb-2 text-title wrap-anywhere">
                    {i + 1}. {label} {kind === "multiple" && "（多选）"}
                  </legend>
                  {options.length ? (
                    options.map((o) => (
                      <label
                        className="flex cursor-pointer items-center gap-3 py-1 text-body-md wrap-anywhere"
                        key={o}
                      >
                        <input
                          className="size-4 shrink-0 accent-brand"
                          type={kind === "single" ? "radio" : "checkbox"}
                          name={name}
                          checked={values.includes(o)}
                          onChange={(e) =>
                            update(
                              kind === "single"
                                ? [o]
                                : e.target.checked
                                  ? [...values, o]
                                  : values.filter((v) => v !== o),
                            )
                          }
                        />
                        {o}
                      </label>
                    ))
                  ) : kind === "long" ? (
                    <Textarea {...props} />
                  ) : (
                    <Input type={kind === "date" ? "date" : "text"} {...props} />
                  )}
                </fieldset>
              );
            })}
            {action.error && <FieldHint error>{action.error}</FieldHint>}
            <Button type="submit" disabled={action.pending}>
              {action.pending ? "提交中…" : "提交"}
            </Button>
          </form>
        )}
      </div>
    </main>
  );
}
