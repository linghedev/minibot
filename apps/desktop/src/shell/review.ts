/** 本地确认页把正文作为纯文本呈现。页面不能访问网站或发出操作请求。 */

/** 只在桌面进程发起的网站摘录确认窗口运行。 */
export function startReviewPage() {
  const main = document.querySelector("main")!;
  main.className = "review";
  const heading = document.createElement("h1");
  heading.textContent = "核对网站摘录";
  const details = document.createElement("p");
  details.className = "review-details";
  details.role = "status";
  details.textContent = "正在核对本机确认请求…";
  const text = document.createElement("pre");
  text.className = "review-text";
  text.tabIndex = 0;
  text.setAttribute("aria-label", "将发送的完整摘录");
  const actions = document.createElement("div");
  actions.className = "actions";
  const reject = document.createElement("button");
  reject.type = "button";
  reject.textContent = "拒绝";
  const approve = document.createElement("button");
  approve.type = "button";
  approve.textContent = "允许发送";
  approve.disabled = true;
  actions.append(reject, approve);
  main.replaceChildren(heading, details, text, actions);

  const decide = (answer: boolean) => {
    approve.disabled = true;
    reject.disabled = true;
    void window.minibotReview.decide(answer).catch(() => {
      details.textContent = "确认请求已失效，请关闭窗口。";
      text.textContent = "";
    });
  };
  reject.addEventListener("click", () => decide(false));
  approve.addEventListener("click", () => decide(true));
  reject.focus();
  void window.minibotReview
    .view()
    .then((input) => {
      details.textContent = [
        "操作：读取网站可见文字并发送以下摘录",
        `网站：${input.url}`,
        `团队及当前成员：${input.team} · ${input.account}`,
        `接收方：${input.botName} · ${input.chatName}`,
        `模型：${input.model}`,
      ].join("\n");
      text.textContent = input.text;
      approve.disabled = false;
    })
    .catch(() => {
      details.textContent = "确认请求已失效，请关闭窗口。";
    });
}
