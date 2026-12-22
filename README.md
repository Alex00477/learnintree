<p align="center">
  <img src="pictures/logo和名字.png" alt="灵枝" width="960">
</p>

<p align="center"><strong>灵枝：从你真正理解的地方开始学习。</strong></p>

<p align="center">
  <a href="https://github.com/Alex00477/learnintree/releases">下载</a> ·
  <a href="#产品特色">产品特色</a> ·
  <a href="docs/README.md">使用与开发文档</a> ·
  <a href="https://github.com/Alex00477/learnintree/issues">反馈问题</a>
</p>

灵枝是一款面向学习的 AI Agent 应用，提供桌面端和本地 Web 开发模式。它围绕学习者当前的理解来组织教学：先了解起点，再规划知识路径，通过解释和问题逐步推进；学习过程、知识资料和复习记录都可以在自己的设备上管理。

## 产品特色

### 从理解起点规划课程

选择 **Teach** 并说明学习目标后，Agent 会先通过问题了解你已经掌握的内容，再整理通往目标的知识依赖计划。教学按小步展开，每一步都包含理解检查；如果回答显示某处还不稳，就可以先补上再继续。计划和讲解会参考你的回答、信心与思考过程。

### 知识链资料库

你可以把 Markdown、文本或 PDF 导入知识图谱，形成带来源记录的命题与推理链，并按文件夹整理资料。导入内容会经过模型处理；图谱用于保存知识关系和出处，不等同于对学习者掌握程度的判定。详细说明见[入门指南](docs/getting-started.md#extract-into-the-graph)。

### 智能复习与跨主题考试

内置“智能复习”插件会从已有学习会话中整理知识单元和证据，安排今日复习；也可以选择多个对话树创建综合考试，设置范围、难度和侧重点。答题历史与错题原因可以参与后续复习安排。插件记录保存在独立的插件数据目录，不会改写原始会话文件。

### 练习和独立对话分支

**Practice** 会围绕所选图谱材料或你描述的主题出题，你可以提交解题过程，再查看题目结论。也可以从任意一条对话消息创建分支，带着此前上下文继续追问、学习或练习；分支拥有自己的后续记录和计划。

### Agent 工具与插件扩展

Agent 能在后台研究问题、读取可访问的本地文件、处理 PDF 页面、制作图片标注和交互式演示。桌面端可以附加本地文件路径，原文件留在原处。项目也提供核心插件、社区插件机制和示例插件；开发者可扩展问题类型、练习、会话界面与工具。

## 下载与配置

从 [GitHub Releases](https://github.com/Alex00477/learnintree/releases) 下载桌面应用：

- **macOS：** Apple Silicon 安装包。
- **Windows：** x64 安装程序；当前 Windows 包未签名，系统可能显示 SmartScreen 或未知发布者提示。
- **Linux：** x64 AppImage 和 Debian/Ubuntu .deb 包。

首次使用时，在 **Settings → Providers** 配置 Strong、Cheap 和 Vision 模型。项目不预设模型；可使用服务商 API 密钥、支持的订阅连接、已安装的 [Claude Code CLI](docs/claude-code.md)，或[自定义 OpenAI 兼容端点](docs/custom-providers.md)，包括本地模型服务。模型服务及其费用由你所配置的服务商、订阅、CLI 或本地环境决定。

语音听写与网页搜索需要各自的服务配置。可用服务、文件导入和会话操作见[入门指南](docs/getting-started.md)。

## 隐私与数据

对话、知识图谱、设置和凭据保存在本机。桌面端附加文件时传递的是本机路径，文件不会因此被复制或上传。

本地保存不代表所有内容都只在本机处理：模型推理、网页研究、语音听写和知识抽取可能会把任务所需内容发送给对应的外部服务。API 密钥和使用数据的方式取决于你配置的连接。更多细节见[数据、隐私与使用说明](docs/getting-started.md#data-privacy-and-usage)。

## 从源码运行

需要 Node.js 26。首次安装依赖并准备插件，再启动开发服务器：

    npm ci
    npm run plugins:setup
    npm run dev

开发服务器默认地址为 http://localhost:3000。启动 Electron 桌面开发版可运行：

    npm run desktop:dev

常用检查命令：

    npm test
    npm run typecheck
    npm run lint
    npm run build

详细开发环境说明和前置条件见[开发指南](docs/development.md)。

## 仓库结构

| 路径 | 内容 |
| --- | --- |
| app/ | Next.js 页面与 API 路由 |
| components/ | 会话、侧边栏、设置和插件界面 |
| src/agent/ | 教学 Agent、提示词、工具和后台任务 |
| src/core/ | 领域数据结构、校验与学习流程逻辑 |
| src/server/、src/store/ | 服务端编排和本地数据存储 |
| electron/ | 桌面应用启动、系统集成和更新 |
| plugins/、core-plugins/ | 插件源码与核心插件包 |
| docs/ | 使用、开发、架构与插件文档 |

从[文档索引](docs/README.md)查看全部指南。插件开发从[插件编写指南](docs/plugin-authoring.md)开始；系统设计与运行边界见[架构说明](docs/architecture.md)。

## 许可证与反馈

本项目基于 LearnHarness，采用 [AGPL-3.0](LICENSE) 许可证。

欢迎通过 [GitHub Issues](https://github.com/Alex00477/learnintree/issues) 报告问题或提出建议。安全问题请按照 [SECURITY.md](SECURITY.md) 中的方式私下报告。
