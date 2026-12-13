-- =========================================================
-- supabase/schema.sql — ตารางทั้งหมดของ Meal Planner
-- วิธีใช้: Supabase → SQL Editor → New query → วางทั้งไฟล์ → Run
-- รันซ้ำได้ (ใช้ IF NOT EXISTS / OR REPLACE) ไม่ลบข้อมูลเดิม
--
-- ความปลอดภัย: เปิด Row Level Security ทุกตารางและไม่สร้าง policy
-- → key สาธารณะ (anon / publishable) อ่านเขียนอะไรไม่ได้เลย
-- → มีแต่เซิร์ฟเวอร์ที่ใช้ secret key เท่านั้นที่เข้าถึงข้อมูล
-- =========================================================

create extension if not exists pg_trgm;   -- ค้นหาชื่ออาหารแบบใกล้เคียง (พิมพ์ผิดนิดหน่อยก็เจอ)

/* ---------- ผู้ใช้ (แทน users.json) ---------- */
create table if not exists users (
  id            uuid primary key default gen_random_uuid(),
  username      text not null unique,          -- บัญชี Google จะเป็น google:<sub>
  password_hash text,                          -- null สำหรับบัญชี Google
  email         text,
  name          text,
  google_sub    text unique,
  profile       jsonb,                         -- เพศ อายุ ส่วนสูง น้ำหนัก เป้าหมาย ข้อจำกัดอาหาร
  goals         jsonb,                         -- kcal / carb / protein / fat ต่อวัน
  sessions      text[] not null default '{}',  -- sha256 ของ token ที่ยังใช้งาน (ไม่เก็บ token จริง)
  created_at    timestamptz not null default now()
);
create index if not exists users_sessions_idx on users using gin (sessions);
alter table users add column if not exists consent_at timestamptz;   -- เวลาที่ยอมรับนโยบายความเป็นส่วนตัว

/* ---------- คลังอาหาร ---------- */
create table if not exists foods (
  id          bigint generated always as identity primary key,
  name        text not null unique,
  aliases     text[] not null default '{}',     -- ชื่อเรียกอื่น เช่น {กะเพราไก่, ผัดกะเพรา}
  category    text,                             -- จานเดียว / กับข้าว / ก๋วยเตี๋ยว / ของหวาน ...
  serving     text not null,                    -- หน่วยเสิร์ฟ เช่น "1 จาน"
  serving_g   numeric,                          -- น้ำหนักต่อหน่วยเสิร์ฟ (กรัม) ถ้ารู้
  kcal        numeric not null check (kcal >= 0),
  carb_g      numeric not null default 0 check (carb_g >= 0),
  protein_g   numeric not null default 0 check (protein_g >= 0),
  fat_g       numeric not null default 0 check (fat_g >= 0),
  source      text not null,                    -- ที่มาของตัวเลข
  verified    boolean not null default false,   -- true = ตรวจกับแหล่งอ้างอิงแล้ว
  created_at  timestamptz not null default now()
);
create index if not exists foods_name_trgm on foods using gin (name gin_trgm_ops);

/* ---------- บันทึกการกิน (1 แถว = อาหาร 1 รายการ) ---------- */
create table if not exists food_logs (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references users(id) on delete cascade,
  log_date    date not null,
  meal        text not null check (meal in ('breakfast','lunch','dinner','snack')),
  position    smallint not null default 0,      -- ลำดับในมื้อ
  food_name   text not null,
  kcal        numeric not null default 0,
  carb_g      numeric not null default 0,
  protein_g   numeric not null default 0,
  fat_g       numeric not null default 0,
  amount      numeric,
  unit        text,
  source      text not null default 'manual',   -- manual / ai-scan / ai-plan
  food_id     bigint references foods(id) on delete set null,
  ai          jsonb,                            -- ค่าที่ AI ประเมินตอนแรก (ไว้วัดความแม่นยำ)
  created_at  timestamptz not null default now()
);
create index if not exists food_logs_user_date on food_logs (user_id, log_date);

/* ---------- น้ำต่อวัน ---------- */
create table if not exists water_logs (
  user_id   uuid not null references users(id) on delete cascade,
  log_date  date not null,
  ml        integer not null default 0 check (ml >= 0),
  primary key (user_id, log_date)
);

/* ---------- น้ำหนัก (ตามลำดับที่บันทึก) ---------- */
create table if not exists weight_logs (
  user_id   uuid not null references users(id) on delete cascade,
  position  integer not null,
  label     text not null,                      -- วันที่ตามที่แสดงในแอป เช่น 12/12/2569
  kg        numeric not null check (kg > 0 and kg < 500),
  primary key (user_id, position)
);

alter table users       enable row level security;
alter table foods       enable row level security;
alter table food_logs   enable row level security;
alter table water_logs  enable row level security;
alter table weight_logs enable row level security;

/* ---------- แทนที่ข้อมูลทั้งวันในครั้งเดียว (transaction เดียว) ----------
   p_items: [{meal, food_name, kcal, carb_g, protein_g, fat_g, amount, unit, source, food_id, ai}, ...] */
create or replace function replace_day(p_user uuid, p_date date, p_items jsonb, p_water integer)
returns void language plpgsql as $$
begin
  delete from food_logs where user_id = p_user and log_date = p_date;
  insert into food_logs (user_id, log_date, meal, position, food_name, kcal, carb_g, protein_g, fat_g,
                         amount, unit, source, food_id, ai)
  select p_user, p_date, x->>'meal', (ord - 1)::smallint,
         left(coalesce(x->>'food_name', ''), 200),
         coalesce((x->>'kcal')::numeric, 0), coalesce((x->>'carb_g')::numeric, 0),
         coalesce((x->>'protein_g')::numeric, 0), coalesce((x->>'fat_g')::numeric, 0),
         (x->>'amount')::numeric, left(x->>'unit', 30),
         coalesce(x->>'source', 'manual'), (x->>'food_id')::bigint, x->'ai'
  from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) with ordinality as t(x, ord);

  if p_water is null or p_water = 0 then
    delete from water_logs where user_id = p_user and log_date = p_date;
  else
    insert into water_logs (user_id, log_date, ml) values (p_user, p_date, p_water)
    on conflict (user_id, log_date) do update set ml = excluded.ml;
  end if;
end $$;

/* ---------- แทนที่ประวัติน้ำหนักทั้งหมด ---------- */
create or replace function replace_weights(p_user uuid, p_items jsonb)
returns void language plpgsql as $$
begin
  delete from weight_logs where user_id = p_user;
  insert into weight_logs (user_id, position, label, kg)
  select p_user, (ord - 1)::int, left(x->>'label', 30), (x->>'kg')::numeric
  from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) with ordinality as t(x, ord);
end $$;

/* ---------- ค้นหาอาหาร: ชื่อขึ้นต้น/มีคำ/ชื่ออื่น ก่อน แล้วค่อยความใกล้เคียง ---------- */
create or replace function search_foods(q text, max_rows integer default 8)
returns setof foods language sql stable as $$
  select f.* from foods f
  where f.name ilike '%' || q || '%'
     or exists (select 1 from unnest(f.aliases) a where a ilike '%' || q || '%')
     or word_similarity(q, f.name) > 0.35
  order by (f.name = q or q = any(f.aliases)) desc,
           (f.name ilike q || '%' or exists (select 1 from unnest(f.aliases) a where a ilike q || '%')) desc,
           (f.name ilike '%' || q || '%') desc,
           word_similarity(q, f.name) desc,
           length(f.name), f.name
  limit max_rows;
$$;

/* ---------- ดูความแม่นยำของ AI จากการใช้งานจริง ----------
   เฉพาะรายการที่มาจากการสแกนรูปและมีค่าเดิมของ AI
   error_pct บวก = AI ประเมินสูงกว่าค่าที่ผู้ใช้บันทึก */
create or replace view ai_scan_accuracy with (security_invoker = true) as
select fl.id, fl.user_id, fl.log_date, fl.food_name,
       (fl.ai->>'food_name')                     as ai_food_name,
       (fl.ai->>'calories')::numeric             as ai_kcal,
       fl.kcal                                   as final_kcal,
       (fl.ai->>'calories')::numeric <> fl.kcal or coalesce(fl.ai->>'food_name','') <> fl.food_name as edited,
       round(100 * ((fl.ai->>'calories')::numeric - fl.kcal) / nullif(fl.kcal, 0), 1) as error_pct
from food_logs fl
where fl.source = 'ai-scan' and fl.ai is not null and fl.ai ? 'calories';

-- ห้าม role สาธารณะเรียกฟังก์ชันเขียนข้อมูล
revoke execute on function replace_day(uuid, date, jsonb, integer) from public, anon, authenticated;
revoke execute on function replace_weights(uuid, jsonb) from public, anon, authenticated;

-- เซิร์ฟเวอร์ (secret key = role service_role) ต้องใช้ได้ทุกตารางและฟังก์ชัน
grant usage on schema public to service_role;
grant select, insert, update, delete on users, foods, food_logs, water_logs, weight_logs to service_role;
grant select on ai_scan_accuracy to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on function replace_day(uuid, date, jsonb, integer) to service_role;
grant execute on function replace_weights(uuid, jsonb) to service_role;
grant execute on function search_foods(text, integer) to service_role;

/* ---------- คำสรุปจาก AI (เก็บไว้ไม่ให้เสียเครดิตซ้ำ) ---------- */
create table if not exists summaries (
  user_id      uuid not null references users(id) on delete cascade,
  period       text not null check (period in ('week','month')),
  period_start date not null,
  stats_hash   text not null,                   -- ข้อมูลเปลี่ยน → hash เปลี่ยน → รู้ว่าคำสรุปเก่าแล้ว
  content      jsonb not null,                  -- { summary, tips[] }
  model        text,
  created_at   timestamptz not null default now(),
  primary key (user_id, period, period_start)
);
alter table summaries enable row level security;
grant select, insert, update, delete on summaries to service_role;

/* ---------- จำกัดจำนวนครั้ง (กันยิง login / เรียก AI รัวๆ จนเครดิตหมด) ----------
   นับแบบช่วงเวลาคงที่ (fixed window): key + ต้นช่วง → จำนวนครั้ง */
create table if not exists rate_limits (
  key          text not null,
  window_start timestamptz not null,
  hits         integer not null default 0,
  primary key (key, window_start)
);
alter table rate_limits enable row level security;
grant select, insert, update, delete on rate_limits to service_role;

create or replace function hit_rate_limit(p_key text, p_window_seconds integer)
returns table (hits integer, reset_at timestamptz) language plpgsql as $$
declare
  w timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  n integer;
begin
  insert into rate_limits as r (key, window_start, hits) values (left(p_key, 200), w, 1)
  on conflict (key, window_start) do update set hits = r.hits + 1
  returning r.hits into n;
  -- ล้างแถวเก่าเป็นครั้งคราว ไม่ให้ตารางโตเรื่อยๆ
  if random() < 0.02 then
    delete from rate_limits where window_start < now() - interval '2 days';
  end if;
  return query select n, w + make_interval(secs => p_window_seconds);
end $$;
revoke execute on function hit_rate_limit(text, integer) from public, anon, authenticated;
grant execute on function hit_rate_limit(text, integer) to service_role;
