# OAG Doc Domain

这个目录是给 `submodules/oag-agent` 使用的文档编辑领域定义。它把文档对象和编辑能力声明为 OAG ontology/functions。

运行时建议流程：

1. 前端把当前 `DocumentModel` 放入会话上下文。
2. OAG agent 根据用户需求调用 `doc_*` 工具。
3. 工具返回 `presentation.command`。
4. 宿主服务把 command 转发给前端。
5. 前端使用 `@docagent/doc-tools` 执行命令并更新文档。

当前目录不直接持久化文档内容，避免 Python runtime 与前端编辑器产生双写状态。权威文档状态由宿主应用维护。
