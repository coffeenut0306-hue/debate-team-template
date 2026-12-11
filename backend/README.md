# backend/cloudbase/ —— 云开发后端

> 这一块是**可选的**。你只想自己用，删掉整个目录照样能跑（数据在浏览器里）。
> 想让全队共用一份数据、账号存在服务器上，才需要它。

## 里面是什么

| 文件 | 作用 |
|---|---|
| `sql/003_rpc.sql` | 建表 + 22 个 RPC 函数 + 权限（revoke/grant）。**整份执行**，不要拆 |
| `sql/004_seed_admin.sql` | 只插入管理员账号（`salt + hash`），可反复执行 |

两者是「一次建好、长期不动」的底稿，不是迁移脚本。改结构请自己写新的 SQL 增量。

## 为什么用 RPC 而不是直接暴露表

前端拿到的 token 只是「你是谁」，**不能让前端直接碰表**。所有写操作都经过 RPC 函数，
函数内部先校验 `p_token` 对应的会话与角色，再决定能不能改。这样即使有人把浏览器里的
token 拿出来乱调，也绕不过角色检查。

相比之下，PostgREST 那种「把表直接暴露给前端 + RLS」的方式，一旦 RLS 策略写漏一张表，
就是整库可写。这套 RPC 的设计意图就是：**业务权限写在函数里，看得见、测得动。**

## 建表要点

- 所有业务对象必须建在 **`public`** schema。PostgREST 默认只暴露 `public`，
  建在别的 schema 里前端会收到 `PGRST106`，且错误信息不会提示你「schema 不对」。
- 账号表只存 `salt` + `hash`，**没有任何字段存明文口令**。
  哈希算法：`sha256( sha256( salt || '|' || password ) || '|' || salt )`。
- 会话表存 token → account 映射，`sf_logout` 要能重复调用（幂等）。

## 执行顺序

```
1. 控制台 SQL 编辑器 → 整份执行 sql/003_rpc.sql
2. 整份执行 sql/004_seed_admin.sql        （会打印一行校验结果：salt 应为 e927f66ad76f1f92）
3. 回到前端：adapters/cloudbase/config.js 里填 env，enabled 改 true
4. 打开页面，用 admin / admin-demo 登录后台，第一件事就是改口令
```

第 2 步的演示口令是 **`admin-demo`**（公开的，故意的，见 `004_seed_admin.sql` 里的注释）。

## 角色矩阵（谁能调什么）

| RPC | admin | leader | debater |
|---|:--:|:--:|:--:|
| `sf_members_list` / `sf_events_list` / `sf_items_list` | ✓ | ✓ | ✓ |
| `sf_members_upsert` / `sf_members_remove` | ✓ | ✓ | ✗ |
| `sf_event_save` / `sf_event_remove` | ✓ | ✓ | ✗ |
| `sf_item_save` / `sf_item_remove` | ✓ | ✓ | 仅本人相关项 |
| `sf_member_save_resume` / `sf_freetime_save` | ✓ | ✓ | 仅本人 |
| `sf_accounts_create` / `sf_accounts_list` / `sf_accounts_set_role` / `sf_accounts_reset_pass` / `sf_accounts_remove` | ✓ | ✗ | ✗ |
| `sf_admin_export` / `import` / `wipe` | ✓ | ✗ | ✗ |

具体校验写在每个函数的开头（`if v_s.role not in (...) then ...`）。
要调整权限，改 SQL 里对应的那一行，然后重新执行那个函数即可。

## 上云之前必须知道的三件事

这三条不在官方文档显眼位置，但会让新手卡住几小时：

1. **一个腾讯云账号只能有 1 个免费体验版环境。** 已经在用免费套餐的账号再建会报
   `CreateDealError … 超出操作次数限制`。这不是配置问题。
2. **环境别名决定了静态托管的域名前缀。** 想要 `myteam-xxx.tcloudbaseapp.com`，
   建环境时别名就必须是 `myteam`；建成后改不了，只能重建。
3. **体验版不能配置安全域名**，所以别指望限制「只有本站能调 RPC」。
   这也是为什么权限必须写在函数里，而不是靠来源限制。

更细的步骤与排错见 `docs/02-上云指南.md`。
