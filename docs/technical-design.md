# I Will Read · 技术方案

> 版本：v0.1 设计 + 2026-12-19 实施记录（含第二至八轮迭代）  
> 实现状态：**已按本方案落地为 Chrome / Edge 扩展**。安装、使用、测试与已知限制见 [README](../README.md)，本文保留设计推理，并在第 9–16 节记录落地实现、设计差异与后续迭代。  
> 早期交互原型：[prototype/index.html](../prototype/index.html)（可直接打开，使用演示数据）  
> 原型预览：![I Will Read 原型总览](preview-overview.png)

## 0. 先说结论

1. **建议做成 Chrome / Edge 的 Manifest V3 扩展，浏览器内 IndexedDB 做主库，用户指定目录做持续镜像和可迁移副本。** 浏览器扩展不能静默写任意本地目录；目录要先由用户在扩展页面里选一次（File System Access API），并保存目录句柄。目录镜像和浏览器内主库各司其职，目录暂时没授权时侧边栏仍然可用。
2. **“横向标签栏 / 纵向标签栏”无法由扩展 API 自动识别**，因为浏览器不暴露标签栏方向。右键菜单的「右侧/左侧」和「下方/上方」需要用户在设置里选一次；如果不想增加设置，可以把文案改成不依赖方向的「收纳此页签之后全部 / 之前全部」。
3. **右键收纳默认只作用于当前窗口**，固定页签默认跳过。因此开启保护时，「收纳全部」的结果可能是“固定页签 + 一个新标签页”，而不是只剩新标签页；在设置里关掉保护即可严格只留新标签页。
4. 左右/上下收纳**不包含被右键的那个页签**；收纳后该页签成为当前页签。收纳全部时先确保新标签页已经创建，再关闭选中的页签，避免窗口瞬间无页签。
5. 扩展已实现主流程（原型保留为设计参考）：三种右键收纳、按 URL 去重、搜索、多标签筛选、拖拽排序、编辑名称/标签/备注、悬停备注卡片、打开或跳转、筛选结果重放、目录镜像和标签栏方向设置。实现与验证记录见第 9 节。

---

## 1. 需求与实现映射

| 需求 | 实现方式 | 原型状态 | 待确认 |
|---|---|---|---|
| 0 配置指定目录 | 设置面板选择目录；IDB 主库 + 目录镜像 | 有设置 UI 和说明，不实际写文件 | 目录做“镜像”还是“唯一数据源” |
| 1 三种右键收纳、去重、存标题/图标/链接、关闭页签、全部收纳后留新标签页 | Service Worker + contextMenus + tabs API；IDB 唯一索引去重 | 用模拟页签完整演示 | 范围、固定页签、左右是否含当前页签 |
| 2 侧边栏、按名称/链接/备注搜索、标签筛选、拖拽排序 | 内存过滤 + 分数排序键 | 已实现；搜索/筛选时禁用拖拽 | 多标签 AND/OR；筛选时能否拖拽 |
| 3 多标签、备注、hover 备注卡片 | tags 数组、note 字段、延时浮层 | 已实现，同时支持键盘聚焦和点击编辑 | 标签是否也参与搜索 |
| 4 条目左侧按钮打开，已打开则跳转 | 左侧 favicon 按钮；tabs.query 跨窗口查找 | 已实现（单窗口模拟） | 多窗口时跳到哪个已打开页签 |
| 5 一键重放筛选结果，已打开跳过 | 生成重放计划、确认、默认后台打开 | 已实现 | 是否确认、前台/后台、目标窗口 |

---

## 2. 关键约束与设计决策

### 2.1 存储目录：扩展不能“想写哪里就写哪里”

Chrome 扩展没有直接写任意本地路径的 API。<code>chrome.downloads</code> 只能写入浏览器下载目录下的相对路径；Chrome Apps 时代的 <code>chrome.fileSystem</code> 已不可用。可落地的三条路：

| 方案 | 做法 | 优点 | 代价 | 建议 |
|---|---|---|---|---|
| A. 浏览器内主库 + 目录镜像 | IndexedDB 存数据，用户选目录后用 File System Access API 镜像 JSON 和图标 | 侧栏读写快；目录无权限时仍可用；目录里始终有完整可读备份 | 两份数据需同步；目录权限可能需重新确认 | **v1 推荐** |
| B. 目录即唯一主库 | 每次读写直接操作目录文件 | 没有同步延迟，单一数据源 | 每次操作依赖目录句柄权限；目录断开时整个应用不可用；列表读取慢 | 不推荐 v1 |
| C. Native Messaging 宿主 | 额外安装本地程序，由扩展通过消息让它写任意目录 | 真正后台静默写任意路径 | 需要分系统安装和更新宿主，安装门槛高，Chrome Web Store 审核更复杂 | 只作为高级模式或 A 不可行时的备选 |

**方案 A 的具体边界：**

- 选目录：在侧栏/设置页面里响应用户点击，调 <code>showDirectoryPicker({ mode: 'readwrite' })</code>；句柄存入 IndexedDB（不能存 chrome.storage）。首次默认建议放在“文档”下，例如 <code>Documents/i-will-read</code>。
- 权限：浏览器重启后，目录句柄还在，但读写权限可能需要重新确认。侧栏启动时 <code>queryPermission</code>，需要时展示“重新连接目录”按钮，点击后调 <code>requestPermission</code>（必须在用户手势里）。权限未恢复时仍可新增、搜索、整理，只是镜像写入进入待同步队列。
- 写入时机：**不让目录写入阻塞“收纳后关闭页签”**。顺序是：IDB 事务成功 → 关闭页签 → 通知侧栏 → 异步写目录；写失败只更新待同步状态，并在面板重开时重试/提示，不丢已收纳数据。如果用户能接受关闭前多等一两百毫秒，也可以在目录已连接时把镜像写入排在关闭页签之前，换取更强的“关闭即落盘”保证。这个待同步策略需要定。
- 关闭的侧栏：右键菜单收纳时侧栏可能没打开，目录写入需要页面环境。v1 让侧栏打开后再冲刷队列；spike 阶段再验证 offscreen document 是否可稳定完成写入，作为优化项。
- 目录内容（建议）：

~~~text
<用户选择的目录>/
  bookmarks.json
  bookmarks.backup.json
  icons/
    <iconId>.webp
~~~

<code>bookmarks.json</code> 示例：

~~~json
{
  "schema": 1,
  "app": "i-will-read",
  "updatedAt": "2026-12-18T01:30:00.000Z",
  "items": [
    {
      "id": "it_01J...",
      "title": "设计 Tokens 落地实践：从变量到主题",
      "url": "https://www.figma.com/blog/design-tokens-in-2026/",
      "icon": "icons/a1b2c3.webp",
      "tags": ["设计", "稍后读"],
      "note": "重点看第 3 节。",
      "createdAt": "2026-12-10T09:12:00.000Z",
      "updatedAt": "2026-12-10T09:12:00.000Z"
    }
  ]
}
~~~

- 数组顺序就是手动排序顺序；导入时重新生成内部排序键。
- 标签直接存显示名称，可读、可迁移；标签颜色按名称派生。重命名标签时批量改条目里的字符串即可。
- **首次连接已有数据的目录**：检测到 <code>bookmarks.json</code> 时不能直接覆盖，给“合并导入 / 用目录覆盖本地 / 用本地覆盖目录 / 取消”。合并按 URL 键，标签取并集，备注冲突时保留本地并提示。之后为单向镜像；外部直接改文件不会自动回流，需要用户显式点“从目录导入”。
- **写入非原子性**：File System Access API 没有通用 rename。写入前把上一份有效内容复制成 <code>bookmarks.backup.json</code>，先写新图标文件，再写主 JSON；导入时主文件解析失败就回退备份。原型不涉及这一步，但实现时不要省略。
- 数据安全：<code>bookmarks.json</code> 是明文，目录若被网盘同步或共享，备注也会一起离开本机。UI 里要提示；是否提供“加密备份”可以放到后续版本。

**如果在扩展页面里 File System Access API 走不通**（需要 spike 验证，见第 6 节），按顺序回退：

1. 导出备份 ZIP（JSON + icons）到下载目录。<code>showSaveFilePicker</code> 或 <code>downloads</code> 都可以，不满足“自动写用户指定目录”，但至少可备份、可迁移。
2. 如果“后台静默写任意指定目录”是硬需求，引入 Native Messaging 宿主。这项要单独评估安装器、签名、升级和权限。

### 2.2 标签栏方向：自动识别做不到

扩展 API 只能拿到页签列表和索引，不暴露标签栏在顶部还是侧边。Edge 的垂直标签栏也没有可供普通扩展读取的方向信息。因此：

- 设置里提供「顶部 / 侧边」开关；切换时用 <code>chrome.contextMenus.update</code> 更新菜单标题。原型里的分段开关模拟这个设置。
- 菜单项保持三个收纳动作，文案随方向变成「收纳右侧全部页签 / 收纳左侧全部页签」或「收纳下方全部页签 / 收纳上方全部页签」。
- 如果不想让用户配置，替代方案是方向中立文案：「收纳此页签之后全部页签 / 之前全部页签」。语义不依赖标签栏方向，但不如左右/上下直观。
- 需要在真实 Edge 垂直标签栏上验证：在垂直标签上右键时扩展的 tab context menu 是否正常出现。

### 2.3 作用范围与“被右键的页签”

- **“全部”默认等于当前窗口**，菜单文案建议直接写成「收纳本窗口全部页签」，避免用户误以为会关闭其他窗口。若你需要浏览器所有窗口一起收，应作为单独命令/设置，不要默认扩大。
- 「右侧/左侧」由被右键页签在当前窗口页签数组中的索引决定，**不包含该页签本身**。收纳操作后，被右键的页签保持打开并成为当前页签。这样操作位置可预期；如果你希望“连当前页签一起收”，点「全部」更合适，或者另加「收纳此页签及右侧」。
- **顺序**：先抓取页签快照（id、url、title、favicon、index、pinned），再写入存储，写入成功后才关闭选中的页签。关闭用页签 id 而不是索引，避免关闭过程中索引漂移。
- **固定页签**默认跳过（原生菜单无法逐项说明，写在设置和结果提示里）。全部收纳时被跳过的固定页签留在原位，然后追加一个新标签页。严格“只留新标签页”需要关闭保护开关。
- **关闭失败**：某个页签关闭失败时不回滚已经保存的收藏，因为收藏本身已成功；在结果提示里报告“已收纳 N，M 个页签未能关闭”。下次可以再收。
- **不支持收纳的页面**：只收纳 http/https。<code>chrome://</code>、<code>chrome-extension://</code>、<code>devtools://</code>、<code>view-source:</code>、<code>data:</code> 等内部页面跳过并计数；<code>file://</code> 默认也不收，若以后要支持需要额外的主机权限和用户授权。正在播放音频的页签可作为第二个保护项（默认关闭），原型没有放出这个开关。
- **无痕窗口不参与**收集和重放；多账号/多 Profile 的数据天然隔离。

### 2.4 URL 去重：保守规则

- 去重键使用统一的 <code>urlKey</code>：用 <code>new URL()</code> 解析，协议和主机由解析器统一小写，去掉默认端口，保留 path、query 和 hash。**不默认去掉 hash，也不默认去 UTM 等跟踪参数。** hash 可能是 SPA 路由，去掉会把不同页面误判成同一个；跟踪参数是否清理应作为单独的“清理链接”动作，而不是去重副作用。根路径的末尾斜杠由 URL 解析器统一。
- 同一批次内多个页签指向同一 URL 时只新建一条，其余计为“已存在”；这些页签都会关闭。
- 已存在时不覆盖用户的标题/标签/备注/顺序：重复收纳只计为“已存在”。原标题为空、图标缺失时只补空字段。名称需要改就手动编辑。
- 后续可能出现重定向导致 URL 变化（登录、短链、跨域跳转）。当前方案按保存的 URL 判断是否已打开，因此打开后跳到新地址时，下次可能再次重放。v1 接受这个限制；之后可以记录一次实际落地 URL（在用户同意/可配置的前提下）。
- “已打开”的判定与去重共用同一 <code>urlKey</code>，覆盖所有普通窗口；查询 tabs 时只取当前 Profile 的非无痕窗口。

### 2.5 一键重放

- 点击重放时对**当前筛选结果**取快照：按列表当前手动顺序保存 URL。查询所有普通窗口，已打开的直接跳过，只把未打开的作为计划。
- 确认面板显示两组数字：将打开 N 个、已打开跳过 M 个。默认后台打开（<code>active: false</code>），避免连续弹到前台打断用户。这个确认不是多余步骤：一次打开几十个页签前，用户需要看到 N/M，且能在同一个面板切换后台/前台。原型采用这个交互；如果你希望严格一次点击不确认，可以在设置里提供“超过 10 个才确认”。
- 追加到当前焦点的普通窗口末尾，保持列表顺序；逐个 <code>tabs.create</code> 以保证顺序。没有普通窗口时才创建新窗口。若计划里包含大量页签，显示进度并允许取消剩余项（原型未做进度，因为即时完成）。
- 重放前会再次检查已打开集合，防止面板打开期间用户又手动打开了某个链接。若全部已打开，按钮置灰并解释原因。
- 条目左侧打开按钮：若已打开，则激活其页签并聚焦所在窗口；若多个窗口都有，优先最近访问（<code>lastAccessed</code>）的那个页签，或优先当前窗口的页签。没有打开则新建页签并激活。这个规则需要定一下。

### 2.6 搜索、标签和排序

- 搜索字段仅限标题、URL、备注；按空白拆词，全部命中才显示（AND）。中文没有词间空格时按子串匹配。输入法组合期间不触发过滤，避免拼音阶段列表抖动。
- 标签可以多选，多选按**同时包含**（AND）筛。标签 chip 上的数量随搜索和其他已选标签动态计算。原型按这个规则实现；如果实际使用中你更常“任选其一”，可改成 OR 或加切换。
- 拖拽排序只在没有搜索词、没有标签筛选时可用；有筛选时手柄变灰并提示“清除筛选后可排序”。原因是筛选隐藏了部分条目，拖拽后它们在完整列表里的落点难以预测。如果你更希望筛选时也能拖，可以按“目标在可见列表中的位置”在原数组中插值，但要接受隐藏条目的相对位置跟着变化。
- 原型用数组顺序模拟；正式实现用分数索引（每项一个可比较的 sortKey），拖拽时只改被移动项的键，避免每次全量重写。新收藏放在最前面，重复收藏保持原位置。
- 备注卡片：鼠标停留约 380ms 后显示，移开后留 140ms 缓冲，鼠标移到卡片上不会消失；卡片出现在侧栏左侧，不遮挡正在浏览的列表。键盘聚焦条目时、或者点击备注入口时也能看到备注；触屏没有 hover，点击备注标记直接进入编辑。尺寸变化和滚动会关闭卡片。
- 所有用户输入（标题、备注、标签、URL）在渲染时按文本转义，不把 note 当 HTML 注入，避免 XSS。

---

## 3. 总体架构

~~~mermaid
flowchart LR
  CM["标签页右键菜单<br/>contextMenus"] --> SW["Service Worker<br/>收纳编排 / 去重"]
  SW --> TABS["tabs / windows API"]
  SW --> CORE["Core<br/>URL 键 / 筛选 / 重放计划"]
  CORE --> DB[("IndexedDB<br/>items · icons · kv")]
  SP["Side Panel<br/>React 界面"] --> CORE
  SP --> DB
  SP --> OPEN["打开 / 重放服务"]
  OPEN --> TABS
  SP --> MIRROR["目录镜像适配器<br/>File System Access"]
  MIRROR --> DIR[("用户选择的本地目录<br/>bookmarks.json + icons/")]
  SW -. "runtime 消息 / 版本号" .-> SP
~~~

**模块职责：**

| 模块 | 职责 |
|---|---|
| Service Worker | 注册和更新右键菜单；处理收纳菜单点击；抓取页签快照；事务写库；关闭页签或打开新标签页；广播版本变化；更新工具栏 badge |
| Side Panel | 搜索、标签筛选、拖拽、编辑、打开/跳转、重放确认、设置、目录连接和同步状态。所有界面都在这里，不额外做 popup |
| Core | 无浏览器依赖的纯函数：URL 规范化、去重合并、范围选择（all/after/before）、重放计划、搜索/标签过滤、排序键。这些是单元测试重点 |
| Storage | IndexedDB（Dexie 或 idb）；目录句柄和镜像状态也放 IDB；图标 Blob |
| Mirror | 目录句柄权限检查、目录初始化、JSON/图标写入、备份和导入合并；只在侧栏页面里运行 |
| Background Icons | 用 <code>favicon</code> 权限从 <code>chrome-extension://&lt;id&gt;/_favicon/?pageUrl=...&amp;size=32</code> 取图标，存为 Blob 并转成小尺寸 WebP/PNG；失败用首字母色块。**不请求第三方 favicon 服务，也不直接加载 tab.favIconUrl 的远程地址**，减少跟踪和离线失效 |

**建议技术栈：**

- WXT + TypeScript + React + Vite：WXT 对 MV3、side panel、content script 的入口和 HMR 比较省心；纯 Vite + CRXJS 也可。
- 状态本地化：侧栏数据量不大，MVP 不需要全局状态库；列表很大时用虚拟列表。
- 拖拽：优先 pointer events 自己实现（和原型一致，可控、触控板体验好）；若引入 dnd-kit，要补键盘排序。
- 样式：CSS 变量 + 原生 CSS / CSS Modules；原型里的设计 token 可直接迁移。
- 测试：Vitest 测 Core/Storage；Playwright 加载 unpacked extension 测侧栏和标签操作；原生右键菜单、目录选择器需要手动清单补测。

**Manifest 关键声明：**

~~~json
{
  "manifest_version": 3,
  "name": "I Will Read",
  "minimum_chrome_version": "150",
  "permissions": [
    "sidePanel",
    "contextMenus",
    "tabs",
    "storage",
    "unlimitedStorage",
    "favicon"
  ],
  "action": { "default_title": "打开 I Will Read" },
  "side_panel": { "default_path": "sidepanel.html" },
  "background": { "service_worker": "assets/background.js", "type": "module" }
}
~~~

- 标签栏上的扩展右键菜单（contexts: ['tab']）从 Chrome 150 起才支持，因此 minimum_chrome_version 设为 150。sidePanel API 本身在 116+ 可用，但无法在更早版本的标签栏上显示本方案的收纳菜单。Edge 对应 Chromium 150+。Firefox 的 sidebar_action 和 File System Access 行为不同，v1 不覆盖。
- **不需要 <code>&lt;all_urls&gt;</code> 主机权限**：<code>tabs</code> 权限足以读取页签的 URL、标题和固定状态；图标通过单独的 <code>favicon</code> 权限调用浏览器本地 <code>_favicon</code> 接口获取。这样隐私提示比申请全部网站访问权限更轻，也更容易过商店审核。代价是安装时会提示“读取浏览历史记录”，要写清楚用途。
- <code>storage</code> 用于设置等小数据；业务数据和图标在 IndexedDB。<code>unlimitedStorage</code> 避免大量图标/备注触顶；侧栏启动时可尝试 <code>navigator.storage.persist()</code>。
- 目录写入若最终换成 downloads 方案，先读取再按需申请 <code>downloads</code>；Native Messaging 还要 <code>nativeMessaging</code> 和宿主清单。

**收纳时序（Service Worker）：**

1. 用户点击菜单项，事件携带被右键页签的 <code>windowId / tab.id / index</code>。若浏览器给的 index 不可靠，用快照里的 tabs 数组重新定位。
2. <code>tabs.query({ windowId })</code> 取快照；按范围（全部 / 之后 / 之前）、固定页签保护、URL 协议过滤出选区，记录被跳过数量。
3. 构造条目，按 <code>urlKey</code> 查已有项；在**一个 IDB 读写事务**里插入缺失项（<code>by-url</code> 唯一索引兜底并发），生成排序键；已存在项只补空字段。
4. 事务提交后关闭选中的页签：partial 用 <code>tabs.remove(ids)</code>，激活被右键页签；all 先 <code>tabs.create({ windowId, active: true })</code> 再 <code>tabs.remove(ids)</code>，激活新标签页。
5. 发送 <code>{ type: 'library-changed', revision }</code> 给所有扩展页面；设置 action badge 显示新增数量，用户打开侧栏后清除。
6. 侧栏若打开则重读并刷新；目录镜像如果已连接且在页面里可用，按队列防抖写入。

如果写入事务失败或磁盘配额不足，直接中止，不关闭页签，并提示失败原因；不要先关再存。

**打开/重放时序（Side Panel）：**

- 打开单项：先在所有普通窗口的 tabs 里按 <code>urlKey</code> 查找；命中就 <code>tabs.update(id, { active: true })</code> + <code>windows.update(windowId, { focused: true })</code>；未命中就 <code>tabs.create({ url, active: true })</code>。
- 重放：用当前过滤结果生成计划；确认后逐个创建；进度做在侧栏底部，不阻塞其他操作。本地目录和收藏数据都不参与重放过程，因此重放不受目录授权状态影响。

---

## 4. 数据模型

~~~ts
type Layout = 'horizontal' | 'vertical';

interface Item {
  id: string;
  url: string;
  urlKey: string;      // 唯一
  title: string;
  iconId: string | null;
  tags: string[];      // 显示名称；大小写不敏感去重
  note: string;
  sortKey: string;     // 分数索引
  createdAt: number;
  updatedAt: number;
}

interface Settings {
  layout: Layout;
  skipPinned: boolean;
  replayInBackground: boolean;
  includeAudible?: boolean; // 后续
}

interface MirrorState {
  connected: boolean;
  folderName: string;
  pendingCount: number;
  lastSyncedAt: number | null;
  lastError: string | null;
}
~~~

**IndexedDB stores（建议）：**

| store | key | 索引/内容 |
|---|---|---|
| items | id | <code>by-url</code>（唯一，urlKey）、<code>by-sort</code>（sortKey）；业务主体 |
| icons | iconId | Blob、mime、尺寸；按内容哈希去重 |
| kv | key | settings；directoryHandle；mirrorState；schemaVersion；migration 标记 |

- 目录句柄能存 IDB 但不能进 chrome.storage，因此统一放 kv。
- 图标存 Blob，不存 base64 字符串，避免把数据库撑大；每个图标限 32px，转 WebP 有损/无损按体积取舍。
- 标签没有单独的表；颜色由名称哈希生成。这样可以接受“标签名改了，颜色可能变”的代价，换取目录 JSON 的可读性。
- 分数索引用成熟的 fractional-indexing 方案生成；导出 JSON 时不带 sortKey，数组顺序即顺序，导入时按顺序重建键。这样目录文件更干净，也便于其他脚本读取。
- 导入迁移：schemaVersion 递增；迁移前把旧版本数据导出到目录备份或 IDB migration backup。

---

## 5. 原型说明

打开 [prototype/index.html](../prototype/index.html)，不需要服务器、网络或安装。顶部是原型控制条，可切换标签栏方向；右上角「重置演示」恢复初始数据。所有“目录”“网页内容”都是演示用占位。

**原型里可实际操作：**

- 在任意页签上右键：三个收纳项 + “收藏此页签（不关闭）”；顶部/侧边标签栏切换后，菜单文案在“右侧/左侧”和“下方/上方”之间切换；新建标签页的“收藏”项会禁用。
- “收纳本窗口全部页签”会跳过固定页签（可在设置里关闭），其余页签按 URL 去重后关闭，最后新开一个标签页。左/右收纳按页签索引取范围，不包含被右键页签，收纳后被右键页签成为当前页签。所有收纳都有结果提示，并标出新增/已存在/跳过。
- 侧栏顶部“收纳”图标等同于收纳本窗口全部页签；设置里可以关闭固定页签保护。
- 搜索标题/URL/备注；按标签筛选，多选为同时包含；侧栏头部、标签 chip 和底部重放按钮的数量会实时联动。
- 没有搜索/标签筛选时，可以按住条目右侧的六点手柄拖拽排序；筛选时手柄变灰。
- 点击条目左侧的站点图标：未打开就新建一个页签，已打开则跳转到已有页签。绿色小圆点表示该收藏当前已有页签。
- 悬停带“备注”的条目显示备注卡片（键盘聚焦也能显示），卡片上可直接进入编辑。
- 编辑条目名称、备注、标签（点击已有标签或输入新标签，回车添加）；删除需要二次确认。
- 点击底部“重放 N 个页签”：确认面板显示将打开/将跳过的数量，可切换前台或后台打开；已打开的全部跳过；重放后按钮变为“全部已打开”。
- 设置面板：目录信息、更换目录/立即同步（原型只提示，不真实操作）、标签栏方向、跳过固定页签、隐私说明。

**原型没有实现、但正式版应考虑的：**

目录选择和真实磁盘写入、导入/合并、图标抓取、多窗口、撤销刚关闭的页签、标签重命名/删除、全局快捷键、批量选择和批量标签、重放进度与取消、Firefox 兼容、账号/多设备同步（不在 v1 范围）。完整列表见第 8 节。

**原型中的模拟与正式实现的对应关系：**

| 原型里看到的 | 正式实现里对应 |
|---|---|
| 顶部两个“标签栏方向”按钮 | 设置项 + 更新 contextMenus 标题；需要在真实浏览器切换方向测试 |
| 右键菜单是原型自绘的 | chrome.contextMenus.create，contexts 为 tab；样式、位置由浏览器决定，扩展无法改菜单样式和加图标 |
| 橙色 F / MDN 字母色块 | 真实 favicon（后台通过 _favicon 接口抓取），失败才退回字母色块 |
| 点击打开/重放，页签立刻出现 | tabs.create / tabs.update / windows.update；异步、可能失败；重放需要进度与失败回报 |
| “本机目录 · 已同步” | 目录句柄连接状态 + 待同步数量 + 重连按钮；不是永久保证 |
| 浏览器页签、网页内容 | 仅演示，不是真实 Chrome UI |

---

## 6. 上线前必须验证的高风险点

按优先级从高到低，建议先做一个 1 天左右的 spike，验证不过就及时切换方案：

| 风险点 | 验证内容 | 备用方案 |
|---|---|---|
| 扩展页里的 File System Access | 在侧栏里能弹目录选择器；句柄存 IDB 后，重启扩展/浏览器仍能 queryPermission；需要时用户点击能 requestPermission；Edge 同样可用 | 导出 ZIP 到下载目录；或 Native Messaging |
| 目录写入时机 | 侧栏关闭时由右键收纳触发的写入如何补；offscreen document 能否使用句柄；并发写入/文件被外部占用时如何处理 | v1 只做侧栏打开时写入 + 待同步提示 |
| 右键菜单页面上下文 | Chrome 和 Edge（包括 Edge 垂直标签栏）里 <code>contexts: ['tab']</code> 的菜单都出现；菜单标题更新即时生效 | 退化为方向中立的“之后/之前”文案，或扩展内按钮 |
| favicon 获取 | Service Worker 里 fetch <code>/_favicon/?pageUrl=...</code> 能拿到图标；无图标/跨域页面时的结果 | 首字母色块，不请求外部服务；后续可加手动上传图标 |
| 页签属性完整性 | 被丢弃(unloaded)页签的 title/url/favIcon 是否完整；<code>tabs.remove</code> 批量关闭失败时的返回 | 标题回退域名；失败页签保持并报告 |
| 大量页签场景 | 一次重放 50–200 个项目时的耗时、内存和顺序；一次收纳 100 个页签时的事务和关闭耗时 | 确认门槛、顺序创建、进度与取消、虚拟列表 |
| MV3 Service Worker 休眠 | 右键事件能否唤醒并完成整个收纳；广播消息丢失时侧栏如何发现更新 | 所有状态先写 IDB；侧栏以 IDB 为准，不依赖内存事件 |
| 商店审核 | <code>tabs</code> 权限的用途说明；无主机权限、无远端请求；目录写入的隐私披露 | 准备权限说明和演示视频 |

**测试分层建议：**

- 单元测试：URL 规范化（hash、query、端口、根斜杠、协议过滤）、范围选择（all/after/before + 固定页签 + 非法页面）、同批次去重、重放计划（多窗口、已打开、跳转）、筛选（关键词分词、标签 AND、动态计数）、排序（分数键、拖拽结果）。
- 集成测试：fake-indexeddb 驱动 Storage；mock chrome API 或 Playwright + 真实扩展。
- 手动测试清单：原生右键菜单位置与文案、目录选择/重启授权、真实页签关闭、已打开跳转的窗口聚焦、Chrome/Edge 两个浏览器、重放大批量、权限拒绝、离线。
- 原型层面已用一组自动化流程验证（初始化、三种收纳、固定页签保护、重放、筛选、编辑、删除、拖拽、设置切换）；正式实现的测试范围会更大。

---

## 7. 建议的开发顺序

1. **Spike**：目录 API、句柄权限、右键菜单、favicon 抓取、侧栏打开方式。把不确定项先变成确定项。
2. **数据内核**：URL 键、IDB schema、去重事务、Core 纯函数、单元测试；随后接目录镜像与导入合并。
3. **收纳闭环**：右键菜单、选区规则、去重、图标、关闭/开新标签页、badge/提示、跨页面刷新。
4. **侧栏整理**：列表、搜索、标签筛选、编辑面板、hover 备注、拖拽排序、打开/跳转。做 1000 条规模的性能验证。
5. **重放与打磨**：确认面板、后台/前台、进度取消、空状态、目录未连接状态、键盘可达性。
6. **发布准备**：Chrome Web Store 素材、隐私说明、手动回归清单、导入导出说明。

目录结构可按职责切，不强制：

~~~text
entrypoints/
  background.ts          # contextMenus、tab 操作、收纳编排
  sidepanel/             # 侧栏入口与界面
core/
  url.ts  scope.ts  filters.ts  replay.ts  sort.ts
storage/
  db.ts  settings.ts  mirror.ts
ui/                      # 组件与样式
tests/
~~~

---

## 8. 需要你拍板的问题

以下默认建议均已采纳并落地；扩展最初定名为 **i-will-read I Will Read**，第三轮迭代后浏览器显示名称改为 **I Will Read**（项目与存储标识仍为 i-will-read）。本节保留为决策记录：

| # | 问题 | 选项 | 我的建议 |
|---|---|---|---|
| 1 | 指定目录的角色 | A. 浏览器内主库 + 目录镜像；B. 目录即唯一主库；C. 额外安装 Native Messaging | **A**；目录是完整备份，不因一次权限没恢复就不可用 |
| 2 | 右键「收纳全部」的范围 | 当前窗口 / 浏览器所有窗口 | **当前窗口**，菜单文案写“本窗口”；所有窗口另做命令 |
| 3 | 固定页签 | 默认跳过 / 默认也收纳并关闭 | **默认跳过**；想严格只留新标签页就在设置里关掉保护 |
| 4 | 左右/上下是否包含被右键页签 | 不包含 / 包含 | **不包含**；完成后让被右键页签成为当前页签 |
| 5 | URL 身份规则 | 保留 hash 和跟踪参数 / 去掉 hash / 去掉跟踪参数 | **保留 hash；跟踪参数默认不动**，清理链接做成单独动作 |
| 6 | 多标签筛选与拖拽 | 多选 AND 或 OR；筛选时是否允许拖拽 | **多选 AND；筛选时禁用拖拽**并解释原因 |
| 7 | 重放确认与打开方式 | 直接打开 / 先确认；前台 / 后台；当前窗口 / 新窗口 | **先确认（显示 N/M）；默认后台；当前窗口**。数量很大时给进度和取消 |
| 8 | 是否加入“只收藏不关闭”和收纳撤销 | 只要最初的功能 / 加轻量增强 | **加**：页签右键「收藏此页签（不关闭）」和关闭后短时间内的「撤销关闭」已实现（重新打开刚关闭的页签，不撤销已保存的收藏）；侧栏“收纳当前页”未做 |
| 9 | 目录首次已有数据时 | 自动覆盖 / 让用户选合并或覆盖 | **必须让用户选**；默认建议合并，按 URL 去重，标签取并集 |
| 10 | 名称和视觉 | 保留旧工作名 / 换名 | 已确定：侧边栏主品牌显示 “I Will Read”，副标题显示 “i-will-read”；浏览器显示名称（含侧边栏顶部标题）第三轮改为 “I Will Read”，项目标识仍为 i-will-read |

以上十项均已确认并落地；具体的落地差异、验证结果和保留限制见第 9 节与 [README](../README.md)。

---

## 9. 实施记录（2026-12-19）

扩展已按上面的方案实现为 Vite + React + TypeScript 的 Manifest V3 扩展，构建产物在 dist/，可直接加载。使用说明、权限说明、完整测试命令和手动验收清单见 [README](../README.md)。本节记录与设计稿的差异、验证结果和保留的限制。

### 9.1 与设计稿的差异 / 落地取舍

- **脚手架**：采用 Vite 6 + React 18 + TypeScript 直接构建，没有引入 WXT/CRXJS；sidepanel.html 与 assets/background.js（ES module）由 Vite 输出，public/manifest.json 静态拷贝。没有单独的 popup。
- **存储**：使用 idb 封装 IndexedDB；settings 放 chrome.storage.local，items / icons / kv 放 IndexedDB（目录句柄也在 kv）。图标存原始 Blob 与 mime，不做 WebP 强制转码；写入目录时按 mime 选择 png / webp / jpg / svg / ico / gif 扩展名。
- **目录镜像只由侧边栏页面写入**：Service Worker 在右键收纳时写 IndexedDB 并累加 mirrorPending；如果侧边栏没打开，不会在后台写目录。侧边栏打开（或收到收纳完成通知）后，如果目录句柄存在且权限为 granted，会自动把最新快照写入目录。浏览器重启后需要重新确认权限时，设置里提供“重新连接并同步”。
- **右键菜单**：使用 Chrome 150+ 的 contexts: ['tab']，已确认可以创建 tab 上下文菜单。切换标签栏方向时整个菜单重建，标题在“右侧/左侧”与“下方/上方”之间切换。四个菜单项之外还有一个分隔符。
- **“全部”收纳与内部页面**：除了跳过固定页签（可由设置关闭）和无法收藏的 chrome:// / 扩展页面，还会把窗口里原有的空白新标签页（chrome://newtab 等，非固定）一起替换掉，保证最后只有一个新标签页。其他内部页面（例如 chrome://settings）仍保持打开。空白页不进入收藏库，也不计入“已收纳 N 个页签”，也不会作为撤销关闭的对象。
- **打开/跳转**：侧边栏用 tabs.query({}) 在所有普通窗口内按 urlKey 找已打开页签；匹配多个时优先当前窗口，其次最近访问（lastAccessed）。条目上的绿色圆点来自对 tabs 创建/移除/URL 更新事件的订阅。
- **重放**：确认面板显示“将打开 / 已打开跳过”数量，默认后台打开（可在面板或设置里切换）；在侧边栏内顺序 tabs.create，显示进度和最近打开标题，可取消剩余。重放由侧边栏执行，关闭侧边栏会中断剩余页签；进度界面中已提示这一点。重放前会重新查询所有窗口，不只依赖界面缓存的已打开集合。
- **撤销关闭**：收纳完成后，侧边栏提示条上提供“撤销关闭”，调用后台重新创建刚刚关闭的页签（异步、active: false，保留固定状态）；只恢复页签，不回滚收藏库，也不关闭“收纳全部”新开的标签页。提示条约 6.5 秒后消失；右键收纳时侧边栏如果没打开，则没有这次撤销入口。
- **悬停备注卡片**：真实侧边栏是窄视口，卡片不能再像原型那样悬浮到侧栏左侧的网页区域。实现改为在侧边栏视口内、贴近悬停行展示：优先显示在行下方，空间不够时翻到上方，并在视口内夹紧；用户可把鼠标移入卡片点击“编辑”。悬停约 380ms 后出现，滚动、窗口尺寸变化或打开面板时隐藏。
- **备注卡片入口**：带备注的条目显示“备注”标记，点击该标记或悬停卡片的“编辑”都进入编辑面板；触屏没有 hover 时可直接点击“备注”或 ⋯。
- **编辑面板标签输入**：输入重复标签时提示“这个标签已经添加过了”并清空输入框；保存时如果输入框里残留的是已存在的标签，会忽略它而不是阻塞保存。标题为空时阻止保存。删除使用“点两次确认”的形式。
- **拖拽排序**：采用原生 HTML5 拖拽（仅六点手柄 draggable），避免整行被误拖；同时提供 Alt + ↑/↓ 键盘排序。筛选状态下禁用拖拽并提示“清除筛选后可排序”。
- **目录合并**：导入时目录条目都获得新的本地 id 和图标 id；合并保留本地顺序、把仅在目录中存在的条目追加到末尾，冲突时本地非空标题/备注优先、标签取并集、本地图标优先；随后将合并结果写回目录。以目录数据替换本地时会清空旧条目和图标并重置待同步计数。
- **备份**：写目录时先写缺失的图标文件，再把上一份可解析的 bookmarks.json 复制为 bookmarks.backup.json，最后覆盖主文件；上一份已经损坏时不会把它当备份覆盖掉。
- **favicon**：Service Worker 通过 _favicon/?pageUrl=...&size=32 抓取，限制 3 秒超时、并发 6，失败则 iconId = null、界面回退首字母色块。没有请求任何第三方 favicon 服务。
- **工具栏 badge**：收纳有新增时显示新增数量，失败显示 !；侧边栏加载或收到收纳完成事件后清除。
- **原型**：prototype/ 保留为第一阶段的交互原型，已同步更名为 I Will Read，但不代表最终扩展的全部实现（例如真实侧边栏的备注卡位置与原型不同）。

### 9.2 验证结果

运行环境为 Chromium 160（Playwright 1.66），结果记录于 2026-12-19：

| 测试 | 结果 | 覆盖 |
|---|---|---|
| 单元测试 npm test | 63 / 63 通过 | core 纯逻辑 38 项；storage 与 mirror 文件格式 25 项 |
| 扩展主流程 E2E tests/e2e/extension-flow.cjs | 106 项检查全部通过 | 真实标签页收纳（之后/之前/全部）、去重、固定页签、关闭并激活目标、全部收纳替换旧空白页、撤销关闭、图标抓取与渲染、编辑/标签/备注/删除、悬停备注卡、搜索、标签 AND 与动态计数、拖拽与键盘排序、打开/跳转、后台/前台重放、跳过已打开、设置持久化、菜单创建与标题重建、目录镜像（OPFS 真实句柄）写入/备份/编辑后同步、320px 窄面板、快捷键 |
| 重放进度与取消 E2E tests/e2e/replay-cancel.cjs | 8 项检查全部通过 | 24 项重放的进度视图、取消剩余、已打开数量与页签数一致、无页面错误 |
| 类型检查 / 构建 | 通过 | tsc --noEmit、vite build |

**无头环境下没有自动化、需要真实浏览器手动验收的部分**：

- showDirectoryPicker() 的系统目录选择弹窗真实交互、真实磁盘目录的权限提示与“重启后重新连接”流程。自动测试确认了扩展页面中该 API 存在，并用 OPFS（navigator.storage.getDirectory()）生成的真实 FileSystemDirectoryHandle 存入 IndexedDB，验证了镜像写入、备份、编辑同步的完整 I/O 路径；但没有自动点击系统选择器。
- 用户在浏览器原生标签栏右键菜单上的真实点击。测试通过拦截 Service Worker 的 contextMenus.create 验证了所有菜单项创建时的 contexts: ['tab'] 以及水平/垂直标题重建；收纳逻辑通过面板发送与右键菜单相同的后台收纳入口验证。contextMenus.onClicked 的菜单 ID 分发在代码中一一对应，但无头环境无法触发原生菜单点击。
- 真实 Edge 与真实垂直标签栏上的菜单出现位置（标题与上下文已按同一 Chromium API 验证）。

### 9.3 保留的限制 / 后续方向

- 仅支持 Chrome / Edge 150+；无法支持更早版本的标签栏扩展菜单。
- 目录镜像在侧边栏打开时写入；侧边栏关闭期间的修改以 IndexedDB 为准，待同步数量会在下次面板打开时补写。浏览器重启、跨设备同步目录等场景下，目录权限可能需要用户再次确认。
- 重放由侧边栏执行；关闭侧边栏会中断剩余项。
- URL 去重保留 hash 与跟踪参数；登录/短链/跨域重定向后的最终地址与保存地址不同，不会自动判定为“已打开”。
- 重放逐项 tabs.create，没有并发窗口；大规模重放需要用户留在侧边栏。没有虚拟列表，条目很多时侧边栏性能可继续优化。
- 不包含：批量选择/批量标签、标签重命名/删除、自定义图标、Firefox/Safari、跨设备同步、加密备份、Native Messaging 静默写任意目录。
- bookmarks.json 明文保存备注，目录的共享与同步范围需要用户自己控制。

---

## 10. 后续迭代记录（2026-12-19 第二轮）

本轮按使用反馈补充了条目删除按钮、多选批量操作、收纳全部时的当前页面保留设置，并重写了“收纳全部”的收尾规则。以下内容取代第 2.3 节、第 9.1 节中与之冲突的旧描述；使用说明见 [README](../README.md)。

### 10.1 行为与实现

- **新增设置“收纳全部时保留当前页面”**（Settings.skipActiveTabForAll，默认开启）
  - 仅作用于“收纳本窗口全部页签”（scope all）；“右侧/下方、左侧/上方”收纳不受影响。
  - 保留窗口当前的 active 页签：不收纳、不关闭，也不会在清理空白新标签页时被替换（即使当前页恰好是空白新标签页）。设置关闭后，当前页与其他页签一样参与收纳。
  - 选区优先级：固定页签保护（skipPinned）→ 当前页面保留（skipActiveTabForAll）→ 非 http/https（其中空白新标签页进入 existingNewTabs 清理列表，其余内部页面计为 unsupported）→ 可收纳。因此被固定的当前页签在开启固定保护时计入“跳过固定页签”；关闭固定保护后按“保留当前页面”计数。
  - 选区结果新增 skippedActive 字段；结果提示新增“保留当前页面”。若保留当前页后没有可收纳的页签，不关闭、不新建任何页签，只提示“没有可收纳的页签（当前页面已保留）”。
- **“收纳全部”的焦点与新建规则**（取代此前总是先开新标签页的实现）
  - 关闭前先计算“关闭后仍剩下的页签”：从窗口快照中排除将被关闭的可收纳页签和待清理的原有空白新标签页，剩余集合包含保留的当前页、固定页签、其他内部页面（如 chrome://settings、about:blank）等。同时记录操作开始时的当前活动页签（currentTabId）。
  - 焦点目标由 pickFocusAfterAll(tabs, removedIds, currentTabId) 计算：**先找当前页——如果当前页仍在剩余集合中，就以当前页为目标**（即使它右侧还有其他剩余页签）；否则取剩余集合中 index 最大的页签（最右边的页签）。若剩余集合为空，返回 null，调用方先 tabs.create 一个新标签页，再关闭选中页签与原有空白新标签页，避免窗口被清空或关闭。
  - 无需新建标签页时，关闭选中页签和原有空白新标签页后，激活焦点目标并尝试聚焦该窗口。优先激活当前页；当前页不存在（被收纳/被清理/并发关闭）时激活最右剩余页签。目标页签若在并发情况下消失，则回退激活当时最后一个剩余页签；仍没有时才新建新标签页。result.openedNewTab 仅在确实新建时才是 true。
  - 该规则只作用于 scope all；“右侧/下方、左侧/上方”收纳仍按此前约定，在完成后激活被右键的那个页签。
  - 原有空白新标签页清理仍只在 scope all 且至少选中了一个可收纳页签时发生；被固定的空白页与保留的当前页不会被清理。被清理的空白页不计入 closed/closedTabs、不进入撤销，也不计为 skippedUnsupported。
- **条目删除按钮**
  - 条目右侧工具栏改为两行布局：第一行编辑（⋯）和删除（垃圾桶），第二行居中拖拽手柄。
  - 第一次点删除不删除：按钮进入红色确认状态（aria-label/title 变为“再点一次确认删除：标题”），3.2 秒内没有第二次点击则自动复位。第二次点击才删除并清理不再被引用的图标，更新镜像待同步计数，显示“已删除「标题」”提示。
  - 多选模式下不显示行内工具栏与打开按钮，避免与选择操作混淆。
- **多选模式与批量操作**
  - 列表头右侧“多选”进入多选模式；条目左侧显示复选框，点击条目任意非按钮区域或复选框切换选择；选中行高亮。
  - 列表头变为“已选 N 项 / 当前列表 M 条”，提供“全选 / 取消全选”（只作用于当前 filter 后的可见条目）和“完成”。selectedIds 在切换搜索/标签后保留；条目被删除时自动从选择集合剔除。
  - 底部操作栏替换为“重放选中 N”（N 为选中项中尚未打开的数量；全部已打开时禁用并显示“选中项已打开”）和“删除选中”。批量重放复用 ReplaySheet（mode = selected，标题“重放选中项”），沿用确认面板、后台/前台设置、进度、取消和跳过已打开；批量重放结束后自动退出多选。
  - 批量删除为两步确认：第一次点击变为红色“确认删除 N 项”，3.2 秒超时复位；第二次点击调用 deleteItems(ids) 在单个 IndexedDB 事务中删除全部选中条目，清理未引用图标，mirrorPending 按删除条数增加一次，revision + 1，随后退出多选并提示“已删除 N 条收藏”。批量重放或批量删除完成后自动退出多选；按 Esc 也可退出（搜索框内的 Esc 仍先清空/失焦搜索）。
  - 多选模式下悬停备注卡片、行内编辑、行内删除、拖拽排序均停用；筛选、标签栏和搜索仍可用于缩小/扩大选择范围。
- **存储**
  - 新增 deleteItems(ids)：单事务批量删除、清理仅被删除条目引用的图标、pending 增加删除数量、revision 自增一次；空列表或全不存在的 id 为 no-op。

### 10.2 验证与测试更新

- 单元测试 71/71 通过：core 44 项（新增当前页签跳过、空白当前页、固定当前页计数、作用域、pickRightmostRemainingTab、pickFocusAfterAll 的当前页优先/最右兜底/无剩余返回 null 等用例）；storage/mirror 27 项（新增 deleteItems 批量删除、图标清理、无操作等用例）。
- 扩展端到端：
  - extension-flow.cjs：106 项检查全部通过，已按新的“收纳全部”规则更新期望（默认保留当前页面、不新建多余新标签页、右侧/左侧与重放等其余流程不变）。
  - features-batch.cjs：39 项检查全部通过，覆盖条目删除两步确认与超时恢复、多选模式进入/行点击/复选框/全选/取消全选/完成、批量重放（选中项面板、打开 URL、退出多选、已打开标记）、批量删除两步确认（第一条不删、第二条删）、选中项全已打开时禁用重放、当前页面保留设置的默认值与开关切换、active 页不进入收藏库、保留当前页时即使右侧有 about:blank 也优先聚焦当前页且不新建、关闭保留当前页后当前页被收纳则回退聚焦最右剩余页签（about:blank）、无剩余页签才新建新标签页、清理旧空白新标签页并聚焦剩余固定页签。
  - replay-cancel.cjs：8 项检查全部通过（已适配“收纳全部”后只保留当前面板页签的测试预期）。
- 截图更新：docs/screenshots/library.png、settings.png 等已按新工具栏与新设置项重新生成，新增 docs/screenshots/multiselect.png。

### 10.3 更新后的限制

- 收纳全部后优先聚焦当前页；只有当前页已被收纳或不再存在时，才回退到最右剩余页签规则。若想收纳后严格只剩一个新标签页，需要同时关闭“保留当前页面”和“跳过固定页签”，并确保窗口中除待收纳网页外没有其他内部页面（它们不会被收藏或关闭）。
- 当前页面保留设置只影响“收纳全部”，不会影响“右侧/下方、左侧/上方”的选区（被右键页签本身始终不包含）。
- 批量重放仍由侧边栏执行，关闭侧边栏会中断剩余项；多选已选项可跨搜索/标签筛选保留，批量操作按全部已选条目执行。
- 条目删除、批量删除均为按钮二次确认（3.2 秒超时），不弹出系统对话框；不提供“撤销删除”。

---

## 11. 第三轮迭代记录（2026-12-19）

根据实际使用反馈，本轮修复/加固了“收纳全部时保留当前页面”，修改了扩展显示名称，并新增快捷键、行内编辑卡片与“无标签”互斥筛选。使用说明和当前测试数字见 [README](../README.md)；以下记录实现与取舍。

### 11.1 保留当前页面的加固

- 原实现只依赖后台 chrome.tabs.query 快照中的 tab.active 标志来跳过当前页。侧边栏顶部收纳按钮现在会先在自己的页面里查询当前窗口的活动页签，并把它的 id 作为 protectedTabId 随 collect 消息发给后台；后台在窗口快照中若能找到这个 id，就优先把它当作当前页（currentTabId），否则再回退到快照里的 active 标志。
- core 选区的 SelectTabsOptions 新增 protectedTabId：当 skipActiveTab 为 true 时，优先按它查找受保护的当前页签；找不到则回退到 active 标志。固定页签保护仍排在当前页保护之前。
- currentTabId 同时用于 collect-all 结束后的焦点计算（pickFocusAfterAll）：当前页仍在则优先聚焦当前页，当前页不存在才聚焦最右剩余页签，没有任何页签时才新建。这样即使后台的 active 标志与用户眼前页面不一致，显式传入的当前页仍会被保留并优先获得焦点。
- 右键菜单的“收纳全部”仍从窗口快照中读取当前页（菜单点击时没有面板上下文）；scope 为 after/before 的收纳行为不变，仍聚焦被右键的页签。
- 新增端到端用例：在面板页签处于后台、活动页是另一网页页签时，用 DOM 点击顶部收纳按钮，验证当前页不被收纳、不被关闭、保持活动且没有额外新建标签页，同时其他页签被收纳。

### 11.2 扩展显示名称

- Chrome 侧边栏顶部标题读取的是扩展 manifest 的 name，没有单独的侧边栏标题字段。因此将 manifest.name 从“i-will-read I Will Read”改为“I Will Read”，short_name 保持“I Will Read”；action.default_title 仍为“打开 I Will Read”。
- 项目目录名、IndexedDB 名称、存储 key、README 项目说明中的 i-will-read 标识保持不变；侧边栏主品牌仍为 I Will Read，副标题保留 i-will-read · N 条收藏 · M 个页签已打开。
- 扩展管理页和右键菜单关联的扩展显示名称也会随之变为 I Will Read。

### 11.3 快捷键（无需打开侧边栏）

- 采用 Chrome commands API（MV3 标准能力）：在 manifest.commands 中声明两个命令，均由浏览器扩展快捷键系统管理，扩展启用且浏览器窗口在前台时即可触发，不依赖侧边栏是否打开：
  - save-current-tab（收藏当前页，不关闭）：默认 Alt+Shift+S；
  - collect-all-tabs（收纳本窗口全部页签）：默认 Alt+Shift+Q。
  默认键在 Chromium 160 上实测可注册；探测时 Alt+Shift+A/C/W/D/X 等会与浏览器或其他快捷键冲突而被留空，因此选择已验证可用的 S/Q。用户机器上若发生冲突，chrome.commands.getAll 返回空 shortcut，界面会显示“未设置”。
- 后台新增 handleCommand(command)：从 chrome.windows.getLastFocused({ windowTypes: ['normal'] }) 取最近聚焦的普通窗口和窗口内的活动页签。
  - save-current-tab：对活动页签执行原有 runSaveSingleSafely（只收藏、不关闭），即使侧边栏未打开也会写入 IndexedDB 并更新工具栏角标。
  - collect-all-tabs：把活动页签作为 protectedTabId 调用 runCollectSafely(win.id, 'all', undefined, activeTab.id)，与顶部按钮/右键菜单共用选区、当前页保留、焦点与新建规则；侧边栏未打开时不会广播给不存在的面板，只更新角标与收藏库。
- 选中面板收到 collect-finished 后会刷新列表并清除角标；未打开面板时角标显示新增数量（无新增时显示 ✓，失败显示 !）。这是本轮对 finishCollection 的小调整，方便快捷键/右键收纳在面板关闭时仍有反馈。
- 设置面板新增“快捷键”区域：进入时通过 chrome.commands.getAll() 读取当前实际键，显示两条命令及“未设置”；提供“管理快捷键”按钮，通过 chrome.tabs.create 打开 chrome://extensions/shortcuts（Edge 用户代理时打开 edge://extensions/shortcuts）。若无法自动打开（例如受浏览器策略限制），显示当前 URL 让用户手动打开。
- 能力边界：浏览器未提供由扩展在侧边栏内直接重新绑定快捷键的 API，自定义只能跳到上述浏览器扩展快捷键页面完成；修改后立即生效，重启后保留。快捷键不能等同于全局系统热键，浏览器窗口不在前台时不会被触发。
- 为便于端到端验证，后台消息额外支持内部的 run-command 消息（仅内部分发到 handleCommand，不改变 chrome.commands.onCommand 的真实入口）；E2E 用它验证了收藏当前页与收纳全部的完整执行路径，并验证设置页显示了两个默认键且“管理快捷键”能打开浏览器快捷键页面。

### 11.4 行内编辑卡片

- 删除原来的底部抽屉 EditSheet；新增 InlineEditor 组件，嵌入 ItemRow 内部。ItemRow 的 DOM 结构改为 article.item 包含 div.item-row（原来的打开按钮、主体、右侧工具）和下方条件渲染的 InlineEditor。
- 交互：
  - 非多选模式下点击条目卡片任意非按钮区域（标题、链接、标签、空白）或右侧 ⋯ 编辑按钮，会展开当前条目的编辑卡片；再次点击同一卡片的头部或 ⋯ 会收起。点击打开按钮、删除按钮、拖拽手柄、备注标记等按钮不会触发展开（按钮各自处理点击）。
  - 点击备注标记、悬停备注卡片上的“编辑”也会展开同一个行内编辑卡片；一次只展开一条，切到另一条会收起旧的（未保存内容丢弃）。
  - 编辑卡片内保留原有字段与规则：名称、链接（只读）、备注、标签（回车/逗号添加、点击已有标签快速添加、重复标签提示并清空输入、最多 20 个/每个 20 字符）、删除收藏两步确认。标题自动聚焦，卡片展开后会滚动到可见位置。
  - 保存、取消、右上角收起按钮或 Esc（当没有打开的设置/重放/目录对话框/备注卡且焦点不在搜索框时）都会收起编辑卡片；进入多选、切换搜索词、切换标签/无标签筛选、清除筛选也会收起编辑卡片。
  - 行内工具栏的垃圾桶删除仍保留原有行级两步确认，与编辑卡片里的删除互不影响；删除成功或正在编辑的条目被删除时会收起对应编辑卡片。
  - 备注悬停卡在对应当前正在编辑的条目上时不再弹出，避免遮挡编辑卡片。
- 测试相应更新：extension-flow 中通过点击条目标题展开、检查 .inline-editor 可见且没有 .sheet-panel，再通过 data-action="save-edit" 保存；备注卡编辑、Esc 收起、镜像同步后的再次编辑也改为行内编辑。docs/screenshots/edit.png 已重新生成为列表内展开卡片的截图。

### 11.5 “无标签”互斥筛选

- core/filters.ts 的 filterItems 新增可选参数 untaggedOnly：为 true 时只匹配 tags 为空且命中搜索词的条目，并忽略 selectedTags；新增 countUntagged(items, query) 计算搜索过滤后的无标签条目数。
- 侧边栏新增独立状态 untaggedOnly。标签筛选行不再只在存在标签时显示：只要收藏库里有条目（items.length > 0）就常驻渲染“全部 + 无标签 + 各标签”芯片；即使当前没有任何标签或没有无标签条目，也会显示“无标签 0/N”。
- 互斥规则：
  - 点“无标签”：选中无标签，清空 selectedTags；如果此时处于编辑状态则收起编辑。
  - 点任意标签或“全部”：取消 untaggedOnly，再按原有逻辑切换/清空标签。
  - 已选中“无标签”时再点一次“无标签”：取消无标签筛选并回到全部（不筛选）。
  - 选中标签后再点“无标签”：清空标签，只保留无标签筛选。
- 计数与派生：无标签芯片数量用 countUntagged(items, query)，只随搜索词变化；普通标签芯片计数仍由 computeTagCounts(items, query, visibleSelectedTags) 计算，和无标签筛选互斥（作为替代方案），因此无标签模式下普通标签芯片的计数仍反映“如果改成标签筛选会有多少条”。hasFilter 与 canDrag 将 untaggedOnly 视为筛选状态：无标签筛选下禁用拖拽并显示提示。
- 空列表时清除筛选仍会同时清除 query、selectedTags 与 untaggedOnly。搜索、标签、无标签三者的组合不会同时应用：输入搜索词时保留当前标签或无标签模式（无标签计数随搜索更新）。
- E2E 覆盖：无标签芯片常驻及计数、点击后只显示无标签条目且其他标签与全部不被选中、点标签会取消无标签、再点无标签清空标签、点全部清除无标签；docs/screenshots/library.png 与多选/窄屏截图已重新生成，demo 数据保留了一条无标签收藏用于展示。

### 11.6 当前测试结果

- 单元测试 73/73 通过：core 46 项（新增 protectedTabId 显式当前页保护、无标签筛选与计数用例）；storage/mirror 27 项。
- 扩展端到端全部通过（Chromium 160）：
  - extension-flow.cjs：114 项检查（新增 manifest 显示名称、快捷键注册、点击卡片展开行内编辑、无标签互斥筛选等检查）；
  - features-batch.cjs：51 项检查（新增顶部收纳按钮保护后台面板下当前页、快捷键设置区与“管理快捷键”、后台快捷键命令处理等检查）；
  - replay-cancel.cjs：8 项检查。
  - 合计 173 项端到端检查，全部通过，无页面错误。
- 文档截图已更新：library.png（含“无标签”芯片）、edit.png（行内编辑）、settings.png、multiselect.png、library-narrow.png 等，并新增 shortcuts.png。

### 11.7 本轮后的限制与说明

- 标签筛选行只在收藏库非空时显示；空库时不渲染筛选行（无内容可筛）。
- 行内编辑同一时间只能展开一条，切换条目或筛选会丢弃未保存草稿；没有自动保存或多条同时编辑。
- 快捷键只能在浏览器扩展快捷键页面里自定义，扩展无法在侧边栏中直接重绑；快捷键只在浏览器窗口于前台时生效，默认键冲突时会被浏览器留空。
- 快捷键的后台执行在侧边栏关闭时只通过工具栏角标反馈新增数量（或 ✓ / !）；需要查看明细或撤销关闭时仍需打开侧边栏。

---

## 12. 第四轮迭代记录（2026-12-19）：域名筛选下拉

本轮在搜索框下方新增了自动识别收藏链接域名的下拉筛选项。使用说明见 [README](../README.md)。

### 12.1 目标与归一化

- 搜索框下方新增一行“域名”原生 select 下拉（id 为 domainFilter），当收藏库非空时显示；选项始终包含收藏库中所有链接出现过的域名，即使当前搜索/标签筛选下其匹配数量为 0。
- 域名从已收藏链接的 URL 自动提取，复用并加强 core/url.ts 的 domainOf：取 URL.hostname、转小写、去掉开头 www.、去掉结尾点；非 http(s) 或解析失败返回空字符串（理论上收藏库只含可收藏 URL，空域名不生成选项）。
- 归并粒度是 hostname，不按可注册域名归并：www.example.com 与 example.com 合并为 example.com，但 m.example.com 与 example.com 是两个选项；端口和路径不参与，localhost:3000 与 localhost:8080 都归为 localhost。
- 域名选项排序采用 localeCompare 字母序；“全部域名”固定放在第一项。显示格式为“全部域名（N）”“github.com（N）”，N 为当前搜索、标签或无标签筛选下的匹配数量（不包含“已选域名”自身，便于比较不同域名）。
- 收藏库为空时整个域名筛选行隐藏；收藏库中的某个域名最后一条收藏被删除/清空时，若当前选中的正是该域名，useEffect 会把 selectedDomain 重置为空（回到全部域名）。

### 12.2 过滤语义与计数

- core/filters.ts 新增 matchesDomain、collectDomains、computeDomainCounts：
  - filterItems(items, query, selectedTags, untaggedOnly = false, domain = '')：在搜索和标签/无标签条件都满足后，再要求 domainOf(item.url) === domain（domain 为空表示不限制）。即域名筛选与搜索、标签 AND、无标签模式都是 AND 关系；无标签仍与普通标签互斥，但可以与域名筛选叠加。
  - computeTagCounts(items, query, selectedTags, domain = '')：标签芯片计数现在同时反映搜索、已选域名和其他已选标签（忽略芯片自身选中状态）；因此选中域名后，“全部”和标签芯片数量只会统计该域名下的收藏。
  - countUntagged(items, query, domain = '')：无标签芯片计数也反映已选域名。
  - computeDomainCounts(items, query, selectedTags, untaggedOnly)：仅用于域名下拉的选项计数；按搜索和标签/无标签条件统计每个域名的数量，故意忽略 selectedDomain 自身，baseCount 作为“全部域名”的数量。
- 侧边栏新增 selectedDomain 状态；filtered 使用 filterItems(..., selectedDomain)，tagCounts/untaggedCount 传入 selectedDomain，hasFilter 将 selectedDomain 视为筛选状态：生效时禁用拖拽并在排序提示里显示“清除筛选后可排序”，列表头显示“筛选结果 N / M 条”，重放与多选基于过滤后的列表。
- 交互细节：
  - 切换域名不会清空搜索词、标签或无标签选择；清空搜索（搜索框的清除按钮或 Esc）也不会清空已选域名；点空状态里的“清除搜索与筛选”或 clearFilters 会同时清空 query、selectedTags、untaggedOnly 与 selectedDomain。
  - 切换域名会收起当前的行内编辑卡片（切换筛选统一收起的既有规则）；切换域名不会退出多选模式，已选集合仍跨筛选保留。
  - 重放确认面板的提示会补充“当前只重放来自 <domain> 的收藏。”（若同时多选标签还会追加标签提示）；重放计划本身由过滤后的 items 计算，因此无需额外逻辑。
- 测试数据与验证：端到端测试服务器改为监听 0.0.0.0，同时提供 127.0.0.1 与 127.0.0.2 两个主机地址，在同一窗口中收纳来自两个主机的 3 个页签，验证下拉自动识别出两个域名及正确计数；再验证选域名后列表/排序提示、搜索与域名叠加并更新选项计数、清空搜索保持域名、切换域名、与无标签筛选叠加、全部域名恢复完整列表。
- 单元测试覆盖：domainOf 归一化（www./大小写/结尾点/端口/IP/非法 URL）、collectDomains、filterItems 的 domain 参数与无标签组合、computeDomainCounts 计数、computeTagCounts 与 countUntagged 的 domain 参数。

### 12.3 本轮测试结果与截图

- 单元测试 76/76 通过：core 49 项（新增域名 facet 用例）；storage/mirror 27 项。
- 端到端测试全部通过（Chromium 160）：extension-flow 114 项；features-batch 62 项（新增 11 项域名筛选检查）；replay-cancel 8 项；合计 184 项。
- 截图更新：library.png、library-narrow.png、multiselect.png 等均显示了搜索框下方的域名下拉；新增 docs/screenshots/domain-filter.png 展示选中 figma.com 后的筛选结果与按域名更新的标签计数。

### 12.4 本轮后的限制

- 域名按 hostname 归并，去掉开头 www.，但不做公共后缀/可注册域名归并；不同端口/路径共用一个域名，不同子域名分别列出。
- 域名下拉在收藏库为空时隐藏；非空时始终列出全部已出现过的域名（即便当前搜索/标签条件下计数为 0）。
- 搜索按空格分词且是子串匹配（继承既有规则），例如搜索“Domain A”会同时匹配“Domain A Page”“Domain B Page”等（因为 token “a” 也命中），这属于搜索规则而非域名筛选问题。

---

## 13. 第五轮迭代记录（2026-12-19）：页签图标抓取修复

本轮修复“保存下来的图标和标签标题前的实际图标不一致”的问题，并确保没有图标时不保存占位/空图标。使用说明见 [README](../README.md)。

### 13.1 根因与策略

- 之前 collectIntoLibrary 对所有新收藏无条件透过后台 fetchFavicon 请求 Chrome 的 _favicon 接口，fetchFavicon 只传入页面 URL，不检查页签是否有图标。Chrome 的 _favicon 在页面没有 favicon、或页签 favicon 还在加载/尚未写入 favicon 缓存时，会返回一张默认占位图（实测为 601 字节的默认图标，与无图标页面一致）。这导致：
  - 没有图标的页面会存下一张占位图，浪费图标存储空间并显示错误图标；
  - 页签图标尚未就绪时收藏，会保存占位图而不是之后标签标题前显示的图标；
  - 旧逻辑只给新条目抓图标，重复收藏同一链接不会刷新已有错误图标。
- 页签对象本身带有 favIconUrl（需要 tabs 权限，已有），它表示浏览器当前为这个页签显示的图标地址。只有 favIconUrl 非空时，才说明页签当前有图标。
- 直接跨域 fetch favIconUrl 在无 host_permissions 的扩展里会被 CORS 拒绝（已实测），因此仍通过浏览器本地 _favicon 缓存获取，只是加上门控与占位检测：
  1. fetchFavicon(url, favIconUrl) 在没有 favIconUrl 时立即返回 null，不请求、不落库；
  2. 用固定无效地址 https://i-will-read.invalid/ 探测 Chrome/Edge 当前版本 _favicon 返回的默认占位图片字节，并缓存（失败时下次重试）；
  3. 抓取到的字节若与默认占位图完全一致，最多短暂重试（150ms、300ms 间隔，最多 3 次，总超时 3 秒）——给 favicon 缓存提交留一点时间；仍是占位图则返回 null，绝不把占位图当站点图标；
  4. 只把非空、非默认占位的图标写入 IndexedDB；没有图标时条目 iconId 为 null，不创建 icons 记录，列表回退为首字母色块。
- 传输 favIconUrl：CollectedSource 与 NewItemDraft 新增可选 favIconUrl；dedupeSources 在同一批出现重复 URL 时，若后面的源带有 favIconUrl 而前面的没有，会补到未入库的 fresh 草稿上；后台采集全部/收藏当前页把 tab.favIconUrl 传入 collectIntoLibrary。
- 重复收藏刷新图标：collectIntoLibrary 现在会在以下情况更新已有条目的图标（其它字段保持不变）：
  - 同批新条目冲突（罕见并发）时照常处理；
  - 对已存在条目，如果本次来源带有 favIconUrl 且抓取到有效图标，则在单个事务里替换图标记录，保留原 iconId（或生成新的 ic_ 前缀 id，清理不再被引用的旧图标），更新 updatedAt，并增加 mirrorPending / revision，让目录镜像随后同步新图标。
  - 没有 favIconUrl 时不会调用抓取、也不会清除已有图标，避免因一次图标不可用误删有效图标。
- 图标导出/镜像流程不变：icons 仍以 iconId 为文件名保存，合集/目录导入导出的图标不受本轮改动影响。

### 13.2 测试与验证

- 单元测试 78/78 通过：core 50 项（新增 dedupeSources 保留后续源的 favIconUrl）；storage/mirror 28 项（新增无图标不落库、favIconUrl 传给抓取器、没有新图标时不刷新/不清除、有新图标时刷新已有条目且图标数保持 1 等用例）。
- 新增端到端图标测试（features-batch.cjs，使用测试服务器的特殊路由）：服务器监听控制慢图标响应；先收藏一个没有 favicon 的页面并重复收藏，验证条目 iconId 为 null 且 iconCount 不变；再收藏一个图标响应被暂时挂起的页面，验证图标未加载时不保存占位图标，放开图标响应并等页签 favIconUrl 出现后重新收藏，验证已有条目获得图标、iconCount +1，且从 IndexedDB 读出的图标字节 SHA-256 与页面 _favicon 返回的图标完全一致。
- 当前测试结果：单元测试 78/78；extension-flow 114 项；features-batch 69 项；replay-cancel 8 项；合计 191 项端到端检查全部通过（Chromium 160），无页面错误。
- 截图无需改动（列表无图标时的首字母色块与图标显示样式不变）。

### 13.3 本轮后的限制

- 图标来源于浏览器本地 _favicon 缓存和 tab.favIconUrl；不申请 host_permissions，也不直接跨域抓取站点 favicon 文件（会被 CORS 拒绝）。
- 如果收藏时标签标题前的图标尚未加载完成，条目会先没有图标；等图标出现后重新收藏/收纳同一链接即可刷新。之前版本已经保存的错误占位图标不会自动迁移，重新收藏对应链接会刷新，或删除后重新收藏。
- 默认占位图检测依赖固定探测地址的响应与当前浏览器一致；如果浏览器版本更换默认图标，下次抓取仍按当前版本实时探测的结果比较，极端情况下无法区分时会拒绝保存占位图。
- 重收藏刷新图标会写入图标存储并触发目录镜像同步；本功能不做旧占位图标的批量清理。


---

## 14. 第六轮迭代记录（2026-12-19）：侧边栏重开后的目录授权恢复

本轮处理“侧边栏收起又打开，本机目录变成需重新连接”。使用说明见 [README](../README.md)。

### 14.1 调查结论

- Chrome 的 File System Access 权限绑定在当前**页面文档**上，而不是扩展 origin 的永久权限。侧边栏被收起时页面文档销毁，浏览器会收回目录授权；重新打开侧边栏后，存储在 IndexedDB 中的目录句柄 queryPermission 返回 prompt，直接访问会抛出 NotAllowedError。
- 通过 CDP 拖放真实目录获得可读句柄做了验证：
  - 授予权限的页面关闭后，新页面读取同一句柄得到 prompt/NotAllowedError；
  - 如果另一个**普通扩展页面**在授权页面仍存活时访问该句柄，关闭授权页面后该普通页面仍能保留权限（说明权限可以随一个仍存活且访问过句柄的页面保持，但需要那个页面一直存活）；
  - 尝试使用 chrome.offscreen 隐藏文档作为权限保管者：offscreen 文档里 queryPermission 返回 prompt、直接读取在当前侧边栏存活时可成功、requestPermission 也能返回 granted，但侧边栏关闭后新打开的侧边栏页面仍然得到 prompt/NotAllowedError。offscreen 文档无法维持该授权。
  - 结论：在不保留一个可见标签页/窗口的前提下，扩展无法跨侧边栏文档持久保留 FSA 权限；不应通过持久隐藏窗口等方式绕过浏览器安全模型。因此移除 offscreen 试验代码与 offscreen 权限。
- Chrome 的持久权限（File System Access persistent permissions）能力面向特定已安装应用场景，扩展页面没有 API 主动申请跨文档持久授权；因此无法完全避免浏览器在重新授权时的确认提示。

### 14.2 实现

- 侧边栏启动时（挂载 effect）在读取镜像状态后，如果发现已保存目录句柄但 queryPermission !== granted：
  - 先把镜像 UI 状态标记为 reconnecting: true，mirrorStatus 返回“连接中…”（tone busy），避免直接显示“需重新连接”造成误导；
  - 自动调用 requestDirectoryPermission(handle) 请求恢复授权；浏览器允许时会直接恢复，若需要用户确认则浏览器会显示自己的目录授权提示；用户允许后刷新状态并执行 syncMirror() 补写同步。
  - 已新增 requestMirrorPermission 共享请求去重（同一时间只发起一次 requestPermission），供启动自动恢复、syncMirror({requestPermission:true})（设置/目录条手动重连）以及重新选择目录时共用，避免并发点击触发多次授权请求；
  - 自动请求失败/被拒绝时刷新回真实权限状态（显示“需重新连接”）；用户仍可通过顶部目录条或设置里的“重新连接并同步”手动恢复。
- 顶部目录状态条在 permission !== granted 时，点击直接调用 handleSyncNow()（请求权限并同步）而不是打开设置；提示文案同步为“点击重新连接并同步”。设置页原有“重新连接并同步”按钮保留。
- handleChooseDirectory 在请求权限时也走共享的 requestMirrorPermission；取消/失败时保持既有提示与回退。
- 没有改变 IndexedDB 主库 + 目录镜像的架构；其余 flushMirror、bookmarks.json/icons 写入逻辑不变。目录权限不可用时数据仍保存在 IndexedDB，待同步计数保留，重新授权后自动补写。

### 14.3 测试与验证

- 新增单元测试 src/sidepanel/types.test.ts 验证 mirrorStatus：permission=prompt 且 reconnecting=true 时显示“连接中…”（busy），reconnecting=false 时显示“需重新连接”（warn）；并覆盖已同步/同步中/待同步/同步失败/未设置状态。
- 端到端（extension-flow.cjs）新增模拟重开侧边栏检查：在 OPFS 镜像句柄存在且已同步后，新开 extension 页面并注入测试用 queryPermission/requestPermission 覆盖（模拟 Chrome 新文档权限为 prompt、requestPermission 延迟 400ms 后返回 granted），验证界面先出现“连接中…”，最终恢复“已同步”，且确实调用了 requestPermission。真实 Chrome 的权限提示无法在自动化中点击确认，因此 UI 用覆盖模拟授权流程。
- 当前测试结果：单元测试 80/80（core 50 + storage/mirror 28 + sidepanel 2）；extension-flow 115 项；features-batch 69 项；replay-cancel 8 项；合计 192 项端到端检查全部通过（Chromium 160），无页面错误。
- 文档与 README 更新了权限、目录连接自动恢复行为和已知限制说明。

### 14.4 本轮后的限制

- 重新打开侧边栏时会自动请求恢复目录权限，但浏览器仍可能弹出它自己的授权确认提示，需要用户允许一次；这是浏览器 File System Access 的安全模型，扩展无法通过 API 完全绕过。
- 浏览器重启或扩展重新加载后通常也需要再次确认目录权限。
- 如果用户在提示中拒绝授权，目录状态会回到“需重新连接”，可稍后点击顶部目录状态条或设置里的“重新连接并同步”再次请求；拒绝期间 IndexedDB 正常读写，目录镜像停留在待同步。
- 目录写入仍由侧边栏页面执行（与既有设计一致）；没有引入常驻后台窗口或其他隐藏上下文来维持文件权限。


---

## 15. 第七轮迭代记录（2026-12-19）：按同步状态显示与打开/关闭自动同步

本轮按反馈调整目录状态文案与同步时机，取代第 14 节中“连接中…”/“需重新连接”的状态展示。使用说明见 [README](../README.md)。

### 15.1 状态逻辑

- mirrorStatus 现在只根据镜像是否最新来显示顶部目录状态：
  - 未配置目录：未设置（off）。
  - 已配置且“最新”（pending === 0、lastError === null、且 lastSyncedAt !== null）：显示“已同步”（tone ok）。
  - 否则（有待同步改动、上次同步出错、或从未成功同步过）：显示“点击进行同步”（正在同步时 tone 为 busy，否则 warn）。
- 权限状态（prompt/denied/reconnecting）不再直接决定状态文案；“已同步”只表示磁盘镜像与本地库一致，不代表当前页面持有目录写入权限。权限丢失但镜像本来已是最新时仍显示“已同步”；有待同步改动时显示“点击进行同步”，点击后请求权限并补写。
- 顶部目录状态条点击逻辑：当状态为“点击进行同步”时直接调用 handleSyncNow()（请求权限并同步）；否则点击打开设置。提示文案同步更新。
- 移除 MirrorUiState 的 reconnecting 字段与“连接中…”状态；单元测试改为覆盖“已同步/点击进行同步”的新规则（同步中但仍有待同步时显示“点击进行同步”+busy）。

### 15.2 自动同步时机

- 侧边栏打开（挂载 effect）：
  - 刷新镜像状态后，若已保存目录句柄但 queryPermission 不是 granted，自动调用 requestMirrorPermission（共享请求去重）请求恢复；随后刷新状态并执行 syncMirror()，有待同步改动且恢复授权时自动补写。
  - 如果自动请求因浏览器要求用户手势而抛错失败，安装一次性的 pointerdown/keydown 捕获监听：面板内首次点击或按键时自动再次请求权限，成功后再次 syncMirror()；不需要专门点击“重新连接”。监听在组件卸载时清理。
- 侧边栏关闭/隐藏：新增 visibilitychange 与 pagehide 监听，在页面隐藏/关闭时调用 syncMirror()，尽量把待同步改动在关闭前写入目录；可见性恢复时也调用 syncMirror()。该路径不会主动请求权限（关闭/隐藏没有可靠手势），若权限已丢失则改动保留在 IndexedDB 的 pending 队列中。
- 异步写入仍受浏览器页面生命周期限制：pagehide 中的写入属于 best-effort，不能保证浏览器立即终止页面时完成；未完成的改动保留 pending，下次打开或点击同步时继续补写。
- 权限申请需要用户手势时，浏览器仍会弹出自己的目录授权确认；扩展无法绕过。自动请求和首次手势重试只是把这一步提前并省去手动找按钮。

### 15.3 测试与验证

- 单元测试 80/80：sidepanel/types.test.ts 更新为验证“已同步”仅在本已经同步时显示、prompt/denied 权限下若已最新仍显示“已同步”、pending/lastError/lastSyncedAt null 显示“点击进行同步”、syncing 时使用 busy 样式；core 50、storage/mirror 28 不变。
- 端到端 extension-flow 116 项检查：
  - 保留 OPFS 镜像写入/备份/编辑后同步等检查；
  - 模拟重开侧边栏：在重开前将 mirrorPending 设为 1，新页面模拟 queryPermission=prompt、requestPermission 延迟 400ms 后返回 granted，验证状态先显示“点击进行同步”，权限恢复并同步后变为“已同步”、pending 清零且 requestPermission 被调用；
  - 再模拟关闭页面：将 mirrorPending 设为 1 后派发 pagehide，验证页面关闭监听自动触发 flush，pending 清零且 lastSyncedAt 更新。
- features-batch 69 项、replay-cancel 8 项不变；合计 193 项端到端检查全部通过（Chromium 160），无页面错误。
- 之前的模拟重开测试中“连接中…”断言已删除；真实浏览器权限弹窗无法在自动化中点击，因此权限恢复仍通过原型覆盖模拟。

### 15.4 本轮后的限制

- 状态文案不再显示“需重新连接”或“待同步 N”（设置页仍显示待同步数量细节）；只要还有待同步内容或最近一次同步失败，顶部就显示“点击进行同步”，即使当前权限因侧边栏重开而处于 prompt 也一样。
- 已将“点击进行同步”的点击行为改为直接请求权限并同步；如果浏览器要求手势，自动请求失败后会首次手势重试，若仍失败则用户点击状态条即可重试。
- 浏览器重启或扩展重新加载后目录权限通常仍需确认一次；自动同步和 pagehide flush 无法绕过浏览器安全限制。


---

## 16. 第八轮迭代记录（2026-12-19）：目录镜像的图标清理与备份一致性

本轮检查了同步及备份更新时目录 icons/ 的清理情况，并补上了清理与图标内容刷新逻辑。使用说明见 [README](../README.md)。

### 16.1 检查发现

- 修改前 writeMirror 的图标处理：
  - 只为当前库中引用的图标补写缺失文件；如果同名图标文件已经存在，不会检查内容也没有覆盖，因此当 IndexedDB 中同一 iconId 下的图标字节变化（例如重复收藏刷新了图标）时，目录里的图标文件仍是旧内容；
  - 从不删除 icons/ 中已经不被引用的图标文件。删除条目、批量删除、替换图标后，目录会留下旧图标文件；备份轮换也不会清理它们。之前 README 在已知限制里也写了“可能留下不再被引用的旧图标文件”。
  - 备份 bookmarks.backup.json 只是把上一次有效的 bookmarks.json 原样复制，删除条目后新备份仍会引用被删条目的图标。
- IndexedDB 侧本身会清理：deleteItem/deleteItems 会在删除条目后删除不再被引用的图标记录（并有单元测试）；问题只在目录镜像文件层。

### 16.2 实现

- writeMirror 现在按以下顺序执行：
  1. 先确保当前库引用的每个图标文件存在，并检查现有同名文件的内容：大小相同且字节相同则跳过；否则覆盖写入最新图标（writeIconFileIfNeeded）。这样 iconId 不变、内容变化时目录也会更新。
  2. 读取旧 bookmarks.json；如果它是有效的库文件，则写入 bookmarks.backup.json（与原来一致）；如果没有写入新备份（旧主文件不存在或无效），则读取现有 bookmarks.backup.json 作为当前备份内容，保留它引用的图标。
  3. 写入新的 bookmarks.json。
  4. 计算保留集合：当前 icons/ 中应存在的文件名（当前库引用的图标）∪ 当前备份文件中引用的图标文件名（用 parseLibraryFileText 解析备份，提取其中合法的 icons/<file> 路径）。
  5. 遍历 icons/ 目录，删除不在保留集合中的图标文件。只删除 kind === 'file' 且扩展名为 png/jpg/jpeg/webp/svg/ico/gif 的文件；嵌套子目录、其他扩展名文件（如 readme.txt）和目录本身不动。删除是逐文件 best-effort，失败不影响本次同步成功，下次同步会重试。
- 备份轮换语义：删除条目后的第一次同步，新备份是删除前的 bookmarks.json，仍引用被删条目的图标，所以该图标文件会保留；第二次同步时备份更新为删除后的版本，不再引用该图标，此时它不在保留集合中而被删除。这样备份文件在其有效期内图标引用保持完整，同时又不会永久堆积旧图标。
- 同名图标被更新的情况：目录里同名文件会被覆盖为最新字节；由于备份和当前文件共用 icons/ 下的文件名，备份中指向该路径的引用也会看到更新后的图标，不保留历史图标版本（已在 README 限制中说明）。
- FakeDirHandle 测试替身补充 values() 和 removeEntry()；fs.d.ts 声明 FileSystemDirectoryHandle.values()（lib.dom 当前缺少该迭代器方法）。真实 OPFS 目录支持 values()/removeEntry()。

### 16.3 测试与验证

- 单元测试 83/83（core 50 + storage/mirror 31 + sidepanel 2）：
  - 新增 writeMirror 图标清理用例：预置 orphan.png、readme.txt、nested 子目录；写入 A/B 图标后 orphan 被清理、readme 与子目录保留；删除 B 后备份仍引用 b1 时 b1.png 保留；下一次同步备份轮换后 b1.png 删除；
  - 新增同名图标字节更新用例：同一 iconId 从 old-icon 变为 new-icon 时覆盖文件；
  - 新增无新备份（旧主文件损坏）时保留现有备份引用图标的用例。
- 端到端 extension-flow 119 项（新增 3 项 OPFS 图标清理检查）：先用完整库同步（6 条收藏带图标），删除一条带图标的收藏后验证当前主文件不再包含它、新备份仍包含它且旧图标文件仍在；再编辑另一条触发同步，验证备份轮换后旧图标文件从真实 OPFS icons/ 删除，且 icons/ 中剩余文件都能在当前主文件或备份中找到引用。
- features-batch 69 项、replay-cancel 8 项不变；合计端到端 119 + 69 + 8 = 196 项全部通过（Chromium 160），无页面错误。
- 文档：README 目录镜像小节补充图标同步清理规则与备份轮换说明；删除旧的“旧图标文件可能残留”限制，改为说明清理范围与备份共用图标文件名的限制。

### 16.4 本轮后的限制

- 只清理 icons/ 下直接子文件且扩展名为 png/jpg/jpeg/webp/svg/ico/gif 的未引用文件；其他扩展名文件和子目录会被忽略（避免误删用户放入的其他文件）。
- 旧图标若仍被当前有效的 bookmarks.backup.json 引用，会保留到下一次备份轮换；如果用户长时间不触发同步，旧备份引用的图标也会继续保留，这是为了备份可恢复性。
- 同名图标内容更新会覆盖文件，备份与当前库共享该文件名，因此备份不保存图标的历史版本。
- 清理失败是 best-effort，下一次同步会再次尝试；不会因为清理失败阻断主库/备份的写入。
