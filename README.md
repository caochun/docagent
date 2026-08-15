# DocAgent

DocAgent 是智能体增强文档工具的宿主项目。它把文档编辑能力建模为稳定工具，让智能体通过工具调用修改文档，而不是模拟 UI 点击。

## 子模块

```text
submodules/qq-doc-clone   # QQ 文档复刻编辑器
submodules/oag-agent      # OAG Python agent runtime
```

首次拉取后初始化子模块：

```bash
git submodule update --init --recursive
```

## 目录结构

```text
apps/doc-ui/                 # 上层智能文档 UI
packages/doc-tools/          # 文档工具 schema、命令和执行器
packages/doc-agent-bridge/   # agent 到文档工具的桥接层
services/oag-doc-domain/     # OAG ontology/functions 文档领域定义
```

## 本地运行

```bash
npm install
npm run setup:agent
```

分别启动 OAG 服务和文档 UI：

```bash
npm run dev:agent
npm run dev
```

打开 `http://127.0.0.1:5180/`。前端将用户需求和当前文档发送到本地 OAG 服务，
OAG 使用配置的 LLM 选择并调用文档工具，前端再执行返回的结构化命令。
前后端交互及 `ask_user` 暂停/恢复流程见 `docs/agent-protocol.md`。

## 检查

```bash
npm run lint
npm run build
npm run test:agent
```

## OAG LLM 配置

真实密钥放在本地 `.env`，不要提交。Runner 会优先读取：

```bash
LLM_API_URL=https://api.deepseek.com
LLM_API_KEY=your-api-key
LLM_MODEL=deepseek-v4-flash
LLM_DISABLE_REASONING=true
```

也可以直接在终端运行 OAG 文档智能体示例：

```bash
set -a
source .env
set +a
PYTHONPATH=submodules/oag-agent .venv/bin/python services/run_oag_doc_agent.py "生成一份项目方案"
```

## 设计原则

- 文档能力先建模为结构化工具，再暴露给智能体。
- 高风险写操作通过工具元数据标注，后续由 OAG confirmation flow 接管。
- 前端只消费工具执行结果和 presentation payload，不解析模型自然语言。
- `qq-doc-clone` 作为编辑器子模块保留，宿主项目通过 bridge/adapter 集成，不直接污染子模块代码。
