# dsh-atelier

Interface craft for DeepSeek Harness (DSH): session motion, an aside session tab in the right sidebar, a quick light/dark appearance switch, and the brand opening splash in one bundle.

[License](LICENSE) · [功能介绍](#功能介绍) · [兼容性](#兼容性与已知边界)

---

界面工艺：将 DeepSeek Harness (DSH) Web 界面的四项观感与交互增强整合为一个插件包——**会话动效**、**右侧栏并排会话**、**明暗外观切换**与**启动品牌开屏**。

## 功能介绍

### 1. 会话动效（`motion`）

- **流式协同推进与新内容浮现**：流式输出增长时，对话流通过自适应连续弹簧平滑推进（小步增量跟手、大块突增自动柔化），裁切容器对齐输入区底缘；运行状态行在同一动画帧中反向锚定并带底部遮挡守卫，避免下方新内容在状态行下缘突兀穿出。新消息行与流式 Markdown 新块纯淡入（发送气泡带轻微上浮），避免多套动画叠加抽动。
- **思考视口与平滑展开**：思考块流式输出期间平滑展开正文视口，内容限定在 `min(240px, 35vh)` 高度内纵向滚动，上下边缘带 `20px` 渐隐与左侧 `1px` 竖线。
- **流式批次显现**：思考块与助手正文共用基于 `Intl.Segmenter` 的字素级节奏器（约 60fps 提交、积压上限 `350ms`、不切断多码点字素），将成批到达的流式文本平稳放出；最终化、非追加编辑、页面隐藏或系统启用「减少动态效果」时直接显示全文。
- **统一开合缓动**：思考块、工具调用行、命令卡片与回合过程分组均具备平滑开合过渡，键盘 `Enter` / `Space` 与鼠标点击走同一路径；用户手动切换过的思考块不再被自动折叠。

### 2. 右侧栏并排会话（`aside`）

官方 DSH 已内置右侧栏聊天：它提供会话资源、会话保留、标签布局，以及根会话和子智能体对话的承载。界面工艺以扩展类型接管官方 `subagentchat` 种类，并在官方正文、实时标题、嵌入对话和拖拽放置的原席位上以更低优先级直接替换：Atelier 生效期间官方组件失活，停用插件后官方实现自动恢复。新会话继续使用官方资源地址。会话菜单和右侧栏引导页的新建入口是界面工艺在这套官方能力上增加的入口。

- **两种打开入口**：
  - 将左侧栏中的非当前会话行直接拖拽到窗口右侧的放置区；
  - 在会话行「…」菜单中选择「在侧边栏打开」（仅对非当前主屏会话显示）。
- **右侧栏新建会话**：在右侧栏引导页（空面板时显示的入口页）中新增「新建会话」入口胶囊，排在内置入口之后。点击后会基于当前工作区复用或创建一个空白会话，并原位替换为该会话的右侧栏标签页，不改变主屏当前选中的会话。
- **独立交互与布局保存**：右侧栏会话标签占满单栏宽度，标题随会话实时更新，重复打开已存在的会话会直接聚焦对应标签；嵌入视图中的输入框可直接使用，且右侧栏布局由 DSH 按会话独立保存。
- **旧标签兼容**：升级前已打开的界面工艺侧栏会话仍可显示，旧地址只读且不再用于新建；新打开的标签全部使用官方地址。

> 提示：右侧栏引导页在当前版本仅当入口数量不超过 4 个时显示描述副标题。若你的 profile 同时启用了其他也会向引导页注册入口的插件导致总数超过 4 个，引导页会自动以无描述的紧凑胶囊形态展示，功能不受影响。

### 3. 明暗外观切换（`theme`）

- **快捷切换按钮**：在左侧栏底部的账号行右端叠加一个 28px 外观切换图标按钮（侧栏折叠为 56px 窄轨时自动移至账号行下方，避免遮挡头像）；其余区域仍保留原有账号菜单点击行为。
- **状态同步**：图标随当前实际生效的配色实时切换（浅色显示太阳、深色显示月亮；处于「跟随系统」时显示当前实际外观并在点击后切换为显式浅色或深色）。按钮尺寸、圆角、悬停底色与焦点环沿用侧栏自身设计 token。

### 4. 启动品牌开屏（`splash`）

- **首帧前注入**：由插件的宿主侧入口（`index.js`）在页面挂载前向 Web 服务的索引注入表追加样式与脚本（内置独立矢量图形，不依赖前端构建哈希或外部字体）。
- **编排与退场保护**：品牌字样先以「位移 + 透明度 + 模糊」浮现，随后徽标接缝展开、`HARNESS` 徽标从基线升入；工作区挂载完成后淡出交还画面。若启动失败会立即撤下遮罩以露出原生诊断界面；最长覆盖等待 15s；系统开启「减少动态效果」时跳过编排。

---

## 包内结构

| 文件 | 作用 | 运行侧 |
| --- | --- | --- |
| `index.js` | 插件包入口，向 `webserver/index-inject` 注入开屏样式与脚本 | 宿主侧（Node） |
| `browser/splash.css`、`browser/splash.js`、`browser/*.svg` | 品牌开屏样式、编排脚本与矢量图形 | 浏览器首帧前 |
| `client.js` | 客户端模块，在同一注册 ID（`@aurora0/dsh-atelier`）下分段启动 `motion` / `aside` / `theme` | 浏览器侧 |
| `cordis.patch.yml` | Cordis bundle patch 清单，声明 `atelier` 插件行 | 宿主加载器 |
| `locale/en.json`、`locale/zh.json` | 插件管理页的标题与简介元信息 | 插件管理界面 |
| `icon.svg` | 插件管理页展示图标 | 插件管理界面 |

---

## 安装、启用、禁用与移除

请通过 DSH Web / 桌面端界面的 **插件** 页面完成安装与管理：

### 安装

1. 打开 DSH 左侧栏的 **插件** 页面。
2. 点击 **添加插件**（如有方式选择弹窗，选择 **安装第三方插件**）。
3. 输入包名或来源地址并点击 **安装**：
   - 从 npm 安装：`@aurora0/dsh-atelier`
   - 从 GitHub 安装：`github:Aurora0134/dsh-atelier`（或 `https://github.com/Aurora0134/dsh-atelier`，推荐锁定具体发布 tag 或 commit）
   - 或输入已克隆到本机的仓库**绝对路径**（例如 `/path/to/dsh-atelier`），或本地 `.tgz` 压缩包**绝对路径**。
4. 安装完成后点击 **立即启用**（本包为纯静态 JS/CSS/SVG 资源分发，无原生编译或 `prepare` 构建脚本）。

> 说明：仅支持从第三方来源安装时需确保本机网络可访问对应来源，或选择本地目录 / `.tgz` 绝对路径安装。

### 启用与禁用

- 前往左侧栏 **插件 → 已安装插件**，切换 `@aurora0/dsh-atelier` 的启用开关即可启用或停用（也可以在 `@aurora0/dsh-atelier` 详情页切换开关）。
- 停用不卸载依赖；在启用了 HMR 的环境中，客户端三项能力（`motion` / `aside` / `theme`）会立即卸载并恢复原生界面，宿主侧开屏注入需刷新页面或重启 DSH 后生效。

### 移除

1. 在左侧栏 **插件 → 已安装插件** 中打开 `@aurora0/dsh-atelier` 详情页。
2. 点击 **卸载** 并在确认弹窗中确认卸载。

---

## 兼容性与已知边界

### 运行要求

- 适用于支持 `dsh.bundle` 与 `dsh.client`（`platform: "web"`）的 DeepSeek Harness 版本。
- 无需额外安装第三方运行时依赖，直接复用宿主提供的 `react` 与 `@deepseek-ai/dsh-client-ui-primitives`。

### 分段隔离与依赖边界

- **分段自门控**：`client.js` 顶层 `inject` 为空，`motion`（依赖 `slots`）、`aside`（依赖 `sessions`、`slots`、`locale`、`sidebarRight` 等）与 `theme`（依赖 `theme`、`locale`）各自独立 `ctx.inject` 并包裹在独立的 `try/catch` 中。任一服务缺失或单段异常不会影响其余功能，也不会导致界面白屏。
- **官方承载与同席替换**：右侧栏会话依赖官方 `subagentchat` 资源与类型。界面工艺通过 `ctx.sidebarRightTabs.register` 的扩展类型接管该种类并提供新建引导，同时在 `sidebar.right.pane.tab` 和 `sidebar.right.pane.tab.title` 的官方类型 id 上、`sidebar.chat.conversation` 单席及 `shell.overlay` 的 `subagent.session-drop` 上注册优先级为 `-10` 的 Atelier 组件，遮蔽原 occupant；停用后这些注册全部撤销，官方组件恢复。Atelier 的对话宿主仍调用官方共享 `conversation.content` factory；拖拽放置层则由 Atelier 自己渲染标记、图标、卡片和强调色落点，不复用官方 `DropZone`，只沿用官方会话拖拽数据类型、分栏矩形与资源打开协议。官方能力缺席时 aside 不启用；其余两项能力不受影响。
- **旧标签边界**：只有升级前保存的旧侧栏会话会使用界面工艺自己的 `sessionaside` 资源和兼容标签；该入口不提供新建引导，也不会产生新标签。
- **非公开模块与 DOM 契约（上游变化时静默退回原生）**：
  - 助手正文的批次显现通过包装共享的 `MarkdownText`（`@deepseek-ai/dsh-client-ui-primitives`）实现，按 `textInteractionSource` 与非 `compact` 形态限定仅作用于助手正文。
  - 动效与明暗按钮挂载依赖宿主 DOM 标记（如 `data-chat-flow`、`data-variant="think"`、`data-row-key="session:<id>"`、`[data-slot="sidebar.settings"]`、`[data-dsh-boot]` 等）。侧栏拖拽放置按官方会话拖拽数据类型与右侧栏分栏标记计算落点，替换官方放置层时保留多分栏、收起区域和窄窗口抽屉的行为。若未来 DSH 上游重构这些标记或组件结构，对应增强会静默退回原生行为，不抛阻断错误。
- **特性开关限制**：`client.js` 内置 `readFeatureSwitches` 预留了对客户端配置对象中 `features.{motion, aside, theme}` 的读取；当前 DSH 浏览器侧上下文默认不向客户端暴露插件行配置，因此在浏览器端缺失配置时统一回落为全部开启。

---

## 本地开发与校验

```sh
# 克隆仓库
git clone https://github.com/Aurora0134/dsh-atelier.git
cd dsh-atelier

# 语法检查（覆盖 index.js、client.js、browser/splash.js）
npm run check

# 预览 npm / tarball 打包文件清单
npm pack --dry-run
```

- 在本地开发调试时，可在 DSH **插件 → 添加插件** 中填入本仓库的本地**绝对路径**进行安装；修改 `client.js` 后会通过 DSH HMR 热更新到已打开页面，修改 `index.js` 或 `browser/*` 后需重启 DSH 或重新加载服务生效。
- `client.js` 顶部的节奏器与弹簧常量（如 `VIEWPORT_MAX_HEIGHT`、`FOLLOW_SPRING_FREQUENCY`、`MAX_BACKLOG_MS` 等）以及 `browser/splash.js` / `browser/splash.css` 中的开屏时间参数可直接按需微调。

---

## 许可证

本项目基于 [MIT License](LICENSE) 开源。
