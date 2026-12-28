-- ============================================================
-- خدمة العملاء — جداول ودوال معزولة (مشروع «mr. youssef 1»)
-- مفيش لمس لأي جدول من جداول المنصة، ولا لمشروع «قلب الأسد».
-- كل الجداول عليها RLS، ومفيش أي صلاحية مباشرة لـ anon.
-- كل الوصول عبر دوال SECURITY DEFINER محمية بكود المالك.
-- ============================================================

create table if not exists public.support_settings (
  id int primary key default 1 check (id = 1),
  store_name text not null default 'متجر مستر يوسف',
  welcome text not null default 'أهلاً بيك. اسألني عن أي حاجة في المتجر وأنا أرد عليك.',
  admin_hash text,
  escalate_words text[] not null default array['استرجاع','ارجاع','فلوس','شكوى','اشتكي','مدير','موظف','حد بشري','نصب','مش راضي'],
  fails int not null default 0,
  last_fail timestamptz,
  updated_at timestamptz not null default now()
);
insert into public.support_settings (id) values (1) on conflict (id) do nothing;

create table if not exists public.support_kb (
  id bigserial primary key,
  kind text not null default 'عام',
  title text not null,
  body text not null,
  active boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.support_chats (
  id uuid primary key default gen_random_uuid(),
  token uuid not null unique default gen_random_uuid(),
  visitor text,
  created_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  needs_human boolean not null default false,
  reason text
);

create table if not exists public.support_msgs (
  id bigserial primary key,
  chat_id uuid not null references public.support_chats(id) on delete cascade,
  role text not null check (role in ('user','ai','note')),
  body text not null,
  created_at timestamptz not null default now()
);
create index if not exists support_msgs_chat_idx on public.support_msgs (chat_id, id);

create table if not exists public.support_alerts (
  id bigserial primary key,
  chat_id uuid references public.support_chats(id) on delete cascade,
  reason text not null,
  snippet text,
  created_at timestamptz not null default now(),
  seen boolean not null default false
);
create index if not exists support_alerts_idx on public.support_alerts (seen, id desc);

alter table public.support_settings enable row level security;
alter table public.support_kb enable row level security;
alter table public.support_chats enable row level security;
alter table public.support_msgs enable row level security;
alter table public.support_alerts enable row level security;

revoke all on public.support_settings from anon, authenticated;
revoke all on public.support_kb from anon, authenticated;
revoke all on public.support_chats from anon, authenticated;
revoke all on public.support_msgs from anon, authenticated;
revoke all on public.support_alerts from anon, authenticated;

create or replace function public.support_h(p text)
returns text language sql immutable
as $$ select encode(extensions.digest(coalesce(p,''), 'sha256'), 'hex') $$;

create or replace function public.support_public()
returns jsonb language sql security definer set search_path = public, extensions, pg_temp
as $$
  select jsonb_build_object(
    'settings', coalesce((select jsonb_build_object(
        'store_name', store_name, 'welcome', welcome,
        'has_code', admin_hash is not null, 'escalate_words', escalate_words)
      from public.support_settings where id = 1), '{}'::jsonb),
    'kb', coalesce((select jsonb_agg(jsonb_build_object('id',id,'kind',kind,'title',title,'body',body) order by id)
      from public.support_kb where active), '[]'::jsonb)
  );
$$;

create or replace function public.support_new_chat(p_visitor text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare c public.support_chats;
begin
  insert into public.support_chats (visitor)
  values (nullif(left(trim(coalesce(p_visitor,'')), 60), ''))
  returning * into c;
  return jsonb_build_object('ok', true, 'id', c.id, 'token', c.token);
end $$;

create or replace function public.support_post(p_token uuid, p_role text, p_body text)
returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare c public.support_chats; m public.support_msgs;
begin
  if p_role not in ('user','ai','note') then return jsonb_build_object('ok', false, 'error', 'role'); end if;
  if coalesce(trim(p_body), '') = '' then return jsonb_build_object('ok', false, 'error', 'empty'); end if;
  select * into c from public.support_chats where token = p_token;
  if c.id is null then return jsonb_build_object('ok', false, 'error', 'chat'); end if;
  insert into public.support_msgs (chat_id, role, body) values (c.id, p_role, left(p_body, 4000)) returning * into m;
  update public.support_chats set last_at = now() where id = c.id;
  return jsonb_build_object('ok', true, 'id', m.id);
end $$;

create or replace function public.support_escalate(p_token uuid, p_reason text, p_snippet text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare c public.support_chats; a public.support_alerts;
begin
  select * into c from public.support_chats where token = p_token;
  if c.id is null then return jsonb_build_object('ok', false, 'error', 'chat'); end if;
  update public.support_chats set needs_human = true, reason = left(coalesce(p_reason,''), 200), last_at = now() where id = c.id;
  insert into public.support_alerts (chat_id, reason, snippet)
  values (c.id, left(coalesce(p_reason, 'محتاج تدخّل'), 200), left(coalesce(p_snippet,''), 300))
  returning * into a;
  return jsonb_build_object('ok', true, 'alert', a.id);
end $$;

create or replace function public.support_admin_init(p_code text)
returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
begin
  if length(coalesce(p_code,'')) < 6 then return jsonb_build_object('ok', false, 'error', 'short'); end if;
  update public.support_settings set admin_hash = public.support_h(p_code), updated_at = now()
   where id = 1 and admin_hash is null;
  if not found then return jsonb_build_object('ok', false, 'error', 'exists'); end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.support_admin_check(p_code text)
returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare s public.support_settings;
begin
  select * into s from public.support_settings where id = 1;
  if s.admin_hash is null then return jsonb_build_object('ok', false, 'error', 'no_code'); end if;
  if s.fails >= 5 and s.last_fail is not null and now() - s.last_fail < interval '60 seconds' then
    return jsonb_build_object('ok', false, 'error', 'locked');
  end if;
  if s.admin_hash = public.support_h(p_code) then
    update public.support_settings set fails = 0, last_fail = null where id = 1;
    return jsonb_build_object('ok', true);
  end if;
  update public.support_settings set fails = s.fails + 1, last_fail = now() where id = 1;
  return jsonb_build_object('ok', false, 'error', 'bad_code');
end $$;

create or replace function public.support_admin_data(p_code text)
returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare s public.support_settings;
begin
  select * into s from public.support_settings where id = 1;
  if s.admin_hash is null or s.admin_hash <> public.support_h(p_code) then
    return jsonb_build_object('ok', false, 'error', 'bad_code');
  end if;
  return jsonb_build_object(
    'ok', true,
    'settings', jsonb_build_object('store_name', s.store_name, 'welcome', s.welcome, 'escalate_words', s.escalate_words),
    'counts', jsonb_build_object(
      'alerts_new', (select count(*) from public.support_alerts where not seen),
      'chats', (select count(*) from public.support_chats),
      'need_human', (select count(*) from public.support_chats where needs_human)),
    'alerts', coalesce((select jsonb_agg(x order by (x->>'id')::bigint desc) from (
        select jsonb_build_object('id', id, 'chat_id', chat_id, 'reason', reason, 'snippet', snippet,
          'created_at', created_at, 'seen', seen) as x
        from public.support_alerts order by id desc limit 50) t), '[]'::jsonb),
    'chats', coalesce((select jsonb_agg(y order by (y->>'last_at') desc) from (
        select jsonb_build_object('id', c.id, 'visitor', c.visitor, 'created_at', c.created_at,
          'last_at', c.last_at, 'needs_human', c.needs_human, 'reason', c.reason,
          'msgs', (select count(*) from public.support_msgs m where m.chat_id = c.id),
          'last', (select left(m.body, 120) from public.support_msgs m where m.chat_id = c.id order by m.id desc limit 1)) as y
        from public.support_chats c order by c.last_at desc limit 60) t), '[]'::jsonb),
    'kb', coalesce((select jsonb_agg(jsonb_build_object('id',id,'kind',kind,'title',title,'body',body,'active',active) order by id)
      from public.support_kb), '[]'::jsonb)
  );
end $$;

create or replace function public.support_admin_chat(p_code text, p_chat uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare s public.support_settings;
begin
  select * into s from public.support_settings where id = 1;
  if s.admin_hash is null or s.admin_hash <> public.support_h(p_code) then
    return jsonb_build_object('ok', false, 'error', 'bad_code');
  end if;
  return jsonb_build_object('ok', true,
    'visitor', (select visitor from public.support_chats where id = p_chat),
    'needs_human', coalesce((select needs_human from public.support_chats where id = p_chat), false),
    'msgs', coalesce((select jsonb_agg(jsonb_build_object('role', role, 'body', body, 'created_at', created_at) order by id)
      from public.support_msgs where chat_id = p_chat), '[]'::jsonb));
end $$;

create or replace function public.support_kb_save(p_code text, p_id bigint, p_kind text, p_title text, p_body text, p_active boolean)
returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare s public.support_settings; new_id bigint;
begin
  select * into s from public.support_settings where id = 1;
  if s.admin_hash is null or s.admin_hash <> public.support_h(p_code) then
    return jsonb_build_object('ok', false, 'error', 'bad_code');
  end if;
  if coalesce(trim(p_title), '') = '' or coalesce(trim(p_body), '') = '' then
    return jsonb_build_object('ok', false, 'error', 'empty');
  end if;
  if p_id is null then
    insert into public.support_kb (kind, title, body, active)
    values (coalesce(nullif(trim(p_kind),''),'عام'), left(trim(p_title),120), left(trim(p_body),4000), coalesce(p_active,true))
    returning id into new_id;
  else
    update public.support_kb set
      kind = coalesce(nullif(trim(p_kind),''), kind),
      title = left(trim(p_title),120),
      body = left(trim(p_body),4000),
      active = coalesce(p_active, active),
      updated_at = now()
     where id = p_id
     returning id into new_id;
  end if;
  return jsonb_build_object('ok', true, 'id', new_id);
end $$;

create or replace function public.support_kb_delete(p_code text, p_id bigint)
returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare s public.support_settings;
begin
  select * into s from public.support_settings where id = 1;
  if s.admin_hash is null or s.admin_hash <> public.support_h(p_code) then
    return jsonb_build_object('ok', false, 'error', 'bad_code');
  end if;
  delete from public.support_kb where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.support_alert_seen(p_code text, p_id bigint)
returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare s public.support_settings;
begin
  select * into s from public.support_settings where id = 1;
  if s.admin_hash is null or s.admin_hash <> public.support_h(p_code) then
    return jsonb_build_object('ok', false, 'error', 'bad_code');
  end if;
  update public.support_alerts set seen = true where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.support_settings_save(p_code text, p_store text, p_welcome text, p_words text[])
returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare s public.support_settings;
begin
  select * into s from public.support_settings where id = 1;
  if s.admin_hash is null or s.admin_hash <> public.support_h(p_code) then
    return jsonb_build_object('ok', false, 'error', 'bad_code');
  end if;
  update public.support_settings set
    store_name = coalesce(nullif(trim(p_store),''), store_name),
    welcome = coalesce(nullif(trim(p_welcome),''), welcome),
    escalate_words = case when p_words is null or array_length(p_words,1) is null then escalate_words else p_words end,
    updated_at = now()
   where id = 1;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.support_set_code(p_old text, p_new text)
returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare s public.support_settings;
begin
  select * into s from public.support_settings where id = 1;
  if s.admin_hash is null or s.admin_hash <> public.support_h(p_old) then
    return jsonb_build_object('ok', false, 'error', 'bad_code');
  end if;
  if length(coalesce(p_new,'')) < 6 then return jsonb_build_object('ok', false, 'error', 'short'); end if;
  update public.support_settings set admin_hash = public.support_h(p_new), fails = 0, last_fail = null, updated_at = now() where id = 1;
  return jsonb_build_object('ok', true);
end $$;

grant execute on function public.support_public() to anon, authenticated;
grant execute on function public.support_new_chat(text) to anon, authenticated;
grant execute on function public.support_post(uuid, text, text) to anon, authenticated;
grant execute on function public.support_escalate(uuid, text, text) to anon, authenticated;
grant execute on function public.support_admin_init(text) to anon, authenticated;
grant execute on function public.support_admin_check(text) to anon, authenticated;
grant execute on function public.support_admin_data(text) to anon, authenticated;
grant execute on function public.support_admin_chat(text, uuid) to anon, authenticated;
grant execute on function public.support_kb_save(text, bigint, text, text, text, boolean) to anon, authenticated;
grant execute on function public.support_kb_delete(text, bigint) to anon, authenticated;
grant execute on function public.support_alert_seen(text, bigint) to anon, authenticated;
grant execute on function public.support_settings_save(text, text, text, text[]) to anon, authenticated;
grant execute on function public.support_set_code(text, text) to anon, authenticated;

insert into public.support_kb (kind, title, body)
select v.kind, v.title, v.body from (values
  ('مواعيد','مواعيد العمل','مثال — بدّله بمواعيدك: من ١٠ الصبح لـ ١٠ بالليل كل يوم ما عدا الجمعة.'),
  ('سياسة','الاسترجاع والاستبدال','مثال — بدّله بسياسة متجرك: الاستبدال خلال ١٤ يوم بشرط الفاتورة، والاسترجاع خلال ٣ أيام لو المنتج بحالته.'),
  ('توصيل','التوصيل','مثال — بدّله بتفاصيل التوصيل عندك: توصيل داخل القاهرة والجيزة خلال ٢٤ ساعة.')
) as v(kind,title,body)
where not exists (select 1 from public.support_kb);
