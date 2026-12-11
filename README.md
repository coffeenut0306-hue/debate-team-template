# 辩论队队务管理模板

一套完整可用的高校辩论队 / 社团队务管理系统。**纯静态，双击就能跑**；需要多人协作时再接后端。

不是课程作业级的 todo demo —— 它是从一支真实辩论队的日常队务系统抽象出来的，
覆盖了赛事管理、赛历、章程解析、约模辩、队伍档案、通知和权限后台。

```
双击 index.html  →  3 分钟内看到全部功能（数据在你浏览器里）
改 brand.js      →  变成你们队的系统
接上后端         →  全队共用一份数据、一套账号
```

![登录页](docs/screenshots/login.png)

<p align="center">
  <img src="docs/screenshots/home.png" width="49%" alt="赛事页">
  <img src="docs/screenshots/admin.png" width="49%" alt="管理后台">
</p>

页面是响应式的，手机上会自动切成底部标签栏布局。

---

## 功能

| 模块 | 做什么 |
|---|---|
| **赛事** | 正赛流程编排（小组赛→复赛→半决赛→决赛）、对手、场地、晋级登记 |
| **赛历** | 月历视图 + 日程列表、点日期看当天安排、就地改期、导出 `.ics` 到手机日历 |
| **章程解析** | 丢一份 PDF / Word / 截图进去，自动抽出赛制、环节、发言时长、评分项 |
| **约模辩** | 负向空闲表达（「除了晚上都有空」）折算成具体区间，自动找全队共同空档 |
| **队伍** | 名单、年级/学历筛选、参赛履历、空闲时段 |
| **通知** | 站内通知与已读状态 |
| **管理后台** | 建号、改角色、重置口令、批量导入选手、导出/导入/清空数据 |

几个不显眼但很实用的细节：章程解析在**本地**完成（PDF.js + Tesseract OCR，不上传文件）；
赛历的「负向空闲」算法会把「除了周三晚上」这类表达折成可计算区间；导出 ics 时会把
模辩和正赛分成不同类别。

---

## 两种用法，选一个

| | 只用前端（默认） | 接后端 |
|---|---|---|
| 数据在哪 | 浏览器 localStorage | 你的服务器 / PostgreSQL |
| 谁能看见 | 只有自己 | 全队共用 |
| 账号 | 演示账号（公开口令） | 真实账号，服务端校验 |
| 需要准备 | 无 | 云环境或自己的 API |

第一种打开就能用，适合先评估功能；第二种才是真正给队伍用的形态。

- 接腾讯云开发（CloudBase）→ 见 [`docs/02-上云指南.md`](docs/02-上云指南.md)
- 接自己的后端（Supabase / 自建 API / 别的云）→ 见 [`adapters/README.md`](adapters/README.md) 第三节，
  **前端一行不用改**，只要实现那 22 个 RPC 接口

---

## 3 分钟跑起来

```bash
git clone <本仓库>
cd debate-team-template
# 直接双击 index.html，或者：
python -m http.server 8080
```

打开后点「登录」，演示账号就在登录卡片下面：

| 身份 | 账号 | 口令 |
|---|---|---|
| 领队 | `leader` | `demo-leader` |
| 管理员 | `admin` | `admin-demo` |
| 辩手 | `陈思远` | `20250001` |

管理员入口在登录页底部「管理员入口 · 管理后台」，也可以直接访问 `#/admin`。

> 这两个口令是**公开的演示值**，故意写在文档里。纯前端藏不住口令，写死一个「看起来像秘密」
> 的字符串只会误导使用者。正式启用后第一件事就是在后台把它们改掉。

---

## 目录结构

```
brand.js                  ★ 换学校只改这里（+ manifest.webmanifest）
index.html
manifest.webmanifest
assets/
  css/main.css            双主题（白天/黑夜），色值全部走 CSS 变量
  js/
    store.js              本地状态与持久化（与后端无关）
    auth.js               账号与会话（演示模式下的本地校验）
    router.js  app.js     路由与启动
    parser.js  free-time.js  ics.js  importer.js   业务算法
    views/                14 个页面视图，全部同步读 Store
  vendor/                 离线依赖：PDF.js / Tesseract OCR / CloudBase SDK
adapters/                 ★ 数据适配层：换后端只动这里
  README.md               RPC 契约（接自己后端看这篇）
  local.js                本地模式说明（无逻辑）
  cloudbase/              config / transport / bridge
  templates/http-rest.js  接自建 REST 的示例
backend/cloudbase/        ★ 云开发后端（可选，不用可整目录删掉）
  sql/003_rpc.sql         建表 + 22 个 RPC + 权限
  sql/004_seed_admin.sql  管理员账号
docs/                     本地运行 / 上云 / 换学校 / 排错
tools/                    线上体检脚本
```

三块之间的依赖只有一个方向：**views → store → adapters → 后端**。
视图从不直接发请求，所以换后端不会碰到界面代码。

---

## 安全边界（请认真读这段）

这套东西的定位是「队务工具」，不是「安全系统」。三件事必须清楚：

1. **演示模式的口令校验只在前端。** 拿到源码的人可以离线爆破，也可以在控制台直接改内存里的角色。
   这不是漏洞，是纯前端方案的固有边界。真权限必须由服务端做——`backend/` 里的 RPC 就是这么设计的。
2. **本地模式的数据不是「共享」的。** 每个浏览器一份，清缓存就没了。请在界面上如实告诉队员。
3. **管理员口令是公开的**（`admin-demo`）。上线后第一件事是改掉，否则等于没有后台权限。

另外：本项目不含任何学校的名称、校徽或真实数据。默认标识是纯几何图形。

---

## 许可

代码 MIT。第三方组件（PDF.js、Tesseract.js、CloudBase SDK）遵循各自许可。
详见 [LICENSE](LICENSE) 与 [NOTICE](NOTICE)。
