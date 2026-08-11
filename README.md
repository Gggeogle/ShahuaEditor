# 沙画关卡编辑器（工程化版）

依据《挪车关卡编辑器工程化与 SVN 接入方案》方案 A（本地 Web 工程）实现：

```text
启动 run-editor.bat
→ Node 本地服务（http://localhost:8786）
→ 自动打开浏览器
→ 浏览器通过 API 读写项目文件
→ Node 调用 SVN
```

## 快速开始

```bash
# Windows 双击 run-editor.bat，或：
npm install
npm run build
npm run server        # http://localhost:8786

# 开发模式（前端热更新 + 后端独立进程）
npm run dev:server    # 终端 1：后端 8786
npm run dev           # 终端 2：前端 5173（/api 代理到 8786）
```

首次启动会自动创建 `sample-project/` 示例项目并生成一个演示关卡。

## 使用模型：一个文件夹 = 一个关卡项目

- **打开**：直接打开任意文件夹（通常是你已 checkout 的 SVN 工作副本），
  目录内每个 `.json` 文件都会作为关卡配置显示在左侧列表。
  能解析的显示为可编辑关卡；不是关卡配置的 JSON 会标红并显示读取错误，不会中断打开。
- **新建**：填写“文件夹名称”（如 A测 / B测），会在父目录下创建对应文件夹，
  并自动放入一个模板关卡（基于你的 Level_4 模板）。
- **保存**：直接以沙画运行时格式（bg / id / buckets / sz_left / gridSize / sandGrid 等，
  参考上传的 `level_x_runtime.json`）写回文件，文件名为 `level_x_runtime.json`。
- **缓存**：编辑器不会再在项目目录里创建 assets / levels / reports 等目录；
  清单、日志、备份统一放在 `沙画关卡编辑器/.cache/<项目>/` 下，不提交 SVN。
- **SVN**：工作副本路径可在 SVN 面板中切换为任意目录（默认跟随打开的目录）。

## 目录结构

```text
src/
├── shared/       常量（色板/玩法规则）、数据模型、工具（稳定 JSON、哈希、clamp）
├── core/         纯算法：网格/图片量化、盒子生成与卡点、重力、玩法模拟、
│                 批量分析、校验、序列化与迁移 —— 全部不依赖 DOM，可单元测试
├── renderer/     前端：store（控制层）、views（表现层）、canvas（画布渲染）、
│                 api/client.ts（通信层）、workers（批量分析 Worker）
└── server/       Node 本地服务：API 路由、项目服务（关卡目录模型）、关卡仓库、
                  原子写入、游戏格式保存、SVN 服务、路径/命令安全防护
scripts/           命令行工具（validate-all / e2e-smoke）
tests/             单元测试（vitest）
reference/         原始单文件 HTML（冻结基准，便于回归对比）
assets/            内置模板（template-level.json，来自你的 Level_4 配置）
sample-project/    示例关卡目录（仅包含一个模板关卡文件）
```

## 修改游戏规则时去哪里找

| 规则 | 文件 |
|---|---|
| 色板、网格尺寸（40/80/160 可配）、传送带容量（默认 6、可配置）、吸收行数、批量策略定义 | `src/shared/constants/palette.ts`、`src/shared/constants/gameplay.ts` |
| 重力下落 / 双向斜滑 | `src/core/simulation/gravity-engine.ts` |
| 盒子上阵 / 吸收 / 离场 / 胜利失败判定 | `src/core/simulation/gameplay-engine.ts` |
| 自动排车 / 后期卡点 | `src/core/buckets/bucket-generator.ts`、`bottleneck-generator.ts` |
| 批量策略选择 / 死局判定 | `src/core/simulation/strategy-engine.ts` |
| 源文件 / 运行配置格式与旧版本迁移 | `src/core/serialization/` |
| 校验规则（数量覆盖、桶容量、ID 唯一性） | `src/core/validation/` |

核心原则：UI 只负责交互，核心算法只处理纯数据，文件服务只负责持久化，SVN 服务只负责版本控制。

## 项目与关卡

- 一个项目 = 一个目录，清单缓存在 `.cache/<项目>/manifest.json`（不提交 SVN）。
- 目录内每个 `.json` 文件即一个关卡配置；保存时以游戏格式直接写回原文件。
- 支持新建、复制、删除、切换（未保存保护）、搜索、保存当前/全部、批量校验。
- 源文件采用稳定字段排序 + 2 空格缩进 + 不写入时间，连续保存未修改关卡输出字节一致，适合 SVN 比较。

## SVN

1. 用 TortoiseSVN / svn CLI 将工作副本 checkout 到本地目录。
2. 在编辑器“项目”面板打开该目录。
3. “SVN 更新”→ 保存全部 → 校验全部 → 刷新状态 → 自动添加新文件 → 填写提交说明 → 提交。

提交前硬性检查：无冲突、无未保存关卡、项目校验通过、提交说明非空。服务会自动定位 svn 可执行文件（优先 `SVN_BIN` 环境变量，其次 PATH，再尝试 SlikSvn / TortoiseSVN 常见安装目录）；未安装时会明确提示，不影响编辑器其他功能。

## 测试

```bash
npm test            # 单元测试
npm run typecheck   # TypeScript 严格检查
npm run validate    # 校验 sample-project
node scripts/e2e-smoke.mjs   # 浏览器 UI 冒烟测试（需先启动服务）
```

## 常用命令

```bash
npm run dev         # Vite 前端开发服务器（5173）
npm run dev:server  # Node 后端热更新（8786）
npm run build       # 构建前端到 dist
npm run server      # 启动后端并托管 dist
npm test            # 运行 vitest
```
