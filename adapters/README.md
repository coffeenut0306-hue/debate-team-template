# adapters/ —— 数据适配层

> 这一层负责回答一个问题：**数据从哪儿来。**
> 页面代码（`assets/js/views/`）不关心数据在后端还是浏览器里；它只读 `Store`。
> 所以换后端不需要动任何界面代码，只换这一层。

## 三条路线，选一条

| 你的情况 | 要做什么 | 数据存在哪 |
|---|---|---|
| **只想先看看／个人试用** | 什么都不做。保持 `SF_CLOUD.enabled: false` | 浏览器 localStorage，**每个访客各自一份，互不可见** |
| **想用云开发（腾讯 CloudBase）** | 建环境 → 跑 `backend/cloudbase/sql/` → 填 `config.js` | PostgreSQL，全队共用 |
| **已经有自己的后端**（Supabase / 自建 API / 其他云） | 实现本文第三节的「RPC 契约」，改 `transport.js` 的 3 个函数 | 你自己那套 |

想彻底去掉云开发依赖：删掉 `adapters/cloudbase/` 整个目录 + `index.html` 里那三个 `<script>`。
页面会自动退回本地模式，功能一个不少——因为 `app.js` 判断的是「适配层在不在」，不是「配置填没填」。

---

## 一、为什么能这么拆

关键事实：**前端只认 22 个 RPC 名字，不认任何云厂商。**

所有网络请求最终都长这样：

```js
rpc('sf_members_list', { p_token: '...' })   // 返回 Promise<成员数组>
```

`transport.js` 的唯一职责就是把这个调用翻译成一次 HTTP POST 到网关。
于是「换后端」= 换掉这层翻译，契约本身不变。

这也是为什么 `cloudbase/` 可以被整个删掉：没有任何视图代码 import 过 CloudBase。

---

## 二、文件清单

| 文件 | 作用 | 换后端要动吗 |
|---|---|---|
| `cloudbase/config.js` | 环境 ID、地域、开关 | 只改 `env` / `enabled` |
| `cloudbase/transport.js` | RPC 名字 → HTTP 请求、token 管理、错误解释 | **要**（见第三节） |
| `cloudbase/bridge.js` | 登录态、拉取镜像、写回变更（把云端数据同步进 `Store`） | 一般不用改 |
| `templates/http-rest.js` | 接自己 REST API 的示例（照抄改地址即可） | 用不上就删 |
| `local.js` | 本地模式的显式说明（无代码逻辑） | 不用 |

加载顺序在 `index.html` 里，三者必须按 `config → transport → bridge` 排，
且都在 `store.js` **之后**（bridge 要往 Store 里写数据）。

---

## 三、RPC 契约（接自己后端就看这张表）

所有函数都是 `POST`，参数以 JSON body 传，签名里的 `p_` 前缀是参数名。
**每个接口第一个参数都是 `p_token`（除了登录相关的三个）**，服务端据此判断身份与角色。

> 本节一共 **22 个** 对前端暴露的 RPC。`003_rpc.sql` 里另有 3 个服务端内部函数
> （`sf_digest` 算口令哈希、`sf_current_session`、`sf_public_account`），只被这 22 个内部调用，
> 自建后端时**不需要**对外暴露，但功能实现上要等价具备（尤其是 `sf_digest` 的哈希规则）。

### 认证

| RPC | 参数 | 返回 | 说明 |
|---|---|---|---|
| `sf_login` | `p_username, p_password` | `{ token, account }` | 口令错误返回错误码，不要返回 200 + 空 token |
| `sf_logout` | `p_token` | `{ ok }` | 幂等：已失效的 token 也返回成功 |
| `sf_whoami` | `p_token` | `{ account, role }` | 用于页面刷新后恢复会话 |

### 名单与履历

| RPC | 参数 | 说明 |
|---|---|---|
| `sf_members_list` | `p_token` | 返回全部队员 |
| `sf_members_upsert` | `p_token, p_member: jsonb` | 有 `id` 即更新，无 `id` 即新增 |
| `sf_members_remove` | `p_token, p_id: uuid` | 连带清掉该队员的账号绑定 |
| `sf_member_save_resume` | `p_token, p_id, p_html, p_at` | 履历是 HTML 片段 |
| `sf_freetime_save` | `p_token, p_member_id, p_payload: jsonb` | 空闲时段（约模辩用） |

### 赛事与资料

| RPC | 参数 | 说明 |
|---|---|---|
| `sf_events_list` | `p_token` | 赛事 + 赛程 + 评委 + 资料，一次全返回 |
| `sf_event_save` | `p_token, p_event: jsonb` | |
| `sf_event_remove` | `p_token, p_event_id: text` | |
| `sf_items_list` | `p_token` | 赛制模板 / 对阵 / 通知等杂项 |
| `sf_item_save` | `p_token, p_kind: text, p_item: jsonb` | `kind` 决定写哪张表 |
| `sf_item_remove` | `p_token, p_kind, p_item_id` | |

### 账号管理（仅管理员）

| RPC | 参数 | 说明 |
|---|---|---|
| `sf_accounts_list` | `p_token` | |
| `sf_accounts_create` | `p_token, p_username, p_password, p_role?, p_name?, p_member_id?` | 口令只以明文传这一次，服务端立刻算哈希 |
| `sf_accounts_set_role` | `p_token, p_id, p_role, p_member_id?` | 角色：`admin` / `leader` / `debater` |
| `sf_accounts_reset_pass` | `p_token, p_id, p_password` | 服务端存 `salt + hash`，**绝不存明文** |
| `sf_accounts_remove` | `p_token, p_id` | |

### 运维

| RPC | 参数 | 说明 |
|---|---|---|
| `sf_admin_export` | `p_token` | 导出全库快照（JSON），用于备份/迁移 |
| `sf_admin_import_data` | `p_token, p_data: jsonb` | 导入快照（会校验版本与结构） |
| `sf_admin_wipe` | `p_token, p_mode` | `mode` 控制清空范围 |

**两个必须照做的约定：**

1. **角色校验在服务端做，不在前端做。** 前端把按钮藏起来只是体验，不能算权限。
2. **口令只传明文一次，服务端立即算 `salt + hash`。** 哈希算法见
   `backend/cloudbase/sql/003_rpc.sql` 里的 `sf_digest`：`sha256(sha256(salt|pass)|salt)`，
   前端 `auth.js` 里有一份等价实现（必须两边一致，否则本地模式和云端登录行为会不一致）。

---

## 四、接自己的后端：改三个函数

`cloudbase/transport.js` 里和「厂商」相关的只有三处，其余是纯业务无关的工具代码：

```js
// 1) 网关地址
function apiBase() {
  return 'https://' + String(CONFIG.env).trim() + '.api.tcloudbasegateway.com';
}

// 2) 真实发请求（返回 Promise，非 2xx 要抛带 code 的错误）
function http(path, opt) { /* fetch(...) */ }

// 3) 匿名 token（CloudBase 需要先换一个匿名身份，自建后端通常直接不要）
function anonToken(force) { /* ... */ }
```

把 `apiBase()` 指向你自己的地址（例如 `https://api.your-team.cn`），让 `http('/rpc/' + name, ...)`
打到你的路由上，`anonToken` 直接 `return Promise.resolve(null)`，就接完了。
`templates/http-rest.js` 是一份可直接照抄的示例。

**别在 `store.js` 或视图里直接 `fetch`。** 那会让「换后端只改一层」这个设计立刻失效，
也是这类项目最后变成不可维护的典型原因。

---

## 五、常见错误

| 现象 | 原因 |
|---|---|
| 页面显示「本地演示模式」 | `config.js` 的 `enabled` 还是 `false`，或适配层脚本没加载 |
| 登录报网络错误 | `env` 填的是环境**别名**而不是环境 **ID**（`xxx-9char-1305xxxxxx` 这种带 APPID 的才是 ID） |
| 所有 RPC 都 401 | 自建后端没实现 `sf_login` 返回的 token 校验，或 token 字段名不是 `p_token` |
| 改了代码刷新没效果 | 静态脚本带 `?v=` 版本号，改完要同步抬 `index.html` 里的版本号 |
