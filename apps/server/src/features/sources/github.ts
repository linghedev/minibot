/** GitHub 仅匿名读取公开资源。检查列表绑定到 PR 当前提交，翻页时不用响应里的链接。 */
import type { BusinessSource } from "@minibot/protocol";
import { z } from "zod";
import { AppError } from "#core/errors.ts";
import { cleanData, type SourceData } from "./data.ts";
import { invalidData, MAX_PAGES, type SourceHttp, tooLarge, validate } from "./transport.ts";

type GithubSource = Extract<
  BusinessSource,
  { kind: "github_pr" | "github_checks" | "github_issue" }
>;
const sha = z.string().regex(/^[0-9a-f]{40}$/i);
const issue = z.object({
  number: z.int().positive(),
  title: z.string(),
  state: z.enum(["open", "closed"]),
  body: z.string().nullable(),
  comments: z.int().nonnegative(),
  updated_at: z.iso.datetime(),
});
const pull = issue.extend({
  head: z.object({ sha }),
  merged: z.boolean(),
  draft: z.boolean().optional(),
});
const checkRun = z.object({
  id: z.int().positive(),
  name: z.string().min(1),
  head_sha: sha,
  status: z.enum(["queued", "in_progress", "completed", "waiting", "requested", "pending"]),
  conclusion: z
    .enum([
      "success",
      "failure",
      "timed_out",
      "startup_failure",
      "cancelled",
      "action_required",
      "skipped",
      "neutral",
      "stale",
    ])
    .nullable(),
});
const pageSchema = z.object({
  total_count: z.int().nonnegative(),
  check_runs: z.array(checkRun).max(100),
});
type Run = z.infer<typeof checkRun>;

function failed(run: Run) {
  return (
    run.conclusion === "failure" ||
    run.conclusion === "timed_out" ||
    run.conclusion === "startup_failure"
  );
}

function combinedConclusion(runs: Run[]) {
  if (runs.some(failed)) return "failure";
  if (!runs.length || runs.some((run) => run.status !== "completed")) return "pending";
  for (const value of ["action_required", "cancelled", "stale", "success", "neutral", "skipped"])
    if (runs.some((run) => run.conclusion === value)) return value;
  throw invalidData();
}

/** 仅读取白名单字段，检查为空时不能据此宣称 CI 成功。 */
export async function readGithub(http: SourceHttp, source: GithubSource): Promise<SourceData> {
  const repo = source.owner + "/" + source.repo;
  const link =
    "https://github.com/" +
    repo +
    (source.kind === "github_issue" ? "/issues/" : "/pull/") +
    source.number;
  const api = (path: string) =>
    http(new URL("https://api.github.com/repos/" + repo + path), {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "minibot",
        "X-GitHub-Api-Version": "2026-03-10",
      },
    });
  if (source.kind === "github_issue") {
    const item = validate(
      issue.extend({ pull_request: z.object({}).optional() }),
      await api("/issues/" + source.number),
    );
    if (item.number !== source.number) throw invalidData();
    if (item.pull_request)
      throw new AppError("invalid", "这个编号属于 PR，请改用 github_pr 读取。");
    const { title, state, body, comments, updated_at } = item;
    return cleanData({ link, fields: { title, state, body, comments, updated_at } });
  }
  async function currentPull() {
    const item = validate(pull, await api("/pulls/" + source.number));
    if (item.number !== source.number) throw invalidData();
    return item;
  }
  const pr = await currentPull();
  const head = pr.head.sha;
  if (source.kind === "github_pr") {
    const { title, state, body, comments, merged, draft, updated_at } = pr;
    return cleanData({
      link,
      fields: { title, state, body, comments, merged, draft: draft ?? null, updated_at, sha: head },
    });
  }

  const runs: Run[] = [];
  let total: number | undefined;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const result = validate(
      pageSchema,
      await api("/commits/" + head + "/check-runs?filter=latest&per_page=100&page=" + page),
    );
    total ??= result.total_count;
    if (total > MAX_PAGES * 100) throw tooLarge();
    if (
      result.total_count !== total ||
      result.check_runs.some(
        (run) =>
          run.head_sha !== head || (run.status === "completed") !== (run.conclusion !== null),
      )
    )
      throw invalidData();
    runs.push(...result.check_runs);
    if (runs.length === total) break;
    if (runs.length > total || !result.check_runs.length) throw invalidData();
  }
  if (runs.length !== total) throw tooLarge();
  if ((await currentPull()).head.sha !== head)
    throw new AppError("conflict", "读取检查结果期间 PR 已有新提交，请重新检查最新提交。");
  return cleanData({
    link: link + "/checks",
    fields: {
      sha: head,
      conclusion: combinedConclusion(runs),
      count: runs.length,
      failures: runs.filter(failed).length,
    },
    items: runs.map(({ id, name, status, conclusion }) => ({
      id: String(id),
      fields: { name, status, conclusion },
    })),
  });
}
