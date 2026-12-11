-- 队务模板 · PostgreSQL 业务层（public schema，PostgREST 可暴露）
-- 设计要点：
--   1. 表对 anon / authenticated 一律不开权限，前端永远不能直接读 accounts；
--   2. 所有业务都通过 SECURITY DEFINER 函数（RPC）暴露，口令哈希永不出云端；
--   3. token 用 gen_random_uuid()，不依赖 pgcrypto 扩展。

create table if not exists public.sf_accounts (
  id               uuid primary key default gen_random_uuid(),
  username         text not null unique,
  role             text not null check (role in ('admin', 'leader', 'debater')),
  name             text,
  member_id        uuid,
  salt             text not null,
  hash             text not null,
  provider         text not null default 'cloud',
  created_at       timestamptz not null default now(),
  pass_changed_at  timestamptz
);

create table if not exists public.sf_members (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  role         text default '辩手',
  grade        text,
  phone        text,
  note         text,
  resume_html  text default '',
  resume_at    text default '',
  joined_at    text default '',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table if not exists public.sf_sessions (
  token       text primary key,
  account_id  uuid not null references public.sf_accounts(id) on delete cascade,
  username    text not null,
  role        text not null,
  member_id   uuid,
  exp         timestamptz not null,
  created_at  timestamptz not null default now()
);

create index if not exists sf_accounts_member_idx on public.sf_accounts(member_id);
create index if not exists sf_sessions_account_idx on public.sf_sessions(account_id);
create index if not exists sf_sessions_exp_idx on public.sf_sessions(exp);

-- 把之前在 sifang schema 里建好的管理员搬过来（口令照用，哈希不动）
do $$
begin
  if to_regclass('sifang.accounts') is not null then
    insert into public.sf_accounts (username, role, name, member_id, salt, hash, provider, created_at)
    select username, role, name, member_id, salt, hash, provider, created_at from sifang.accounts
    on conflict (username) do nothing;
  end if;
end $$;

-- 口令指纹：与前端 Auth.digest 逐字一致 —— sha256( sha256(salt|pass) + '|' + salt )
create or replace function public.sf_digest(p_pass text, p_salt text)
returns text
language sql
immutable
as $$
  select encode(
           sha256(
             convert_to(
               encode(sha256(convert_to(p_salt || '|' || coalesce(p_pass, ''), 'UTF8')), 'hex')
               || '|' || p_salt,
               'UTF8'
             )
           ),
           'hex'
         )
$$;

-- 会话校验：过期或不存在都返回 null
create or replace function public.sf_current_session(p_token text)
returns public.sf_sessions
language sql
stable
security definer
set search_path = public
as $$
  select * from public.sf_sessions
   where token = p_token and exp > now()
   limit 1
$$;

create or replace function public.sf_public_account(p_acc public.sf_accounts)
returns jsonb
language sql
immutable
as $$
  select jsonb_build_object(
    'id', p_acc.id,
    'username', p_acc.username,
    'role', p_acc.role,
    'name', coalesce(p_acc.name, p_acc.username),
    'memberId', p_acc.member_id
  )
$$;

-- ---------------- 登录 / 会话 ----------------

create or replace function public.sf_login(p_username text, p_password text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_acc public.sf_accounts;
  v_token text;
  v_exp timestamptz := now() + interval '30 days';
begin
  p_username := lower(trim(coalesce(p_username, '')));
  if p_username = '' or coalesce(p_password, '') = '' then
    return jsonb_build_object('ok', false, 'code', 'BAD_INPUT', 'error', '请输入账号和口令');
  end if;

  select * into v_acc from public.sf_accounts where username = p_username;
  if v_acc.id is null then
    return jsonb_build_object('ok', false, 'code', 'NO_ACCOUNT', 'error', '账号不存在，找管理员确认一下');
  end if;
  if v_acc.salt is null or v_acc.hash is null then
    return jsonb_build_object('ok', false, 'code', 'BAD_ACCOUNT', 'error', '这个账号还没有设置口令');
  end if;
  if public.sf_digest(p_password, v_acc.salt) <> v_acc.hash then
    return jsonb_build_object('ok', false, 'code', 'BAD_PASS', 'error', '口令不对');
  end if;

  v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.sf_sessions (token, account_id, username, role, member_id, exp)
  values (v_token, v_acc.id, v_acc.username, v_acc.role, v_acc.member_id, v_exp);

  return jsonb_build_object(
    'ok', true,
    'token', v_token,
    'data', jsonb_build_object(
      'token', v_token,
      'account', public.sf_public_account(v_acc),
      'exp', (extract(epoch from v_exp) * 1000)::bigint
    )
  );
end $$;

create or replace function public.sf_logout(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.sf_sessions where token = p_token;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('loggedOut', true));
end $$;

create or replace function public.sf_whoami(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_s public.sf_sessions;
  v_acc public.sf_accounts;
begin
  v_s := public.sf_current_session(p_token);
  if v_s.token is null then
    return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', '登录已失效', 'hint', '云端会话保留 30 天，重新登录一次即可。');
  end if;
  select * into v_acc from public.sf_accounts where id = v_s.account_id;
  if v_acc.id is null then
    return jsonb_build_object('ok', false, 'code', 'NO_ACCOUNT', 'error', '这个账号已被删除');
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'account', public.sf_public_account(v_acc),
    'exp', (extract(epoch from v_s.exp) * 1000)::bigint
  ));
end $$;

-- ---------------- 队员名单 ----------------

create or replace function public.sf_members_list(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_s public.sf_sessions;
  v_rows jsonb;
begin
  v_s := public.sf_current_session(p_token);
  if v_s.token is null then
    return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', '登录已失效');
  end if;

  -- 手机号只给「能管名单的人」和自己看：辩手端是参赛信息页，没必要拿到全队号码。
  -- 队内工具这么收一下，对外部署时就不用担心一份登录凭据能导出全队联系方式。
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', m.id, 'name', m.name, 'role', m.role, 'grade', m.grade,
           'phone', case when v_s.role in ('admin', 'leader') or v_s.member_id = m.id
                         then m.phone else '' end,
           'note', m.note, 'resumeHtml', m.resume_html,
           'resumeAt', m.resume_at, 'joinedAt', m.joined_at
         ) order by m.grade desc nulls last, m.name), '[]'::jsonb)
    into v_rows
    from public.sf_members m;

  return jsonb_build_object('ok', true, 'data', jsonb_build_object('members', v_rows));
end $$;

create or replace function public.sf_members_upsert(p_token text, p_member jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_s public.sf_sessions;
  v_id uuid;
  v_name text := trim(coalesce(p_member->>'name', ''));
begin
  v_s := public.sf_current_session(p_token);
  if v_s.token is null then
    return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', '登录已失效');
  end if;
  if v_s.role not in ('admin', 'leader') then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', '当前身份没有这个权限');
  end if;
  if v_name = '' then
    return jsonb_build_object('ok', false, 'code', 'BAD_INPUT', 'error', '队员姓名不能为空');
  end if;

  if (p_member->>'id') is not null and (p_member->>'id') <> '' then
    v_id := (p_member->>'id')::uuid;
    update public.sf_members set
      name = v_name,
      role = coalesce(p_member->>'role', role),
      grade = coalesce(p_member->>'grade', grade),
      phone = coalesce(p_member->>'phone', phone),
      note = coalesce(p_member->>'note', note),
      resume_html = coalesce(p_member->>'resumeHtml', resume_html),
      resume_at = coalesce(p_member->>'resumeAt', resume_at),
      joined_at = coalesce(p_member->>'joinedAt', joined_at),
      updated_at = now()
    where id = v_id;
    if not found then
      return jsonb_build_object('ok', false, 'code', 'NO_MEMBER', 'error', '这名队员已经不在名单里了');
    end if;
    return jsonb_build_object('ok', true, 'data', jsonb_build_object('id', v_id, 'updated', true));
  end if;

  insert into public.sf_members (name, role, grade, phone, note, resume_html, resume_at, joined_at)
  values (
    v_name,
    coalesce(p_member->>'role', '辩手'),
    p_member->>'grade',
    p_member->>'phone',
    p_member->>'note',
    coalesce(p_member->>'resumeHtml', ''),
    coalesce(p_member->>'resumeAt', ''),
    coalesce(p_member->>'joinedAt', '')
  ) returning id into v_id;

  return jsonb_build_object('ok', true, 'data', jsonb_build_object('id', v_id, 'created', true));
end $$;

create or replace function public.sf_members_remove(p_token text, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_s public.sf_sessions;
begin
  v_s := public.sf_current_session(p_token);
  if v_s.token is null then
    return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', '登录已失效');
  end if;
  if v_s.role not in ('admin', 'leader') then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', '当前身份没有这个权限');
  end if;

  delete from public.sf_sessions where member_id = p_id;
  delete from public.sf_accounts where member_id = p_id and role <> 'admin';
  delete from public.sf_members where id = p_id;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('removed', true));
end $$;

-- ---------------- 账号管理（仅管理员） ----------------

create or replace function public.sf_accounts_list(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_s public.sf_sessions;
  v_rows jsonb;
begin
  v_s := public.sf_current_session(p_token);
  if v_s.token is null then
    return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', '登录已失效');
  end if;
  if v_s.role <> 'admin' then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', '当前身份没有这个权限');
  end if;

  select coalesce(jsonb_agg(public.sf_public_account(a) order by a.created_at), '[]'::jsonb)
    into v_rows from public.sf_accounts a;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('accounts', v_rows));
end $$;

create or replace function public.sf_accounts_create(
  p_token text, p_username text, p_password text,
  p_role text default 'debater', p_name text default null, p_member_id uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_s public.sf_sessions;
  v_username text := lower(trim(coalesce(p_username, '')));
  v_role text := coalesce(p_role, 'debater');
  v_salt text;
  v_id uuid;
begin
  v_s := public.sf_current_session(p_token);
  if v_s.token is null then
    return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', '登录已失效');
  end if;
  if v_s.role <> 'admin' then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', '当前身份没有这个权限');
  end if;
  if v_username = '' then
    return jsonb_build_object('ok', false, 'code', 'BAD_INPUT', 'error', '账号不能为空');
  end if;
  if length(coalesce(p_password, '')) < 6 then
    return jsonb_build_object('ok', false, 'code', 'WEAK_PASS', 'error', '口令至少 6 位');
  end if;
  if v_role not in ('admin', 'leader', 'debater') then
    return jsonb_build_object('ok', false, 'code', 'BAD_INPUT', 'error', '角色只能是 admin / leader / debater');
  end if;
  if v_role = 'admin' then
    return jsonb_build_object('ok', false, 'code', 'BAD_INPUT', 'error', '管理员账号不在后台新建，避免多出不受控的后门');
  end if;
  if exists (select 1 from public.sf_accounts where username = v_username) then
    return jsonb_build_object('ok', false, 'code', 'DUP_USER', 'error', '已经存在同名账号');
  end if;

  v_salt := replace(gen_random_uuid()::text, '-', '');
  insert into public.sf_accounts (username, role, name, member_id, salt, hash, provider)
  values (v_username, v_role, coalesce(nullif(trim(p_name), ''), v_username), p_member_id, v_salt,
          public.sf_digest(p_password, v_salt), 'cloud')
  returning id into v_id;

  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'id', v_id,
    'account', jsonb_build_object('id', v_id, 'username', v_username, 'role', v_role,
      'name', coalesce(nullif(trim(p_name), ''), v_username), 'memberId', p_member_id)
  ));
end $$;

create or replace function public.sf_accounts_set_role(p_token text, p_id uuid, p_role text, p_member_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_s public.sf_sessions;
  v_acc public.sf_accounts;
  v_cnt int;
begin
  v_s := public.sf_current_session(p_token);
  if v_s.token is null then
    return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', '登录已失效');
  end if;
  if v_s.role <> 'admin' then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', '当前身份没有这个权限');
  end if;
  if p_role not in ('admin', 'leader', 'debater') then
    return jsonb_build_object('ok', false, 'code', 'BAD_INPUT', 'error', '角色只能是 admin / leader / debater');
  end if;

  select * into v_acc from public.sf_accounts where id = p_id;
  if v_acc.id is null then
    return jsonb_build_object('ok', false, 'code', 'NO_ACCOUNT', 'error', '账号不存在');
  end if;
  if v_acc.username = 'admin' and p_role <> 'admin' then
    return jsonb_build_object('ok', false, 'code', 'PROTECTED', 'error', '内置管理员账号不能被降级');
  end if;
  if v_acc.role = 'admin' and p_role <> 'admin' then
    select count(*) into v_cnt from public.sf_accounts where role = 'admin';
    if v_cnt <= 1 then
      return jsonb_build_object('ok', false, 'code', 'LAST_ADMIN', 'error', '至少要保留一个管理员账号');
    end if;
  end if;
  if v_acc.role = 'leader' and p_role <> 'leader' then
    select count(*) into v_cnt from public.sf_accounts where role = 'leader';
    if v_cnt <= 1 then
      return jsonb_build_object('ok', false, 'code', 'LAST_LEADER', 'error', '至少要保留一个领队账号');
    end if;
  end if;

  update public.sf_accounts
     set role = p_role,
         member_id = coalesce(p_member_id, member_id)
   where id = p_id;

  -- 角色变了，旧会话作废，避免拿着旧身份继续用
  delete from public.sf_sessions where account_id = p_id;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('id', p_id, 'role', p_role));
end $$;

create or replace function public.sf_accounts_reset_pass(p_token text, p_id uuid, p_password text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_s public.sf_sessions;
  v_acc public.sf_accounts;
  v_salt text;
begin
  v_s := public.sf_current_session(p_token);
  if v_s.token is null then
    return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', '登录已失效');
  end if;
  if v_s.role <> 'admin' then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', '当前身份没有这个权限');
  end if;
  if length(coalesce(p_password, '')) < 6 then
    return jsonb_build_object('ok', false, 'code', 'WEAK_PASS', 'error', '口令至少 6 位');
  end if;

  select * into v_acc from public.sf_accounts where id = p_id;
  if v_acc.id is null then
    return jsonb_build_object('ok', false, 'code', 'NO_ACCOUNT', 'error', '账号不存在');
  end if;

  v_salt := replace(gen_random_uuid()::text, '-', '');
  update public.sf_accounts
     set salt = v_salt, hash = public.sf_digest(p_password, v_salt), pass_changed_at = now()
   where id = p_id;
  delete from public.sf_sessions where account_id = p_id;

  return jsonb_build_object('ok', true, 'data', jsonb_build_object('id', p_id, 'reset', true));
end $$;

create or replace function public.sf_accounts_remove(p_token text, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_s public.sf_sessions;
  v_acc public.sf_accounts;
begin
  v_s := public.sf_current_session(p_token);
  if v_s.token is null then
    return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', '登录已失效');
  end if;
  if v_s.role <> 'admin' then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', '当前身份没有这个权限');
  end if;

  select * into v_acc from public.sf_accounts where id = p_id;
  if v_acc.id is null then
    return jsonb_build_object('ok', true, 'data', jsonb_build_object('removed', false));
  end if;
  if v_acc.role = 'admin' then
    return jsonb_build_object('ok', false, 'code', 'CANNOT_REMOVE_ADMIN', 'error', '管理员账号不能删除');
  end if;
  if v_acc.id = v_s.account_id then
    return jsonb_build_object('ok', false, 'code', 'SELF', 'error', '不能删除自己正在使用的账号');
  end if;

  delete from public.sf_accounts where id = p_id;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('removed', true));
end $$;

-- 辩手保存自己的履历：只能写自己绑定那条；管理员/领队可代写任意成员
create or replace function public.sf_member_save_resume(p_token text, p_id uuid, p_html text, p_at text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_s   public.sf_sessions;
  v_own uuid;
begin
  v_s := public.sf_current_session(p_token);
  if v_s.token is null then
    return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', '登录已失效');
  end if;

  if v_s.role in ('admin', 'leader') then
    v_own := p_id;
  else
    v_own := v_s.member_id;
    if v_own is null or p_id is null or v_own <> p_id then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', '只能编辑自己的履历');
    end if;
  end if;

  update public.sf_members
     set resume_html = coalesce(p_html, ''),
         resume_at   = coalesce(p_at, ''),
         updated_at  = now()
   where id = v_own;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'NO_MEMBER', 'error', '在名单里找不到这名队员，请让管理员核对账号绑定');
  end if;

  return jsonb_build_object('ok', true, 'data', jsonb_build_object('id', v_own));
end $$;

-- ---------------- 业务数据：赛事 / 赛制 / 模辩 / 通知 ----------------
-- 一条赛事存一份 JSON：阶段、招募、会议、评委、资料、报名全在里面，
-- 任何子结构的改动都是一次原子写入，不会出现「阶段存了、名单没存」的半截状态。

create table if not exists public.sf_events (
  event_id    text primary key,
  payload     jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now(),
  updated_by  text
);

create table if not exists public.sf_items (
  kind       text not null,
  item_id    text not null,
  payload    jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by text,
  primary key (kind, item_id)
);

create or replace function public.sf_events_list(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_s public.sf_sessions;
  v_out jsonb;
begin
  v_s := public.sf_current_session(p_token);
  if v_s.token is null then
    return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', '登录已失效');
  end if;
  select coalesce(jsonb_agg(e.payload order by e.updated_at), '[]'::jsonb) into v_out
    from public.sf_events e;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('events', v_out));
end $$;

-- 赛事写入：管理员/领队可整条写；辩手只能动自己那条 applications，
-- 其余字段一律沿用旧值（服务端强制，不依赖前端自律）。
create or replace function public.sf_event_save(p_token text, p_event jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_s     public.sf_sessions;
  v_id    text := trim(coalesce(p_event->>'id', ''));
  v_old   jsonb;
  v_new   jsonb := p_event;
  v_mine  jsonb;
  v_other jsonb;
begin
  v_s := public.sf_current_session(p_token);
  if v_s.token is null then
    return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', '登录已失效');
  end if;
  if v_id = '' then
    return jsonb_build_object('ok', false, 'code', 'BAD_INPUT', 'error', '赛事缺少 id');
  end if;

  select payload into v_old from public.sf_events where event_id = v_id;

  if v_s.role = 'debater' then
    if v_old is null then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', '辩手不能新建赛事');
    end if;
    select coalesce(jsonb_agg(x), '[]'::jsonb) into v_mine
      from jsonb_array_elements(coalesce(v_new->'applications', '[]'::jsonb)) x
     where x->>'memberId' = v_s.member_id::text;
    select coalesce(jsonb_agg(x), '[]'::jsonb) into v_other
      from jsonb_array_elements(coalesce(v_old->'applications', '[]'::jsonb)) x
     where x->>'memberId' is distinct from v_s.member_id::text;
    v_new := v_old || jsonb_build_object('applications', v_other || v_mine);
  end if;

  insert into public.sf_events(event_id, payload, updated_at, updated_by)
  values (v_id, v_new, now(), v_s.username)
  on conflict (event_id) do update
    set payload = excluded.payload, updated_at = now(), updated_by = excluded.updated_by;

  return jsonb_build_object('ok', true, 'data', jsonb_build_object('id', v_id));
end $$;

create or replace function public.sf_event_remove(p_token text, p_event_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_s public.sf_sessions;
begin
  v_s := public.sf_current_session(p_token);
  if v_s.token is null then
    return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', '登录已失效');
  end if;
  if v_s.role not in ('admin', 'leader') then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', '当前身份没有这个权限');
  end if;
  delete from public.sf_events where event_id = p_event_id;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('removed', true));
end $$;

create or replace function public.sf_items_list(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_s public.sf_sessions;
  v_f jsonb;
  v_m jsonb;
  v_n jsonb;
  v_ft jsonb;
begin
  v_s := public.sf_current_session(p_token);
  if v_s.token is null then
    return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', '登录已失效');
  end if;
  select coalesce(jsonb_agg(payload order by updated_at), '[]'::jsonb) into v_f
    from public.sf_items where kind = 'format';
  select coalesce(jsonb_agg(payload order by updated_at), '[]'::jsonb) into v_m
    from public.sf_items where kind = 'match';
  select coalesce(jsonb_agg(payload order by updated_at), '[]'::jsonb) into v_n
    from public.sf_items where kind = 'notification';
  select coalesce(jsonb_agg(payload order by updated_at), '[]'::jsonb) into v_ft
    from public.sf_items where kind = 'freetime';
  return jsonb_build_object('ok', true, 'data',
    jsonb_build_object('formats', v_f, 'matches', v_m, 'notifications', v_n, 'freetimes', v_ft));
end $$;

create or replace function public.sf_item_save(p_token text, p_kind text, p_item jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_s  public.sf_sessions;
  v_id text := trim(coalesce(p_item->>'id', ''));
begin
  v_s := public.sf_current_session(p_token);
  if v_s.token is null then
    return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', '登录已失效');
  end if;
  if v_s.role not in ('admin', 'leader') then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', '当前身份没有这个权限');
  end if;
  if p_kind not in ('format', 'match', 'notification') then
    return jsonb_build_object('ok', false, 'code', 'BAD_INPUT', 'error', '未知的数据类型');
  end if;
  if v_id = '' then
    return jsonb_build_object('ok', false, 'code', 'BAD_INPUT', 'error', '数据缺少 id');
  end if;

  insert into public.sf_items(kind, item_id, payload, updated_at, updated_by)
  values (p_kind, v_id, p_item, now(), v_s.username)
  on conflict (kind, item_id) do update
    set payload = excluded.payload, updated_at = now(), updated_by = excluded.updated_by;

  return jsonb_build_object('ok', true, 'data', jsonb_build_object('id', v_id));
end $$;

create or replace function public.sf_item_remove(p_token text, p_kind text, p_item_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_s public.sf_sessions;
begin
  v_s := public.sf_current_session(p_token);
  if v_s.token is null then
    return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', '登录已失效');
  end if;
  if v_s.role not in ('admin', 'leader') then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', '当前身份没有这个权限');
  end if;
  delete from public.sf_items where kind = p_kind and item_id = p_item_id;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('removed', true));
end $$;

-- ---------------- 权限：表一律不开，只开函数 ----------------

revoke all on public.sf_accounts from anon, authenticated;
revoke all on public.sf_members  from anon, authenticated;
revoke all on public.sf_sessions from anon, authenticated;
revoke all on public.sf_events   from anon, authenticated;
revoke all on public.sf_items    from anon, authenticated;

grant execute on function public.sf_events_list(text) to anon, authenticated;
grant execute on function public.sf_event_save(text, jsonb) to anon, authenticated;
grant execute on function public.sf_event_remove(text, text) to anon, authenticated;
grant execute on function public.sf_items_list(text) to anon, authenticated;
grant execute on function public.sf_item_save(text, text, jsonb) to anon, authenticated;
grant execute on function public.sf_item_remove(text, text, text) to anon, authenticated;
-- ---------------- 空闲时段 ----------------
-- 一人一条，存在 sf_items(kind='freetime', item_id=member_id)。
-- 权限与履历同构：辩手只能写自己，管理员/领队可代写。
create or replace function public.sf_freetime_save(p_token text, p_member_id uuid, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_s public.sf_sessions;
  v_mid uuid;
  v_body jsonb;
begin
  v_s := public.sf_current_session(p_token);
  if v_s.token is null then
    return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', '登录已失效');
  end if;

  if v_s.role in ('admin', 'leader') then
    v_mid := p_member_id;
  else
    v_mid := v_s.member_id;
    if v_mid is null or p_member_id is null or v_mid <> p_member_id then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', '只能填写自己的空闲时段');
    end if;
  end if;

  if v_mid is null then
    return jsonb_build_object('ok', false, 'code', 'BAD_INPUT', 'error', '缺少队员');
  end if;
  if not exists (select 1 from public.sf_members where id = v_mid) then
    return jsonb_build_object('ok', false, 'code', 'NO_MEMBER', 'error', '名单里找不到这名队员，请让管理员核对账号绑定');
  end if;

  -- id / memberId 由服务端强制，前端传什么都不会串号
  v_body := coalesce(p_payload, '{}'::jsonb) || jsonb_build_object('id', v_mid::text, 'memberId', v_mid::text);

  insert into public.sf_items(kind, item_id, payload, updated_at, updated_by)
  values ('freetime', v_mid::text, v_body, now(), v_s.username)
  on conflict (kind, item_id) do update
    set payload = excluded.payload, updated_at = now(), updated_by = excluded.updated_by;

  return jsonb_build_object('ok', true, 'data', jsonb_build_object('id', v_mid::text));
end $$;

-- ---------------- 管理员批量操作：导出 / 导入 / 清空 ----------------
-- 导出是唯一会吐出账号哈希的接口，只有管理员能调。
create or replace function public.sf_admin_export(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_s public.sf_sessions;
begin
  v_s := public.sf_current_session(p_token);
  if v_s.token is null then
    return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', '登录已失效');
  end if;
  if v_s.role <> 'admin' then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', '只有管理员能导出数据');
  end if;

  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'accounts', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', a.id, 'username', a.username, 'role', a.role, 'name', a.name,
        'memberId', a.member_id, 'salt', a.salt, 'hash', a.hash, 'provider', a.provider
      ) order by a.username), '[]'::jsonb) from public.sf_accounts a),
    'members', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', m.id, 'name', m.name, 'role', m.role, 'grade', m.grade, 'phone', m.phone,
        'note', m.note, 'resumeHtml', m.resume_html, 'resumeAt', m.resume_at, 'joinedAt', m.joined_at
      ) order by m.created_at), '[]'::jsonb) from public.sf_members m),
    'events', (
      select coalesce(jsonb_agg(e.payload order by e.updated_at), '[]'::jsonb) from public.sf_events e),
    'formats', (
      select coalesce(jsonb_agg(i.payload order by i.updated_at), '[]'::jsonb) from public.sf_items i where i.kind = 'format'),
    'matches', (
      select coalesce(jsonb_agg(i.payload order by i.updated_at), '[]'::jsonb) from public.sf_items i where i.kind = 'match'),
    'notifications', (
      select coalesce(jsonb_agg(i.payload order by i.updated_at), '[]'::jsonb) from public.sf_items i where i.kind = 'notification'),
    'freetimes', (
      select coalesce(jsonb_agg(i.payload order by i.updated_at), '[]'::jsonb) from public.sf_items i where i.kind = 'freetime')
  ));
end $$;

-- 导入：整份覆盖，但当前管理员必须保留，否则导入完自己就进不去。
create or replace function public.sf_admin_import_data(p_token text, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_s public.sf_sessions;
  v_admin uuid;
  v_admin_name text;
  v_members int := 0;
  v_accounts int := 0;
  v_events int := 0;
  v_items int := 0;
begin
  v_s := public.sf_current_session(p_token);
  if v_s.token is null then
    return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', '登录已失效');
  end if;
  if v_s.role <> 'admin' then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', '只有管理员能导入数据');
  end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    return jsonb_build_object('ok', false, 'code', 'BAD_INPUT', 'error', '快照内容为空或结构不对');
  end if;
  -- 缺这三个字段的一律视为无效快照：否则一份 {} 会把全队数据清空
  if not (p_data ? 'members' or p_data ? 'events' or p_data ? 'accounts') then
    return jsonb_build_object('ok', false, 'code', 'BAD_INPUT',
      'error', '这不是有效快照：缺少队员/赛事/账号字段，已中止（原数据未改动）');
  end if;

  v_admin := v_s.account_id;
  v_admin_name := v_s.username;

  delete from public.sf_members;
  insert into public.sf_members (id, name, role, grade, phone, note, resume_html, resume_at, joined_at, updated_at)
  select
    case when (x->>'id') ~ '^[0-9a-fA-F-]{36}$' then (x->>'id')::uuid else gen_random_uuid() end,
    coalesce(nullif(x->>'name',''), '未命名队员'),
    coalesce(nullif(x->>'role',''), '辩手'),
    coalesce(x->>'grade',''),
    coalesce(x->>'phone',''),
    coalesce(x->>'note',''),
    coalesce(x->>'resumeHtml',''),
    coalesce(x->>'resumeAt',''),
    coalesce(x->>'joinedAt',''),
    now()
  from jsonb_array_elements(coalesce(p_data->'members','[]'::jsonb)) x;
  get diagnostics v_members = row_count;

  delete from public.sf_events;
  insert into public.sf_events (event_id, payload, updated_at, updated_by)
  select coalesce(nullif(x->>'id',''), gen_random_uuid()::text), x, now(), v_admin_name
  from jsonb_array_elements(coalesce(p_data->'events','[]'::jsonb)) x;
  get diagnostics v_events = row_count;

  delete from public.sf_items;
  insert into public.sf_items (kind, item_id, payload, updated_at, updated_by)
  select 'format', coalesce(nullif(x->>'id',''), gen_random_uuid()::text), x, now(), v_admin_name
    from jsonb_array_elements(coalesce(p_data->'formats','[]'::jsonb)) x
  union all
  select 'match', coalesce(nullif(x->>'id',''), gen_random_uuid()::text), x, now(), v_admin_name
    from jsonb_array_elements(coalesce(p_data->'matches','[]'::jsonb)) x
  union all
  select 'notification', coalesce(nullif(x->>'id',''), gen_random_uuid()::text), x, now(), v_admin_name
    from jsonb_array_elements(coalesce(p_data->'notifications','[]'::jsonb)) x
  union all
  select 'freetime', coalesce(nullif(x->>'id',''), gen_random_uuid()::text), x, now(), v_admin_name
    from jsonb_array_elements(coalesce(p_data->'freetimes','[]'::jsonb)) x;
  get diagnostics v_items = row_count;

  -- 账号按快照覆盖，但当前管理员那一行不动（口令保持现用，避免把自己锁住）
  delete from public.sf_accounts where id <> v_admin;
  insert into public.sf_accounts (username, role, name, member_id, salt, hash, provider)
  select
    x->>'username',
    case when x->>'role' in ('admin','leader','debater') then x->>'role' else 'debater' end,
    coalesce(x->>'name', x->>'username'),
    case when (x->>'memberId') ~ '^[0-9a-fA-F-]{36}$' then (x->>'memberId')::uuid else null end,
    coalesce(nullif(x->>'salt',''), 'import-1'),
    coalesce(x->>'hash',''),
    'cloud'
  from jsonb_array_elements(coalesce(p_data->'accounts','[]'::jsonb)) x
  where coalesce(x->>'username','') <> ''
    and coalesce(x->>'hash','') <> ''
    and coalesce(x->>'username','') <> v_admin_name
  on conflict (username) do update set
    role = excluded.role, name = excluded.name, member_id = excluded.member_id,
    salt = excluded.salt, hash = excluded.hash;
  get diagnostics v_accounts = row_count;

  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'accounts', v_accounts, 'members', v_members, 'events', v_events, 'items', v_items));
end $$;

-- 清空：'content' 只清业务数据；'all' 连队员与账号一起（管理员保留）
create or replace function public.sf_admin_wipe(p_token text, p_mode text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_s public.sf_sessions;
  v_events int := 0;
  v_items int := 0;
  v_members int := 0;
  v_accounts int := 0;
begin
  v_s := public.sf_current_session(p_token);
  if v_s.token is null then
    return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', '登录已失效');
  end if;
  if v_s.role <> 'admin' then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', '只有管理员能清空数据');
  end if;

  delete from public.sf_events;
  get diagnostics v_events = row_count;
  delete from public.sf_items;
  get diagnostics v_items = row_count;

  if p_mode = 'all' then
    delete from public.sf_accounts where role <> 'admin';
    get diagnostics v_accounts = row_count;
    delete from public.sf_members;
    get diagnostics v_members = row_count;
  end if;

  -- 被删账号的旧 token 一并清掉，避免悬空会话
  delete from public.sf_sessions where account_id not in (select id from public.sf_accounts);

  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'mode', coalesce(p_mode, 'content'), 'events', v_events, 'items', v_items,
    'members', v_members, 'accounts', v_accounts));
end $$;

grant execute on function public.sf_member_save_resume(text, uuid, text, text) to anon, authenticated;
grant execute on function public.sf_freetime_save(text, uuid, jsonb) to anon, authenticated;
grant execute on function public.sf_admin_export(text) to anon, authenticated;
grant execute on function public.sf_admin_import_data(text, jsonb) to anon, authenticated;
grant execute on function public.sf_admin_wipe(text, text) to anon, authenticated;
grant execute on function public.sf_digest(text, text) to authenticated;
grant execute on function public.sf_login(text, text) to anon, authenticated;
grant execute on function public.sf_logout(text) to anon, authenticated;
grant execute on function public.sf_whoami(text) to anon, authenticated;
grant execute on function public.sf_members_list(text) to anon, authenticated;
grant execute on function public.sf_members_upsert(text, jsonb) to anon, authenticated;
grant execute on function public.sf_members_remove(text, uuid) to anon, authenticated;
grant execute on function public.sf_accounts_list(text) to anon, authenticated;
grant execute on function public.sf_accounts_create(text, text, text, text, text, uuid) to anon, authenticated;
grant execute on function public.sf_accounts_set_role(text, uuid, text, uuid) to anon, authenticated;
grant execute on function public.sf_accounts_reset_pass(text, uuid, text) to anon, authenticated;
grant execute on function public.sf_accounts_remove(text, uuid) to anon, authenticated;
