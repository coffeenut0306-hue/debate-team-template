-- 辩论队队务模板 · 管理员账号（唯一一条底稿）
-- 前置：先整份执行 003_rpc.sql（建表 + RPC + revoke/grant）
--
-- 这里是**公开的演示口令**（口令明文写在 docs/02 与 README 里，故意的）：
-- 纯前端/纯 SQL 里藏不住口令，写死一个「看起来像秘密」的字符串只会误导人。
-- 正式启用后请立刻在后台「管理口令」改成自己的，或改这里的 salt/hash 再重新 seed。
--
-- salt/hash 必须与 assets/js/auth.js 里的 ADMIN_SALT / ADMIN_HASH 一致，
-- 这样本地演示模式与云端用的是同一个口令。
-- 算法：hash = sha256( sha256( salt + '|' + password ) + '|' + salt )
insert into public.sf_accounts (username, role, name, member_id, salt, hash, provider)
values (
  'admin', 'admin', '管理员', null,
  'e927f66ad76f1f92',
  '07a1e0699750c074e2b93971d46eeb4f9373b2c178568a3fc40e625051bb19d4',
  'cloud'
)
on conflict (username) do update set salt = excluded.salt, hash = excluded.hash, role = excluded.role;

-- 校验：应看到 1 行，salt = e927f66ad76f1f92
select username, role, salt, left(hash, 12) as hash_head,
       (select count(*) from public.sf_accounts) as accounts_total
from public.sf_accounts where username = 'admin';
