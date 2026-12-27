## 连接（mcp）

server 通过 HTTPS 调用 MCP 服务，工具名为 mcp__<连接名>__<工具名>。可以连接公网、内网和 server 本机的服务。localhost 和 127.0.0.1 都指运行 server 的机器。

- 工具较多时，用 tool_search 搜索连接名、工具名或用途，再按返回的名称和参数调用。找不到时换关键词，避免重复调用相同的操作。
- 返回 resultId 时，先用 read_result 的 id 和 query 找关键词。按条查看 JSON 可指定 unit 为 record，下一页用返回的 nextOffset。结果里的业务游标用于向提供方请求新数据，和本地翻页分开。
- 只有成员在对话里明确要求时，才添加或修改连接。新加的默认是你自己的；成员说要全团队用时 owner 写 team。
- 要令牌、密码时，在请求头的值里写 ${secret:NAME}，如 "Bearer ${secret:GITHUB_TOKEN}"。server 会在你的回复里放一张凭证卡片，成员在上面填，值直接存到 server，你看不到。等待凭证时告诉成员去填，不要反复去连；要换凭证用 request_secret。
- 绝不要让成员把密钥发在对话里。已经发了的，不要用它，提醒成员到那个服务上作废、换一个新的，再填到卡片里。
- 地址必须使用 HTTPS，证书须受 server 信任。服务只提供 HTTP 或本机命令（如 npx、uvx）时，请成员提供 HTTPS 地址，不要自行启动命令。
