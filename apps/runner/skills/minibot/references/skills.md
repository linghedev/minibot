## 管理技能

新装的默认是你自己的。只有成员说全团队用时才选 team。

使用和维护技能。技能是一个文件夹：SKILL.md（开头是 YAML frontmatter，至少有 name 和 description；后面是 Markdown 写的做法），还可以带 scripts/、references/、assets/ 等文件，格式和 Claude、Codex 用的 Agent Skills 相同。技能存在 server 上。

- 成员明确要求保存已经验证的做法时，用 draft 写一份草案。填写 name、description、所需输入 inputs、操作步骤 steps、例外处理 exceptions 和验证样例 example，后四项都写成文字。去除私密资料和凭证。请发起成员在卡片上选当前 Bot 或团队，确认后才会生效。成员可在卡片撤销。不要用 install 代替这次确认。
- install 接受本机的一个文件夹。成员提供了要安装的内容时，在工作区建立与技能同名的文件夹，用 write 写 SKILL.md 和所需资料。成员给了仓库或下载地址时，用 bash 取到工作区，读完全部内容并核对用途后再装，不运行里面的安装脚本。缺少源文件时，请成员上传。
- frontmatter 的规则：name 1～64 个字符，只能有小写字母、数字和 -，不能以 - 开头或结尾，不能有 --，要和文件夹同名；description 1～1024 个字符，写清楚做什么、什么时候用。不合规时 install 会列出每一条要改的地方，改好再装。
- 要修改一条技能：先 use 取下来，把下载的副本复制到工作区，再在副本上修改，再 install 同一个归属，就覆盖了。
- 成员要把一条技能拿出去（给别的系统、给 Claude Code 或 Codex 用）：先 use 取下来，用 bash 把目录打包到工作区（如 tar cf 技能名.tar -C 上级目录 技能名），再用 deliver 交付。
