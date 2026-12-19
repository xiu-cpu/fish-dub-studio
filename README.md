<div align="center">

<img src="build/icon.png" width="84" height="84" alt="FishDub Studio Logo" />

# FishDub Studio

**免费开源的本地与网页一体化视频配音工作台（网页端即官网 · Electron 桌面端直出剪映/PR）**

基于 Fish Audio 免费 API 层 `s3-pro-free`（¥0 · 不消耗网页 8,000 积分），默认内置 **洛琪希（Roxy）** 音色，支持长文案智能切段、SRT 字幕导入、情绪导演标签、高分屏波形试听重抽、纯前端整轨 WAV 拼接与编号 ZIP 一键导出。

[![License: MIT](https://img.shields.io/badge/License-MIT-38bdf8.svg)](LICENSE)
[![Engine: Fish Audio s3-pro-free](https://img.shields.io/badge/Engine-s3--pro--free%20(%C2%A50)-10b981.svg)](https://fish.audio)
[![Official Site](https://img.shields.io/badge/Official%20Site-dubx.xioui.icu-6366f1.svg)](https://dubx.xioui.icu)

**在线官网 & 网页工作台：[https://dubx.xioui.icu](https://dubx.xioui.icu)**

</div>

---

## 界面预览

### 官网概览（黑曜石声学控制台 · 硬件级 OLED 实时洛琪希示波器试听）
![FishDub Studio Official Website](docs/preview-home.png)

### 配音工作台（双栏 DAW 精密布局 · 零 `backdrop-filter` · 深色/浅色实验室双主题）
![FishDub Studio Workspace](docs/preview-studio.png)

---

## 核心特性

- **¥0 免费层并发引擎**：请求头默认锁定 `model: s3-pro-free`，独立于 Fish Audio 网页 8,000 积分体系；内置 3 路安全并发队列与 429/5xx 自动指数退避重试。
- **网页端 = 官网，零后端直连**：利用 Fish Audio 官方接口 CORS 能力，静态部署至 GitHub Pages 即可直接使用；API Key 仅保存在用户本地浏览器，绝不经过任何第三方中转服务器。
- **内置洛琪希 + 秒换任意音色**：默认内置 **洛琪希（`d77479e7dd6443a18b9bfdc160735850`）**，在 Fish Audio 网页看中任意音色后粘贴 `/m/ID` 链接即可秒级入库；支持单句指定不同角色实现多人对话配音。
- **为剪映 / Premiere Pro 打造的工作流**：
  - **80~150 字智能断句**：按句号/叹号/分号自动切段，避免长文后半段语调飘移；
  - **`.srt` 字幕导入**：保留原始时间轴编号，方便逐句对齐；
  - **情绪导演标签**：一键插入 `[laughing]`、`[whispering]`、`[soft tone]`、`[sigh]`、`[chuckle]`、`[excited]`、`[curious]`；
  - **波形试听与单句重抽**：Web Audio API 实时绘制高分屏振幅波形，点击任意位置精准定位，聚焦台词框按 `Ctrl + Enter` 秒级重抽单句；
  - **零 FFmpeg 双模式导出**：支持导出带文案/SRT 对照表的编号分轨 `ZIP`（`001_台词.mp3`），也支持纯本地将全部片段无缝拼接为单条无损 `WAV`。
- **Electron 原生桌面端**：与网页端共享同一套极简前端，增加本地 `.env` 持久化、自定义输出文件夹、生成即自动落盘与一键打开系统文件管理器能力。

---

## 快速开始

### 1. 网页端（官网在线直用 / 自托管 / GitHub Pages）

直接访问官网 **[https://dubx.xioui.icu](https://dubx.xioui.icu)** 即可零部署使用，也可自行本地运行或部署 `web/` 到任意静态服务器（Nginx / Caddy / GitHub Pages）：

```bash
git clone https://github.com/xiu-cpu/fish-dub-studio.git
cd fish-dub-studio

# 可选：复制环境变量模板并填入你的 Fish Audio API Key
cp .env.example .env

# 零依赖启动本地网页端（自动加载 .env 并支持落盘 outputs/）
npm run web
```

浏览器访问 `http://127.0.0.1:3845` 即可使用（网页模式也可直接在页面右上角点击 **「配置 Key」** 填入，无需配置 `.env`）。

> **免费获取 Fish Audio API Key**：登录 [fish.audio/app/api-keys](https://fish.audio/app/api-keys/) 创建一把 Key 即可直接调用 `s3-pro-free`。

### 2. 桌面端与构建

```bash
# 安装 Electron 开发依赖
npm install
node node_modules/electron/install.js

# 直接启动原生桌面端
npm run desktop

# 打包 Windows x64 绿色便携版 .exe（输出到 release/）
npm run build:win
```

支持通过 `.github/workflows/release.yml` 在推送 `v*` 标签时自动构建 Windows / macOS / Linux 三端安装包，通过 `.github/workflows/pages.yml` 在推送 `main` 时自动部署 `web/` 至 GitHub Pages 官网。

---

## 目录结构

```text
fish-dub-studio/
├── web/                        # 网页端（即 GitHub Pages 官网 + 完整工作台）
│   ├── index.html              # 官网首页与工作台单页入口
│   ├── styles/                 # tokens.css（深/浅双主题） + app.css
│   ├── js/                     # api.js / audio-engine.js / zip.js / splitter.js / storage.js / app.js
│   └── assets/demo/            # 内置 3 段洛琪希实录试听样本（零 Key 可试听）
├── desktop/                    # Electron 原生桌面壳
│   ├── main.cjs                # 无边框窗口、本地落盘与 Fish API IPC
│   └── preload.cjs             # Context Isolation 安全桥接
├── scripts/
│   ├── local-server.mjs        # 零依赖本地 Web 服务 + .env 桥接
│   └── gen-icon.mjs            # 纯 Node 生成 256px PNG & Windows ICO 图标
├── build/                      # 应用图标资源（icon.png / icon.ico）
└── .github/workflows/          # GitHub Pages 官网部署 & 三端 Release 自动构建
```

---

## 合规与说明

- 本项目为纯本地/纯前端开源客户端工具，与 Fish Audio 官方无隶属关系。
- 免费层 `s3-pro-free` 及动漫角色二创音色仅适合个人学习、娱乐及非商业用途，请遵守对应平台服务条款与声音版权规范。
- 开源协议：[MIT License](LICENSE)
