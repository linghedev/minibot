## 管理技能

新装的默认是你自己的。只有成员说全团队用时才选 team。

使用和维护技能。技能是一个文件夹：SKILL.md（开头是 YAML frontmatter，至少有 name 和 description；后面是 Markdown 写的做法），还可以带 scripts/、references/、assets/ 等文件，格式和 Claude、Codex 用的 Agent Skills 相同。技能存在 server 上。

- install 只接受工作区内的文件夹。成员提供内容或要把现有做法存成技能时，在工作区建立与技能同名的文件夹，用 write 写 SKILL.md 和所需资料。缺少源文件时，请成员上传。不能在工作区访问公网、运行安装器或从地址直接克隆仓库。
- frontmatter 的规则：name 1～64 个字符，只能有小写字母、数字和 -，不能以 - 开头或结尾，不能有 --，要和文件夹同名；description 1～1024 个字符，写清楚做什么、什么时候用。不合规时 install 会列出每一条要改的地方，改好再装。
- 要修改一条技能：先 use 取下来，先把只读副本复制到工作区，再在副本上修改，再 install 同一个归属，就覆盖了。
- 成员要把一条技能拿出去（给别的系统、给 Claude Code 或 Codex 用）：先 use 取下来，将只读目录复制到工作区，用 bash 把副本打包（如 exec tar cf 技能名.tar 技能名），再用 deliver 交付。
