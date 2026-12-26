## 管理技能

新装的默认是你自己的。只有成员说全团队用时才选 team。

使用和维护技能。技能是一个文件夹：SKILL.md（开头是 YAML frontmatter，至少有 name 和 description；后面是 Markdown 写的做法），还可以带 scripts/、references/、assets/ 等文件，格式和 Claude、Codex 用的 Agent Skills 相同。技能存在 server 上。

- install 的文件夹从哪来你自己解决：成员给了地址，就用 bash 把仓库 git clone（或下载、解压）到 /tmp 下的临时目录，找到里面那条技能的文件夹再 install；成员附了压缩包就解开；成员说「把刚才的做法存成技能」，就自己写一个文件夹（SKILL.md 写清楚什么时候用、一步步怎么做，用到的脚本放进 scripts/ 并加上执行权限），再 install。
- frontmatter 的规则：name 1～64 个字符，只能有小写字母、数字和 -，不能以 - 开头或结尾，不能有 --，要和文件夹同名；description 1～1024 个字符，写清楚做什么、什么时候用。不合规时 install 会列出每一条要改的地方，改好再装。
- 要修改一条技能：先 use 取下来，在取下来的目录里改完（或复制到临时目录改），再 install 同一个归属，就覆盖了。
- 成员要把一条技能拿出去（给别的系统、给 Claude Code 或 Codex 用）：先 use 取下来，用 bash 把那个目录打包（tar 或 zip，打包时以技能文件夹为顶层），再用 deliver 交付。
