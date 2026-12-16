# 🧭 nav-page · 无需服务器的个人导航页

一个**轻量、美观、数据驱动**的个人导航页模板。没有构建步骤，部署到 Cloudflare Workers 并绑定 D1 数据库即可使用；
**导航数据只保存在 Cloudflare D1 中**，通过后台或前台编辑模式在线修改，无需再改文件。

> 本项目参考了 [Simple-Nav-Page](https://github.com/xmynscnq/Simple-Nav-Page) 与
> [go-nav](https://github.com/dengxiwang/go-nav) 的优点，并针对**无服务器部署**做了重点优化。

[![Deploy to Cloudflare Workers](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/yy99527/nav-page)
[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fyy99527%2Fnav-page)
[![Deploy to Netlify](https://www.netlify.com/img/deploy/button.svg)](https://app.netlify.com/start/deploy?repository=https://github.com/yy99527/nav-page)

> ⚠️ 上面的按钮部署的是原仓库。**部署你自己的版本请先 Fork**，然后把链接里的
> `yy99527` 换成你的 GitHub 用户名（详见 [Cloudflare 教程](#-重点cloudflare-无服务器部署教程)）。

在线演示：<https://yy99527.github.io/nav-page/>

---

## ✨ 功能特点

- 🚀 **无需服务器运维**：Cloudflare Workers + D1 免费托管，无需自建后端或数据库
- ⚡ **Cloudflare 一键部署**：Fork 后点一下按钮、授权 Cloudflare 并绑定 D1 即可安装
- 🧩 **数据驱动**：导航数据存储在 Cloudflare D1，站点设置仍在 `config.js`
- 🗂️ **支持二级分组**：一级分类下可用 `groups` 再分二级分组；旧的平铺 `items` 写法完全兼容，两种结构可并存
- 🔍 **多引擎搜索**：内置引擎 / 开发 / 视频 / 音乐 / 生活等分类，可自由增删
- 📌 **站内即时检索**：输入关键词实时过滤，**支持拼音与首字母**（如输入 `bili` 定位 B 站）
- 🖼️ **自动网站图标**：自动抓取 favicon（完整获取流程每个站点只执行一次，未获取到会标记并停止重试），支持自定义图标、手动上传图标与国内代理
- 🌗 **深色 / 浅色 / 跟随系统** 三态主题，自动记忆
- 🗂️ **两种布局**：分类瀑布流 / 单页标签，随时切换
- 📐 **卡片密度切换**：宽松 / 紧凑
- 🏠 **内外网一键切换**：适合 NAS / 家庭服务器（外网域名 + 内网地址）
- 📱 **响应式**：手机 / 平板 / 桌面自适应，可安装到主屏（PWA）
- 🗄️ **Cloudflare D1 存储（必需）**：导航数据只存在 D1，首次连接空库时自动写入默认示例数据
- 🔐 **账号体系**：首次注册即管理员，后续编辑需登录
- 💻 **可视化后台**：`admin.html` 注册/登录后可增删改站点，实时保存到 D1
- ✏️ **前台管理**：登录后可在导航页首页直接就地编辑（增删改站点/分类）
- 🌄 **内置渐变背景**：零外部请求；也可配置随机图片 API

---

## 📁 项目结构

```
nav-page/
├── index.html            # 页面结构
├── style.css             # 全部样式
├── main.js               # 核心逻辑（渲染、搜索、主题、布局）
├── config.js             # ⭐ 站点全局配置（标题、引擎、图标源、背景…）
├── seed-links.js         # 首次连接空 D1 时写入的默认导航数据（一级分类 / 二级分组 / 站点）
├── admin.html            # 可视化后台（账号登录 / 注册，读写 D1 数据）
├── nav-admin.js          # 共享的后端 API 库（账号 + 数据）
├── manifest.webmanifest  # PWA 清单
├── sw.js                 # 离线缓存（/api 请求不缓存，配置网络优先）
├── pinyin-pro.min.js     # 拼音搜索库（本地化，无 CDN 依赖）
├── worker.js             # Cloudflare Worker 入口（静态站点 + D1 API）
├── wrangler.jsonc        # Cloudflare Workers 部署配置（一键部署用）
├── workers/icon-proxy.js # 可选：favicon 国内加速代理
├── scripts/fetch-icons.mjs # 本地图标抓取脚本（供仅内网可访问的站点使用）
├── vercel.json           # Vercel 配置
├── netlify.toml          # Netlify 配置
├── Dockerfile            # Docker 部署
├── docker-compose.yml
└── .github/workflows/    # GitHub Pages / Cloudflare Pages 自动部署
```

---

## 🚀 快速开始

### 1. Fork 本仓库

点击右上角 **Fork**，得到 `https://github.com/你的用户名/nav-page`。

### 2. 修改站点信息

编辑 `config.js`：

```js
window.NAV_CONFIG = {
  title: "我的导航",        // 改成你的名字
  subtitle: "轻量 · 无服务器 · 多端部署",
  favicon: "🧭",
  theme: "auto",           // auto | light | dark
  faviconProvider: "google", // google | duckduckgo | none
  iconProxy: "",           // 国内加速代理，如 https://api.example.com
  background: "gradient",  // gradient 或图片 API 地址
  searchCategories: [ ... ] // 搜索引擎分类，可自由增删
};
```

### 3. 修改网站数据

导航数据保存在 Cloudflare D1 中，部署后在 `admin.html` 后台或首页「✏️ 编辑」里增删改即可。
首次连接空数据库时，`worker.js` 会把 `seed-links.js` 中的默认示例数据写入 D1；
也可以直接编辑 `seed-links.js` 来修改初始数据（仅对空库生效）。

每条分类 / 站点字段说明：

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `section` | ✅ | 一级分类名称 |
| `icon` | 可选 | 一级分类图标（emoji，如 💻） |
| `hidden` | 可选 | 设为 `true` 时该分类不在导航页显示（默认显示）；后台分类头部开关可切换，编辑模式下仍会显示以便管理 |
| `items` | 可选 | 直属该分类的站点数组（旧版平铺结构，继续兼容） |
| `groups` | 可选 | 二级分组数组，每个元素为 `{ "group": "分组名", "icon": "📦", "items": [...] }`；可与 `items` 同时存在 |
| `title` | ✅ | 站点名称 |
| `url` | ✅ | 外网地址 |
| `desc` | 可选 | 卡片下方简介 |
| `keywords` | 可选 | 搜索关键词（空格分隔） |
| `icon` | 可选 | 自定义图标路径 / URL，留空自动抓取 |
| `intranet` | 可选 | 内网地址（开启内外网切换后生效） |

示例（一级分类「常用」用平铺站点，一级分类「开发」用二级分组）：

```json
[
  {
    "section": "常用",
    "icon": "⭐",
    "items": [
      {
        "title": "哔哩哔哩",
        "url": "https://www.bilibili.com/",
        "desc": "视频、动漫、弹幕",
        "keywords": "b站 bilibili 视频"
      }
    ]
  },
  {
    "section": "开发",
    "icon": "💻",
    "groups": [
      {
        "group": "代码托管",
        "icon": "📦",
        "items": [
          {
            "title": "GitHub",
            "url": "https://github.com/",
            "desc": "代码托管与开源",
            "keywords": "git 开源 仓库"
          }
        ]
      },
      {
        "group": "部署与托管",
        "icon": "🚀",
        "items": [
          {
            "title": "Vercel",
            "url": "https://vercel.com/",
            "desc": "前端部署平台",
            "keywords": "部署 serverless"
          }
        ]
      }
    ]
  }
]
```

### 4. 部署

**重点推荐 Cloudflare（无服务器、免费、一键部署）**，完整教程见：

👉 **[docs/cloudflare-deploy.md](docs/cloudflare-deploy.md)**（含一键按钮、Pages 连接 Git、CLI、Actions 四种方式）

> 注意：导航数据依赖 Cloudflare D1，因此运行环境需要使用 Cloudflare Workers（见上）。
> Vercel / Netlify / GitHub Pages 等纯静态平台没有 D1 接口，首页会提示未检测到 D1 数据库；
> Docker / NAS 预览同样需要配合 Worker 后端使用。

---

## ☁️ 重点：Cloudflare 无服务器部署教程

### 最快方式：Fork 后一键授权安装

1. **Fork** 本仓库。
2. 打开下面链接（把 `你的用户名` 换成你的 GitHub 用户名）：

   ```text
   https://deploy.workers.cloudflare.com/?url=https://github.com/你的用户名/nav-page
   ```

3. 点击 **Authorize Workers** 授权 Cloudflare 访问你的仓库，等待自动部署完成，
   即可获得 `https://nav-page.xxx.workers.dev` 地址。

### 最推荐：Cloudflare Pages 连接 GitHub（自动更新）

1. 进入 [Cloudflare 控制台](https://dash.cloudflare.com/) → **Workers & Pages** → **Create → Pages → Connect to Git**。
2. 授权并选择你的 `nav-page` 仓库。
3. 构建配置：**Build command 留空，Output directory 填 `.`**，Framework preset 选 **None**。
4. 保存部署，获得 `https://nav-page.pages.dev`，以后每次 push 自动更新。

> 更多细节（自定义域名、CLI、GitHub Actions 自动部署、图标代理、FAQ）请阅读
> **[docs/cloudflare-deploy.md](docs/cloudflare-deploy.md)**。

---

## 💻 可视化后台与账号体系

后台地址：`https://你的域名/admin.html`

- **数据全部保存在 Cloudflare D1**：未绑定 D1 时后台会提示先完成绑定，不再读写本地 `links.json`。
- **首次使用**：打开后台会引导**注册管理员账号**，之后修改和编辑导航页都需要登录；
  登录后可在后台增删改分类、二级分组和站点，修改实时保存到 D1。
- **图标上传**：后台和前台编辑弹窗都支持上传站点图标，图片会自动压缩为 64×64 PNG 并随站点数据保存在 D1；
  自动获取图标每个站点只尝试一次，失败后记录在浏览器本地不再请求，可随时上传图标覆盖。
- **导入 / 导出备份**：后台支持导出 / 导入 JSON 备份文件，以及导入 Chrome / Edge / Firefox
  导出的书签 HTML——收藏夹栏中的文件夹自动映射为一级分类、子文件夹映射为二级分组
  （更深的子文件夹合并到所在分组），支持「合并去重」或「替换现有数据」两种方式。
- **前台管理**：导航页首页右下角登录后点击“✏️ 编辑”，即可在首页就地增删改站点、分类和二级分组。

> 启用账号体系的完整步骤见 **[docs/cloudflare-deploy.md](docs/cloudflare-deploy.md#-启用账号系统注册管理员--登录编辑)**。

### 🖼️ 本地抓取图标（仅本地 / 内网可访问的站点）

有些站点只能在你的电脑或内网访问，公网 favicon 服务拿不到图标。可在本机运行脚本抓取并保存为图片，再到后台上传（需要 Node.js 18+，无第三方依赖）：

```bash
# 方式一：从 Worker 读取线上站点列表
node scripts/fetch-icons.mjs --api https://你的域名.workers.dev

# 方式二：使用后台导出的备份 JSON
node scripts/fetch-icons.mjs --file nav-backup.json

# 方式三：直接抓取指定网址
node scripts/fetch-icons.mjs http://192.168.1.10:8080 http://nas.local
```

- 抓取顺序：页面 `<link rel="icon">` → 站点根目录 `/favicon.ico` → `/apple-touch-icon.png`；带内网地址（`intranet`）的站点默认优先访问内网地址，可用 `--page url` 改用外网地址；自签名 HTTPS 站点可加 `--insecure`。
- 图片保存到 `fetched-icons/`（`-o` 可指定目录），ICO 会自动转为 PNG；同时生成 `report.html` 预览页和 `manifest.json` 清单。
- 打开 `report.html` 核对图片，在后台编辑对应站点，点击图标旁的「📤 上传」选择同名文件即可；已有上传图标的站点默认跳过，加 `--all` 可一并导出。
- 更多选项（并发、超时、附加请求头等）见 `node scripts/fetch-icons.mjs --help`。

---

## 🖥️ 本地预览

页面数据来自 Worker 的 `/api` 接口和本地 D1，需要用它来预览：

```bash
npx wrangler dev
```

然后访问 `http://localhost:8787`（`admin.html` 在 `http://localhost:8787/admin.html`）。
`wrangler dev` 会自动使用本地 D1 数据库，并在首次运行时写入 `seed-links.js` 的默认数据。

> 只用 `python -m http.server` 等纯静态服务器打开时，因为缺少 D1 接口，页面会提示未检测到 D1 数据库。

---

## 📄 开源协议

[MIT License](LICENSE) © 2026 yy99527

## 🙏 致谢

- [Simple-Nav-Page](https://github.com/xmynscnq/Simple-Nav-Page)：无服务器导航页思路、后台与 Worker 图标代理
- [go-nav](https://github.com/dengxiwang/go-nav)：JSON 配置驱动、后台管理思路
- [pinyin-pro](https://github.com/zh-lx/pinyin-pro)：拼音搜索
