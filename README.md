<div align="center">

# Waystone · Lumen

**专为《流放之路：降临》（Path of Exile 2 国服）打造的低干扰桌面 AI 向导与市集助手**

刷图不切屏、查价不翻页、机制不靠蒙——喊一声 **「你好卢门」**，你的随身流放百科与估价师就在屏幕顶部待命。

[![Release](https://img.shields.io/github/v/release/cxy13h/Waystone?color=2563eb&label=Release)](https://github.com/cxy13h/Waystone/releases)
[![Platform](https://img.shields.io/badge/Platform-Windows%20x64-0ea5e9)](#快速上手)
[![Electron](https://img.shields.io/badge/Electron-45-47848F)](#技术架构)
[![Voice](https://img.shields.io/badge/Voice-sherpa--onnx%20Offline-16a34a)](#离线语音唤醒打游戏不空手)

</div>

---

## 为什么做 Waystone？

打 PoE2 的时候，你大概经历过这些抓狂瞬间：
- **查个掉落或机制**，切出游戏翻半天英文 Wiki，还担心把 PoE1 的老黄历记串；
- **逛国服市集挑装备**，几十条词缀看花了眼，还得自己心算抗性总和、DPS 和空前空后；
- **正刷图按技能按得飞起**，突然想问一句行情，手却完全离不开键盘和鼠标。

**Waystone** 就是为此而生的桌面副驾。它安静地化作一颗轻巧的**顶部悬浮灵动岛**，钉在无边框全屏游戏窗口最上方：平时存在感低到几乎隐形；需要时打字或开口即问，查完结果化作清晰美观的卡片与结论，等你打完这波怪切出来慢慢看。

---

## 功能实拍

### 1. 深度游戏问答：本地资料库 + 百科联动，有据可查不瞎编

> **玩家提问**：「不通过市集购买，在游戏中如何获取苍白王谕」

问完之后，你看到的不是一段靠大模型旧记忆拼凑出来的“差不多先生”答案，而是 Lumen 一步步**查阅本地离线 PoE2 知识库与百科原文**的过程——从实体检索、三语词条对齐、翻阅版本更新记录，到锁定终局巅峰首领的完整路线，哪怕某一次查询扑空，也会自动换关键词交叉验证。

最终呈现在你眼前的，是一份可以直接照着刷的清晰指南：**苍白王谕（Pale Sovereign's Demand）** 的专属掉落首领、三枚印戒的收集路线、14% 掉落概率与全部 7 件同池暗金占比、任务钥匙与可交易钥匙的区别，乃至尚未完整收录的词缀池——**查不到的绝不脑补，坦诚说明并附上百科来源链接**。

<p align="center">
  <img src="docs/assets/demo-knowledge.jpg" alt="Waystone 游戏机制与掉落获取问答示例" width="760" />
</p>

---

### 2. 国服市集问价：自动拼筛选、出卡片、还能一键前往藏身处

> **玩家提问**：「精魂40+，魔力上限110+，所有法术技能等级+4，未腐化的项链的价格如何」

以前搜一次这种精准词缀组合，光是在市集页面勾条件就得一两分钟。现在只需要像跟朋友聊天一样说一句需求，Lumen 就会自动：
1. 核对当前赛季与词缀字典，**先在本地 0 网络消耗校验筛选条件**，避免浪费请求次数；
2. 遵循自适应限流保护，实时拉取国服市集挂单，甚至**顺手多查一档 `+3` 技能等级做横向对比**；
3. 把原始挂单渲染成干净清爽的**双列装备卡片墙**——稀有度顶条、价格与金币手续费、是否支持立即购买、`3前 3后` 槽位与 T 阶（`P1`/`S2`）、排序切换（默认 / 价格 / 抗性 / DPS）一应俱全，右下角直接点 **「前往藏身处」** 或 **「直接私聊」** 就能交易！

卡片下方也不会机械地复述每一条属性，而是提炼出真正帮你做决定的情报：**起步价、主流成交区间、词缀档位解析、`+4` 与 `+3` 的性价比对照表**，接着顺手追问一句「如果主词条是所有属性+5及以上呢」，对话上下文丝滑衔接。

<p align="center">
  <img src="docs/assets/demo-market.jpg" alt="Waystone 国服市集问价与双列装备卡片示例" width="760" />
</p>

---

### 3. 顶部悬浮灵动岛：置顶于游戏之上，问完就继续刷图

平时它只是屏幕顶部一颗极简的小胶囊（还能左右拖动停靠到你顺眼的位置），**定时置顶守护让它稳定浮在无边框全屏游戏上方**。

- **输入态**：点击小胶囊展开半透明毛玻璃命令栏，随手输入问题或粘贴装备截图，右侧麦克风图标点亮蓝色即代表离线语音唤醒正在待命。

<p align="center">
  <img src="docs/assets/demo-island-input.png" alt="顶部悬浮栏展开输入态" width="700" />
</p>

- **运行态**：提交后立刻变形为轻量进度条——实时滚动当前步骤与耗时（如 `查阅游戏资料… 832ms`），你可以随时点击 **「终止」**、**「查看」**（跳进主窗口看流式过程），或者点 **「收起」** 让它在后台悄悄跑完。等结果出来，顶部小胶囊会自动提示「已完成」，你有空再切回主窗口验收卡片与分析。

<p align="center">
  <img src="docs/assets/demo-island-running.png" alt="顶部悬浮栏运行进度态" width="700" />
</p>

> *注：输入栏中「扩选截屏」按钮目前为占位图标，暂未接入。*

---

## 离线语音唤醒：打游戏不空手

从 **v0.2.0** 开始，Waystone 内置基于 **`sherpa-onnx`** 的全本地离线语音引擎——**不需要额外申请云端语音 API Key、不产生语音费用、推理运行在独立进程 `utilityProcess` 中不卡界面**。

完整体验就是为游戏玩家量身定做的：
1. **常驻待机监听**：默认唤醒词为 **「你好卢门」**（可在设置中自定义任意中文、英文或中英混合唤醒词）。
2. **绝不抢游戏焦点**：语音唤醒展开顶部悬浮栏时保持 `focusable: false` + `showInactive()`，就像游戏字幕一样浮在屏幕上，键盘鼠标依然完全属于游戏。
3. **边说边显 + PoE2 热词增强**：接入 `x-asr-480ms-streaming-zipformer` 中英双语流式模型（自带自动标点），并从本地词库与内置词表加载 **258 条 PoE2 术语热词**（神圣石、崇高石、猎首、感电、锐眼、DPS、Headhunter 等），中英混说也不容易写错。
4. **抗吵闹 + 1.5 秒缓冲**：
   - 采用 **Silero VAD 前置门控 + 480ms 预缓冲**，并关闭浏览器自动增益（AGC），尽量过滤掉环境底噪、键盘声和远处聊天声，同时完整保留句首字词；
   - 说完停顿自动判停后，给你 **1.5 秒倒计时确认条**，发现说错了可以点「取消」或直接说「取消 / 算了 / 没事了」放弃，无操作则自动提交给 Agent 开跑。

---

## 核心特性一览

- **📚 11 个本地离线知识库工具（`kb_*`）**：基于随包附带的 `poe2_knowledge.sqlite`（SQLite + FTS5），支持中/繁/英三语检索、词缀池、升华/技能/暗金详情、机制关键字弹窗与百科原文阅读，零限流、秒级响应。
- **💰 10 个国服 Trade2 市集工具（`trade_*`）**：本地词缀与物品字典、0 网络请求预校验、自适应请求头限流冷却保护、持久化 HTTP 缓存、`Ctrl+C` 装备文本纯本地解析。
- **🃏 抽象卡片渲染框架**：模型只需传入真实 `queryId` / `itemIds`，由卡片模板从会话工具历史中提取完整商品数据渲染，省 Token 且不出错。
- **🔐 凭据本地加密**：内置国服市集登录窗口，自动捕获 `POESESSID`；`API_KEY` 与登录凭证均通过 Electron `safeStorage` 加密保存在本地。
- **🔌 OpenAI 兼容接口**：支持任意兼容 `/chat/completions` 的大模型服务（`BASE_URL` / `MODEL` / `API_KEY`），并支持图片粘贴与拖拽提问。
- **⚙️ 实时热更新设置**：双标签页「通用 / 语音唤醒」设置弹窗，支持麦克风设备切换、唤醒阈值调节、停顿判停时长、发送倒计时与热词开关，保存即生效。

---

## 快速上手

### 方式一：直接下载便携版（推荐，开箱即用）

1. 前往 [Releases 页面](https://github.com/cxy13h/Waystone/releases) 下载最新的 `Waystone-*-win-x64.zip`（`v0.2.0` 起已内置语音模型与 `sherpa-onnx` 运行时）。
2. 解压后运行 **`Waystone.exe`**。
3. 首次启动会弹出国服市集登录窗口，登录后自动捕获并保存会话（也可稍后在设置中登录/退出）。
4. 点击右上角齿轮打开 **设置 → 通用**，填入你的 `BASE_URL`、`MODEL`、`API_KEY`，点击「测试连接」确认无误后保存。
5. （可选）前往 **设置 → 语音唤醒**，按你的麦克风与环境音量微调「唤醒灵敏度」和「停顿判停」。

### 方式二：从源码运行

需要 **Node.js 24+** 与 Windows 环境。

```bash
git clone https://github.com/cxy13h/Waystone.git
cd Waystone

# 安装依赖
npm install

# 下载并准备离线语音模型（约 170 MB，包含 KWS / X-ASR / Silero VAD 并生成 bpe.vocab）
npm run setup:voice

# 启动开发环境
npm run dev
```

常用脚本：

| 命令 | 说明 |
| --- | --- |
| `npm run setup:voice` | 下载并校验 `data/voice_models/` 下的离线语音模型 |
| `npm run dev` | 编译主进程并启动 Vite + Electron 开发模式 |
| `npm run typecheck` | 执行渲染进程与主进程 TypeScript 类型检查 |
| `npm run build` | 打包主进程、preload、voice-worker 与前端页面 |
| `npm run pack:win` | 拉取语音模型、构建并打包 Windows 便携 Zip（输出至 `release/`） |

---

## 技术架构

```text
Waystone
├── data/
│   ├── poe2_knowledge.sqlite     # 本地离线 PoE2 知识库与百科索引（FTS5）
│   ├── trade2_dict.sqlite        # 国服 Trade2 物品/词缀/赛季静态字典
│   └── voice_models/             # 离线语音模型（KWS / X-ASR / Silero VAD，经 setup:voice 获取）
├── public/
│   └── voice-worklet.js          # AudioWorklet 16kHz 重采样与 RMS 电平计算
├── scripts/
│   ├── build-main.mjs            # esbuild 构建 main / preload / voice-worker
│   ├── download-voice-models.mjs # 下载模型并纯 Node 导出 SentencePiece bpe.vocab
│   └── extract-release-notes.mjs # 从 CHANGELOG.md 提取发版中文说明
└── src/
    ├── main/
    │   ├── agent.ts              # Vercel AI SDK 多步流式编排与完整工具历史回放
    │   ├── cards/                # 抽象 render_card 注册表与 poe2_market_grid 模板
    │   ├── poe2/                 # 知识库查询、Trade2 客户端、自适应限流与装备解析
    │   ├── voice/                # utilityProcess 推理进程、拼音唤醒词编译与 PoE2 热词构建
    │   ├── store.ts              # node:sqlite 会话与设置持久化 + 双窗口事件广播
    │   └── windows.ts            # 主窗口、不抢焦点置顶悬浮岛、登录弹窗与托盘
    ├── preload/                  # contextBridge 安全暴露 window.llai
    ├── renderer/
    │   ├── windows/              # MainApp（主对话窗口）与 IslandApp（顶部悬浮灵动岛）
    │   ├── components/           # 市集双列卡片、思考/工具折叠条、流式 Markdown、设置弹窗
    │   └── utils/                # 麦克风采集控制器与 PoE2 数值格式化
    └── shared/                   # IPC 类型契约与卡片 Schema
```

---

## 数据与开源组件鸣谢

- 游戏百科文档内容来自 [poe2wiki.net](https://www.poe2wiki.net/)，遵循 **CC BY-NC-SA 3.0** 协议，Lumen 在引用百科长文时会保留原始来源链接。
- 离线语音唤醒、流式识别与端点检测基于 [k2-fsa/sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx)（`sherpa-onnx-node`、`kws-zipformer-zh-en-3M`、`X-ASR`、`Silero VAD`）。
- 汉字转拼音由 [pinyin-pro](https://github.com/zh-lx/pinyin-pro) 提供支持。

> 本项目为玩家自制的非官方辅助工具，与 Grinding Gear Games 或腾讯游戏无隶属关系。
