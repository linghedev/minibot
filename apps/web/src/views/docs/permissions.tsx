/**
 * 权限按文档或数据源单独保存。默认包含今后加入的 Bot，收窄后显示允许的名单。
 * 对共享数据源的修改会影响所有绑定文档，保存前由成员核对。
 */
import { manageSchema, type ApiBody, type Bot, type WriteScope } from "@minibot/protocol/api";
import { useState } from "react";
import { Button } from "#components/ui/button.tsx";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "#components/ui/dialog.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#components/ui/select.tsx";
import { schemaProblem } from "#lib/form.ts";
import { zh } from "#lib/text/spacing.ts";
import { useAction } from "#lib/use-action.ts";

type Save = Extract<ApiBody<"POST /api/docs/:id/manage">, { op: "permissions" }>;
function toggle(keys: string[], value: string) {
  return keys.includes(value) ? keys.filter((key) => key !== value) : [...keys, value];
}
const privileges = [
  ["insert", "新增"],
  ["update", "修改"],
  ["remove", "删除"],
] as const;

/** 切换范围时，未保存的设置保留在本次对话框内。保存只影响当前范围。 */
export function Permissions({
  scopes,
  bots,
  onBack,
  onSave,
}: {
  scopes: WriteScope[];
  bots: readonly Bot[];
  onBack: () => void;
  onSave: (body: Save) => Promise<unknown>;
}) {
  const [area, switchTo] = useState("document");
  const [edits, set] = useState<Record<string, WriteScope["access"]>>({});
  const scope = scopes.find(
    (item) => (item.datasetId ? "data." + item.datasetId : "document") === area,
  )!;
  const access = edits[area] ?? scope.access;
  const save = useAction(async () => {
    const body: Save = {
      op: "permissions",
      datasetId: scope.datasetId,
      access,
      expected: scope.etag,
    };
    const message = schemaProblem(manageSchema, body);
    if (message) throw new Error(message);
    await onSave(body);
  });
  function edit(next: WriteScope["access"]) {
    save.reset();
    set((prev) => ({ ...prev, [area]: next }));
  }
  return (
    <>
      <DialogHeader>
        <DialogTitle>Bot 修改权限</DialogTitle>
        <DialogDescription>
          {scope.shared
            ? "这是共享数据集，改动将对所有引用它的文档生效。"
            : scope.datasetId
              ? "只有同时拥有文档和数据集修改权限的 Bot 可以写入。"
              : "可修改文档的 Bot 可以维护正文、公式和交互逻辑。"}
        </DialogDescription>
      </DialogHeader>
      <Select
        value={area}
        onValueChange={(value) => {
          save.reset();
          switchTo(value);
        }}
        disabled={save.pending}
      >
        <SelectTrigger aria-label="权限范围">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {scopes.map((item) => (
            <SelectItem
              value={item.datasetId ? "data." + item.datasetId : "document"}
              key={item.etag}
            >
              {item.datasetId
                ? (item.shared ? "共享数据集 · " : "数据集 · ") + item.datasetId
                : "整份文档"}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <fieldset disabled={save.pending} className="space-y-3 text-body-sm">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={!access.writers}
            onChange={(e) =>
              edit({ ...access, writers: e.target.checked ? undefined : bots.map((bot) => bot.id) })
            }
          />
          允许所有 Bot，包括今后加入的 Bot
        </label>
        {scope.datasetId && (
          <div className="flex flex-wrap gap-4">
            {privileges.map(([key, label]) => (
              <label key={key} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={access[key] !== false}
                  onChange={(e) => edit({ ...access, [key]: e.target.checked ? undefined : false })}
                />
                {label}记录
              </label>
            ))}
          </div>
        )}
        {(access.writers || scope.datasetId) && (
          <div className="max-h-64 space-y-2 overflow-y-auto rounded-lg border px-3 py-2">
            {bots.map((bot) => {
              const included = !access.writers || access.writers.includes(bot.id);
              const allowed = access.fields?.[bot.id];
              const columns = (keys: string[] | undefined) => {
                const fields = { ...access.fields };
                if (keys) fields[bot.id] = keys;
                else delete fields[bot.id];
                edit({ ...access, fields: Object.keys(fields).length ? fields : undefined });
              };
              return (
                <div className="grid gap-2" key={bot.id}>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      disabled={!access.writers}
                      checked={included}
                      onChange={() =>
                        edit({ ...access, writers: toggle(access.writers ?? [], bot.id) })
                      }
                    />
                    {bot.name}
                  </label>
                  {scope.datasetId && included && (
                    <div className="ml-5 space-y-2">
                      <label className="flex items-center gap-2 text-label-md text-muted-foreground">
                        <input
                          type="checkbox"
                          checked={!!allowed}
                          onChange={(e) => columns(e.target.checked ? scope.columns : undefined)}
                        />
                        {zh`限制${bot.name}可写的列`}
                      </label>
                      {allowed && (
                        <div className="flex flex-wrap gap-x-4 gap-y-2">
                          {scope.columns.map((field) => (
                            <label key={field} className="flex items-center gap-1.5">
                              <input
                                type="checkbox"
                                checked={allowed.includes(field)}
                                onChange={() => columns(toggle(allowed, field))}
                              />
                              {field}
                            </label>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {access.writers && !bots.some((bot) => access.writers?.includes(bot.id)) && (
          <p className="text-label-md text-muted-foreground">
            所有 Bot 都将失去修改权限。团队成员可在这里重新开放。
          </p>
        )}
      </fieldset>
      {save.error && (
        <p className="text-body-sm text-destructive" role="alert">
          {save.error}
        </p>
      )}
      <DialogFooter>
        <Button variant="outline" disabled={save.pending} onClick={onBack}>
          返回
        </Button>
        <Button disabled={save.pending || !edits[area]} onClick={() => void save.run()}>
          {save.pending ? "保存中" : "保存当前权限"}
        </Button>
      </DialogFooter>
    </>
  );
}
